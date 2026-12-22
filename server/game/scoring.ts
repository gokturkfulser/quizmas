// Puanlama: saf fonksiyonlar, süreyi yalnızca sunucu ölçer.
import {
  DIFFICULTY_MULTIPLIER,
  GOLDEN_MULTIPLIER,
  READ_MAX_MS,
  READ_MIN_MS,
  READ_PER_CHAR_MS,
  READ_VISUAL_MS,
  TF_MULTIPLIER,
  type Difficulty,
  type QuestionType,
} from '../../shared/protocol.js';

export const MAX_POINTS = 1000;
/** Son anda verilen doğru cevap MAX_POINTS × (1 − SPEED_PENALTY) = 650 alır. */
export const SPEED_PENALTY = 0.35;
export const STREAK_STEP = 100;
export const STREAK_MAX_BONUS = 500;
export const STREAK_START = 3;

/** Okuma kilidi: clamp(1500 + 35 × karakter, 1500, 4000); bayrak, emoji ve fotoğraf sorularında sabit 2000 ms. Şarkı sözü metne eklenir. */
export function readMsFor(type: QuestionType, text: string, lyric = ''): number {
  if (type === 'flag' || type === 'emoji' || type === 'image') return READ_VISUAL_MS;
  const chars = [...text].length + [...lyric].length;
  return Math.min(READ_MAX_MS, Math.max(READ_MIN_MS, READ_MIN_MS + READ_PER_CHAR_MS * chars));
}

/**
 * Doğru cevap hız puanı: 1000 × (1 − 0,35 × geçen / toplam). Süre şıkların açıldığı andan ölçülür.
 * Anında doğru = 1000, süre sonunda doğru = 650. Yanlış/cevapsız = 0.
 */
export function speedPoints(correct: boolean, elapsedMs: number, durationMs: number): number {
  if (!correct) return 0;
  const ratio = Math.min(Math.max(elapsedMs / durationMs, 0), 1);
  return Math.round(MAX_POINTS * (1 - SPEED_PENALTY * ratio));
}

/** Çarpan: zorluk (×1 / ×1,5 / ×2) ya da altın soruda onun yerine sabit ×3; D/Y sorularında ardından ×0,75. */
export function multiplierFor(difficulty: Difficulty, golden: boolean, type: QuestionType = 'mcq'): number {
  const base = golden ? GOLDEN_MULTIPLIER : DIFFICULTY_MULTIPLIER[difficulty];
  return type === 'tf' ? base * TF_MULTIPLIER : base;
}

/**
 * Soru puanı: hız puanı × çarpan (yuvarlanır).
 * Örn. orta mcq anında doğru = 1500 · orta D/Y anında doğru = 1125 · altın soru süre sonunda doğru = 650 × 3 = 1950.
 */
export function questionPoints(
  correct: boolean,
  elapsedMs: number,
  durationMs: number,
  difficulty: Difficulty,
  golden: boolean,
  type: QuestionType = 'mcq',
): number {
  return Math.round(speedPoints(correct, elapsedMs, durationMs) * multiplierFor(difficulty, golden, type));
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
  /** Toplam cevap süresi (ms); cevapsız sorular tam süre sayılır. */
  timeMs: number;
}

/** Sıralama: puan (çok olan önde) → doğru cevap sayısı (çok olan) → toplam cevap süresi (az olan). */
export function compareStandings(a: Standing, b: Standing): number {
  return b.score - a.score || b.correct - a.correct || a.timeMs - b.timeMs;
}

/** Üç ölçütte de eşit olanlar aynı sırayı paylaşır (1, 2, 2, 4 …). Liste compareStandings ile sıralı olmalı. */
export function assignRanks<T extends Standing>(sorted: T[]): number[] {
  const ranks: number[] = [];
  sorted.forEach((p, i) => {
    ranks.push(i > 0 && compareStandings(sorted[i - 1]!, p) === 0 ? ranks[i - 1]! : i + 1);
  });
  return ranks;
}
