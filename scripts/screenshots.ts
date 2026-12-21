// Ekran görüntüleri: host (1440×900) ve oyuncu (390×844) için tüm fazlar.
// Kullanım: npm run build:client && npx tsx scripts/screenshots.ts [çıktı-klasörü]
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { GAME_TIMINGS, findRoot } from '../server/config.js';

const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'screens'));
mkdirSync(out, { recursive: true });
const PASSWORD = 'shot';

const server = createServer({
  config: { port: 0, hostPassword: PASSWORD, publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || null, transports: ['websocket'], production: true, root },
  timings: { ...GAME_TIMINGS, revealMs: 120_000 }, // reveal ekranı çekim için bekler; sıralama gerçek süreyle (config)
});
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
const shot = async (p: Page, name: string, wait = 900) => {
  await sleep(wait);
  await p.screenshot({ path: join(out, `${name}.png`) });
  console.log('📸', name);
};

// Host girişi
await host.goto(`${url}/host`);
await shot(host, '11-host-login');
await host.fill('input[type=password]', PASSWORD);
await host.click('button:has-text("Giriş yap")');
await host.click('button:has-text("Oda aç")');
await host.waitForSelector('text=Oda kodu');
const headerText = await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText();
const code = headerText.match(/Oda\s+(\d{4})/i)?.[1];
if (!code) throw new Error(`oda kodu okunamadı: ${JSON.stringify(headerText)}`);

// Oyuncu katılım formu (QR linki ile gelmiş gibi)
await phone.goto(`${url}/?code=${code}`);
await shot(phone, '01-phone-join');
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');

// Bot oyuncular
const names = ['Ayşe', 'Bora', 'Cem', 'Deniz', 'Ece', 'Fırat', 'Gül'];
const bots = await Promise.all(
  names.map(
    (n) =>
      new Promise<any>((res) => {
        const s = connect(url, { transports: ['websocket'], forceNew: true });
        s.on('connect', () => s.emit('player:join', { code, nickname: n }, () => res(s)));
        s.on('state', (v: any) => {
          if (v.phase === 'question' && v.me.answered === null) {
            const correct = (server.manager.get(code) as any).questions[v.question.index].answerIndex;
            const choice = Math.random() < 0.6 ? correct : Math.floor(Math.random() * 4);
            setTimeout(() => s.emit('player:answer', { index: v.question.index, choice }, () => {}), 2500 + Math.random() * 3000);
          }
        });
      }),
  ),
);
await shot(host, '12-host-lobby', 1200);
await shot(phone, '02-phone-lobby');

const tap = async (i: number, pickCorrect: boolean) => {
  const correct = (server.manager.get(code) as any).questions[i].answerIndex as number;
  const choice = pickCorrect ? correct : (correct + 1) % 4;
  await phone.locator('button[aria-label]').nth(choice).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
};
const toReveal = async () => {
  await host.waitForSelector('text=DOĞRU', { timeout: 15000 }).catch(async () => {
    await host.click('button:has-text("Süreyi bitir")');
    await host.waitForSelector('text=DOĞRU');
  });
};
const nextQuestion = async (i: number) => {
  if (i === 0) await host.click('button:has-text("Başlat")');
  else await host.click('button:has-text("Sonraki soru")');
};

// Soru 1: geri sayım, soru, cevap bekleme, reveal doğru
await nextQuestion(0);
await shot(phone, '03-phone-countdown', 1100);
await shot(host, '13-host-countdown', 0);
await phone.waitForSelector('button[aria-label^="Üçgen"]', { timeout: 8000 });
await shot(phone, '04-phone-question', 1200);
await shot(host, '14-host-question', 0);
await tap(0, true);
await shot(phone, '05-phone-answered', 600);
await toReveal();
await shot(phone, '06-phone-reveal-correct', 1300);
await shot(host, '15-host-reveal', 0);
await host.click('button:has-text("Devam")');
await host.waitForSelector('text=Sıralama');

// Soru 2: reveal yanlış
await nextQuestion(1);
await phone.waitForSelector('button[aria-label^="Üçgen"]', { timeout: 8000 });
await sleep(400);
await tap(1, false);
await toReveal();
await shot(phone, '07-phone-reveal-wrong', 1300);
await host.click('button:has-text("Devam")');
await host.waitForSelector('text=Sıralama');

// Soru 3: doğru → leaderboard
await nextQuestion(2);
await phone.waitForSelector('button[aria-label^="Üçgen"]', { timeout: 8000 });
await sleep(400);
await tap(2, true);
await toReveal();
await host.click('button:has-text("Devam")');

await host.waitForSelector('text=Sıralama');
await shot(host, '16-host-leaderboard', 1500);
await shot(phone, '08-phone-leaderboard', 0);

await host.click('button:has-text("Oyunu bitir")');
await shot(host, '18-host-end-confirm', 400);
await host.click('button:has-text("Evet")');
await host.waitForSelector('text=Tekrar oyna');
await shot(host, '17-host-podium', 2600);
await shot(phone, '09-phone-podium', 0);

// Bağlantı koptu durumu
await phoneCtx.setOffline(true);
await shot(phone, '10-phone-offline', 2500);
await phoneCtx.setOffline(false);

bots.forEach((b) => b.disconnect());
await browser.close();
await server.close();
console.log(`✓ ${out}`);
process.exit(0);
