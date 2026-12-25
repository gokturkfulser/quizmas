// Aynı soru ve sıralama ekranı üç paletle (petrol · krem · bordo). Yalnızca test içeriği.
// Kullanım: npm run build:client && npx tsx scripts/screens-palette.ts [çıktı]
import { mkdirSync, mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';

process.env.TEST_MODE = 'true';
const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'screens-palette'));
mkdirSync(out, { recursive: true });
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-pal-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const bank = {
  categories: cats,
  byCategory: new Map([...all.byCategory].filter(([id]) => ids.has(id)).map(([id, l]) => [id, l.filter((q) => q.type === 'mcq')])),
  byId: new Map([...all.byId].filter(([, q]) => ids.has(q.category))),
  numbers: new Map(),
};
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'hosts.json'), uiTheme: 'studio' },
  bank,
  stats: nullStats,
  recordGames: false,
  timings: { answerGraceMs: 300, countdownMs: 900, goldenMs: 600, revealMs: 2500 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
await host.goto(`${url}/host?palet=petrol`);
await host.getByRole('button', { name: 'Host hesabı oluştur' }).click();
await host.locator('[name=invite]').fill(INVITE);
await host.locator('[name=name]').fill('Göktürk');
await host.locator('[name=pin]').fill('6835');
await host.locator('[name=pinRepeat]').fill('6835');
await host.getByRole('button', { name: 'Hesap oluştur', exact: true }).click();
const qr = host.getByAltText(/Katılım QR kodu/);
await qr.waitFor();
const code = (await qr.getAttribute('alt'))!.match(/\d{4}$/)![0];
const room = () => server.manager.get(code) as any;
const cookie = (await desk.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
const ctl: Socket = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
await new Promise<void>((r) => ctl.on('connect', () => r()));
const emit = (s: Socket, ev: string, ...args: unknown[]) => new Promise<any>((r) => (s.emit as any)(ev, ...args, r));
await emit(ctl, 'host:watch', { code });
const next = () => emit(ctl, 'host:next', { stepId: room().view().stepId });
await phone.goto(`${url}/?code=${code}&palet=petrol`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
const NAMES = ['Mehmetcan Ak', 'Ayşegül Işık', 'Bora', 'Deniz Yıldız', 'İrem', 'Kaan'];
const bots: Socket[] = [];
for (const n of NAMES) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  await emit(s, 'player:join', { code, nickname: n });
  bots.push(s);
}
await emit(ctl, 'host:settings', { mode: 'rounds', durationSec: 0, rounds: [{ kind: 'classic', count: 5, categories: ['test-sorulari'], preset: 'balanced', golden: false }] });
await emit(ctl, 'host:start');
const players = () => [...room()['players'].values()] as any[];
const PAL = ['petrol', 'krem', 'bordo'];
const shotAll = async (name: string) => {
  for (const p of PAL) {
    await host.goto(`${url}/host?palet=${p}`);
    await sleep(2600);
    await host.screenshot({ path: join(out, `${name}-${p}-tv.png`) });
    await phone.goto(`${url}/?palet=${p}`);
    await sleep(1500);
    await phone.screenshot({ path: join(out, `${name}-${p}-telefon.png`) });
    console.log('📸', name, p);
  }
};
// iki soru oynanır (sıra değişsin), üçüncü soruda ve sonrasındaki sıralamada çekim
for (let qi = 0; qi < 3; qi++) {
  for (let g = 0; g < 100 && room().phase !== 'question'; g++) {
    if (room().phase === 'round' || room().phase === 'leaderboard') await next();
    await sleep(100);
  }
  const q = room().questions[room().index];
  if (qi === 2) await shotAll('soru');
  await sleep(400);
  for (const [k, p] of players().entries()) {
    const right = (k * 7 + qi * 3) % 5 < 3 - (k % 3 === 0 && qi === 1 ? 3 : 0);
    try {
      room().answer(p.id, q.public.index, right ? q.answerIndex : (q.answerIndex + 1) % q.public.options.length);
    } catch (e) {
      console.warn('cevap', (e as Error).message);
    }
    await sleep(150 + k * 120);
  }
  for (let g = 0; g < 50 && room().phase === 'question'; g++) await sleep(100);
  if (qi === 2) await shotAll('cevap');
  // reveal kendiliğinden sıralamaya geçer
  for (let g = 0; g < 100 && room().phase !== 'leaderboard'; g++) await sleep(100);
  if (qi === 2) await shotAll('siralama');
}
ctl.disconnect();
bots.forEach((b) => b.disconnect());
await browser.close();
server.http.close();
console.log('✓', out);
process.exit(0);
