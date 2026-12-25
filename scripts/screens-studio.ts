// Stüdyo teması ekran görüntüleri (ve istenirse oyun akışı videosu).
// YALNIZCA test kategorileri; gerçek soru metni kareye girmez. Taşma testi için test sorularının metni
// bellekte 90 karakterlik soru + 28 karakterlik şık olarak uzatılır (veri dosyalarına yazılmaz).
// 15 oyuncu (1 telefon + 1 seyirci telefonu + 13 bot), 12 karakterlik adlar, 5 haneli puanlar.
// Kullanım: npm run build:client && npx tsx scripts/screens-studio.ts [çıktı] (UI_THEME=classic ile klasik)
//   VIDEO=1 → host ekranının 1920×1080 videosu (artifacts/.../video) da kaydedilir.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot, parseUiTheme } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';

const root = findRoot();
const theme = parseUiTheme(process.env.UI_THEME ?? 'studio');
const out = resolve(process.argv[2] ?? join(root, 'artifacts', `screens-${theme}`));
mkdirSync(out, { recursive: true });
const VIDEO = process.env.VIDEO === '1';
const PERF = process.env.PERF === '1';
const THROTTLE = Number(process.env.CPU_THROTTLE ?? 4);
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-shots-'));

// Test bankası + taşma testi: test-sorulari mcq'ları uzun metinli (yalnızca bellekte)
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const bank = {
  categories: cats,
  byCategory: new Map([...all.byCategory].filter(([id]) => ids.has(id))),
  byId: new Map([...all.byId].filter(([, q]) => ids.has(q.category))),
  numbers: new Map([...(all.numbers ?? new Map())].filter(([id]) => ids.has(id))),
};
const LONG_Q = (n: number) => `Test sorusu ${n}: taşma denemesi için doksan karakter uzunluğunda örnek bir soru metni.`.padEnd(90, '.').slice(0, 90);
const LONG_O = ['Uzun şık A · yirmi sekiz hrf', 'Uzun şık B · yirmi sekiz hrf', 'Uzun şık C · yirmi sekiz hrf', 'Uzun şık D · yirmi sekiz hrf'];
let n = 0;
for (const q of bank.byCategory.get('test-sorulari') ?? []) if (q.type === 'mcq') Object.assign(q, { question: LONG_Q(++n), options: [...LONG_O] });

const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'hosts.json'), uiTheme: theme },
  bank,
  stats: nullStats,
  recordGames: false,
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
console.log(`sunucu ${url} · tema ${theme}`);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, ...(VIDEO ? { recordVideo: { dir: join(out, 'video'), size: { width: 1920, height: 1080 } } } : {}) });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ...(VIDEO ? { recordVideo: { dir: join(out, 'video-phone'), size: { width: 390, height: 844 } } } : {}) });
const specCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
if (PERF) await (await phoneCtx.newCDPSession(phone)).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
const spectator = await specCtx.newPage();
const errors: string[] = [];
for (const [p, label] of [[host, 'host'], [phone, 'telefon'], [spectator, 'seyirci']] as const) {
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_INTERNET|Failed to load resource/.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
}
const shots: string[] = [];
// PERF=1: kare yerine, ekranın animasyon penceresinde (wait süresi) rAF kare süreleri ölçülür
const FRAMES_SRC = `(dur) => new Promise((resolve) => {
  const d = []; let last = performance.now(); const t0 = last;
  const step = (now) => { d.push(now - last); last = now;
    if (now - t0 < dur) requestAnimationFrame(step);
    else { const s = [...d].sort((a, b) => a - b); resolve({ fps: Math.round((d.length / (now - t0)) * 1000), p95: Math.round(s[Math.floor(s.length * 0.95)] * 10) / 10, over33: d.filter((x) => x > 33.4).length, n: d.length }); } };
  requestAnimationFrame(step);
})`;
const perfRows: string[] = [];
const t0 = Date.now();
const marks: { name: string; t: number }[] = [];
const shot = async (p: Page, name: string, wait = 900) => {
  if (VIDEO) {
    marks.push({ name, t: (Date.now() - t0) / 1000 });
    await sleep(wait);
    return;
  }
  if (PERF) {
    const r = (await p.evaluate(`(${FRAMES_SRC})(${Math.max(1200, wait)})`)) as { fps: number; p95: number; over33: number; n: number };
    perfRows.push(`${name.padEnd(42)} fps ${String(r.fps).padStart(3)} · p95 ${String(r.p95).padStart(5)} ms · >33ms ${r.over33}/${r.n}`);
    return;
  }
  await sleep(wait);
  await p.evaluate('document.fonts.ready');
  await p.screenshot({ path: join(out, `${name}.png`) });
  shots.push(name);
  console.log('📸', name);
};
// Taşma denetimi: görünür metin öğesi kendi kutusundan taşıyorsa ya da ekran dışına çıkıyorsa raporla
const overflow = async (p: Page, label: string) => {
  const bad = (await p.evaluate(`(() => {
    const out = [];
    const W = innerWidth, H = innerHeight;
    for (const el of document.querySelectorAll('h1,h2,p,span,button,li')) {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.closest('[aria-hidden=true],.st-decor,.backdrop')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 2 && cs.overflow === 'visible' && cs.textOverflow !== 'ellipsis' && !cs.webkitLineClamp) out.push('yatay taşma: ' + (el.textContent||'').trim().slice(0,30));
      if (r.right > W + 2 || r.left < -2) out.push('ekran dışı (x): ' + (el.textContent||'').trim().slice(0,30));
    }
    return [...new Set(out)].slice(0, 8);
  })()`)) as string[];
  if (bad.length) console.warn(`⚠ ${label}:`, bad.join(' | '));
  return bad;
};
// TV: 24px altında yazı
const minFont = async (p: Page, label: string) => {
  const small = (await p.evaluate(`(() => {
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[aria-hidden=true],.st-decor,.backdrop,svg')) continue;
      const t = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent.trim()).join('');
      if (!t) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs > 0 && fs < 23.5) out.push(Math.round(fs) + 'px ' + t.slice(0, 24));
    }
    return [...new Set(out)].slice(0, 10);
  })()`)) as string[];
  if (small.length) console.warn(`⚠ ${label} 24px altı:`, small.join(' | '));
  return small;
};
const audit = async (p: Page, label: string, tv = false) => [...(await overflow(p, label)), ...(tv ? await minFont(p, label) : [])];
const problems: string[] = [];
const check = async (p: Page, label: string, tv = false) => {
  for (const b of await audit(p, label, tv)) problems.push(`${label}: ${b}`);
};

