import { describe, expect, it } from 'vitest';
import { breakdown } from '../shared/breakdown.js';
import { assignRanks, compareStandings, multiplierFor, questionPoints, streakBonus } from '../server/game/scoring.js';

describe('çarpanlar', () => {
  it('zorluk ×1 / ×1,5 / ×2; altın sabit ×3 (zorluğun yerine)', () => {
    expect(multiplierFor('easy', false)).toBe(1);
    expect(multiplierFor('medium', false)).toBe(1.5);
    expect(multiplierFor('hard', false)).toBe(2);
    expect(multiplierFor('medium', true)).toBe(3);
    expect(multiplierFor('hard', true)).toBe(3);
  });
  it('D/Y: zorluk (ya da altın) çarpanından sonra ×0,75', () => {
    expect(multiplierFor('easy', false, 'tf')).toBe(0.75);
    expect(multiplierFor('medium', false, 'tf')).toBe(1.125);
    expect(multiplierFor('hard', false, 'tf')).toBe(1.5);
    expect(multiplierFor('hard', true, 'tf')).toBe(2.25);
    expect(questionPoints(true, 'medium', false, 'tf')).toBe(1125);
    expect(questionPoints(true, 'easy', false, 'tf')).toBe(750);
    expect(multiplierFor('hard', false, 'flag')).toBe(2);
    expect(multiplierFor('hard', false, 'emoji')).toBe(2);
  });
  it('altın soru = 1000 × 3', () => {
    expect(questionPoints(true, 'medium', true)).toBe(3000);
  });
});

describe('streakBonus (çarpansız)', () => {
  it('3lüde +100, 4lüde +200, en fazla +500', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12].map(streakBonus)).toEqual([0, 0, 100, 200, 300, 400, 500, 500, 500]);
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
  it('zorluk yıldızı + çarpan + seri', () => {
    expect(breakdown({ difficulty: 'medium', golden: false, tf: false, bonus: 200 })).toBe('1.000 × ⭐⭐ 1,5 + Seri 200');
    expect(breakdown({ difficulty: 'easy', golden: false, tf: false, bonus: 0 })).toBe('1.000 × ⭐ 1');
  });
  it('altın soruda "× Altın 3", D/Y\'de "× D/Y 0,75"', () => {
    expect(breakdown({ difficulty: 'hard', golden: true, tf: false, bonus: 0 })).toBe('1.000 × Altın 3');
    expect(breakdown({ difficulty: 'hard', golden: false, tf: true, bonus: 100 })).toBe('1.000 × ⭐⭐⭐ 2 × D/Y 0,75 + Seri 100');
  });
});
