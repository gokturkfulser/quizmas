// Puanlama: saf fonksiyonlar, süreyi yalnızca sunucu ölçer.
import { DIFFICULTY_MULTIPLIER, GOLDEN_MULTIPLIER, type Difficulty } from '../../shared/protocol.js';

export const MAX_POINTS = 1000;
export const STREAK_STEP = 100;
export const STREAK_MAX_BONUS = 500;
export const STREAK_START = 3;

/**
 * Doğru cevap puanı: 1000 × (1 − (geçen / toplam) / 2).
 * Anında doğru = 1000, süre sonunda doğru = 500. Yanlış/cevapsız = 0.
 */
export function speedPoints(correct: boolean, elapsedMs: number, durationMs: number): number {
  if (!correct) return 0;
  const ratio = Math.min(Math.max(elapsedMs / durationMs, 0), 1);
  return Math.round(MAX_POINTS * (1 - ratio / 2));
}

/** Çarpan: zorluk (×1 / ×1,5 / ×2); altın soruda zorluk çarpanı yerine sabit ×3. */
export function multiplierFor(difficulty: Difficulty, golden: boolean): number {
  return golden ? GOLDEN_MULTIPLIER : DIFFICULTY_MULTIPLIER[difficulty];
}

/**
 * Soru puanı: hız formülü aynı kalır, çarpan sonra uygulanır.
 * Örn. orta soruda anında doğru = 1500, altın soruda (orta ya da zor) süre sonunda doğru = 500 × 3 = 1500.
 */
export function questionPoints(correct: boolean, elapsedMs: number, durationMs: number, difficulty: Difficulty, golden: boolean): number {
  return Math.round(speedPoints(correct, elapsedMs, durationMs) * multiplierFor(difficulty, golden));
}

/** Seri bonusu: 3'lü seride +100, 4'lüde +200 … en fazla +500. */
export function streakBonus(streak: number): number {
  if (streak < STREAK_START) return 0;
  return Math.min((streak - STREAK_START + 1) * STREAK_STEP, STREAK_MAX_BONUS);
}

/** Eşit puanlılar aynı sırayı paylaşır (1, 2, 2, 4 …). Liste puana göre azalan sıralı olmalı. */
export function assignRanks<T extends { score: number }>(sorted: T[]): number[] {
  const ranks: number[] = [];
  sorted.forEach((p, i) => {
    ranks.push(i > 0 && sorted[i - 1]!.score === p.score ? ranks[i - 1]! : i + 1);
  });
  return ranks;
}
