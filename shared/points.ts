// Tüm puanlar tek yerde. Sunucu (puanlama), istemci (ekrandaki "450 puan" yazıları) ve testler buradan okur.
// Hız puanı yok: doğru cevap süreden bağımsız aynı puanı alır.
import type { Difficulty, QuestionType } from './protocol.js';

export const POINTS = {
  /** Şıklı soru (klasik/eğlenceli; fotoğraf, bayrak, emoji, şarkı sözü dahil). */
  mcq: { easy: 300, medium: 450, hard: 600 } as Record<Difficulty, number>,
  /** Doğru-yanlış. */
  tf: { easy: 200, medium: 300, hard: 400 } as Record<Difficulty, number>,
  /** Altın soru: zorluk ve soru tipinden bağımsız. */
  golden: 900,
  /** Seri bonusu: 3. art arda doğrudan itibaren +50, +100, sonra hep +150. */
  streak: { start: 3, steps: [50, 100, 150] as readonly number[] },
  /** Sayı tahmini (zorluk çarpanı yok; eşit uzaklıktaki her kazanan tam puan alır; yılda kıl payı yok). */
  number: { nearest: 500, close: 750, exact: 1000, closeTolerance: 0.01 },
  /** Kim Yazdı?: doğru tahmin; kimse bilemezse cevabın sahibine gizem bonusu. */
  whose: { correct: 300, mystery: 300 },
  /** Çoğunluk Kazanır: en kalabalık grup; zirvede eşitlikte o gruplar. */
  majority: { top: 300, tie: 150 },
  /** Final: denemeye göre (1. → 4.). */
  final: [1000, 900, 800, 700] as readonly number[],
} as const;

/** Doğru cevabın puanı (bonus hariç). */
export function questionValue(difficulty: Difficulty, golden: boolean, type: QuestionType = 'mcq'): number {
  if (golden) return POINTS.golden;
  return type === 'tf' ? POINTS.tf[difficulty] : POINTS.mcq[difficulty];
}

/** Seri bonusu: seri < 3 → 0; 3 → 50; 4 → 100; 5+ → 150. */
export function streakValue(streak: number): number {
  const { start, steps } = POINTS.streak;
  if (streak < start) return 0;
  return steps[Math.min(streak - start, steps.length - 1)]!;
}

/** Final denemesi (0 tabanlı) puanı. */
export const finalValue = (attempt: number): number => POINTS.final[attempt] ?? 0;

/** Ekran yazısı: 1450 → "1.450". */
export const pts = (n: number): string => Math.round(n).toLocaleString('tr-TR');

/** Soru üstündeki puan etiketi (gerçek puanla aynı): sayı "500-1.000", Kim Yazdı? "300", Çoğunluk "150-300", diğerleri zorluk/tipe göre. */
export function pointsLabel(q: { difficulty: Difficulty; golden?: boolean; type: QuestionType; social?: { kind: 'whose' | 'majority' } }): string {
  if (q.golden) return pts(POINTS.golden);
  if (q.type === 'number') return `${pts(POINTS.number.nearest)}-${pts(POINTS.number.exact)}`;
  if (q.social?.kind === 'whose') return pts(POINTS.whose.correct);
  if (q.social?.kind === 'majority') return `${pts(POINTS.majority.tie)}-${pts(POINTS.majority.top)}`;
  return pts(questionValue(q.difficulty, false, q.type));
}
