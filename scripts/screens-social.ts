// Sosyal turlar (Kim Yazdı? · Çoğunluk Kazanır) ekran görüntüleri. Yalnızca test içeriği (TEST_MODE, gerçek içerik yok).
// 6 oyuncu (1 telefon + 5 bot). Kullanım: npm run build:client && npx tsx scripts/screens-social.ts [çıktı] (UI_THEME=classic ile klasik)
import { mkdirSync, mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot, parseUiTheme } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';
import { EMPTY_SOCIAL } from '../server/game/social.js';

process.env.TEST_MODE = 'true';
const root = findRoot();
const theme = parseUiTheme(process.env.UI_THEME ?? 'studio');
const out = resolve(process.argv[2] ?? join(root, 'artifacts', `screens-social-${theme}`));
mkdirSync(out, { recursive: true });
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-social-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const bank = {
  categories: cats,
  byCategory: new Map([...all.byCategory].filter(([id]) => ids.has(id))),
  byId: new Map([...all.byId].filter(([, q]) => ids.has(q.category))),
  numbers: new Map(),
  social: EMPTY_SOCIAL, // → TEST_MODE'da test içeriği
};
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
const desk = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
const errors: string[] = [];
for (const [p, label] of [[host, 'host'], [phone, 'telefon']] as const) {
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_INTERNET|Failed to load resource/.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
}
const shots = new Set<string>();
const shot = async (p: Page, name: string, wait = 900) => {
  if (shots.has(name)) return;
  await sleep(wait);
  await p.evaluate('document.fonts.ready');
  await p.screenshot({ path: join(out, `${name}.png`) });
  shots.add(name);
  console.log('📸', name);
};
const problems: string[] = [];
const minFont = async (p: Page, label: string) => {
  const small = (await p.evaluate(`(() => {
    const out = [];
    for (const el of document.querySelectorAll('.social-stage *')) {
      const t = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent.trim()).join('');
      if (!t) continue;
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs > 0 && fs < 23.5) out.push(Math.round(fs) + 'px ' + t.slice(0, 24));
      if (r.right > innerWidth + 2 || r.bottom > innerHeight + 2) out.push('ekran dışı: ' + t.slice(0, 24));
    }
    return [...new Set(out)].slice(0, 8);
  })()`)) as string[];
  for (const s of small) problems.push(`${label}: ${s}`);
};

// ---- host hesabı
await host.goto(`${url}/host`);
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
if (!(await emit(ctl, 'host:watch', { code })).ok) throw new Error('watch');
const next = async () => {
  const v = room().view();
  await emit(ctl, 'host:next', { stepId: v.stepId });
};

// ---- lobi: 3 oyuncuyken "en az 4 oyuncu" uyarısı
const set = await emit(ctl, 'host:settings', { mode: 'rounds', rounds: [{ kind: 'whose', count: 5, categories: [], preset: 'balanced', golden: false, durationSec: 30 }, { kind: 'majority', count: 5, categories: [], preset: 'balanced', golden: false, durationSec: 30 }] });
if (!set.ok) throw new Error(`ayar: ${set.message}`);
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('[data-whose-form]');
const NAMES = ['Mehmetcan Ak', 'Ayşegül Işık', 'Bora', 'Deniz Yıldız', 'İrem'];
const bots: Socket[] = [];
const joinBot = async (name: string) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  await emit(s, 'player:join', { code, nickname: name });
  s.on('state', (v: any) => {
    if (v.phase !== 'question' || v.me.answered !== null) return;
    setTimeout(() => s.emit('player:answer', { index: v.question.index, choice: Math.floor(Math.random() * v.question.options.length) }, () => {}), 400 + Math.random() * 800);
  });
  bots.push(s);
  return s;
};
await joinBot(NAMES[0]!);
await shot(host, '60-host-lobi-az-oyuncu', 800);
for (const n of NAMES.slice(1)) await joinBot(n);
// botlar cevap yazar (test metinleri)
for (const [i, s] of bots.entries()) for (const slot of [0, 1]) await emit(s, 'player:whose-answer', { slot, text: `Test cevap ${i + 1}-${slot + 1}` });
// telefon: arayüzden bir cevap yazar, bir soruyu değiştirir
await phone.locator('[data-whose-form] form').first().locator('input').fill('Test cevap telefon');
await shot(phone, '70-telefon-kisisel-sorular', 300);
await phone.locator('[data-whose-form] form').first().locator('button[type=submit]').click();
await phone.locator('[data-whose-form] form').nth(1).getByRole('button', { name: 'Değiştir' }).click();
await sleep(400);
await phone.locator('[data-whose-form] form').nth(1).locator('input').focus();
await shot(phone, '71-telefon-kisisel-klavye', 400);
await phone.locator('[data-whose-form] form').nth(1).locator('input').fill('Test ikinci cevap');
await phone.locator('[data-whose-form] form').nth(1).locator('button[type=submit]').click();
await sleep(400);
await host.locator('body').click({ position: { x: 5, y: 5 } });
await shot(host, '61-host-lobi-kim-yazdi', 900);

