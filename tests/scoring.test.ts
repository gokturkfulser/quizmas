import { describe, expect, it } from 'vitest';
import { assignRanks, speedPoints, streakBonus } from '../server/game/scoring.js';

describe('speedPoints', () => {
  it('anında doğru = 1000, süre sonunda doğru = 500', () => {
    expect(speedPoints(true, 0, 20000)).toBe(1000);
    expect(speedPoints(true, 20000, 20000)).toBe(500);
    expect(speedPoints(true, 10000, 20000)).toBe(750);
  });
  it('yanlış veya cevapsız = 0', () => {
    expect(speedPoints(false, 0, 20000)).toBe(0);
  });
  it('süre toplam süreyi aşsa bile 500 altına düşmez, negatif süre 1000 üstüne çıkmaz', () => {
    expect(speedPoints(true, 25000, 20000)).toBe(500);
    expect(speedPoints(true, -50, 20000)).toBe(1000);
  });
});

describe('streakBonus', () => {
  it('3lüde +100, 4lüde +200, en fazla +500', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12].map(streakBonus)).toEqual([0, 0, 100, 200, 300, 400, 500, 500, 500]);
  });
});

describe('assignRanks', () => {
  it('eşit puanlar aynı sırayı paylaşır', () => {
    expect(assignRanks([{ score: 900 }, { score: 700 }, { score: 700 }, { score: 100 }])).toEqual([1, 2, 2, 4]);
  });
});
