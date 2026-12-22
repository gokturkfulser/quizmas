// Gerçek HTTP + Socket.IO sunucusu üzerinde uçtan uca testler (tel üzerinden).
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/protocol.js';
import { createServer, type QuizServer } from '../server/app.js';
import { findRoot, parseTransports, type AppConfig } from '../server/config.js';
import { findKeyDeep, makeBank } from './helpers.js';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;

const PASSWORD = 'test-sifre';
let server: QuizServer;
let url: string;
const sockets: C[] = [];

function config(extra: Partial<AppConfig> = {}): AppConfig {
  return { port: 0, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), ...extra };
}

async function start(extra: Partial<AppConfig> = {}) {
  server = createServer({
    config: config(extra),
    bank: makeBank(),
    serveClient: false,
    timings: { countdownMs: 30, answerGraceMs: 400, revealMs: 60, leaderboardMs: 60, goldenIntroMs: 300, readScale: 0.02 },
  });
  await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
}

async function login(password = PASSWORD) {
  const res = await fetch(`${url}/api/host/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
}

function client(cookie?: string): Promise<C> {
  const s: C = connect(url, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    extraHeaders: cookie ? { cookie } : undefined,
  });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

/** Socket'in aldığı tüm olayları kaydeder. */
function record(s: C) {
  const log: { event: string; payload: any }[] = [];
  s.onAny((event, payload) => log.push({ event, payload }));
  return log;
}

function waitFor(s: C, pred: (v: any) => boolean, timeout = 3000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      s.off('state', h);
      reject(new Error('state zaman aşımı'));
    }, timeout);
    const h = (v: any) => {
      if (pred(v)) {
        clearTimeout(t);
        s.off('state', h);
        resolve(v);
      }
    };
    s.on('state', h);
  });
}

const emit = <T = any>(s: C, event: string, ...args: unknown[]): Promise<T> =>
  new Promise((resolve) => (s.emit as any)(event, ...args, resolve));

async function hostWithRoom() {
  const { cookie } = await login();
  const host = await client(cookie);
  const created = await emit(host, 'host:create');
  expect(created.ok).toBe(true);
  await emit(host, 'host:settings', { questionCount: 10, durationSec: 15 });
  return { host, cookie, code: created.code as string };
}

beforeEach(() => start());
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.disconnect());
  await server.close();
});

describe('host girişi', () => {
  it('yanlış şifre 401, doğru şifre httpOnly cookie verir', async () => {
    expect((await login('yanlis')).status).toBe(401);
    const ok = await login();
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/^qm_host=/);
  });

  it('cookie olmadan oda açılamaz', async () => {
    const s = await client();
    const r = await emit(s, 'host:create');
    expect(r).toMatchObject({ ok: false, error: 'unauthorized' });
  });
});

describe('join adresi', () => {
  it('PUBLIC_URL tanımlıysa QR/join adresi oradan gelir, yoksa isteğin adresinden', async () => {
    const me = async () => {
      const { cookie } = await login();
      return (await fetch(`${url}/api/host/me`, { headers: { cookie } })).json();
    };
    expect((await me()).joinOrigin).toBe(url);
    await server.close();
    await start({ publicUrl: 'https://quizmas.ornek.com' });
    expect((await me()).joinOrigin).toBe('https://quizmas.ornek.com');
    // https PUBLIC_URL'de host cookie'si Secure işaretlenir
    const res = await fetch(`${url}/api/host/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    expect(res.headers.get('set-cookie')).toMatch(/;\s*Secure/i);
  });
});

