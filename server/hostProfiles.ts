import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseCookie } from 'cookie';
import { HOST_COOKIE, HOST_COOKIE_MAX_AGE_S } from './config.js';

export function hostKey(name: unknown): string {
  if (typeof name !== 'string' || name.length > 64) return '';
  return name.normalize('NFKD').toLocaleLowerCase('tr').replace(/\p{M}|\s/gu, '').replace(/ı/g, 'i');
}

export function validPin(pin: unknown): pin is string {
  if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) return false;
  const digits = [...pin].map(Number);
  return ![0, 1, 9].some((step) => digits.slice(1).every((n, i) => (n - digits[i]! + 10) % 10 === step));
}

interface Profile {
  key: string;
  name: string;
  salt: string;
  hash: string;
  history: [string, string][];
  /** Son oyunun finalinde seçilen kategoriler (sonraki oyunun tahtasına girmez). */
  lastFinal?: string[];
}
interface Session { key: string; expires: number }
interface Store { profiles: Profile[]; sessions: Record<string, Session> }
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const hashPin = (pin: string, salt: string) => scryptSync(pin, salt, 32);
const dummySalt = randomBytes(16).toString('hex');
const dummyHash = randomBytes(32);

/** Tek sunucu süreci; PIN sıfırlama aracı sunucu kapalıyken çalıştırılır. */
export class HostProfiles {
  private data: Store = { profiles: [], sessions: {} };
  constructor(private file?: string, private now: () => number = Date.now) {
    if (file) this.load();
  }

