import { timingSafeEqual } from 'node:crypto';

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Kayan pencereli deneme sınırı: IP başına `windowMs` içinde en fazla `limit` giriş denemesi
 * (başarılı ya da başarısız). Aşınca istek reddedilir; `retryAfterMs` ne zaman tekrar denenebileceğini verir.
 */
export class LoginLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limit: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Denemeyi kaydeder; izin verilmiyorsa kaydetmez ve kalan bekleme süresini döndürür. */
  attempt(ip: string): { allowed: true } | { allowed: false; retryAfterMs: number } {
    const t = this.now();
    const list = (this.hits.get(ip) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(ip, list);
      return { allowed: false, retryAfterMs: list[0]! + this.windowMs - t };
    }
    list.push(t);
    this.hits.set(ip, list);
    if (this.hits.size > 10_000) this.prune(t);
    return { allowed: true };
  }

  private prune(t: number) {
    for (const [ip, list] of this.hits) if (!list.some((x) => t - x < this.windowMs)) this.hits.delete(ip);
  }
}
