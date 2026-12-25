// Sayı açılışının zaman çizelgesi (saf fonksiyonlar; TV ve telefon aynı hesabı kullanır, testlenir).
// Sayaç hızı sayı değerine göre değil kart sırasına göredir: uçuk tahmin animasyonu uzatmaz.
import { NUMBER_TIMELINE, type NumberKind } from '../../shared/protocol';

export interface TLGuess {
  id: string;
  value: number;
  diff: number;
  winner: boolean;
}

export interface Timeline {
  start: number;
  answer: number;
  /** Sayacın durakları: start, geçilen tahminler (küçükten büyüğe, tekil), answer. */
  stops: number[];
  /** Her durağa varış anı (ms, sayaç adımının başından). */
  at: number[];
  /** Kartın "AZ DEDİ" tarafına geçtiği an (geçilmeyen: null). */
  passAt: Map<string, number | null>;
  /** Kartın ışığının söndüğü an (kazananlar: null). */
  outAt: Map<string, number | null>;
  answerAt: number;
  winnerAt: number;
  end: number;
}

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/** Yıl: sıfırdan değil yakın bir yıldan; miktar: sıfırdan (negatif yok). */
export function startValue(values: number[], answer: number, kind: NumberKind): number {
  const lo = Math.min(answer, ...values);
  if (kind === 'year') return Math.max(0, Math.floor((lo - 15) / 10) * 10);
  return Math.min(0, lo);
}

export function buildTimeline(guesses: TLGuess[], answer: number, kind: NumberKind): Timeline {
  const { countMs, holdMs, eliminateMs, pauseMs, winnerMs } = NUMBER_TIMELINE;
  const start = startValue(guesses.map((g) => g.value), answer, kind);
  const below = [...new Set(guesses.filter((g) => g.value < answer && g.value > start).map((g) => g.value))].sort((a, b) => a - b);
  const stops = [start, ...below, answer];
  // eşit pay; son durak (cevap) biraz daha uzun: nerede duracağı belli olmasın
  const weights = stops.slice(1).map((_, i) => (i === stops.length - 2 ? 1.5 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const at = [0];
  for (const w of weights) at.push(at[at.length - 1]! + (w / total) * countMs);
  const passAt = new Map<string, number | null>();
  for (const g of guesses) {
    if (g.value >= answer) passAt.set(g.id, null);
    else if (g.value <= start) passAt.set(g.id, 0);
    else passAt.set(g.id, at[stops.indexOf(g.value)]!);
  }
  const answerAt = countMs;
  // eleme: en uzaktan başlar; son üçte duraklama
  const losers = guesses.filter((g) => !g.winner).sort((a, b) => b.diff - a.diff || b.value - a.value);
  const outAt = new Map<string, number | null>(guesses.map((g) => [g.id, null]));
  const t0 = answerAt + holdMs;
  const early = Math.max(0, losers.length - 2);
  losers.forEach((g, i) => {
    if (i < early) outAt.set(g.id, t0 + (early > 1 ? (i / (early - 1)) * (eliminateMs - 500) : 0));
    else outAt.set(g.id, t0 + eliminateMs + pauseMs - 500 + (i - early) * 450);
  });
  const winnerAt = t0 + eliminateMs + pauseMs + (losers.length ? 400 : 0);
  return { start, answer, stops, at, passAt, outAt, answerAt, winnerAt, end: winnerAt + winnerMs };
}

/** t anındaki sayaç değeri (durak aralarında yavaşlar). */
export function counterAt(tl: Timeline, t: number): number {
  if (t <= 0) return tl.start;
  if (t >= tl.answerAt) return tl.answer;
  let k = 0;
  while (k < tl.at.length - 2 && t >= tl.at[k + 1]!) k++;
  const a = tl.at[k]!, b = tl.at[k + 1]!;
  const x = b > a ? (t - a) / (b - a) : 1;
  return tl.stops[k]! + (tl.stops[k + 1]! - tl.stops[k]!) * ease(x);
}

/** Ondalık hane: cevap ve tahminlerdeki en fazla hane (en fazla 2). */
export function decimalsOf(values: number[]): number {
  let d = 0;
  for (const v of values) {
    const s = String(v);
    const i = s.indexOf('.');
    if (i >= 0) d = Math.max(d, Math.min(2, s.length - i - 1));
  }
  return d;
}

/** Sayaç biçimi: yılda binlik ayırıcı yok; çok büyük sayılarda okunur kısaltma. */
export function formatCounter(v: number, kind: NumberKind, decimals: number): string {
  if (kind === 'year') return String(Math.round(v));
  if (Math.abs(v) >= 1e12) return `${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(v / 1e12)} trilyon`;
  return new Intl.NumberFormat('tr-TR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(decimals ? v : Math.round(v));
}

/** Kısa biçim (kart ve fark): milyondan büyükler "1,7 milyon"; farkta 10 binden büyükler "46,1 bin". */
export function shortNumber(v: number, decimals: number, thousands = false): string {
  const a = Math.abs(v);
  const f = (x: number, unit: string) => `${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(x)} ${unit}`;
  if (a >= 1e12) return f(v / 1e12, 'trilyon');
  if (a >= 1e9) return f(v / 1e9, 'milyar');
  if (a >= 1e6) return f(v / 1e6, 'milyon');
  if (thousands && a >= 1e4) return f(v / 1e3, 'bin');
  return formatCounter(v, 'quantity', decimals);
}

/** Kart üstündeki tahmin: yıl ayırıcısız; çok büyük miktar kısaltılır. */
export function formatCard(v: number, kind: NumberKind, decimals: number): string {
  return kind === 'year' ? String(Math.round(v)) : shortNumber(v, decimals);
}

/** "18 az" / "112 çok" / "tam!" */
export function diffLabel(value: number, answer: number, kind: NumberKind, decimals: number): string {
  if (value === answer) return 'tam!';
  return `${shortNumber(Math.abs(value - answer), decimals, true)} ${value < answer ? 'az' : 'çok'}`;
}
