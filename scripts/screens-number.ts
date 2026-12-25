// Sayı açılışı ekran görüntüleri ve videosu. Yalnızca test içeriği (sentetik "Test sayı sorusu").
// Senaryolar: 15 yakın, tek uçuk, herkes az, herkes çok, tam isabet, eşitlik, tek oyuncu, hiç tahmin yok.
// Kullanım: npm run build:client && npx tsx scripts/screens-number.ts [çıktı]
//   SCEN=1 VIDEO=1 → yalnız "tek uçuk" senaryosu, host ekranı video (1920×1080). UI_THEME=classic ile klasik.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot, parseUiTheme } from '../server/config.js';
import { loadQuestionBank, type Question } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';

process.env.TEST_MODE = 'true';
const root = findRoot();
const theme = parseUiTheme(process.env.UI_THEME ?? 'studio');
const VIDEO = process.env.VIDEO === '1';
const ONLY = process.env.SCEN ? Number(process.env.SCEN) : null;
const out = resolve(process.argv[2] ?? join(root, 'artifacts', `screens-number-${theme}${VIDEO ? '-video' : ''}`));
mkdirSync(out, { recursive: true });
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-number-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
// 8 sentetik test sorusu (yıl, miktar, büyük sayı)
const SPEC: { answer: number; kind: 'year' | 'quantity'; unit?: string }[] = [
  { answer: 1923, kind: 'year' },
  { answer: 4810, kind: 'quantity', unit: 'metre' },
  { answer: 1453, kind: 'year' },
  { answer: 384400, kind: 'quantity', unit: 'km' },
  { answer: 1969, kind: 'year' },
  { answer: 250, kind: 'quantity', unit: 'adet' },
  { answer: 8100000000, kind: 'quantity', unit: 'kişi' },
  { answer: 206, kind: 'quantity', unit: 'kemik' },
  { answer: 73400000, kind: 'quantity', unit: 'ton' },
  { answer: 2350, kind: 'quantity', unit: 'km' },
];
const sub = cats.find((c) => c.parent && !c.id.includes('final'))!.id;
const synth: Question[] = SPEC.map((s, i) => ({ id: `test-num-${i + 1}`, category: sub, type: 'number', question: `Test sayı sorusu ${i + 1}`, options: [], answerIndex: -1, difficulty: 'medium', answer: s.answer, kind: s.kind, ...(s.unit ? { unit: s.unit } : {}) }) as unknown as Question);
const numbers = new Map<string, Question[]>([...ids].map((id) => [id, id === sub ? synth : []]));
const bank = {
  categories: cats,
  byCategory: new Map([...all.byCategory].filter(([id]) => ids.has(id))),
  byId: new Map([...[...all.byId].filter(([, q]) => ids.has(q.category)), ...synth.map((q) => [q.id, q] as const)]),
  numbers,
};
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'hosts.json'), uiTheme: theme },
  bank,
  stats: nullStats,
  recordGames: false,
  timings: { answerGraceMs: 300, countdownMs: 900, goldenMs: 600, revealMs: 700 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1920, height: 1080 }, ...(VIDEO ? { recordVideo: { dir: join(out, 'raw'), size: { width: 1920, height: 1080 } } } : {}) });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
