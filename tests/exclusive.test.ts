// Aynı oyunda birlikte çıkmayacak soru grupları (data/exclusive-groups.json) ve sayı turunda yıl sınırı (en fazla üçte bir).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RoundSetting } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, numberPool, type Question } from '../server/game/questionBank.js';
import { Room } from '../server/game/room.js';
import { capYears, enforceExclusive, numberSubs } from '../server/game/rounds.js';
import { FakeClock, RecordingSink, seeded } from './helpers.js';

const root = findRoot();
const bank = loadQuestionBank(join(root, 'data'));
const groups = JSON.parse(readFileSync(join(root, 'data', 'exclusive-groups.json'), 'utf8')) as string[][];
const R = (kind: RoundSetting['kind'], count: number, categories: string[] = []): RoundSetting => ({ kind, count, categories, preset: 'balanced', golden: false });

const q = (id: string, extra: Partial<Question> = {}) => ({ id, category: 'c', type: 'mcq', question: id, options: ['a', 'b', 'c', 'd'], answerIndex: 0, difficulty: 'easy', ...extra }) as Question;

describe('aynı oyunda birlikte çıkmayacak gruplar', () => {
  it('dosyadaki her id bankada var ve grup haritası yüklendi', () => {
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) for (const id of g) expect(bank.byId.has(id)).toBe(true);
    expect(bank.exclusive?.size).toBe(groups.flat().length);
  });

  it('birim: aynı gruptan ikinci soru aynı havuzdan (tercihen aynı zorlukta) başka soruyla değişir; önceki turdan kalan grup da sayılır', () => {
    const pool = [q('a'), q('b'), q('c'), q('d', { difficulty: 'hard' }), q('e')];
    const ex = new Map([['a', 0], ['b', 0], ['c', 1]]);
    const used = new Set<number>();
    const out = enforceExclusive([pool[0]!, pool[1]!], () => pool, ex, used, new Set(), new Set(), seeded(1));
    expect(out.map((x) => x.id)).toContain('a');
    expect(out.map((x) => x.id)).not.toContain('b');
    expect(out).toHaveLength(2);
    expect(out[1]!.difficulty).toBe('easy');
    // sonraki turda grup 0 kullanılmış: 'b' gelirse yine değişir
    const out2 = enforceExclusive([pool[1]!], () => pool, ex, used, new Set(out.map((x) => x.id)), new Set(), seeded(2));
    expect(out2.map((x) => x.id)).not.toContain('b');
  });

  it('gerçek bankayla 300 oyun: hiçbir oyunda bir gruptan ikinci soru yok', () => {
    const subsOf = (ids: string[]) => [...new Set(ids.map((id) => bank.byId.get(id)!.category))];
    const normalCats = subsOf(groups.flat().filter((id) => bank.byId.get(id)!.type !== 'number'));
    const groupOf = new Map(groups.flatMap((g, i) => g.map((id) => [id, i] as const)));
    let hits = 0;
    for (let s = 1; s <= 300; s++) {
      const room = new Room('1234', bank, new RecordingSink(), new FakeClock(), { answerGraceMs: 400 }, seeded(s));
      room.join('A');
      room.updateSettings({ mode: 'rounds', rounds: [R('classic', 20, normalCats.filter((c) => !c.includes('magazin') && !c.includes('yarisma'))), R('fun', 20, normalCats.filter((c) => c.includes('magazin') || c.includes('yarisma'))), R('number', 10)] });
      room.start();
      const ids = ((room as any).questions as { id: string }[]).map((x) => x.id);
      const seen = new Map<number, number>();
      for (const id of ids) if (groupOf.has(id)) seen.set(groupOf.get(id)!, (seen.get(groupOf.get(id)!) ?? 0) + 1), hits++;
      for (const n of seen.values()) expect(n).toBe(1);
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(hits).toBeGreaterThan(0); // gruplu sorular gerçekten oyunlara giriyor
  });
});

describe('sayı turunda yıl sorusu en fazla üçte bir', () => {
  it('birim: fazla yıl soruları miktar sorusuyla değişir', () => {
    const y = (id: string) => q(id, { type: 'number', kind: 'year' } as never);
    const m = (id: string) => q(id, { type: 'number', kind: 'quantity' } as never);
    const pool = [y('y1'), y('y2'), y('y3'), y('y4'), m('m1'), m('m2'), m('m3')];
    const out = capYears([pool[0]!, pool[1]!, pool[2]!, pool[3]!, pool[4]!, pool[5]!], pool, new Set(), seeded(3));
    expect(out).toHaveLength(6);
    expect(out.filter((x) => (x as any).kind === 'year')).toHaveLength(3); // miktar havuzu 3 ile sınırlı: 1 yıl değişti
    const out2 = capYears([pool[0]!, pool[1]!, pool[4]!], pool, new Set(), seeded(3));
    expect(out2.filter((x) => (x as any).kind === 'year')).toHaveLength(1);
  });

  it('gerçek bankayla 200 oyun (5 soruluk sayı turu): en fazla 1 yıl sorusu', () => {
    expect(numberPool(bank, numberSubs(bank, false)).length).toBeGreaterThan(20);
    for (let s = 1; s <= 200; s++) {
      const room = new Room('1234', bank, new RecordingSink(), new FakeClock(), { answerGraceMs: 400 }, seeded(s));
      room.join('A');
      room.updateSettings({ mode: 'rounds', rounds: [R('number', 5)] });
      room.start();
      const qs = (room as any).questions as { number?: { kind: string } }[];
      expect(qs).toHaveLength(5);
      expect(qs.filter((x) => x.number?.kind === 'year').length).toBeLessThanOrEqual(1);
    }
  });
});
