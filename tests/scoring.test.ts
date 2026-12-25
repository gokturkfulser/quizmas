import { describe, expect, it } from 'vitest';
import { breakdown } from '../shared/breakdown.js';
import { assignRanks, compareStandings, questionPoints, streakBonus } from '../server/game/scoring.js';

describe('puanlar (shared/points.ts)', () => {
  it('şıklı 300 / 450 / 600; görsel tipler (bayrak, emoji) şıklıyla aynı', () => {
    expect(questionPoints(true, 'easy', false)).toBe(300);
    expect(questionPoints(true, 'medium', false)).toBe(450);
    expect(questionPoints(true, 'hard', false)).toBe(600);
    expect(questionPoints(true, 'hard', false, 'flag')).toBe(600);
    expect(questionPoints(true, 'hard', false, 'emoji')).toBe(600);
    expect(questionPoints(false, 'hard', false)).toBe(0);
  });
  it('doğru-yanlış 200 / 300 / 400', () => {
    expect(questionPoints(true, 'easy', false, 'tf')).toBe(200);
    expect(questionPoints(true, 'medium', false, 'tf')).toBe(300);
    expect(questionPoints(true, 'hard', false, 'tf')).toBe(400);
  });
  it('altın soru zorluk ve tipten bağımsız 900', () => {
    for (const d of ['easy', 'medium', 'hard'] as const) {
      expect(questionPoints(true, d, true)).toBe(900);
      expect(questionPoints(true, d, true, 'tf')).toBe(900);
    }
  });
});

describe('seri bonusu', () => {
  it('3. doğrudan itibaren +50, +100, sonra hep +150', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 12].map(streakBonus)).toEqual([0, 0, 50, 100, 150, 150, 150, 150]);
  });
});

describe('sıralama ve beraberlik', () => {
  it('önce puan, sonra doğru sayısı, sonra zor doğru (çok olan önde)', () => {
    const a = { score: 3000, correct: 3, hardCorrect: 0 };
    const b = { score: 3000, correct: 4, hardCorrect: 1 };
    const c = { score: 3000, correct: 4, hardCorrect: 2 };
    const d = { score: 3100, correct: 2, hardCorrect: 0 };
    const sorted = [a, b, c, d].sort(compareStandings);
    expect(sorted).toEqual([d, c, b, a]);
    expect(assignRanks(sorted)).toEqual([1, 2, 3, 4]);
  });
  it('üç ölçütte de eşit olanlar sırayı paylaşır', () => {
    const s = (score: number, correct = 1, hardCorrect = 0) => ({ score, correct, hardCorrect });
    expect(assignRanks([s(900), s(700), s(700), s(100)])).toEqual([1, 2, 2, 4]);
    expect(assignRanks([s(700, 2, 2), s(700, 2, 1)])).toEqual([1, 2]);
  });
});

describe('reveal puan dökümü', () => {
  it('gerçek puan + seri', () => {
    expect(breakdown({ difficulty: 'medium', golden: false, tf: false, bonus: 100 })).toBe('450 puan + seri 100');
    expect(breakdown({ difficulty: 'easy', golden: false, tf: false, bonus: 0 })).toBe('300 puan');
  });
  it('altın soru ve D/Y', () => {
    expect(breakdown({ difficulty: 'hard', golden: true, tf: false, bonus: 0 })).toBe('Altın soru 900 puan');
    expect(breakdown({ difficulty: 'hard', golden: false, tf: true, bonus: 50 })).toBe('400 puan + seri 50');
  });
});