// ---- host: giriş ekranları + hesap
await host.goto(`${url}/host`);
await host.getByRole('button', { name: 'Host hesabı oluştur' }).waitFor();
await shot(host, '00-host-giris', 600);
await host.getByRole('button', { name: 'Host hesabı oluştur' }).click();
await host.getByRole('heading', { name: 'Host hesabı oluştur' }).waitFor();
await shot(host, '01-host-hesap-ac', 400);
await host.locator('[name=invite]').fill(INVITE);
await host.locator('[name=name]').fill('Göktürk');
await host.locator('[name=pin]').fill('6835');
await host.locator('[name=pinRepeat]').fill('6835');
await host.getByRole('button', { name: 'Hesap oluştur', exact: true }).click();
await host.getByText('Hoş geldin, Göktürk').waitFor();
const qr = host.getByAltText(/Katılım QR kodu/);
await qr.waitFor();
const code = (await qr.getAttribute('alt'))!.match(/\d{4}$/)![0];
const room = () => server.manager.get(code) as any;
const cookie = (await desk.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
const ctl: Socket = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
await new Promise<void>((r) => ctl.on('connect', () => r()));
const emit = (s: Socket, ev: string, ...args: unknown[]) => new Promise<any>((r) => (s.emit as any)(ev, ...args, r));
const w = await emit(ctl, 'host:watch', { code });
if (!w.ok) throw new Error(w.message);
const next = async () => {
  const v = room().view();
  const ack = await emit(ctl, 'host:next', { stepId: v.stepId });
  if (!ack.ok) throw new Error(`host:next (${v.phase}): ${ack.message}`);
};
const waitPhase = async (phase: string | string[], timeout = 30000) => {
  const want = Array.isArray(phase) ? phase : [phase];
  const t0 = Date.now();
  while (!want.includes(room().phase)) {
    if (Date.now() - t0 > timeout) throw new Error(`faz bekleniyordu: ${want}, şu an ${room().phase}`);
    await sleep(40);
  }
};

// ---- oyuncular
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await shot(phone, '40-telefon-katilim', 300);
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
await spectator.goto(`${url}/?code=${code}`);
await spectator.fill('input[autocomplete=nickname]', 'Ece');
await spectator.click('button:has-text("Katıl")');
await spectator.waitForSelector('text=Hazırsın');
const NAMES = ['Mehmetcan Ak', 'Ayşegül Işık', 'Bora', 'Cem', 'Deniz Yıldız', 'Şükrü Öztürk', 'İrem', 'Gizem Çağlar', 'Hakan', 'Zeynep Ünal', 'Kaan', 'Özge Şahin', 'Ufuk'];
let tieMode = false;
const bots: { name: string; s: Socket; id: string }[] = [];
for (const name of NAMES) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  const j = await emit(s, 'player:join', { code, nickname: name });
  bots.push({ name, s, id: j.playerId });
  s.on('state', (v: any) => {
    if (v.phase !== 'question' || tieMode) return;
    const q = room().questions[v.question.index];
    if (!q) return;
    if (q.number) {
      if (v.me.guess !== null && v.me.guess !== undefined) return;
      const f = 1 + (Math.random() < 0.5 ? -1 : 1) * (0.05 + Math.random() * 0.3);
      const value = q.number.kind === 'year' ? Math.round(q.number.answer + (Math.random() < 0.5 ? -1 : 1) * (2 + Math.floor(Math.random() * 30))) : Math.round(q.number.answer * f);
      setTimeout(() => s.emit('player:guess', { index: v.question.index, value }, () => {}), 500 + Math.random() * 900);
    } else if (v.me.answered === null) {
      const k = q.public.options.length;
      const choice = Math.random() < 0.4 ? q.answerIndex : (q.answerIndex + 1 + Math.floor(Math.random() * (k - 1))) % k;
      setTimeout(() => s.emit('player:answer', { index: v.question.index, choice }, () => {}), 500 + Math.random() * 900);
    }
  });
}
const players = () => [...room()['players'].values()] as any[];
const idOf = (nick: string) => players().find((p) => p.nickname === nick).id;

