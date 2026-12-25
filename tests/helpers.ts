// Test yardımcıları: sahte saat, kayıt tutan sink, küçük soru bankası.
import { DIFFICULTIES, type CategoryInfo, type QuestionType } from '../shared/protocol.js';
import type { Question, QuestionBank } from '../server/game/questionBank.js';
import type { NumberKind } from '../shared/protocol.js';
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

/** Alt kategori başına: sayı (hepsi kolay mcq) ya da zorluk/tip dökümü. */
export type CatSpec = number | { easy?: number; medium?: number; hard?: number; type?: QuestionType; test?: boolean; explanation?: boolean };

/** Test bankası: tek üst kategori ('ust') altında verilen alt kategoriler; test=true olanlar ayrı 'test' üst kategorisinde. */
export function makeBank(spec: Record<string, CatSpec> = { cog: 12, tar: 12, spor: 12 }): QuestionBank {
  const byCategory = new Map<string, Question[]>();
  const byId = new Map<string, Question>();
  const subs: CategoryInfo[] = [];
  for (const [cat, raw] of Object.entries(spec)) {
    const s = typeof raw === 'number' ? { easy: raw } : raw;
    const type: QuestionType = s.type ?? 'mcq';
    const list: Question[] = [];
    let i = 0;
    for (const d of DIFFICULTIES) {
      for (let k = 0; k < (s[d] ?? 0); k++, i++) {
        const n = type === 'tf' ? 2 : 4;
        const q: Question = {
          id: `${cat}-${i}`,
          category: cat,
          type,
          question: `${cat} sorusu ${i}?`,
          options: type === 'tf' ? ['Doğru', 'Yanlış'] : [`${cat}${i}-A`, `${cat}${i}-B`, `${cat}${i}-C`, `${cat}${i}-D`],
          answerIndex: i % n,
          difficulty: d,
          ...(type === 'flag' ? { flag: 'tr' } : {}),
          ...(type === 'emoji' ? { emoji: '🎄🎁' } : {}),
          ...(s.explanation ? { explanation: `${cat} açıklama ${i}` } : {}),
        };
        list.push(q);
        byId.set(q.id, q);
      }
    }
    byCategory.set(cat, list);
    // Yardımcı bankada her alt kategori seçilebilir (MIN_PLAYABLE eşiği gerçek bankada test edilir)
    subs.push({ id: cat, name: cat.toUpperCase(), icon: '•', parent: s.test ? 'test' : 'ust', count: list.length, playable: list.length > 0, ...(s.test ? { test: true } : {}) });
  }
  const real = subs.filter((c) => !c.test);
  const tests = subs.filter((c) => c.test);
  const categories: CategoryInfo[] = [
    { id: 'ust', name: 'ÜST', icon: '•', parent: null, count: real.reduce((a, c) => a + c.count, 0), playable: true },
    ...real,
    ...(tests.length ? [{ id: 'test', name: 'Test', icon: 'flask', parent: null, count: tests.reduce((a, c) => a + c.count, 0), playable: true, test: true }, ...tests] : []),
  ];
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

/** Turlu oyun bankası: klasik (k1, k2), eğlence (e1: image + lyric + mcq), sayı tahmini (k1'de), final (10 kategori). */
export interface RoundsBankSpec {
  numbers?: { answer: number; kind: NumberKind; unit?: string; difficulty?: 'easy' | 'medium' | 'hard' }[];
  finals?: { answer: string; aliases?: string[] }[];
  /** Final kategorisi sayısı (varsayılan 10). */
  finalCats?: number;
}

export function makeRoundsBank(spec: RoundsBankSpec = {}): QuestionBank {
  const byCategory = new Map<string, Question[]>();
  const byId = new Map<string, Question>();
  const numbers = new Map<string, Question[]>();
  const categories: CategoryInfo[] = [];
  const reg = (q: Question) => (byId.set(q.id, q), q);
  const mcq = (cat: string, i: number, d: 'easy' | 'medium' | 'hard', extra: Partial<Question> = {}): Question =>
    reg({ id: `${cat}-${i}`, category: cat, type: 'mcq', question: `${cat} sorusu ${i}?`, options: [`${cat}${i}-A`, `${cat}${i}-B`, `${cat}${i}-C`, `${cat}${i}-D`], answerIndex: i % 4, difficulty: d, ...extra });
  const diffs = ['easy', 'easy', 'medium', 'medium', 'hard'] as const;
  // klasik
  categories.push({ id: 'klasik', name: 'KLASİK', icon: '•', parent: null, count: 24, playable: true });
  for (const cat of ['k1', 'k2']) {
    const list = Array.from({ length: 12 }, (_, i) => mcq(cat, i, diffs[i % 5]!));
    byCategory.set(cat, list);
    categories.push({ id: cat, name: cat.toUpperCase(), icon: '•', parent: 'klasik', count: list.length, playable: true });
  }
  const nums = (spec.numbers ?? [
    { answer: 48151, kind: 'quantity', unit: 'adet' },
    { answer: 1923, kind: 'year' },
    { answer: 8848, kind: 'quantity', unit: 'metre', difficulty: 'hard' },
  ]).map((n, i) => reg({ id: `num-${i}`, category: 'k1', type: 'number', question: `Sayı sorusu ${i}: kaç?`, options: [], answerIndex: -1, difficulty: n.difficulty ?? 'easy', answer: n.answer, kind: n.kind, ...(n.unit ? { unit: n.unit } : {}) }));
  numbers.set('k1', nums);
  categories.find((c) => c.id === 'k1')!.numberCount = nums.length;
  // eğlence
  categories.push({ id: 'eglence-turu', name: 'EĞLENCE', icon: '•', parent: null, count: 12, playable: true, round: 'fun' });
  const fun: Question[] = [];
  for (let i = 0; i < 12; i++) {
    const d = diffs[i % 5]!;
    if (i % 3 === 0) fun.push(mcq('e1', i, d, { type: 'image', image: 'test/gizli-cevap-adi.png', imageUrl: '/images/0123456789abcdef.webp', imageFocus: '50% 20%' }));
    else if (i % 3 === 1) fun.push(mcq('e1', i, d, { type: 'lyric', lyric: `Söz satırı ${i}\nİkinci satır ${i}` }));
    else fun.push(mcq('e1', i, d));
  }
  byCategory.set('e1', fun);
  categories.push({ id: 'e1', name: 'E1', icon: '•', parent: 'eglence-turu', count: fun.length, playable: true, round: 'fun' });
  // final
  const finals = spec.finals ?? [{ answer: 'Galata Kulesi' }];
  const n = spec.finalCats ?? 10;
  categories.push({ id: 'final', name: 'FİNAL', icon: '•', parent: null, count: n * finals.length, playable: true, round: 'final' });
  for (let c = 0; c < n; c++) {
    const id = `f${c}`;
    const list = finals.map((f, k) => reg({ id: `${id}-${k}`, category: id, type: 'final', question: `Final sorusu ${c}/${k}?`, options: [], answerIndex: -1, difficulty: 'medium', answer: f.answer, ...(f.aliases ? { aliases: f.aliases } : {}) }));
    byCategory.set(id, list);
    categories.push({ id, name: `Final ${c}`, icon: '•', parent: 'final', count: list.length, playable: true, round: 'final' });
  }
  return { categories, byCategory, numbers, byId };
}

/** Fazın gerçek sürücüsü: geçiş saati veya host onayı. */
export function step({ room, clock }: { room: import('../server/game/room.js').Room; clock: FakeClock }): void {
  const view = room.hostView();
  // Sayı açılışı ve sosyal tur sonucu yalnız host onayıyla ilerler
  if (view.phase === 'reveal' && (view.number || view.social)) room.advance(view.stepId);
  else if (view.phase === 'countdown' || view.phase === 'reveal' || view.phase === 'golden') clock.advance(view.remainingMs);
  else if (view.phase === 'question') room.closeAnswers(view.stepId);
  else room.advance(view.stepId);
}

