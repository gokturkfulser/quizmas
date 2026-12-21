// Test yardımcıları: sahte saat, kayıt tutan sink, küçük soru bankası.
import type { CategoryInfo } from '../shared/protocol.js';
import type { Question, QuestionBank } from '../server/game/questionBank.js';
import type { Clock, RoomSink } from '../server/game/room.js';

export class FakeClock implements Clock {
  t = 1000;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private seq = 0;
  now() {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = ++this.seq;
    this.timers.push({ at: this.t + ms, fn, id });
    return id;
  }
  clearTimeout(h: unknown) {
    this.timers = this.timers.filter((x) => x.id !== h);
  }
  /** Zamanı ilerletir, vadesi gelen zamanlayıcıları sırayla çalıştırır. */
  advance(ms: number) {
    const target = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
    }
    this.t = target;
  }
  get pending() {
    return this.timers.length;
  }
}

export interface Sent {
  to: string;
  event: string;
  payload: unknown;
}

export class RecordingSink implements RoomSink {
  sent: Sent[] = [];
  toHost(event: string, payload: unknown) {
    this.sent.push({ to: 'host', event, payload });
  }
  toPlayers(event: string, payload: unknown) {
    this.sent.push({ to: 'players', event, payload });
  }
  toPlayer(id: string, event: string, payload?: unknown) {
    this.sent.push({ to: `p:${id}`, event, payload });
  }
  lastState(to: string): any {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      const s = this.sent[i]!;
      if (s.to === to && s.event === 'state') return s.payload;
    }
    return undefined;
  }
  clear() {
    this.sent = [];
  }
}

export function makeBank(spec: Record<string, number> = { cog: 12, tar: 12, spor: 12 }): QuestionBank {
  const byCategory = new Map<string, Question[]>();
  const byId = new Map<string, Question>();
  const categories: CategoryInfo[] = [];
  for (const [cat, n] of Object.entries(spec)) {
    const list: Question[] = [];
    for (let i = 0; i < n; i++) {
      const q: Question = {
        id: `${cat}-${i}`,
        category: cat,
        question: `${cat} sorusu ${i}?`,
        options: [`${cat}${i}-A`, `${cat}${i}-B`, `${cat}${i}-C`, `${cat}${i}-D`],
        answerIndex: i % 4,
        difficulty: 'easy',
      };
      list.push(q);
      byId.set(q.id, q);
    }
    byCategory.set(cat, list);
    categories.push({ id: cat, name: cat.toUpperCase(), icon: '•', count: n });
  }
  return { categories, byCategory, byId };
}

/** Deterministik RNG (mulberry32). */
export function seeded(seed = 42) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bir nesnede (iç içe) verilen anahtarın geçip geçmediğini bulur. */
export function findKeyDeep(obj: unknown, key: string, path = '$'): string[] {
  if (!obj || typeof obj !== 'object') return [];
  const hits: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) hits.push(`${path}.${k}`);
    hits.push(...findKeyDeep(v, key, `${path}.${k}`));
  }
  return hits;
}