// ---- lobi: turlu oyun, test kategorileri (altın soru açık)
const set = await emit(ctl, 'host:settings', {
  mode: 'rounds',
  durationSec: 20,
  rounds: [
    { kind: 'classic', count: 10, categories: ['test-sorulari'], preset: 'balanced', golden: false },
    { kind: 'fun', count: 10, categories: ['test-eglence'], preset: 'balanced', golden: true },
    { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
    { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
  ],
});
if (!set.ok) throw new Error(`ayar: ${set.message}`);
await host.locator('li').filter({ has: host.getByText('Noel Baba', { exact: true }) }).getByRole('button', { name: 'Kumandayı ver', exact: true }).click();
await sleep(500);
await shot(host, '02-host-lobi-15-oyuncu', 900);
await check(host, 'host lobi', true);
await shot(phone, '41-telefon-lobi', 0);

// ---- başlat → tur girişi
await emit(ctl, 'host:start');
await waitPhase('round');
if (room().questions.some((q: any) => !q.id.startsWith('test-'))) throw new Error('test dışı soru seçildi');
await shot(host, '03-host-tur-girisi', 2600);
await check(host, 'host tur girişi', true);
await shot(phone, '42-telefon-tur-girisi', 0);

const tap = async (p: Page, choice: number) => {
  await p.locator('button[aria-label*=": "]').nth(choice).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
};
const tapKeys = async (p: Page, digits: string) => {
  for (const d of digits) {
    await p.locator(`button[aria-label="${d}"]`).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
    await sleep(60);
  }
};
const ecePlays = (q: any) => {
  try {
    if (q.number) room().guess(idOf('Ece'), q.public.index, Math.round(q.number.answer * 1.4) + 7);
    else room().answer(idOf('Ece'), q.public.index, (q.answerIndex + 1) % q.public.options.length);
  } catch {
    /* zaten */
  }
};

const want = new Set(['countdown', 'mcq', 'tf', 'flag', 'emoji', 'image', 'lyric', 'reveal', 'leaderboard', 'golden', 'keypad', 'number-reveal', 'answered', 'phone-reveal-wrong', 'offline', 'round2']);
let roundEnd = false;
const loopStart = Date.now();
while (Date.now() - loopStart < 12 * 60_000) {
  const ph = room().phase;
  if (ph === 'round') {
    if (room().plan[room().roundIdx].setting.kind === 'final') break;
    if (room().roundIdx === 1 && want.has('round2')) {
      await shot(host, '13-host-tur-girisi-pop', 2600);
      want.delete('round2');
    }
    await next();
    continue;
  }
  if (ph === 'reveal' && room().view().number) {
    // final eşitliği sayı sorusu da aynı açılışı kullanır
    await sleep(VIDEO ? 2500 : 600);
    await next();
    await sleep(VIDEO ? 12500 : 400);
    while (room().phase === 'reveal') await next();
    continue;
  }
  if (ph === 'countdown') {
    if (want.has('countdown')) {
      await shot(host, '04-host-geri-sayim', 900);
      await shot(phone, '43-telefon-geri-sayim', 0);
      want.delete('countdown');
    }
    await sleep(80);
    continue;
  }
  if (ph === 'golden') {
    if (want.has('golden')) {
      await shot(host, '14-host-altin-soru', 1400);
      await shot(phone, '50-telefon-altin-soru', 0);
      want.delete('golden');
    }
    await sleep(80);
    continue;
  }
  if (ph === 'leaderboard') {
    const v = room().view();
    if (want.has('leaderboard')) {
      await shot(host, '10-host-siralama', 2600);
      await check(host, 'host sıralama', true);
      await shot(phone, '47-telefon-siralama', 0);
      want.delete('leaderboard');
    }
    if (VIDEO) {
      // videoda sıralama en az 5 sn görünür (kayan satırlar, dönen puanlar)
      marks.push({ name: `siralama-${v.index}`, t: (Date.now() - t0) / 1000 });
      await sleep(5600);
    }
    if (v.roundEnd && v.finalists && !roundEnd) {
      await shot(host, '17-host-genel-siralama-finalistler', 2600);
      roundEnd = true;
    }
    await next();
    continue;
  }
  if (ph === 'question') {
    const q = room().questions[room().index];
    const type = q.number ? 'number' : q.public.type;
    ecePlays(q);
    if (q.number) {
      await phone.waitForSelector('[data-keypad-display]');
      if (want.has('keypad')) {
        await shot(host, '15-host-sayi-sorusu', 900);
        await tapKeys(phone, String(q.number.answer + (q.number.kind === 'year' ? 3 : 1234)));
        await shot(phone, '51-telefon-sayi-tus-takimi', 300);
        want.delete('keypad');
      } else await tapKeys(phone, String(q.number.answer + 1));
      await phone.locator('button[aria-label="Onayla"]').dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
      await waitPhase('reveal', 30000);
      if (want.has('number-reveal')) {
        await shot(host, '16a-host-sayi-tahminler', 2600);
        await check(host, 'host sayı tahminler', true);
        await shot(phone, '52a-telefon-sayi-tahminler', 0);
        await next();
        await shot(host, '16b-host-sayi-sayac', 2600);
        await shot(host, '16c-host-sayi-dogru-cevap', 3200);
        await shot(phone, '52b-telefon-sayi-sonuc', 0);
        await shot(host, '16d-host-sayi-eleme', 2400);
        await shot(host, '16e-host-sayi-kazanan', 3200);
        await check(host, 'host sayı kazanan', true);
        want.delete('number-reveal');
      } else {
        await sleep(VIDEO ? 2500 : 600);
        await next();
        await sleep(VIDEO ? 12500 : 400);
      }
      while (room().phase === 'reveal') await next();
      continue;
    }
    await phone.waitForSelector('button[aria-label*=": "]');
    const shotName: Record<string, string> = { mcq: '05-host-soru-uzun-metin', tf: '06-host-dogru-yanlis', flag: '07-host-bayrak', emoji: '08-host-emoji', image: '11-host-fotograf', lyric: '12-host-sarki-sozu' };
    const phoneName: Record<string, string> = { mcq: '44-telefon-soru-uzun-metin', tf: '45-telefon-dogru-yanlis', flag: '45b-telefon-bayrak', emoji: '45c-telefon-emoji', image: '45d-telefon-fotograf', lyric: '45e-telefon-sarki-sozu' };
    if (want.has(type)) {
      await shot(host, shotName[type]!, 1100);
      await check(host, `host soru ${type}`, true);
      await shot(phone, phoneName[type]!, 0);
      await check(phone, `telefon soru ${type}`);
      want.delete(type);
    }
    // telefon: ilk tur doğru; bir kez bilerek yanlış (yanlış ekranı için)
    const wrong = want.has('phone-reveal-wrong') && room().roundIdx === 1;
    await tap(phone, wrong ? (q.answerIndex + 1) % q.public.options.length : q.answerIndex);
    if (want.has('answered')) {
      await shot(phone, '46-telefon-cevap-alindi', 500);
      want.delete('answered');
    }
    await waitPhase('reveal', 30000);
    if (want.has('reveal') && type === 'mcq') {
      await shot(host, '09-host-cevap-acilisi', 1500);
      await shot(phone, '48-telefon-dogru', 0);
      want.delete('reveal');
    }
    if (wrong) {
      await shot(phone, '49-telefon-yanlis', 1200);
      want.delete('phone-reveal-wrong');
    }
    if (want.has('offline') && room().roundIdx === 1) {
      await phoneCtx.setOffline(true);
      await shot(phone, '53-telefon-baglanti-koptu', 1800);
      await phoneCtx.setOffline(false);
      want.delete('offline');
      await sleep(1500);
    }
    continue;
  }
  await sleep(50);
}
if (want.size) console.warn(`⚠ çekilemeyen kareler: ${[...want].join(', ')}`);

// ---- final
await waitPhase('round');
await shot(host, '18-host-final-girisi', 2800);
await shot(phone, '54-telefon-final-girisi', 0);
await next();
await waitPhase('final-board');
const F = () => room().view().final;
const answerText = () => room()['final'].q.answer as string;
const nb = () => idOf('Noel Baba');
const inFinal = F().finalists.some((f: any) => f.id === nb());
const oppId = () => F().finalists.map((f: any) => f.id).find((id: string) => id !== nb());
await shot(host, '19-host-final-tahtasi', 1300);
await check(host, 'host final tahtası', true);
await shot(phone, inFinal ? '55-telefon-final-tahtasi' : '55-telefon-final-izleyici', 0);
await shot(spectator, '56-telefon-final-seyirci', 0);
for (let t = 0; t < 4; t++) {
  await waitPhase('final-board');
  room().finalPick(F().picker, F().board.find((c: any) => !c.taken && c.available).id);
  await waitPhase('final-say');
  if (t === 0) await shot(host, '20-host-final-soyle', 1300);
  if (t === 0 && F().attempter === nb()) {
    await phone.waitForSelector('[data-type-answer] input');
    await phone.fill('[data-type-answer] input', answerText());
    await shot(phone, '57-telefon-final-yazma', 300);
    await phoneCtx.pages()[0]!.setViewportSize({ width: 390, height: 470 }); // klavye açıkken (≈ yarım ekran)
    await shot(phone, '57b-telefon-final-yazma-klavye-acik', 400);
    const box = await phone.locator('[data-type-answer] button[type=submit]').boundingBox();
    if (!box || box.y + box.height > 470) problems.push('telefon final: klavye açıkken gönder butonu görünmüyor');
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.click('[data-type-answer] button[type=submit]');
  } else if (t < 2) room().finalAnswer(F().attempter, answerText());
  if (t >= 2) {
    for (let a = 0; a < 4; a++) {
      await waitPhase(['final-say', 'final-reveal']);
      if (room().phase !== 'final-say') break;
      room().finalAnswer(F().attempter, 'bilmiyorum');
      await waitPhase('final-judge');
      if (t === 2 && a === 0) await shot(host, '21-host-final-yanlis', 1800);
      if (t === 2 && a === 2) {
        await shot(host, '22-host-final-ipucu', 1400);
        await shot(spectator, '58-telefon-seyirci-ipucu', 0);
      }
      if (a < 3) await next();
    }
  }
  await waitPhase(['final-judge', 'final-reveal']);
  if (room().phase === 'final-judge') {
    if (t === 0) await shot(host, '23-host-final-dogru', 1800);
    await next();
  }
  await waitPhase(['final-reveal', 'final-tie', 'podium']);
  if (t === 3 && room().phase === 'final-reveal') await shot(host, '24-host-final-kimse-bilemedi', 1600);
  if (room().phase === 'final-reveal') await next();
}
if (room().phase === 'final-tie') {
  await shot(host, '25-host-berabere', 2600);
  await next();
}
await waitPhase('podium');
await shot(host, '26-host-podyum', 3600);
await check(host, 'host podyum', true);
await shot(phone, '59-telefon-podyum', 0);

if (VIDEO) await sleep(4000);
ctl.disconnect();
bots.forEach((b) => b.s.disconnect());
await desk.close();
await phoneCtx.close();
if (VIDEO) (await import('node:fs')).writeFileSync(join(out, 'video-marks.json'), JSON.stringify(marks, null, 1));
await browser.close();
await server.close();
rmSync(tmp, { recursive: true, force: true });
if (errors.length) problems.push(...errors.map((e) => `tarayıcı hatası: ${e}`));
if (PERF) console.log(`PERF (telefon CPU ×${THROTTLE} yavaş, host normal):\n${perfRows.join('\n')}`);
console.log(`✓ ${shots.length} kare · ${out}`);
if (problems.length) console.log(`SORUNLAR (${problems.length}):\n- ${[...new Set(problems)].join('\n- ')}`);
else console.log('✓ taşma / 24px / tarayıcı hatası yok');
process.exit(0);
