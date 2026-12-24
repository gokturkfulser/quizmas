import { timingSafeEqual } from 'node:crypto';

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Başarısız PIN denemeleri için katlanan kilit: her `step` hatada bir kilit (15 dk, 1 sa, 4 sa, 24 sa…).
 * Yalnızca başarısızlık sayılır; doğru giriş sayacı sıfırlar.
 */
export class FailureLock {
  private s = new Map<string, { fails: number; until: number }>();
  constructor(
    private step = 5,
    private baseMs = 15 * 60_000,
    private now: () => number = Date.now,
  ) {}
  locked(key: string): number {
    const e = this.s.get(key);
    const left = e ? e.until - this.now() : 0;
    return left > 0 ? left : 0;
  }
  fail(key: string): void {
    const e = this.s.get(key) ?? { fails: 0, until: 0 };
    e.fails++;
    if (e.fails % this.step === 0) e.until = this.now() + Math.min(this.baseMs * 4 ** (e.fails / this.step - 1), 24 * 3600_000);
    this.s.set(key, e);
    if (this.s.size > 10_000) for (const [k, v] of this.s) if (v.until < this.now() && v.fails < this.step) this.s.delete(k);
  }
  success(key: string): void {
    this.s.delete(key);
  }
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
