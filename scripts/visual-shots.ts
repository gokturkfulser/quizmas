// Görsel soru tiplerinden birer kare (gerçek banka): ünlüyü bil, emojiyle şarkı, emojiyle film/dizi, şarkı sözü, bayrak.
// Soru anında (şıklar görünür, cevap açılmaz) host (1440×900) ve telefon (390×844) ekranı.
// Kullanım: npm run build:client && npx tsx scripts/visual-shots.ts [çıktı-klasörü]
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { nullStats } from '../server/game/stats.js';

const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'visual'));
mkdirSync(out, { recursive: true });
const PASSWORD = 'shot';
const PORT = Number(process.env.PORT ?? 3120);
const TYPES: [string, string][] = [
  ['unluyu-bil', 'image'],
  ['emojiyle-sarki', 'emoji'],
  ['emoji-film-dizi', 'emoji'],
  ['sarki-sozu', 'lyric'],
  ['bayraklar', 'flag'],
];

const server = createServer({
  config: { port: PORT, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: true, root, testMode: false, statsFile: null },
  stats: nullStats,
});
await new Promise<void>((r) => server.http.listen(PORT, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const shot = async (p: Page, name: string, wait = 900) => {
  await sleep(wait);
  await p.screenshot({ path: join(out, `${name}.png`) });
  console.log('📸', name);
};

void desk;
for (const [i, [cat, type]] of TYPES.entries()) {
  // Her tip için temiz host oturumu (önceki oda localStorage'dan geri yüklenmesin)
  const hostCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const host = await hostCtx.newPage();
  await host.goto(`${url}/host`);
  await host.fill('input[type=password]', PASSWORD);
  await host.click('button:has-text("Giriş yap")');
  await host.click('button:has-text("Oda aç")');
  const cookie = (await hostCtx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  await host.waitForSelector('text=Oda kodu');
  const code = (await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText()).match(/Oda\s+(\d{4})/)?.[1];
  if (!code) throw new Error('oda kodu okunamadı');
  const room = () => server.manager.get(code) as any;
  const ctl: Socket = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
  await new Promise<void>((r) => ctl.on('connect', () => r()));
  const command = async (ev: string, ...args: unknown[]) => {
    const ack = await new Promise<any>((r) => (ctl.emit as any)(ev, ...args, r));
    if (!ack.ok) throw new Error(`${ev}: ${ack.message}`);
  };
  await command('host:watch', { code });
  const waitPhase = async (phase: string) => {
    const t0 = Date.now();
    while (room().phase !== phase) {
      if (Date.now() - t0 > 15000) throw new Error(`faz bekleniyordu: ${phase}, şu an ${room().phase}`);
      await sleep(50);
    }
  };
  const next = () => command('host:next', { stepId: room().view().stepId });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const phone = await phoneCtx.newPage();
  await phone.goto(`${url}/?code=${code}`);
  await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
  await phone.click('button:has-text("Katıl")');
  await phone.waitForSelector('text=Hazırsın');
  await command('host:settings', { categories: [cat], questionCount: 10, durationSec: 30, preset: 'balanced', golden: false });
  await host.click('button:has-text("Başlat")');
  await waitPhase('countdown');
  const q = room().questions[0];
  if (q.public.type !== type) throw new Error(`${cat}: beklenen tip ${type}, gelen ${q.public.type}`);
  await next();
  await waitPhase('reading');
  await next();
  await waitPhase('question');
  await phone.waitForSelector('button:not([disabled])[aria-label*=": "]', { timeout: 8000 });
  const n = String(i + 1).padStart(2, '0');
  await shot(host, `${n}-host-${cat}`, 1500);
  await shot(phone, `${n}-phone-${cat}`, 0);
  ctl.disconnect();
  await phoneCtx.close();
  await hostCtx.close();
}

await browser.close();
await server.close();
console.log(`✓ ${out}`);
process.exit(0);
