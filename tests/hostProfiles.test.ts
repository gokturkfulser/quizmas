import { io } from 'socket.io-client';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FakeClock, makeBank } from './helpers.js';
import { HostProfiles } from '../server/hostProfiles.js';
import { describe, expect, it } from 'vitest';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';

describe('Host profili', () => {
  it('davet tek başına giriş sağlamaz; hesap ve normalize edilmiş ad ile giriş yapılır', async () => {
    const server = createServer({ config: { root: findRoot(), port: 0, publicUrl: null, production: false, transports: ['websocket'], hostPassword: 'fixture-invite' }, serveClient: false });
    try {
      await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
      const address = server.http.address() as { port: number };
      const post = (route: string, body: object) => fetch(`http://127.0.0.1:${address.port}/api/host/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      // yalnız host adıyla giriş: yoksa açılır, varsa aynı hesaba girer
      const q1 = await post('quick', { name: 'Hızlı Host' });
      expect(q1.status).toBe(200);
      expect((await q1.json()).name).toBe('Hızlı Host');
      expect((await post('quick', { name: 'hızlı host' })).status).toBe(200);
      expect((await post('quick', { name: '  ' })).status).toBe(400);
      expect((await post('login', { password: 'fixture-invite' })).status).toBe(401);
      const data = { name: 'Göktürk', pin: '6835', pinRepeat: '6835', invite: 'fixture-invite' };
      expect((await post('register', { ...data, invite: 'wrong' })).status).toBe(401);
      expect((await post('register', { ...data, pin: '1234', pinRepeat: '1234' })).status).toBe(400);
      expect((await post('register', data)).status).toBe(200);
      expect((await post('register', { ...data, name: 'GÖK TÜRK' })).status).toBe(409);
    } finally { await server.close(); }
  });

  it('oda sahipliği, oyuncu geçmişi, ikinci cihaz ve davet değişimi', async () => {
    const dir = mkdtempSync(join(process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'hermes', 'cache', 'scratch') : process.cwd(), 'quizmas-profiles-'));
    const file = join(dir, 'hosts.json');
    const clock = new FakeClock();
    const bank = makeBank({ a: 12, testA: { easy: 10, test: true } });
    const config = { root: findRoot(), port: 0, publicUrl: null, production: false, transports: ['websocket'] as ['websocket'], hostPassword: 'first-fixture', profilesFile: file };
    let server = createServer({ config, bank, clock });
    let url = '';
    const start = async () => {
      await new Promise<void>((resolve) => server.http.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(server.http.address() as { port: number }).port}`;
    };
    const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!;
    const post = (route: string, body: object, cookie = '') => fetch(`${url}/api/host/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const register = async (name: string) => cookieOf(await post('register', { name, pin: '6835', pinRepeat: '6835', invite: config.hostPassword }));
    const sockets: ReturnType<typeof io>[] = [];
    const socket = async (cookie = '') => {
      const s = io(url, { transports: ['websocket'], extraHeaders: { cookie }, forceNew: true });
      sockets.push(s);
      await new Promise<void>((resolve, reject) => { s.once('connect', resolve); s.once('connect_error', reject); });
      return s;
    };
    const call = (s: ReturnType<typeof io>, event: string, ...args: unknown[]) => s.timeout(1500).emitWithAck(event, ...args);
    const unseen = async (cookie: string) => (await (await fetch(`${url}/api/categories`, { headers: { cookie } })).json()).categories.find((c: { id: string }) => c.id === 'a').unseen;
    try {
      await start();
      const aliCookie = await register('Ali');
      const boraCookie = await register('Bora');
      const cemCookie = await register('Cem');
      const ali = await socket(aliCookie);
      const bora = await socket(boraCookie);
      const room = await call(ali, 'host:create');
      expect((await call(bora, 'host:create')).code).not.toBe(room.code);
      expect(await call(bora, 'host:watch', { code: room.code })).toMatchObject({ ok: false });
      const play = async (categories: string[], recordGame = true) => {
        const { code } = await call(ali, 'host:create');
        expect(await call(bora, 'player:join', { code, nickname: 'Oyuncu' })).toMatchObject({ ok: true });
        expect(await call(ali, 'host:settings', { categories, recordGame })).toMatchObject({ ok: true });
        expect(await call(ali, 'host:start')).toMatchObject({ ok: true });
        clock.advance(3_000);
        expect(server.manager.get(code)?.phase).toBe('question');
      };
      expect(await unseen(aliCookie)).toBe(12);
      await play(['a'], false);
      expect(await unseen(aliCookie)).toBe(12);
      await play(['a']);
      expect(await unseen(aliCookie)).toBe(11);
      expect(await unseen(boraCookie)).toBe(11);
      expect(await unseen(cemCookie)).toBe(12);
      await play(['testA']);
      expect(new HostProfiles(file).history('ali').size).toBe(1);
      expect(new HostProfiles(file).history('bora').size).toBe(1);
      expect(new HostProfiles(file).history('cem').size).toBe(0);
      sockets.splice(0).forEach((s) => s.disconnect());
      await server.close();
      server = createServer({ config: { ...config, hostPassword: 'rotated-fixture' }, bank, clock });
      await start();
      expect(await unseen(aliCookie)).toBe(11);
      const second = cookieOf(await post('login', { name: ' A L İ ', pin: '6835' }));
      expect(await unseen(second)).toBe(11);
      expect((await post('history/reset', {}, second)).status).toBe(200);
      expect(await unseen(aliCookie)).toBe(12);
      expect(await unseen(boraCookie)).toBe(11);
    } finally {
      sockets.forEach((s) => s.disconnect());
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
