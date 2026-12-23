// Ekran görüntüleri: host (1440×900, 1920×1080) ve oyuncu (390×844).
// YALNIZCA test kategorisinin soruları kullanılır (TEST_MODE bankası); gerçek soru metni kareye girmez.
// Kullanım: npm run build:client && npx tsx scripts/screenshots.ts [çıktı-klasörü]
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { nullStats } from '../server/game/stats.js';

const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'screens'));
mkdirSync(out, { recursive: true });
const PASSWORD = 'shot';
const TEST_CAT = 'test-sorulari';
const PORT = Number(process.env.PORT ?? 3100);

const server = createServer({
  config: { port: PORT, hostPassword: PASSWORD, publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null },
  stats: nullStats,
});
await new Promise<void>((r) => server.http.listen(PORT, '127.0.0.1', r));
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

// ---- host girişi + oda
await host.goto(`${url}/host`);
await host.fill('input[type=password]', PASSWORD);
await host.click('button:has-text("Giriş yap")');
await host.click('button:has-text("Oda aç")');
await host.waitForSelector('text=Oda kodu');
const code = (await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText()).match(/Oda\s+(\d{4})/)?.[1];
if (!code) throw new Error('oda kodu okunamadı');
const room = () => server.manager.get(code) as any;

// Script'in geçişleri için ikinci host bağlantısı (aynı cookie)
const cookie = (await desk.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
const ctl: Socket = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
await new Promise<void>((r) => ctl.on('connect', () => r()));
const emit = (ev: string, ...args: unknown[]) => new Promise<any>((r) => (ctl.emit as any)(ev, ...args, r));
const command = async (ev: string, ...args: unknown[]) => {
  const ack = await emit(ev, ...args);
  if (!ack.ok) throw new Error(`${ev} (${room().phase}): ${ack.message}`);
};
await command('host:watch', { code });
const next = (stepId = room().view().stepId) => command('host:next', { stepId });

// ---- oyuncular
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
const names = ['Ayşe', 'Bora', 'Cem', 'Deniz', 'Ece', 'Fırat', 'Gül'];
const bots = await Promise.all(
  names.map(
    (n) =>
      new Promise<Socket>((res) => {
        const s = connect(url, { transports: ['websocket'], forceNew: true });
        s.on('connect', () => s.emit('player:join', { code, nickname: n }, () => res(s)));
        s.on('state', (v: any) => {
          if (v.phase === 'question' && v.me.answered === null) {
            const q = room().questions[v.question.index];
            const n = q.public.options.length;
            const choice = Math.random() < 0.65 ? q.answerIndex : Math.floor(Math.random() * n);
            setTimeout(() => s.emit('player:answer', { index: v.question.index, choice }, () => {}), 3000 + Math.random() * 3000);
          }
        });
      }),
  ),
);

// ---- lobi: varsayılan (gerçek alt kategoriler, Dengeli), 1440 ve 1920
await shot(host, '01-host-lobby-1440', 1400);
await host.setViewportSize({ width: 1920, height: 1080 });
await shot(host, '02-host-lobby-1920', 900);
await host.setViewportSize({ width: 1440, height: 900 });
// Tek turluk (eski) mod; test grubunu seç (gerçekler otomatik kalkar), Zorlu preset
await host.click('button[role=radio]:has-text("Tek tur")');
await host.click('button:has-text("🧪 Test")');
await host.click('button[role=radio]:has-text("Zorlu")');
await shot(host, '03-host-lobby-test-zorlu', 900);
await host.click('button[role=radio]:has-text("Dengeli")');
await host.click('[aria-label="Soru sayısı"] button:has-text("20")');
const settings = room().settings;
if (settings.categories.join() !== TEST_CAT) throw new Error(`test kategorisi seçilmedi: ${settings.categories}`);

// ---- oyun: gereken her tipten bir kare
const want = new Set(['reading', 'tf', 'flag', 'emoji', 'mcq-hard', 'explanation', 'golden', 'golden-reveal', 'wrong']);
const tapChoice = async (choice: number) => {
  await phone.locator('button[aria-label*=": "]').nth(choice).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
  const id = room().roster().find((p: any) => p.nickname === 'Noel Baba').id;
  const until = Date.now() + 3000;
  while (room().answers.get(id)?.choice !== choice) {
    if (Date.now() > until) throw new Error('telefon cevabı sunucuya ulaşmadı');
    await sleep(20);
  }
};
const waitPhase = async (phase: string, timeout = 15000) => {
  const t0 = Date.now();
  while (room().phase !== phase) {
    if (Date.now() - t0 > timeout) throw new Error(`faz bekleniyordu: ${phase}, şu an ${room().phase}`);
    await sleep(50);
  }
};

for (let game = 0; game < 3 && want.size; game++) {
  if (game === 0) await host.click('button:has-text("Başlat")');
  else await command('host:again', { restart: true });
  await waitPhase('countdown');
  if (room().questions.some((q: any) => q.public.category !== TEST_CAT)) throw new Error('test dışı soru seçildi');
  const total = room().questions.length;
  for (let i = 0; i < total; i++) {
    const q = room().questions[i];
    if (q.public.golden) {
      await waitPhase('golden');
      if (want.has('golden')) {
        await shot(host, '09-host-golden-intro', 1300);
        await shot(phone, '29-phone-golden-intro', 0);
        want.delete('golden');
      }
      await next();
    }
    await waitPhase('countdown');
    await next();
    await waitPhase('reading');
    // Okuma kilidi: soru şıksız (host ince okuma çubuğu, telefonda soluk butonlar)
    if (want.has('reading') && q.public.type !== 'tf') {
      await host.waitForSelector('[data-reading-bar]');
      await sleep(500);
      await shot(host, '12-host-reading-lock', 0);
      await shot(phone, '32-phone-reading-lock', 0);
      want.delete('reading');
    }
    await next(); // reading → question
    await waitPhase('question');
    const questionStep = room().view().stepId;
    await phone.waitForSelector('button:not([disabled])[aria-label*=": "]', { timeout: 8000 });
    const key = q.public.type === 'mcq' ? (q.difficulty === 'hard' ? 'mcq-hard' : '') : q.public.type;
    const names: Record<string, [string, string]> = {
      tf: ['04-host-tf', '24-phone-tf'],
      flag: ['05-host-flag', '25-phone-flag'],
      emoji: ['06-host-emoji', '26-phone-emoji'],
      'mcq-hard': ['07-host-mcq-hard-badge', '27-phone-mcq-hard-badge'],
    };
    if (key && want.has(key)) {
      await shot(phone, names[key]![1], 1100);
      await shot(host, names[key]![0], 0);
      want.delete(key);
    }
    // Reveal kareleri: açıklamalı soruda doğru cevap (host + telefon), bir soruda yanlış cevap (telefon)
    if (q.public.golden && want.has('golden-reveal')) {
      await tapChoice(q.answerIndex);
      await next(questionStep);
      await waitPhase('reveal');
      await shot(phone, '31-phone-reveal-golden', 1500);
      await shot(host, '11-host-reveal-golden', 0);
      want.delete('golden-reveal');
    } else if (q.explanation && want.has('explanation')) {
      await tapChoice(q.answerIndex);
      await next(questionStep);
      await waitPhase('reveal');
      await shot(host, '08-host-reveal-explanation', 1300);
      await shot(phone, '28-phone-reveal-correct', 0);
      want.delete('explanation');
    } else if (want.has('wrong') && i > 0 && !q.public.golden) {
      await tapChoice((q.answerIndex + 1) % q.public.options.length);
      await next(questionStep);
      await waitPhase('reveal');
      await shot(phone, '30-phone-reveal-wrong', 1300);
      want.delete('wrong');
    } else {
      await next(questionStep);
      await waitPhase('reveal');
    }
    await next(); // → leaderboard ya da podium
    if (i < total - 1) {
      await waitPhase('leaderboard');
      await next();
    }
  }
  await waitPhase('podium');
}
if (want.size) console.warn(`⚠ çekilemeyen kareler: ${[...want].join(', ')}`);
await shot(host, '10-host-podium', 2600);

ctl.disconnect();
bots.forEach((b) => b.disconnect());
await browser.close();
await server.close();
console.log(`✓ ${out}`);
process.exit(0);