const errors: string[] = [];
for (const [p, label] of [[host, 'host'], [phone, 'telefon']] as const) p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
const t0 = Date.now();
const marks: { name: string; t: number }[] = [];
const mark = (name: string) => marks.push({ name, t: (Date.now() - t0) / 1000 });
const shot = async (p: Page, name: string, wait = 0) => {
  if (wait) await sleep(wait);
  if (VIDEO) return mark(name);
  await p.screenshot({ path: join(out, `${name}.png`) });
  console.log('📸', name);
};
const problems: string[] = [];
// isim ve tahmin ≥ 28px, kart dışına taşma / kesilme / çakışma yok
const audit = async (label: string) => {
  const bad = (await host.evaluate(`(() => {
    const out = [];
    const cards = [...document.querySelectorAll('[data-card]')];
    const rects = cards.map((c) => c.getBoundingClientRect());
    for (const [i, c] of cards.entries()) {
      const cr = c.getBoundingClientRect();
      for (const el of c.querySelectorAll('.nsc-name, .nsc-value')) {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 27.5) out.push('küçük yazı ' + Math.round(fs) + 'px');
      }
      for (const el of c.querySelectorAll('.nsc-fit')) {
        const r = el.getBoundingClientRect();
        if (r.right > cr.right - 2 || r.left < cr.left) out.push('kesilen isim/tahmin');
      }
      const r = rects[i];
      if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1) out.push('ekran dışı kart');
      for (let j = i + 1; j < rects.length; j++) {
        const q = rects[j];
        if (r.left < q.right - 2 && q.left < r.right - 2 && r.top < q.bottom - 2 && q.top < r.bottom - 2) out.push('çakışan kartlar');
      }
    }
    return [...new Set(out)];
  })()`)) as string[];
  for (const b of bad) problems.push(`${label}: ${b}`);
};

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
await emit(ctl, 'host:watch', { code });
const next = async () => {
  const r = await emit(ctl, 'host:next', { stepId: room().view().stepId });
  if (!r.ok) throw new Error(`next: ${r.message}`);
};
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
const NAMES = ['Mehmetcan Akyol', 'Ayşegül Işık', 'Bora', 'Cem', 'Deniz Yıldız', 'Şükrü Öztürk', 'İrem', 'Gizem Çağlar', 'Hakan', 'Zeynep Ünal', 'Kaan', 'Özge Şahin', 'Ufuk', 'Ece'];
const bots: { name: string; s: Socket; id: string }[] = [];
for (const name of NAMES) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  const j = await emit(s, 'player:join', { code, nickname: name });
  bots.push({ name, s, id: j.playerId });
}
const phoneId = (room().roster() as any[]).find((p) => p.nickname === 'Noel Baba').id;
const set = await emit(ctl, 'host:settings', { mode: 'rounds', durationSec: 30, rounds: [{ kind: 'classic', count: 5, categories: ['test-sorulari'], preset: 'balanced', golden: false }, { kind: 'number', count: 10, categories: [], preset: 'balanced', golden: false }] });
if (!set.ok) throw new Error(set.message);
{ const st = await emit(ctl, 'host:start'); if (!st.ok) throw new Error('start: ' + st.message); }

const SCEN = ['15-yakin', 'tek-uclu', 'herkes-az', 'herkes-cok', 'tam-isabet', 'esitlik', 'tek-oyuncu', 'tahmin-yok', 'kil-payi', 'buyuk-sayi'];
const done = new Set<number>();
// soru sırası rastgele: senaryo, cevaba uygun ilk kalan senaryo (büyük sayı ≥ 1 milyon, kıl payı miktar sorusu)
function pickScenario(A: number, year: boolean): number {
  const ok = (i: number) => (i === 9 ? A >= 1e6 : i === 8 ? !year && A >= 300 && A < 1e6 : A < 1e6);
  const order = [9, 8, 0, 1, 4, 2, 3, 5, 6, 7];
  const i = order.find((k) => !done.has(k) && ok(k)) ?? order.find((k) => !done.has(k))!;
  done.add(i);
  return i;
}
function guesses(i: number, A: number, year: boolean): (number | null)[] {
  const n = 15;
  const step = year ? 1 : Math.max(1, Math.round(A * 0.004));
  const r = (k: number) => Math.max(0, Math.round(A + k * step));
  switch (i) {
    case 0: return Array.from({ length: n }, (_, k) => r((k - 7) * 1.3 + (k % 2 ? 0.4 : -0.4) + 9));
    case 1: return Array.from({ length: n }, (_, k) => (k === 6 ? Math.min(999_999_999, Math.round(A * 900)) : r((k - 7) * 3 + 1)));
    case 2: return Array.from({ length: n }, (_, k) => r(-(k + 3) * 2));
    case 3: return Array.from({ length: n }, (_, k) => r((k + 3) * 2));
    case 4: return Array.from({ length: n }, (_, k) => (k === 4 ? A : r((k - 7) * 4 + (k > 7 ? 3 : -3))));
    case 5: return Array.from({ length: n }, (_, k) => (k === 2 ? r(-5) : k === 9 ? r(5) : r((k < 7 ? -1 : 1) * (12 + k * 3))));
    case 6: return Array.from({ length: n }, (_, k) => (k === 0 ? r(-17) : null));
    // kıl payı: biri %1 içinde ama tam değil, diğerleri uzak
    case 8: return Array.from({ length: n }, (_, k) => (k === 3 ? Math.round(A * 1.006) : Math.round(A * (k < 7 ? 0.8 - k * 0.02 : 1.15 + k * 0.03))));
    // büyük sayı: 6–10 haneli tahminler
    case 9: return Array.from({ length: n }, (_, k) => Math.min(9_999_999_999, Math.round([123456, 2500000, 48000000, 99000000, 350000000, 1200000000, 7300000000, 8000000000, 8400000000, 9100000000, 760000, 64000000, 5000000000, 815000000, 2222222222][k]! * (A >= 1e9 ? 1 : 0.1))));
    default: return Array.from({ length: n }, () => null);
  }
}

