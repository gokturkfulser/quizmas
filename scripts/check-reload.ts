// Tarayıcı smoke testi: oyuncu oyun ortasında sayfayı yenilerse aynı oyuncu olarak kalır.
// Kullanım: npm run build:client && npx tsx scripts/check-reload.ts
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';

const server = createServer({
  config: { port: 0, hostPassword: 'x', publicUrl: null, transports: ['websocket'], production: true, root: findRoot(), testMode: true },
});
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const fail = (m: string) => {
  console.error('✗', m);
  process.exitCode = 1;
};

const host = await (await browser.newContext()).newPage();
await host.goto(`${url}/host`);
await host.fill('input[type=password]', 'x');
await host.click('button:has-text("Giriş yap")');
await host.click('button:has-text("Oda aç")');
await host.waitForSelector('text=Oda kodu');
const code = (await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText()).match(/Oda\s+(\d{4})/)![1]!;

const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const phone = await ctx.newPage();
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Rudolf');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
const room = server.manager.get(code) as any;
const id = room.roster()[0].id;

// Lobide yenile
await phone.reload();
await phone.waitForSelector('text=Hazırsın, Rudolf');
if (room.roster().length !== 1) fail('lobide yenileme yeni oyuncu yarattı');

// Başlat, cevapla, soru ortasında yenile
await host.click('button[role=radio]:has-text("Tek tur")');
await host.click('button:has-text("🧪 Test")');
await host.click('button:has-text("Başlat")');
await phone.waitForSelector('text=Hazır ol');
await host.locator('[data-host-advance]').click(); // countdown → reading
const options = 'button[aria-label*=": "]';
await phone.waitForSelector('button[disabled][aria-label*=": "]');
await host.locator('[data-host-advance]').click(); // reading → question
await phone.locator(options).first().waitFor();
// Tek oyuncu var; cevap verirse soru hemen biter. Önce yenile, sonra cevapla.
await phone.reload();
await phone.locator(options).first().waitFor();
const correct = room.questions[0].answerIndex;
await phone.locator(options).nth(correct).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
await phone.waitForSelector('text=Doğru!');
await phone.reload();
await phone.waitForSelector('text=Doğru!'); // reveal fazına aynı oyuncu olarak döner
const me = room.playerView(id).me;
if (room.roster().length !== 1 || me.score < 500) fail(`oyun ortası yenileme: oyuncu sayısı ${room.roster().length}, puan ${me.score}`);

// Ayrılınca join ekranında son isim hazır gelir
await phone.evaluate(() => localStorage.removeItem('quizmas.player'));
await phone.goto(url);
const nick = await phone.inputValue('input[autocomplete=nickname]');
if (nick !== 'Rudolf') fail(`son isim otomatik gelmedi: "${nick}"`);

console.log(process.exitCode ? 'başarısız' : `✓ yenileme sonrası aynı oyuncu (puan ${me.score}), son isim hazır`);
await browser.close();
await server.close();
process.exit(process.exitCode ?? 0);
