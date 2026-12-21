// Basit host girişi: tek şifre (HOST_PASSWORD) → HMAC imzalı httpOnly cookie.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { parseCookie } from 'cookie';
import { HOST_COOKIE } from './config.js';

export function hostToken(password: string): string {
  return createHmac('sha256', password).update('quizmas-host-v1').digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function isHostCookie(cookieHeader: string | undefined, password: string): boolean {
  if (!cookieHeader) return false;
  const value = parseCookie(cookieHeader)[HOST_COOKIE];
  return !!value && safeEqual(value, hostToken(password));
}

/** IP başına dakikada en fazla `limit` hatalı giriş denemesi. */
export class LoginLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private limit = 8,
    private windowMs = 60_000,
  ) {}
  blocked(ip: string, now = Date.now()): boolean {
    const list = (this.hits.get(ip) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(ip, list);
    return list.length >= this.limit;
  }
  fail(ip: string, now = Date.now()): void {
    const list = this.hits.get(ip) ?? [];
    list.push(now);
    this.hits.set(ip, list);
  }
}
