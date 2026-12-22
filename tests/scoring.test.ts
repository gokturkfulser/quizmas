import { describe, expect, it } from 'vitest';
import { breakdown } from '../shared/breakdown.js';
import { assignRanks, compareStandings, multiplierFor, questionPoints, readMsFor, speedPoints, streakBonus } from '../server/game/scoring.js';

describe('speedPoints: 1000 × (1 − 0,35 × geçen/toplam)', () => {
  it('anında doğru = 1000, süre sonunda doğru = 650', () => {
    expect(speedPoints(true, 0, 20000)).toBe(1000);
    expect(speedPoints(true, 20000, 20000)).toBe(650);
    expect(speedPoints(true, 10000, 20000)).toBe(825);
  });
  it('yanlış veya cevapsız = 0', () => {
    expect(speedPoints(false, 0, 20000)).toBe(0);
  });
  it('süre toplam süreyi aşsa bile 650 altına düşmez, negatif süre 1000 üstüne çıkmaz', () => {
    expect(speedPoints(true, 25000, 20000)).toBe(650);
    expect(speedPoints(true, -50, 20000)).toBe(1000);
  });
});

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
    expect(questionPoints(true, 0, 20000, 'medium', false, 'tf')).toBe(1125);
    expect(questionPoints(true, 20000, 20000, 'easy', false, 'tf')).toBe(488); // 650 × 0,75 = 487,5
    expect(multiplierFor('hard', false, 'flag')).toBe(2);
    expect(multiplierFor('hard', false, 'emoji')).toBe(2);
  });
  it('altın soru son anda = 650 × 3', () => {
    expect(questionPoints(true, 20000, 20000, 'medium', true)).toBe(1950);
  });
});

describe('streakBonus (çarpansız)', () => {
  it('3lüde +100, 4lüde +200, en fazla +500', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 12].map(streakBonus)).toEqual([0, 0, 100, 200, 300, 400, 500, 500, 500]);
  });
});

describe('readMsFor: clamp(1500 + 35 × karakter, 1500, 4000)', () => {
  it('metin uzunluğuna göre, sınırlar içinde', () => {
    expect(readMsFor('mcq', '')).toBe(1500);
    expect(readMsFor('mcq', 'x'.repeat(20))).toBe(2200);
    expect(readMsFor('tf', 'x'.repeat(50))).toBe(3250);
    expect(readMsFor('mcq', 'x'.repeat(72))).toBe(4000); // 1500 + 2520 → 4000
    expect(readMsFor('mcq', 'x'.repeat(200))).toBe(4000);
  });
  it('Türkçe karakterler tek sayılır', () => {
    expect(readMsFor('mcq', 'ğüşıöç')).toBe(1500 + 35 * 6);
  });
  it('bayrak ve emoji sabit 2000 ms', () => {
    expect(readMsFor('flag', 'Bu bayrak hangi ülkenin? Çok uzun bir metin olsa bile sabit kalır.')).toBe(2000);
    expect(readMsFor('emoji', 'Bu emojiler hangi filmi anlatıyor?')).toBe(2000);
  });
});

describe('sıralama ve beraberlik', () => {
  it('önce puan, sonra doğru sayısı, sonra toplam süre (az olan önde)', () => {
    const a = { score: 3000, correct: 3, timeMs: 30000 };
    const b = { score: 3000, correct: 4, timeMs: 50000 };
    const c = { score: 3000, correct: 4, timeMs: 40000 };
    const d = { score: 3100, correct: 2, timeMs: 90000 };
    const sorted = [a, b, c, d].sort(compareStandings);
    expect(sorted).toEqual([d, c, b, a]);
    expect(assignRanks(sorted)).toEqual([1, 2, 3, 4]);
  });
  it('üç ölçütte de eşit olanlar sırayı paylaşır', () => {
    const s = (score: number, correct = 1, timeMs = 1000) => ({ score, correct, timeMs });
    expect(assignRanks([s(900), s(700), s(700), s(100)])).toEqual([1, 2, 2, 4]);
    expect(assignRanks([s(700, 2, 5000), s(700, 2, 6000)])).toEqual([1, 2]);
  });
});

describe('reveal puan dökümü', () => {
  it('zorluk yıldızı + çarpan + seri', () => {
    expect(breakdown({ speed: 912, difficulty: 'medium', golden: false, tf: false, bonus: 200 })).toBe('Hız 912 × ⭐⭐ 1,5 + Seri 200');
    expect(breakdown({ speed: 1000, difficulty: 'easy', golden: false, tf: false, bonus: 0 })).toBe('Hız 1.000 × ⭐ 1');
  });
  it('altın soruda "× Altın 3", D/Y\'de "× D/Y 0,75"', () => {
    expect(breakdown({ speed: 870, difficulty: 'hard', golden: true, tf: false, bonus: 0 })).toBe('Hız 870 × Altın 3');
    expect(breakdown({ speed: 940, difficulty: 'hard', golden: false, tf: true, bonus: 100 })).toBe('Hız 940 × ⭐⭐⭐ 2 × D/Y 0,75 + Seri 100');
  });
});
