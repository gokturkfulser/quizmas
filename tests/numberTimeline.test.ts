// Sayı açılışı zaman çizelgesi: 15 yakın tahmin, tek uçuk tahmin, herkes az, herkes çok, tam isabet, eşitlik, tek oyuncu, hiç tahmin yok.
import { describe, expect, it } from 'vitest';
import { NUMBER_ANIM_MS, NUMBER_TIMELINE } from '../shared/protocol.js';
import { buildTimeline, counterAt, decimalsOf, diffLabel, formatCounter, startValue, type TLGuess } from '../client/lib/numberTimeline.js';

const mk = (answer: number, values: number[]): TLGuess[] => {
  const diffs = values.map((v) => Math.abs(v - answer));
  const best = Math.min(...diffs);
  return values.map((v, i) => ({ id: `p${i}`, value: v, diff: diffs[i]!, winner: diffs[i] === best }));
};

function check(answer: number, values: number[], kind: 'year' | 'quantity' = 'quantity') {
  const g = mk(answer, values);
  const tl = buildTimeline(g, answer, kind);
  // c–e toplam ≤ 12 sn ve sunucunun "animasyon sürüyor" eşiğiyle aynı
  expect(tl.end).toBeLessThanOrEqual(12_000);
  expect(tl.end).toBeLessThanOrEqual(NUMBER_ANIM_MS + 400);
  // sayaç tekdüze artar, cevapta durur
  let prev = -Infinity;
  for (let t = 0; t <= tl.answerAt + 200; t += 25) {
    const v = counterAt(tl, t);
    expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
    prev = v;
  }
  expect(counterAt(tl, tl.answerAt)).toBe(answer);
  // geçilen kartlar (cevaptan küçük) sayaç durmadan önce geçer; diğerleri geçmez
  for (const x of g) {
    const p = tl.passAt.get(x.id);
    if (x.value < answer) {
      expect(p).not.toBeNull();
      expect(p!).toBeLessThanOrEqual(NUMBER_TIMELINE.countMs);
      expect(counterAt(tl, p!)).toBeGreaterThanOrEqual(Math.min(x.value, answer) - 1e-6);
    } else expect(p).toBeNull();
    // kazananlar sönmez, diğerleri kazanandan önce söner
    const out = tl.outAt.get(x.id);
    if (x.winner) expect(out).toBeNull();
    else expect(out!).toBeLessThan(tl.winnerAt);
  }
  return tl;
}

describe('sayı açılışı zaman çizelgesi', () => {
  it('15 yakın tahmin', () => check(1000, Array.from({ length: 15 }, (_, i) => 960 + i * 6)));
  it('tek uçuk tahmin animasyonu uzatmaz (hız kart sırasına göre)', () => {
    const near = check(500, [480, 490, 510, 520]);
    const wild = check(500, [480, 490, 510, 520, 999_999_999]);
    expect(wild.end).toBe(near.end);
    const wildLow = check(500_000, [1, 499_000, 501_000]);
    // uçuk küçük tahmin ilk durak; geri kalan süre eşit paylaşılır
    expect(wildLow.at.length).toBe(4);
  });
  it('herkes az', () => check(100, [10, 20, 30, 40]));
  it('herkes çok: sayaç tek seferde cevaba gider', () => {
    const tl = check(100, [200, 300, 400]);
    expect(tl.stops).toEqual([0, 100]);
  });
  it('tam isabet', () => check(1923, [1923, 1900, 1950], 'year'));
  it('eşitlik: iki kazanan', () => {
    const tl = check(50, [40, 60, 10]);
    expect([...tl.outAt.values()].filter((v) => v === null)).toHaveLength(2);
  });
  it('tek oyuncu', () => check(7, [3]));
  it('hiç tahmin yok', () => {
    const tl = buildTimeline([], 42, 'quantity');
    expect(counterAt(tl, tl.answerAt)).toBe(42);
    expect(tl.end).toBeLessThanOrEqual(12_000);
  });
  it('yıl sorusu sıfırdan değil yakın yıldan başlar, binlik ayırıcı yok', () => {
    expect(startValue([1890, 1930], 1923, 'year')).toBe(1870);
    expect(formatCounter(1923, 'year', 0)).toBe('1923');
    expect(formatCounter(48151, 'quantity', 0)).toBe('48.151');
  });
  it('ondalık ve çok büyük sayılar düzgün', () => {
    expect(decimalsOf([3.14, 2])).toBe(2);
    expect(formatCounter(3.14159, 'quantity', 2)).toBe('3,14');
    expect(formatCounter(8_000_000_000, 'quantity', 0)).toBe('8.000.000.000');
    expect(formatCounter(2.5e13, 'quantity', 0)).toBe('25 trilyon');
    expect(diffLabel(82, 100, 'quantity', 0)).toBe('18 az');
    expect(diffLabel(212, 100, 'quantity', 0)).toBe('112 çok');
    expect(diffLabel(1930, 1923, 'year', 0)).toBe('7 çok');
  });
});

describe('büyük sayılarda kart ve fark kısaltması', () => {
  it('kart ve fark taşmaz', async () => {
    const { formatCard } = await import('../client/lib/numberTimeline.js');
    expect(formatCard(8_100_000_000, 'quantity', 0)).toBe('8,1 milyar');
    expect(formatCard(1_730_700, 'year', 0)).toBe('1730700');
    expect(diffLabel(225_000, 225, 'quantity', 0)).toBe('224,8 bin çok');
    expect(diffLabel(1_730_700, 1923, 'year', 0)).toBe('1,7 milyon çok');
  });
});
