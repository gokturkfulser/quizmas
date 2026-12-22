import { describe, expect, it } from 'vitest';
import { aggregate, parseStats, suggestDifficulty } from '../scripts/stats-report.js';
import { makeBank } from './helpers.js';

const row = (questionId: string, shown: number, correct: number, avgMs: number | null = 5000) => ({ questionId, shown, correct, avgMs, ts: '2026-12-31T21:00:00.000Z' });

describe('stats-report', () => {
  it('doğru oranından zorluk önerisi: ≥%70 kolay, %40–70 orta, <%40 zor', () => {
    expect(suggestDifficulty(0.9)).toBe('easy');
    expect(suggestDifficulty(0.7)).toBe('easy');
    expect(suggestDifficulty(0.5)).toBe('medium');
    expect(suggestDifficulty(0.39)).toBe('hard');
  });

  it('oyunları birleştirir ve etiketi yanlış görünenleri işaretler', () => {
    // a-0..: kolay (helpers), b: 4 kolay + 4 zor
    const bank = makeBank({ a: 4, b: { easy: 2, hard: 2 } });
    const raw = [
      row('a-0', 6, 1), row('a-0', 6, 1), // kolay etiketli ama %17 doğru → zor öneri, 2 seviye fark
      row('a-1', 10, 9), // kolay ve kolay: doğru etiket
      row('b-2', 10, 9), // zor etiketli ama %90 → kolay öneri
      row('b-3', 4, 0), // az gösterim: değerlendirilmez
      '{"bozuk"', // yarım satır atlanır
    ].map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n');
    const { rows, bad } = parseStats(raw);
    expect(bad).toBe(1);
    const s = Object.fromEntries(aggregate(rows, bank, 8).map((x) => [x.questionId, x]));
    expect(s['a-0']).toMatchObject({ games: 2, shown: 12, correct: 2, labeled: 'easy', suggested: 'hard', gap: 2, mislabeled: true });
    expect(s['a-1']!.mislabeled).toBe(false);
    expect(s['b-2']).toMatchObject({ labeled: 'hard', suggested: 'easy', mislabeled: true });
    expect(s['b-3']!.mislabeled).toBe(false);
    expect(s['a-0']!.avgMs).toBe(5000);
  });
});