for (let qi = 0; qi < 10; qi++) {
  for (let g = 0; g < 400; g++) {
    const ph = room().phase;
    const cur = room().questions[room().index];
    if (ph === 'question' && cur?.number) break;
    if (ph === 'round' || ph === 'leaderboard') await next();
    else if (ph === 'question') await emit(ctl, 'host:close-answers', { stepId: room().view().stepId });
    await sleep(100);
  }
  const q = room().questions[room().index];
  if (!q?.number) throw new Error('faz ' + room().phase + ' ' + JSON.stringify(q?.public ?? null).slice(0, 80));
  const A = q.number.answer as number;
  const i = pickScenario(A, q.number.kind === 'year');
  const vals = guesses(i, A, q.number.kind === 'year');
  const skip = ONLY !== null && ONLY !== i;
  const tag = `${i + 1}-${SCEN[i]}`;
  const people = [phoneId, ...bots.map((b) => b.id)];
  // (a) cevap toplanırken: yarısı gönderdi
  const half = Math.ceil(people.length / 2);
  for (let k = 0; k < half; k++) if (vals[k] !== null) room().guess(people[k], q.public.index, vals[k]);
  if (!skip && i === 0) await shot(host, `n0-cevap-toplaniyor`, 1200);
  for (let k = half; k < people.length; k++) if (vals[k] !== null) room().guess(people[k], q.public.index, vals[k]);
  if (room().phase === 'question') await emit(ctl, 'host:close-answers', { stepId: room().view().stepId });
  if (skip) {
    await next();
    while (room().phase === 'reveal') await next();
    await next(); // sıralama → sonraki soru
    continue;
  }
  await shot(host, `n${tag}-a-tahminler`, 300 + 15 * 110 + 900);
  await audit(`${tag} tahminler`);
  await shot(phone, `p${tag}-a-telefon-bekle`);
  await next();
  const c0 = Date.now();
  const at = async (ms: number) => sleep(Math.max(0, ms - (Date.now() - c0)));
  await at(2600);
  await shot(host, `n${tag}-b-sayac`);
  await audit(`${tag} sayaç`);
  await at(5900);
  await shot(host, `n${tag}-c-dogru-cevap`);
  await shot(phone, `p${tag}-b-telefon-sonuc`);
  await at(8600);
  await shot(host, `n${tag}-d-eleme`);
  await at(11800);
  await shot(host, `n${tag}-e-kazanan`);
  await audit(`${tag} kazanan`);
  if (VIDEO) await sleep(2500);
  await next(); // animasyon bitti → sıralama
  if (room().phase === 'reveal') await next();
  if (VIDEO) {
    mark('leaderboard');
    await sleep(3000);
    break;
  }
  if (room().phase === 'leaderboard' && qi < 9) await next();
}
ctl.disconnect();
bots.forEach((b) => b.s.disconnect());
await desk.close();
await phoneCtx.close();
if (VIDEO) writeFileSync(join(out, 'marks.json'), JSON.stringify(marks, null, 1));
await browser.close();
server.http.close();
if (errors.length) problems.push(...errors);
console.log(problems.length ? `SORUNLAR (${problems.length}):\n- ${[...new Set(problems)].join('\n- ')}` : '✓ sorun yok');
process.exit(0);
