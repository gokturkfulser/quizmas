const plain = new Intl.NumberFormat('tr-TR');
const signed = new Intl.NumberFormat('tr-TR', { signDisplay: 'exceptZero' });

/** Tüm puanlar tek yerden, tr-TR biçiminde: 2.826 · +1.008 (delta için sign: true). */
export function formatScore(n: number, opts: { sign?: boolean } = {}): string {
  return (opts.sign ? signed : plain).format(Math.round(n));
}