  /** Dosyayı oku; bozuksa yedekten (.bak) dön. Okunan mtime saklanır (başka süreç yazarsa yeniden okunur). */
  private load(): void {
    const file = this.file!;
    for (const f of [file, `${file}.bak`]) {
      try {
        this.data = JSON.parse(readFileSync(f, 'utf8')) as Store;
        this.mtime = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
        if (f !== file) console.warn('[quizmas] hosts.json bozuktu, yedekten yüklendi');
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT' && f === file) {
          // Dosya yoksa yedeğe bak; o da yoksa boş başla
          continue;
        }
        if (f === file) continue;
      }
    }
    if (statSync(file, { throwIfNoEntry: false })) throw new Error(`Host profilleri okunamadı: ${file} bozuk ve yedek yok`);
  }

  private mtime = 0;
  /** Başka bir süreç (ör. PIN sıfırlama aracı) dosyayı değiştirdiyse belleği tazele. */
  private sync(): void {
    if (!this.file) return;
    const m = statSync(this.file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (m && m !== this.mtime) {
      try {
        this.load();
      } catch (e) {
        // Okunamıyorsa bellekteki son iyi durumla devam et (oyun durmasın)
        console.warn('[quizmas] hosts.json yeniden okunamadı:', (e as Error).message);
        this.mtime = m;
      }
    }
  }

  private update(fn: (next: Store) => void): void {
    this.sync();
    const next = structuredClone(this.data);
    fn(next);
    if (this.file) {
      const tmp = `${this.file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
      mkdirSync(dirname(this.file), { recursive: true });
      try {
        const fd = openSync(tmp, 'wx', 0o600);
        try {
          writeSync(fd, JSON.stringify(next));
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
        if (statSync(this.file, { throwIfNoEntry: false })) copyFileSync(this.file, `${this.file}.bak`);
        renameSync(tmp, this.file);
        this.mtime = statSync(this.file).mtimeMs;
      } finally { rmSync(tmp, { force: true }); }
    }
    this.data = next;
  }

  profile(key: string) { this.sync(); return this.data.profiles.find((p) => p.key === key); }

  register(rawName: unknown, pin: unknown, repeat: unknown): 'valid' | 'name' | 'pin' | 'taken' {
    const key = hostKey(rawName);
    if (!key || !/^[\p{L}\p{N}_-]+$/u.test(key) || !/[\p{L}\p{N}]/u.test(key) || key.length > 32) return 'name';
    const name = (rawName as string).normalize('NFC').trim().replace(/\s+/g, ' ');
    if (this.profile(key)) return 'taken';
    if (!validPin(pin) || pin !== repeat) return 'pin';
    const salt = randomBytes(16).toString('hex');
    const hash = hashPin(pin, salt).toString('hex');
    this.update((next) => next.profiles.push({ key, name, salt, hash, history: [] }));
    return 'valid';
  }

  /** Yalnız host adıyla giriş: hesap yoksa rastgele PIN'le açılır. */
  quick(rawName: unknown): string | null {
    const key = hostKey(rawName);
    if (!key || !/^[\p{L}\p{N}_-]+$/u.test(key) || !/[\p{L}\p{N}]/u.test(key) || key.length > 32) return null;
    if (this.profile(key)) return key;
    const name = (rawName as string).normalize('NFC').trim().replace(/\s+/g, ' ');
    const salt = randomBytes(16).toString('hex');
    const hash = hashPin(randomBytes(12).toString('hex').replace(/\D/g, '').padEnd(6, '7').slice(0, 6), salt).toString('hex');
    this.update((next) => next.profiles.push({ key, name, salt, hash, history: [] }));
    return key;
  }

  verify(key: string, pin: unknown): boolean {
    if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) return false;
    const profile = this.profile(key);
    const matches = timingSafeEqual(hashPin(pin, profile?.salt ?? dummySalt), profile ? Buffer.from(profile.hash, 'hex') : dummyHash);
    return !!profile && matches;
  }

  resetPin(key: string, pin: unknown, keepCookie?: string): boolean {
    if (!this.profile(key) || !validPin(pin)) return false;
    const salt = randomBytes(16).toString('hex');
    const hash = hashPin(pin, salt).toString('hex');
    const keep = this.sessionId(keepCookie);
    this.update((next) => {
      Object.assign(next.profiles.find((p) => p.key === key)!, { salt, hash });
      for (const [id, s] of Object.entries(next.sessions)) if (s.key === key && id !== keep) delete next.sessions[id];
    });
    return true;
  }

  issue(key: string, oldCookie?: string): string {
    const token = randomBytes(32).toString('base64url');
    const old = this.sessionId(oldCookie);
    this.update((next) => {
      if (old) delete next.sessions[old];
      for (const [id, s] of Object.entries(next.sessions)) if (s.expires <= this.now()) delete next.sessions[id];
      next.sessions[digest(token)] = { key, expires: this.now() + HOST_COOKIE_MAX_AGE_S * 1000 };
    });
    return token;
  }

  private sessionId(cookie?: string): string | undefined {
    const token = cookie && parseCookie(cookie)[HOST_COOKIE];
    return token && /^[\w-]{43}$/.test(token) ? digest(token) : undefined;
  }

  authenticate(cookie?: string) {
    this.sync();
    const id = this.sessionId(cookie);
    const s = id ? this.data.sessions[id] : undefined;
    return s && s.expires > this.now() ? this.profile(s.key) : undefined;
  }

  revoke(cookie?: string): void {
    const id = this.sessionId(cookie);
    if (id && this.data.sessions[id]) this.update((next) => { delete next.sessions[id]; });
  }

  history(key: string): ReadonlyMap<string, string> { return new Map(this.profile(key)?.history); }

  record(keys: Iterable<string>, questionId: string, shownAt: string): void {
    const profiles = [...new Set(keys)].filter((key) => this.profile(key));
    if (!profiles.length) return;
    this.update((next) => {
      for (const profile of next.profiles.filter((p) => profiles.includes(p.key))) {
        const history = new Map(profile.history);
        if ((history.get(questionId) ?? '') < shownAt) history.set(questionId, shownAt);
        profile.history = [...history];
      }
    });
  }

  lastFinal(key: string): string[] { return [...(this.profile(key)?.lastFinal ?? [])]; }

  setLastFinal(key: string, ids: string[]): void {
    if (!this.profile(key)) return;
    this.update((next) => { next.profiles.find((p) => p.key === key)!.lastFinal = [...ids]; });
  }

  clearHistory(key: string): void {
    this.update((next) => { next.profiles.find((p) => p.key === key)!.history = []; });
  }
}