// ---- oyun
await emit(ctl, 'host:start');
const seen = new Set<string>();
const t0 = Date.now();
while (room().phase !== 'podium' && Date.now() - t0 > -1 && Date.now() - t0 < 6 * 60_000) {
  const ph = room().phase;
  const q = room().questions[room().index];
  const kind = q?.social?.kind === 'majority' ? (q.social.among ? 'aramizda' : 'cogunluk') : 'kimyazdi';
  if (ph === 'round') {
    const k = room().plan[room().roundIdx].setting.kind;
    await shot(host, `62-host-tur-${k}`, 2800);
    await shot(phone, `72-telefon-tur-${k}`, 0);
    await next();
  } else if (ph === 'countdown') await sleep(300);
  else if (ph === 'question') {
    const tag = `${kind}${q.social?.kind === 'whose' && q.social.ownerId === room().players && false ? '' : ''}`;
    const mine = q.social?.kind === 'whose' && room()['players'].get(q.social.ownerId)?.nickname === 'Noel Baba';
    if (!seen.has(`q-${tag}`) || (mine && !shots.has('74-telefon-bu-senin'))) {
      seen.add(`q-${tag}`);
      await shot(host, `63-host-soru-${tag}`, 1200);
      await minFont(host, `host soru ${tag}`);
      await shot(phone, mine ? '74-telefon-bu-senin' : `73-telefon-soru-${tag}`, 0);
    }
    await phone.locator('.social-choices button').first().dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 }).catch(() => {});
    // sahibi seçimini yaptı mı, herkes cevapladı mı
    const t1 = Date.now();
    while (room().phase === 'question' && Date.now() - t1 < 8000) await sleep(150);
    if (room().phase === 'question') await emit(ctl, 'host:close-answers', { stepId: room().view().stepId });
  } else if (ph === 'reveal') {
    if (!seen.has(`r-${kind}`)) {
      seen.add(`r-${kind}`);
      await shot(host, `64-host-acilis-${kind}-1`, 500);
      await shot(host, `65-host-acilis-${kind}-2`, 1800);
      await minFont(host, `host açılış ${kind}`);
      await shot(phone, `75-telefon-sonuc-${kind}`, 0);
    }
    if (room().phase === 'reveal' && room().questions[room().index]?.social) await next();
    while (room().phase === 'reveal') await sleep(150);
  } else if (ph === 'leaderboard') {
    if (!seen.has('lb')) {
      seen.add('lb');
      await shot(host, '66-host-siralama', 1200);
    }
    // ikinci Kim Yazdı? sorusunda "Bu cevabı geç" dene
    await next();
    await sleep(200);
    const nq = room().questions[room().index];
    if (!seen.has('skip') && nq?.social?.kind === 'whose' && ['countdown', 'question'].includes(room().phase)) {
      while (room().phase !== 'question') await sleep(100);
      seen.add('skip');
      await emit(ctl, 'host:skip-item', { stepId: room().view().stepId });
      await shot(host, '67-host-cevap-gecildi', 900);
      await shot(phone, '76-telefon-cevap-gecildi', 0);
    }
  } else await sleep(200);
}
await shot(host, '68-host-podyum', 2500);
console.log(`✓ ${shots.size} kare · ${out}`);
if (errors.length) console.log('HATALAR:\n' + errors.join('\n'));
console.log(problems.length ? `SORUNLAR (${problems.length}):\n- ${problems.join('\n- ')}` : 'sorun yok');
await browser.close();
for (const s of [...bots, ctl]) s.close();
server.http.close();
process.exit(0);
