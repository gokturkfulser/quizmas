// Performans ölçümü: telefon (390×844, 4× CPU yavaşlatma) üzerinde kare süreleri, CLS ve dokunma → geri bildirim gecikmesi.
// Kullanım: npm run build:client && npx tsx scripts/perf.ts
import type { AddressInfo } from 'node:net';
import { chromium, type Page } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';

const THROTTLE = Number(process.env.CPU_THROTTLE ?? 4);
const server = createServer({
  config: { port: 0, hostPassword: 'p', publicUrl: null, transports: ['websocket'], production: true, root: findRoot() },
});
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const phone = await phoneCtx.newPage();
const cdp = await phoneCtx.newCDPSession(phone);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });

// Sayfa yüklenmeden CLS gözlemcisi
await phone.addInitScript({
  content: `window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });`,
});

// Tarayıcıda çalışan kod düz metin olarak verilir (tsx/esbuild'in __name eklemesi page.evaluate'i bozar).
const FRAMES_SRC = `(dur) => new Promise((resolve) => {
  const d = []; let last = performance.now(); const t0 = last;
  const step = (now) => {
    d.push(now - last); last = now;
    if (now - t0 < dur) requestAnimationFrame(step);
    else {
      const s = [...d].sort((a, b) => a - b);
      resolve({ fps: Math.round((d.length / (now - t0)) * 1000), p95: Math.round(s[Math.floor(s.length * 0.95)] * 10) / 10, over33: d.filter((x) => x > 33.4).length, n: d.length });
    }
  };
  requestAnimationFrame(step);
})`;
type Frames = { fps: number; p95: number; over33: number; n: number };
const frames = (p: Page, ms: number) => p.evaluate(`(${FRAMES_SRC})(${ms})`) as Promise<Frames>;

const TAP_SRC = `new Promise((resolve) => {
  const btn = document.querySelector('button[aria-label^="Elmas"]');
  const t0 = performance.now();
  const obs = new MutationObserver(() => {
    if (document.body.innerText.includes('Cevabın alındı')) { obs.disconnect(); requestAnimationFrame(() => resolve(Math.round(performance.now() - t0))); }
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', button: 0 }));
})`;

await host.goto(`${url}/host`);
await host.fill('input[type=password]', 'p');
await host.click('button:has-text("Giriş yap")');
await host.click('button:has-text("Oda aç")');
await host.waitForSelector('text=Oda kodu');
const code = (await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText()).match(/Oda\s+(\d{4})/)![1]!;

await phone.goto(`${url}/?code=${code}`);
const loadFrames = await frames(phone, 2000);
await phone.fill('input[autocomplete=nickname]', 'Perf');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
// 7 bot: oyuncu yalnız kalırsa soru hemen biter
const bots = await Promise.all(
  Array.from({ length: 7 }, (_, i) => new Promise<any>((res) => {
    const s = connect(url, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => s.emit('player:join', { code, nickname: `Bot${i}` }, () => res(s)));
  })),
);
await host.click('button[role=radio]:has-text("Tek tur")');
await host.click('button:has-text("Başlat")');
await phone.waitForSelector('text=Hazır ol');
const countdownFrames = await frames(phone, 2000);
const openQuestion = async (p: Page) => {
  await host.locator('[data-host-advance]').click(); // countdown → reading
  await p.waitForSelector('button[disabled][aria-label*=": "]');
  await host.locator('[data-host-advance]').click(); // reading → question
  await p.waitForSelector('button:not([disabled])[aria-label*=": "]');
};
await openQuestion(phone);
const questionFrames = await frames(phone, 4000);

// Dokunma → "Cevabın alındı" görünene kadar geçen süre
const tapMs = (await phone.evaluate(TAP_SRC)) as number;
await host.click('button:has-text("Süreyi bitir")');
await phone.waitForSelector('text=Doğru!, text=Olmadı', { timeout: 5000 }).catch(() => {});
const revealFrames = await frames(phone, 2500);
await host.click('button:has-text("Oyunu bitir")');
await host.click('button:has-text("Evet")');
await phone.waitForSelector('text=Final');
const podiumFrames = await frames(phone, 4000);
const cls = (await phone.evaluate('window.__cls')) as number;

const row = (name: string, f: Frames) =>
  console.log(`${name.padEnd(22)} ${String(f.fps).padStart(3)} fps · p95 ${String(f.p95).padStart(5)} ms · >33ms kare ${f.over33}/${f.n}`);
console.log(`Telefon 390×844 @3x, CPU ${THROTTLE}× yavaş`);
row('katılım (kar)', loadFrames);
row('geri sayım', countdownFrames);
row('soru (süre + kar)', questionFrames);
row('reveal', revealFrames);
row('podyum (confetti)', podiumFrames);
console.log(`dokunma → geri bildirim  ${tapMs} ms`);
console.log(`CLS (tüm oturum)         ${cls.toFixed(4)}`);

// prefers-reduced-motion: süre çubuğu yine işlemeli, kar/confetti çizilmemeli
const rmCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
const rm = await rmCtx.newPage();
await host.click('button:has-text("Tekrar oyna")');
await rm.goto(`${url}/?code=${code}`);
await rm.fill('input[autocomplete=nickname]', 'Sakin');
await rm.click('button:has-text("Katıl")');
await rm.waitForSelector('text=Hazır ol');
await openQuestion(rm);
const bar = () => rm.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector('[data-timer-bar]')).transform).a`) as Promise<number>;
const b1 = await bar();
await sleep(1500);
const b2 = await bar();
const painted = (await rm.evaluate(`(() => { const c = document.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; })()`)) as boolean;
console.log(`reduced-motion           süre çubuğu ${b1.toFixed(2)} → ${b2.toFixed(2)} (${b2 < b1 ? 'işliyor' : 'DURDU'}) · canvas ${painted ? 'ÇİZİYOR' : 'boş'}`);

bots.forEach((b) => b.disconnect());
await browser.close();
await server.close();
process.exit(0);
