// Gerçek HTTP + Socket.IO sunucusu üzerinde uçtan uca testler (tel üzerinden).
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/protocol.js';
import { createServer, type QuizServer } from '../server/app.js';
import { findRoot, parseTransports, type AppConfig } from '../server/config.js';
import { call } from '../client/lib/socket.js';
import { FakeClock, findKeyDeep, makeBank, makeRoundsBank } from './helpers.js';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;

const PORT = Number(process.env.PORT ?? 0);
const PASSWORD = 'test-sifre';
let server: QuizServer;
let url: string;
let clock: FakeClock;
const sockets: C[] = [];

function config(extra: Partial<AppConfig> = {}): AppConfig {
  return { port: PORT, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), ...extra };
}

async function start(extra: Partial<AppConfig> = {}, bank = makeBank()) {
  clock = new FakeClock();
  server = createServer({
    clock,
    config: config(extra),
    bank,
    serveClient: false,
    timings: { answerGraceMs: 400 },
  });
  await new Promise<void>((r) => server.http.listen(PORT, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
}

async function register(invite = PASSWORD) {
  const res = await fetch(`${url}/api/host/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', connection: 'close' },
    body: JSON.stringify({ invite, name: 'Host test', pin: '6835', pinRepeat: '6835' }),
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

const viewAt = (code: string) => server.manager.get(code)!.hostView();
const nextAt = (host: C, code: string) => emit(host, 'host:next', { stepId: viewAt(code).stepId });
const closeAnswers = (host: C, code: string) => emit(host, 'host:close-answers', { stepId: viewAt(code).stepId });
async function advancePhase(host: C, code: string) {
  const v = viewAt(code);
  if (v.phase === 'reveal' && v.number) expect((await nextAt(host, code)).ok).toBe(true);
  else if (v.phase === 'countdown' || v.phase === 'reveal' || v.phase === 'golden') clock.advance(v.remainingMs);
  else if (v.phase === 'question') expect((await closeAnswers(host, code)).ok).toBe(true);
  else expect((await nextAt(host, code)).ok).toBe(true);
}
async function driveTo(host: C, code: string, phase: string) {
  for (let i = 0; i < 100 && viewAt(code).phase !== phase; i++) await advancePhase(host, code);
  expect(viewAt(code).phase).toBe(phase);
}

async function hostWithRoom() {
  const { cookie } = await register();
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
  it('yanlış davet 401, geçerli kayıt httpOnly cookie verir', async () => {
    expect((await register('yanlis')).status).toBe(401);
    const ok = await register();
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/^qm_host=/);
  });

  it('refuses room creation at the cap without dropping updates from the watched room', async () => {
    const { host, code } = await hostWithRoom();
    for (let i = 0; i < 3; i++) {
      const current = i === 0 ? code : (await emit(host, 'host:create')).code;
      const p = await client();
      expect((await emit(p, 'player:join', { code: current, nickname: `Bot ${i}` })).ok).toBe(true);
    }
    expect((await emit(host, 'host:watch', { code })).ok).toBe(true);
    expect((await emit(host, 'host:create')).ok).toBe(false);
    const state = waitFor(host, v => v.code === code && v.phase === 'countdown', 600);
    const started = emit(host, 'host:start');
    await expect(Promise.all([started, state])).resolves.toMatchObject([{ ok: true }, { phase: 'countdown', code }]);
  });

  it('cookie olmadan oda açılamaz', async () => {
    const s = await client();
    const r = await emit(s, 'host:create');
    expect(r).toMatchObject({ ok: false, error: 'unauthorized' });
  });
});

describe('client reconnect', () => {
  it('does not replay a join pressed while the socket was offline', async () => {
    const { code } = await hostWithRoom();
    const p = await client();
    p.disconnect();
    const offline = call(p, 'player:join', { code, nickname: 'Offline bot' });
    await new Promise<void>(resolve => { p.once('connect', resolve); p.connect(); });
    expect((await offline).ok).toBe(false);
    expect(server.manager.get(code)!.playerCount).toBe(0);
  });
});

describe('join adresi', () => {
  it('PUBLIC_URL tanımlıysa QR/join adresi oradan gelir, yoksa isteğin adresinden', async () => {
    const me = async () => {
      const { cookie } = await register();
      return (await fetch(`${url}/api/host/me`, { headers: { cookie, connection: 'close' } })).json();
    };
    expect((await me()).joinOrigin).toBe(url);
    await server.close();
    await start({ publicUrl: 'https://quizmas.ornek.com' });
    expect((await me()).joinOrigin).toBe('https://quizmas.ornek.com');
    // https PUBLIC_URL'de host cookie'si Secure işaretlenir
    const res = await fetch(`${url}/api/host/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Host test', pin: '6835' }) });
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

describe('kumanda', () => {
  it('yalnız host kumandayı verir, devreder ve geri alır; bağlantı kopunca yetki korunur', async () => {
    const { host, code } = await hostWithRoom();
    const [a, b] = await Promise.all([client(), client()]);
    const ja = await emit(a, 'player:join', { code, nickname: 'Ayşe' });
    const jb = await emit(b, 'player:join', { code, nickname: 'Bora' });
    const state = () => server.manager.get(code)!.hostView();
    const grant = (playerId: string | null) => emit(host, 'host:remote', { playerId });
    expect(await emit(a, 'host:remote', { playerId: ja.playerId })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect((await grant(ja.playerId)).ok).toBe(true);
    expect(state().remote).toEqual({ id: ja.playerId, nickname: 'Ayşe' });
    const offline = new Promise<void>((resolve) => host.on('roster', (r) => {
      if (r.some((p) => p.id === ja.playerId && !p.connected)) resolve();
    }));
    a.disconnect();
    await offline;
    const back = await client();
    expect((await emit(back, 'player:resume', { code, token: ja.token })).state.remote?.id).toBe(ja.playerId);
    await emit(host, 'host:start');
    await driveTo(host, code, 'leaderboard');
    expect((await emit(back, 'player:remote-next', { stepId: state().stepId })).ok).toBe(true);
    expect((await grant(jb.playerId)).ok).toBe(true);
    expect(await emit(back, 'player:remote-next', { stepId: state().stepId })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect((await grant(null)).ok).toBe(true);
    expect(state().remote).toBeNull();
    expect(await emit(b, 'player:remote-next', { stepId: state().stepId })).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('finalist kumanda sonucu değiştiremez; seyirci kumanda ve host değiştirebilir', async () => {
    await server.close();
    await start({}, makeRoundsBank());
    const { host, code } = await hostWithRoom();
    const clients = await Promise.all([client(), client(), client()]);
    const joins = await Promise.all(clients.map((socket, i) => emit(socket, 'player:join', { code, nickname: `Oyuncu ${i + 1}` })));
    const setting = { count: 5, categories: ['k1'], preset: 'balanced', golden: false };
    expect((await emit(host, 'host:settings', { mode: 'rounds', rounds: [{ ...setting, kind: 'classic' }, { ...setting, count: 4, categories: [], kind: 'final' }] })).ok).toBe(true);
    expect((await emit(host, 'host:start')).ok).toBe(true);
    await driveTo(host, code, 'final-board');
    const board = viewAt(code);
    if (board.phase !== 'final-board') throw new Error('Final tahtası bekleniyordu');
    const finalist = joins.findIndex((p) => p.playerId === board.final.picker);
    const spectator = joins.findIndex((p) => !board.final.finalists.some((f) => f.id === p.playerId));
    expect((await emit(host, 'host:final-pick', { category: board.final.board.find((c) => c.available)!.id })).ok).toBe(true);
    expect((await emit(host, 'host:remote', { playerId: joins[finalist].playerId })).ok).toBe(true);
    const override = (socket: C, accept: boolean) => emit(socket, 'player:remote-override', { stepId: viewAt(code).stepId, accept });
    expect(await override(clients[finalist]!, true)).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(viewAt(code).phase).toBe('final-say');
    expect((await emit(host, 'host:remote', { playerId: joins[spectator].playerId })).ok).toBe(true);
    expect((await override(clients[spectator]!, false)).ok).toBe(true);
    expect(viewAt(code)).toMatchObject({ phase: 'final-judge', final: { verdict: false } });
    expect((await emit(host, 'host:final-override', { stepId: viewAt(code).stepId, accept: true })).ok).toBe(true);
    expect(viewAt(code)).toMatchObject({ phase: 'final-judge', final: { verdict: true } });
  });

  it('aynı adımda host ve kumandadan gelen Devam en fazla bir faz ilerletir', async () => {
    const { host, code } = await hostWithRoom();
    const a = await client();
    const joined = await emit(a, 'player:join', { code, nickname: 'Ayşe' });
    expect((await emit(host, 'host:remote', { playerId: joined.playerId })).ok).toBe(true);
    await emit(host, 'host:start');
    const state = () => server.manager.get(code)!.hostView();
    await driveTo(host, code, 'leaderboard');
    const stepId = state().stepId;
    expect(await emit(host, 'host:next', {})).toMatchObject({ ok: false, error: 'bad_request' });
    const results = await Promise.all([emit(host, 'host:next', { stepId }), emit(a, 'player:remote-next', { stepId })]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(state()).toMatchObject({ phase: 'countdown', stepId: stepId + 1 });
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
    await driveTo(host, code, 'question');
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
    await driveTo(host, code, 'question');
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
    expect((await closeAnswers(host2, code)).ok).toBe(true);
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
    let r0Score = 0;
    for (let i = 0; i < 3; i++) {
      const q = waitFor(aSocket, (v) => v.phase === 'question' && v.question.index === i);
      if (i === 0) await emit(host, 'host:start');
      await driveTo(host, code, 'question');
      await q;
      // Doğru cevabı test, sunucunun iç state'inden okur
      const correct = (server.manager.get(code) as any).questions[i].answerIndex;
      const reveal = waitFor(aSocket, (v) => v.phase === 'reveal');
      await emit(aSocket, 'player:answer', { index: i, choice: correct });
      await emit(b, 'player:answer', { index: i, choice: (correct + 1) % 4 });
      const r = await reveal;
      expect(r.me.last.correct).toBe(true);
      r0Score += r.me.last.gained;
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
    expect(last.score).toBe(r0Score);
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
