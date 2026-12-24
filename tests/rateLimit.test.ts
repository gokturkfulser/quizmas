import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type QuizServer } from '../server/app.js';
import { HostProfiles } from '../server/hostProfiles.js';
import { LoginLimiter } from '../server/auth.js';
import { LOGIN_RATE_LIMIT, findRoot } from '../server/config.js';
import { makeBank } from './helpers.js';

describe('LoginLimiter', () => {
  it('pencere içinde limit kadar denemeye izin verir, sonra bekleme süresini döndürür', () => {
    let t = 0;
    const l = new LoginLimiter(5, 60_000, () => t);
    for (let i = 0; i < 5; i++) {
      expect(l.attempt('1.1.1.1').allowed).toBe(true);
      t += 1000;
    }
    const r = l.attempt('1.1.1.1');
    expect(r).toEqual({ allowed: false, retryAfterMs: 55_000 });
    expect(l.attempt('2.2.2.2').allowed).toBe(true); // başka IP etkilenmez
    t = 60_000; // ilk deneme pencereden çıktı
    expect(l.attempt('1.1.1.1').allowed).toBe(true);
    expect(l.attempt('1.1.1.1').allowed).toBe(false);
  });
});

describe('POST /api/host/login rate limit', () => {
  let server: QuizServer;
  let url: string;
  let now = 1_000_000;
  afterEach(() => server.close());

  async function start(clientIpHeader: string | null = 'x-test-ip') {
    const profiles = new HostProfiles();
    profiles.register('Host hesabı', '6835', '6835');
    server = createServer({
      profiles,
      config: { port: 0, hostPassword: 'dogru', publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), clientIpHeader },
      bank: makeBank(),
      serveClient: false,
      now: () => now,
    });
    await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
  }
  const login = (pin: string, ip = '203.0.113.7', extra: Record<string, string> = {}, name = 'Host hesabı') =>
    fetch(`${url}/api/host/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-ip': ip, ...extra },
      body: JSON.stringify({ name, pin }),
    });

  it(`IP başına dakikada ${LOGIN_RATE_LIMIT.attempts} deneme, sonra 429 + Retry-After`, async () => {
    await start();
    for (let i = 0; i < LOGIN_RATE_LIMIT.attempts; i++) expect((await login('6094', undefined, {}, 'yanlis')).status).toBe(401);
    const blocked = await login('6835'); // doğru şifre de sınır aşılınca reddedilir
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await blocked.json()).message).toMatch(/Çok fazla deneme/);
    expect((await login('6835', '198.51.100.9')).status).toBe(200); // başka IP etkilenmez
    now += LOGIN_RATE_LIMIT.windowMs; // pencere geçince yeniden açılır
    expect((await login('6835')).status).toBe(200);
  });

  it('başarılı girişler de sayılır (kaba kuvveti doğru şifreyle karıştırarak aşamaz)', async () => {
    await start();
    for (let i = 0; i < LOGIN_RATE_LIMIT.attempts; i++) expect((await login(i % 2 ? '6835' : '6094')).status).not.toBe(429);
    expect((await login('6835')).status).toBe(429);
  });

  it('başkası farklı IP\'lerden yanlış PIN denese de sahibinin girişi kilitlenmez; ad başına 50 hatada kilit', async () => {
    await start();
    for (let i = 0; i < LOGIN_RATE_LIMIT.attempts; i++) expect((await login('6094', `203.0.113.${i + 1}`)).status).toBe(401);
    expect((await login('6835', '198.51.100.6', {}, 'HOST HESABI')).status).toBe(200);
    for (let i = 0; i < 50; i++) await login('6094', `192.0.2.${i + 1}`);
    expect((await login('6835', '198.51.100.7', {}, 'HOST HESABI')).status).toBe(429);
  });

  it('aynı IP\'den 5 yanlış PIN: o IP için katlanan kilit', async () => {
    await start();
    for (let i = 0; i < 5; i++) expect((await login('6094', '203.0.113.9')).status).toBe(401);
    expect((await login('6835', '203.0.113.9')).status).toBe(429);
  });

  it('kayıt denemeleri hem IP hem normalize host adı ile sınırlı', async () => {
    await start();
    const register = (ip: string, name: string) => fetch(`${url}/api/host/register`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-ip': ip }, body: JSON.stringify({ name, invite: 'wrong' }),
    });
    for (let i = 0; i < LOGIN_RATE_LIMIT.attempts; i++) expect((await register('203.0.113.3', 'Örnek')).status).toBe(401);
    expect((await register('203.0.113.3', 'Başka')).status).toBe(429);
    expect((await register('198.51.100.6', 'ÖR NEK')).status).toBe(429);
  });

  it('güvenilir başlık yapılandırılınca istemcinin gönderdiği X-Forwarded-For ile sınır atlatılamaz', async () => {
    await start('x-test-ip'); // prod: CLIENT_IP_HEADER=cf-connecting-ip (Cloudflare bu başlığı her istekte yeniden yazar)
    for (let i = 0; i < LOGIN_RATE_LIMIT.attempts; i++) await login('yanlis', '203.0.113.7', { 'x-forwarded-for': `10.0.0.${i}` });
    expect((await login('yanlis', '203.0.113.7', { 'x-forwarded-for': '10.9.9.9' })).status).toBe(429);
  });
});
