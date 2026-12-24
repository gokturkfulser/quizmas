// Puanlama: saf fonksiyonlar, süreyi yalnızca sunucu ölçer.
import {
  DIFFICULTY_MULTIPLIER,
  GOLDEN_MULTIPLIER,
  TF_MULTIPLIER,
  type Difficulty,
  type QuestionType,
} from '../../shared/protocol.js';

export const MAX_POINTS = 1000;
export const STREAK_STEP = 100;
export const STREAK_MAX_BONUS = 500;
export const STREAK_START = 3;

/** Çarpan: zorluk (×1 / ×1,5 / ×2) ya da altın soruda onun yerine sabit ×3; D/Y sorularında ardından ×0,75. */
export function multiplierFor(difficulty: Difficulty, golden: boolean, type: QuestionType = 'mcq'): number {
  const base = golden ? GOLDEN_MULTIPLIER : DIFFICULTY_MULTIPLIER[difficulty];
  return type === 'tf' ? base * TF_MULTIPLIER : base;
}

export function questionPoints(
  correct: boolean,
  difficulty: Difficulty,
  golden: boolean,
  type: QuestionType = 'mcq',
): number {
  return correct ? Math.round(MAX_POINTS * multiplierFor(difficulty, golden, type)) : 0;
}

/** Seri bonusu (çarpansız): 3'lü seride +100, 4'lüde +200 … en fazla +500. */
export function streakBonus(streak: number): number {
  if (streak < STREAK_START) return 0;
  return Math.min((streak - STREAK_START + 1) * STREAK_STEP, STREAK_MAX_BONUS);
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
