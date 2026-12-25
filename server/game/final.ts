// Final turu ve sayı tahmini için saf fonksiyonlar (room.ts, testler ve simülasyon ortak kullanır).
import { FINAL_ATTEMPTS, type Difficulty, type HintCell, type NumberKind } from '../../shared/protocol.js';
import { POINTS, finalValue } from '../../shared/points.js';
const NUMBER_EXACT_TOLERANCE = POINTS.number.closeTolerance;
import { shuffle, type Rng } from './questionBank.js';

// ------------------------------------------------------------------ cevap normalizasyonu

/** Türkçe/İngilizce karakter farkı yok sayılır: ı/i, ş/s, ğ/g, ü/u, ö/o, ç/c (ve diğer aksanlar). */
const FOLD: Record<string, string> = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c' };

/**
 * Final cevabı karşılaştırma biçimi: büyük/küçük harf, TR/EN karakter farkı, baştaki/sondaki boşluk ve
 * noktalama yok sayılır; ara boşluklar teke indirilir. Bunun dışında tolerans yoktur (yazım hatası = yanlış).
 */
export function normalizeAnswer(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[ıİşŞğĞüÜöÖçÇ]/g, (c) => FOLD[c]!)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isFinalCorrect(typed: string, answer: string, aliases: readonly string[] = []): boolean {
  const t = normalizeAnswer(typed);
  if (!t) return false;
  return [answer, ...aliases].some((a) => normalizeAnswer(a) === t);
}

// ------------------------------------------------------------------ deneme sırası ve puan

/** Deneme sahibi: 1) seçen 2) rakip 3) seçen 4) rakip. */
export function attempterFor(attempt: number, picker: string, opponent: string): string {
  return attempt % 2 === 0 ? picker : opponent;
}

/** Kategori seçen: lider (finalists[0]) başlar, sonra sırayla. */
export function pickerFor(turn: number, finalists: readonly [string, string]): string {
  return finalists[turn % 2]!;
}

/** Deneme değeri (shared/points.ts): 1000 / 900 / 800 / 700. */
export function finalPoints(attempt: number): number {
  return finalValue(attempt);
}

// ------------------------------------------------------------------ harf ipuçları

const isLetter = (c: string) => /[\p{L}\p{N}]/u.test(c);

/**
 * Harf açma sırası: harf/rakam konumları rastgele, ama cevabın ilk harfi en son açılır.
 * (Boşluk ve noktalama kutu değildir, baştan görünür.)
 */
export function revealOrder(answer: string, rng: Rng = Math.random): number[] {
  const chars = [...answer];
  const letters = chars.map((c, i) => (isLetter(c) ? i : -1)).filter((i) => i >= 0);
  if (!letters.length) return [];
  const [first, ...rest] = letters;
  return [...shuffle(rest, rng), first!];
}

/** Açılacak harf sayısı: 1. ve 2. denemede 0, 3.'de 1, 4.'de 2. */
export const revealedCount = (attempt: number) => Math.max(0, attempt - 1);
/** Harf uzunluğu (kutular) 2. denemeden itibaren görünür. */
export const showsLength = (attempt: number) => attempt >= 1;

/** İpucu hücreleri; 1. denemede hiç gönderilmez (uzunluk bile sızmasın). */
export function hintCells(answer: string, order: readonly number[], attempt: number, all = false): HintCell[] | undefined {
  if (!all && !showsLength(attempt)) return undefined;
  const open = new Set(all ? order : order.slice(0, revealedCount(attempt)));
  return [...answer].map((c, i) => (isLetter(c) ? { ch: open.has(i) ? c : null, box: true } : { ch: c, box: false }));
}

export const FINAL_MAX_TYPED = 80;
export { FINAL_ATTEMPTS };

// ------------------------------------------------------------------ sayı tahmini

export interface Guess {
  id: string;
  value: number;
}

export interface NumberResult {
  /** Kazananlar (tam isabetler ya da en yakın(lar)). */
  winners: string[];
  exact: boolean;
  /** Kazanan başına puan (eşitlikte her kazanan tam puan). */
  points: number;
  /** Kazananın farkı 0 (tam isabet). exact=true ve bullseye=false → kıl payı. */
  bullseye?: boolean;
  /** Kazananın doğru cevaba farkı (yoksa null). */
  winnerDiff: number | null;
}

/** En yakın tahminin puanı (zorluk çarpanı yok). */
export const numberBasePoints = (_difficulty?: Difficulty) => POINTS.number.nearest;

export function isExactGuess(value: number, answer: number, kind: NumberKind, tolerance = NUMBER_EXACT_TOLERANCE): boolean {
  if (kind === 'year') return Math.round(value) === Math.round(answer);
  return Math.abs(value - answer) <= Math.abs(answer) * tolerance;
}

/**
 * En yakın tahmin(ler) kazanır; eşit uzaklıktaki her kazanan tam puan alır. Cevap vermeyen yarışa katılmaz.
 * Puan kazananın farkına göre: 0 → tam isabet 1000; %1 içinde → kıl payı 750 (yılda yok); diğer → 500.
 * exact = kazanan %1 içinde (tam isabet ya da kıl payı).
 */
export function scoreNumber(guesses: readonly Guess[], answer: number, kind: NumberKind, _difficulty?: Difficulty, tolerance = NUMBER_EXACT_TOLERANCE): NumberResult {
  if (!guesses.length) return { winners: [], exact: false, points: 0, winnerDiff: null };
  const best = Math.min(...guesses.map((g) => Math.abs(g.value - answer)));
  const winners = guesses.filter((g) => Math.abs(g.value - answer) === best).map((g) => g.id);
  const bullseye = kind === 'year' ? Math.round(best) === 0 : best === 0;
  const close = !bullseye && kind !== 'year' && best <= Math.abs(answer) * tolerance;
  const points = bullseye ? POINTS.number.exact : close ? POINTS.number.close : POINTS.number.nearest;
  return { winners, exact: bullseye || close, bullseye, points, winnerDiff: best };
}

/** Tuş takımından gelen tahmin: tam sayı, 0 ≤ x ≤ 10^12. */
export const NUMBER_MAX = 1e12;
export function isValidGuess(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= NUMBER_MAX;
}