describe('transport', () => {
  it('varsayılan yalnızca websocket: polling isteği reddedilir', async () => {
    const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`);
    expect(res.status).toBe(400);
  });

  it('SOCKET_TRANSPORTS ile polling fallback açılabilir', async () => {
    expect(parseTransports(undefined)).toEqual(['websocket']);
    expect(parseTransports('websocket,polling')).toEqual(['websocket', 'polling']);
    expect(parseTransports('saçma')).toEqual(['websocket']);
    await server.close();
    await start({ transports: parseTransports('websocket,polling') });
    const res = await fetch(`${url}/socket.io/?EIO=4&transport=polling`);
    expect(res.status).toBe(200);
  });
});

describe('tel üzerinden oyun', () => {
  it('soru yayınında doğru cevap sızmaz, çift cevap yok sayılır, reveal cevabı getirir', async () => {
    const { host, code } = await hostWithRoom();
    const hostLog = record(host);
    const players = await Promise.all(['Ayşe', 'Bora', 'Cem'].map(() => client()));
    const logs = players.map(record);
    const joins = await Promise.all(players.map((p, i) => emit(p, 'player:join', { code, nickname: ['Ayşe', 'Bora', 'Cem'][i] })));
    expect(joins.every((j) => j.ok)).toBe(true);
    expect((await emit(await client(), 'player:join', { code, nickname: 'ayşe' })).error).toBe('nickname_taken');

    const qStates = players.map((p) => waitFor(p, (v) => v.phase === 'question'));
    expect((await emit(host, 'host:start')).ok).toBe(true);
    const qs = await Promise.all(qStates);

    // Tüm istemcilerin reveal öncesi aldığı her şeyde answerIndex yok
    for (const log of [hostLog, ...logs]) {
      for (const { event, payload } of log) {
        expect(findKeyDeep(payload, 'answerIndex'), event).toEqual([]);
        expect(findKeyDeep(payload, 'counts'), event).toEqual([]);
      }
    }
    // Şıklar herkes için aynı sırada
    expect(new Set(qs.map((q) => JSON.stringify(q.question.options))).size).toBe(1);

    const reveals = players.map((p) => waitFor(p, (v) => v.phase === 'reveal'));
    const hostReveal = waitFor(host, (v) => v.phase === 'reveal');
    expect((await emit(players[0]!, 'player:answer', { index: 0, choice: 1 })).ok).toBe(true);
    // Çift tıklama: ikinci cevap reddedilir
    expect(await emit(players[0]!, 'player:answer', { index: 0, choice: 2 })).toMatchObject({ ok: false, error: 'already_answered' });
    await emit(players[1]!, 'player:answer', { index: 0, choice: 1 });
    await emit(players[2]!, 'player:answer', { index: 0, choice: 3 });
    const [r0] = await Promise.all(reveals);
    const hr = await hostReveal;
    expect(typeof hr.answerIndex).toBe('number');
    expect(hr.counts.reduce((a: number, b: number) => a + b, 0)).toBe(3);
    expect(r0.me.last.choice).toBe(1); // ilk cevap geçerli
    expect(r0.answerIndex).toBe(hr.answerIndex);
  });

  it("host sayfayı yenileyince oda ve oyun state'i korunur, host geri bağlanıp yönetebilir", async () => {
    const { host, cookie, code } = await hostWithRoom();
    const p = await client();
    await emit(p, 'player:join', { code, nickname: 'Deniz' });
    const q = waitFor(p, (v) => v.phase === 'question');
    await emit(host, 'host:start');
    const first = await q;

    host.disconnect(); // yenileme
    await new Promise((r) => setTimeout(r, 50));
    expect(server.manager.get(code)).toBeDefined();

    const host2 = await client(cookie);
    const watched = await emit(host2, 'host:watch', { code });
    expect(watched.ok).toBe(true);
    expect(watched.state.phase).toBe('question');
    expect(watched.state.question.text).toBe(first.question.text);
    expect(findKeyDeep(watched.state, 'answerIndex')).toEqual([]);

    // Cookie'siz biri odayı izleyemez
    expect((await emit(await client(), 'host:watch', { code })).error).toBe('unauthorized');

    // Yenilenen host akışı yönetmeye devam eder
    const reveal = waitFor(host2, (v) => v.phase === 'reveal');
    expect((await emit(host2, 'host:next')).ok).toBe(true);
    expect((await reveal).phase).toBe('reveal');
  });

  it('oyuncu lobide bağlantı koparıp token ile aynı oyuncu olarak döner', async () => {
    const { host, code } = await hostWithRoom();
    const p = await client();
    const joined = await emit(p, 'player:join', { code, nickname: 'Ece' });
    const offline = new Promise<any>((r) => host.on('roster', (ro) => ro[0] && !ro[0].connected && r(ro)));
    p.disconnect();
    await offline;
    const p2 = await client();
    const back = await emit(p2, 'player:resume', { code, token: joined.token });
    expect(back.ok).toBe(true);
    expect(back.playerId).toBe(joined.playerId);
    expect(back.state.phase).toBe('lobby');
    expect(back.state.roster).toHaveLength(1);
    expect(back.state.roster[0].connected).toBe(true);
  });

  it('oyuncu oyun ortasında koparıp döner: puanı ve serisi korunur', async () => {
    const { host, code } = await hostWithRoom();
    const a = await client();
    const b = await client();
    const ja = await emit(a, 'player:join', { code, nickname: 'Fırat' });
    await emit(b, 'player:join', { code, nickname: 'Gül' });

    let aSocket = a;
    for (let i = 0; i < 3; i++) {
      const q = waitFor(aSocket, (v) => v.phase === 'question' && v.question.index === i);
      if (i === 0) await emit(host, 'host:start');
      await q;
      // Doğru cevabı test, sunucunun iç state'inden okur
      const correct = (server.manager.get(code) as any).questions[i].answerIndex;
      const reveal = waitFor(aSocket, (v) => v.phase === 'reveal');
      await emit(aSocket, 'player:answer', { index: i, choice: correct });
      await emit(b, 'player:answer', { index: i, choice: (correct + 1) % 4 });
      const r = await reveal;
      expect(r.me.last.correct).toBe(true);
      if (i === 1) {
        // Reveal sırasında bağlantı kopar ve geri gelir
        aSocket.disconnect();
        await new Promise((res) => setTimeout(res, 30));
        aSocket = await client();
        const back = await emit(aSocket, 'player:resume', { code, token: ja.token });
        expect(back.playerId).toBe(ja.playerId);
        expect(back.state.me.streak).toBe(2);
        expect(back.state.me.score).toBe(r.me.score);
      }
    }
    const last = (server.manager.get(code) as any).playerView(ja.playerId).me;
    expect(last.streak).toBe(3);
    expect(last.score).toBeGreaterThanOrEqual(3 * 500 + 100);
  });

  it('podyumdan "tekrar oyna" aynı ayarlarla yeni oyunu başlatır, "lobiye dön" lobiye götürür', async () => {
    const { host, code } = await hostWithRoom();
    const p = await client();
    await emit(p, 'player:join', { code, nickname: 'Hale' });
    await emit(host, 'host:start');
    expect((await emit(host, 'host:end')).ok).toBe(true);
    const restarted = waitFor(host, (v) => v.phase === 'countdown');
    expect((await emit(host, 'host:again', { restart: true })).ok).toBe(true);
    expect((await restarted).index).toBe(0);
    await emit(host, 'host:end');
    const lobby = waitFor(host, (v) => v.phase === 'lobby');
    expect((await emit(host, 'host:again', { restart: false })).ok).toBe(true);
    const lv = await lobby;
    expect(lv.settings.questionCount).toBe(10);
    expect(lv.roster.map((r: any) => r.nickname)).toEqual(['Hale']);
  });

  it('host yeniden bağlanınca güncel oyuncu listesi hemen gelir', async () => {
    const { cookie, code } = await hostWithRoom();
    for (const n of ['İpek', 'Jale', 'Kaan']) await emit(await client(), 'player:join', { code, nickname: n });
    const host2 = await client(cookie);
    const roster = new Promise<any[]>((r) => host2.once('roster', r));
    await emit(host2, 'host:watch', { code });
    expect((await roster).map((r) => r.nickname)).toEqual(['İpek', 'Jale', 'Kaan']);
  });

  it('geçersiz payloadlar sunucuyu düşürmez', async () => {
    const { code } = await hostWithRoom();
    const p = await client();
    expect((await emit(p, 'player:join', { code, nickname: 42 })).error).toBe('nickname_invalid');
    expect((await emit(p, 'player:join', null)).error).toBe('room_not_found');
    expect((await emit(p, 'player:answer', { index: 'x', choice: 9 })).error).toBe('invalid_token');
    expect((await emit(p, 'player:resume', { code, token: 'sahte' })).error).toBe('invalid_token');
  });
});
