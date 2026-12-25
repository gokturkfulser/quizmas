// Puanlama: saf fonksiyonlar, süreyi yalnızca sunucu ölçer.
import type { Difficulty, QuestionType } from '../../shared/protocol.js';
import { POINTS, questionValue, streakValue } from '../../shared/points.js';

export const STREAK_START = POINTS.streak.start;

/** Eski "çarpan" alanı için: puan / 1000 (yalnız geriye uyum; ekranda gösterilmez). */
export function multiplierFor(difficulty: Difficulty, golden: boolean, type: QuestionType = 'mcq'): number {
  return questionValue(difficulty, golden, type) / 1000;
}

/** Doğru cevap puanı (shared/points.ts): şıklı 300/450/600, D/Y 200/300/400, altın 900. Hız etkilemez. */
export function questionPoints(correct: boolean, difficulty: Difficulty, golden: boolean, type: QuestionType = 'mcq'): number {
  return correct ? questionValue(difficulty, golden, type) : 0;
}

/** Seri bonusu: 3. art arda doğrudan itibaren +50, +100, sonra hep +150. */
export function streakBonus(streak: number): number {
  return streakValue(streak);
}

export interface Standing {
  score: number;
  /** Doğru cevap sayısı. */
  correct: number;
  /** Zor sorularda doğru cevap sayısı. */
  hardCorrect: number;
}

/** Sıralama: puan (çok olan önde) → doğru cevap sayısı (çok olan) → zor doğru sayısı (çok olan). */
export function compareStandings(a: Standing, b: Standing): number {
  return b.score - a.score || b.correct - a.correct || b.hardCorrect - a.hardCorrect;
}

/** Üç ölçütte de eşit olanlar aynı sırayı paylaşır (1, 2, 2, 4 …). Liste compareStandings ile sıralı olmalı. */
export function assignRanks<T extends Standing>(sorted: T[]): number[] {
  const ranks: number[] = [];
  sorted.forEach((p, i) => {
    ranks.push(i > 0 && compareStandings(sorted[i - 1]!, p) === 0 ? ranks[i - 1]! : i + 1);
  });
  return ranks;
}
