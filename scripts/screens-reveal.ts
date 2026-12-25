// Cevap açılışı kareleri (yalnız test içeriği): yatay/dikey/kare fotoğraf, bayrak, emoji, şarkı sözü, D/Y, uzun şık.
// Her soru için soru ekranı + açılışın 0,15 / 0,6 / 1,2 / 2,2 sn kareleri; fotoğraf ve şıkların açılışta yer/boyut
// değiştirip değiştirmediği ölçülür, "DOĞRU" etiketinin bir şeyin üstüne binip binmediği ve fotoğrafın kesilip kesilmediği denetlenir.
// Kullanım: npm run build:client && VW=1920 VH=1080 npx tsx scripts/screens-reveal.ts
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { imageHash, imageUrl } from '../server/game/images.js';
import { nullStats } from '../server/game/stats.js';
import { EMPTY_SOCIAL } from '../server/game/social.js';

process.env.TEST_MODE = 'true';
const VW = Number(process.env.VW ?? 1920);
const VH = Number(process.env.VH ?? 1080);
const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', `reveal-${VW}x${VH}`));
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'qm-rev-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const pool = [...all.byCategory].filter(([id]) => ids.has(id)).flatMap(([, qs]) => qs);
const first = (t: string) => pool.find((q: any) => q.type === t)!;
const img = (file: string) => imageUrl(imageHash(readFileSync(join(root, 'data', 'images', file))));
const imgQ = first('image') as any;
const mcq = first('mcq') as any;
const CASES: Record<string, any> = {
  'foto-yatay': { ...imgQ, id: 'test-rv-yatay', image: 'test/geyik.png', imageUrl: img('test/geyik.png'), imageFocus: undefined },
  'foto-dikey': { ...imgQ, id: 'test-rv-dikey', image: 'test/kardan-adam.png', imageUrl: img('test/kardan-adam.png'), imageFocus: undefined },
  'foto-kare': { ...imgQ, id: 'test-rv-kare', image: 'test/kare.png', imageUrl: img('test/kare.png'), imageFocus: undefined },
  'foto-uzun-sik': { ...imgQ, id: 'test-rv-fuzun', image: 'test/geyik.png', imageUrl: img('test/geyik.png'), options: ['Test şıkkı: oldukça uzun bir cevap metni burada', 'Kısa', 'Test şıkkı iki: bu da epey uzun bir seçenek', 'Orta uzunlukta test'] },
  bayrak: { ...first('flag'), id: 'test-rv-flag' },
  emoji: { ...first('emoji'), id: 'test-rv-emoji' },
  'sarki-sozu': { ...first('lyric'), id: 'test-rv-lyric' },
  'dogru-yanlis': { ...first('tf'), id: 'test-rv-tf' },
  'uzun-sik': { ...mcq, id: 'test-rv-uzun', options: ['Test şıkkı: oldukça uzun bir cevap metni, iki satıra inebilir', 'Kısa', 'Test şıkkı iki: bu da epey uzun bir seçenek metni', 'Orta uzunlukta test şıkkı'] },
};
const tagOf = new Map(Object.entries(CASES).map(([k, q]) => [q.id, k]));
const list = Object.values(CASES).map((q) => ({ ...q, category: 'test-sorulari', difficulty: 'easy' }));
const byCategory = new Map([...all.byCategory].filter(([id]) => ids.has(id)));
byCategory.set('test-sorulari', list as never);
const bank = { categories: cats, byCategory, byId: new Map(list.map((q) => [q.id, q])), numbers: new Map(), social: EMPTY_SOCIAL };
const INVITE = 'rv-' + Math.random().toString(36).slice(2);
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'h.json'), uiTheme: 'studio' },
  bank, stats: nullStats, recordGames: false,
  timings: { answerGraceMs: 200, countdownMs: 900, goldenMs: 600, revealMs: 4000 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, reducedMotion: process.env.REDUCED ? 'reduce' : 'no-preference' });
const host = await ctx.newPage();
const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
const errors: string[] = [];
host.on('pageerror', (e) => errors.push(e.message));
await host.goto(`${url}/host`);
await host.getByRole('button', { name: 'Host hesabı oluştur' }).click();
await host.locator('[name=invite]').fill(INVITE);
await host.locator('[name=name]').fill('Test');
await host.locator('[name=pin]').fill('6835');
await host.locator('[name=pinRepeat]').fill('6835');
await host.getByRole('button', { name: 'Hesap oluştur', exact: true }).click();
const qr = host.getByAltText(/Katılım QR kodu/);
await qr.waitFor();
const code = (await qr.getAttribute('alt'))!.match(/\d{4}$/)![0];
const room = () => server.manager.get(code) as any;
const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
const ctl = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
await new Promise<void>((r) => ctl.on('connect', () => r()));
const emit = (ev: string, ...a: unknown[]) => new Promise<any>((r) => (ctl.emit as any)(ev, ...a, r));
await emit('host:watch', { code });
await emit('host:settings', { mode: 'rounds', durationSec: 0, rounds: [{ kind: 'classic', count: 10, categories: ['test-sorulari'], preset: 'balanced', golden: false }, { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false }] });
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Telefon');
await phone.click('button:has-text("Katıl")');
const bots = ['Bot A', 'Bot B', 'Bot C', 'Bot D'].map((n) => room().join(n).player.id as string);
await emit('host:start');

/** Fotoğraf, şıklar ve soru kutusunun konumu/boyutu + "DOĞRU" etiketinin çakışması + fotoğraf kesilmesi. */
const MEASURE = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
  const img = document.querySelector('.q-image img, [data-question-image] img, img[data-q-image]') || [...document.querySelectorAll('img')].find((i) => i.closest('.q-image'));
  const opts = [...document.querySelectorAll('.st-desk, [data-option]')].map(r);
  const tag = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /^\\s*DOĞRU\\s*!?\\s*$/i.test(e.textContent || '') && e.getBoundingClientRect().width > 0);
  const issues = [];
  if (img) {
    const cs = getComputedStyle(img);
    const box = img.getBoundingClientRect();
    if (cs.objectFit === 'cover' && img.naturalWidth && Math.abs(img.naturalWidth / img.naturalHeight - box.width / box.height) > 0.02) issues.push('fotoğraf kesiliyor (cover)');
  }
  if (tag) {
    const t = tag.getBoundingClientRect();
    const host = tag.closest('.st-desk, [data-option]');
    for (const el of document.querySelectorAll('h1, h2, .st-desk, [data-option], .q-image, img')) {
      if (el === host || el.contains(tag) || tag.contains(el) || (host && host.contains(el))) continue;
      const b = el.getBoundingClientRect();
      const x = Math.min(t.right, b.right) - Math.max(t.left, b.left), y = Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top);
      if (x > 2 && y > 2) { issues.push('DOĞRU etiketi üstüne biniyor: ' + (el.className || el.tagName).toString().slice(0, 30)); break; }
    }
    // etiket kendi şıkkının yazısının üstüne binmesin
    if (host) for (const tx of host.querySelectorAll('.st-desk-text, .key-label, span')) {
      if (tx === tag || tx.contains(tag) || tag.contains(tx) || !(tx.textContent || '').trim() || /DOĞRU/i.test(tx.textContent || '')) continue;
      const b = tx.getBoundingClientRect();
      const x = Math.min(t.right, b.right) - Math.max(t.left, b.left), y = Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top);
      if (x > 2 && y > 2 && b.width > 0) { issues.push('DOĞRU etiketi şık yazısına biniyor'); break; }
    }
  }
  // kürsü durumu ve yanlış şıkların zemin rengi (hepsi aynı olmalı); soru panosu ve fotoğraf kararmaz
  const desks = [...document.querySelectorAll('.st-desk')];
  const states = desks.map((d) => d.getAttribute('data-desk-state') || '');
  const loseBg = desks.filter((d) => d.classList.contains('lose')).map((d) => getComputedStyle(d.querySelector('.st-desk-front')).backgroundColor);
  const filters = [...document.querySelectorAll('.st-marquee, [data-q-image], .q-image img')].map((e) => getComputedStyle(e).filter).filter((f) => f && f !== 'none');
  for (const d of desks) {
    const l = d.querySelector('.st-desk-letter'), c = d.querySelector('.st-desk-count:not(.invisible)');
    if (l && c) { const a = l.getBoundingClientRect(), b = c.getBoundingClientRect(); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) issues.push('harf ile oy sayısı üst üste'); }
  }
  return { img: r(img), opts, issues, states, loseBg, filters, W: innerWidth, H: innerHeight };
})()`;

const report: Record<string, unknown> = {};
const problems: string[] = [];
const done = new Set<string>();
for (let guard = 0; guard < 2000 && done.size < Object.keys(CASES).length; guard++) {
  const r = room();
  if (r.phase === 'round' || r.phase === 'leaderboard') { await emit('host:next', { stepId: r.view().stepId }); await sleep(200); continue; }
  if (r.phase !== 'question') { await sleep(80); continue; }
  const q = r.questions[r.index];
  const tag = tagOf.get(q.id) ?? q.id;
  await sleep(1500);
  await host.screenshot({ path: join(out, `${tag}-0-soru.png`) });
  const before = (await host.evaluate(MEASURE)) as any;
  // dağılım: doğru 2, yanlışlar 1-1 (oy sayıları görünsün)
  const n = q.public.options.length;
  bots.forEach((b, k) => { try { r.answer(b, q.public.index, k < 2 ? q.answerIndex : (q.answerIndex + k) % n); } catch {} });
  await emit('host:close-answers', { stepId: r.view().stepId });
  const t0 = Date.now();
  // FRAMES=1: video için açılışın 2,6 sn'si ~12 kare/sn
  if (process.env.FRAMES && (tag === 'foto-yatay' || tag === 'uzun-sik')) {
    mkdirSync(join(out, 'frames', tag), { recursive: true });
    for (let k = 0; Date.now() - t0 < 3400; k++) await host.screenshot({ path: join(out, 'frames', tag, `${String(k).padStart(3, '0')}-${Date.now() - t0}.png`) });
  }
  const shots: Array<[number, string]> = [[150, 'a'], [600, 'b'], [1200, 'c'], [2200, 'd']];
  const frames: any[] = [];
  for (const [ms, s] of shots) {
    await sleep(Math.max(0, ms - (Date.now() - t0)));
    await host.screenshot({ path: join(out, `${tag}-${s}-acilis-${ms}ms.png`) });
    frames.push(await host.evaluate(MEASURE));
  }
  if (tag === 'foto-yatay') await phone.screenshot({ path: join(out, `${tag}-telefon.png`) });
  const moved = (a: number[] | null, b: number[] | null) => !!a && !!b && a.some((v, i) => Math.abs(v - b[i]!) > 2);
  const fin = frames.at(-1);
  const issues = new Set<string>(frames.flatMap((f) => f.issues));
  // karartmada (150 ms) dört şık aynı; sonunda bir win, kalanı lose ve aynı renk; pano/fotoğraf filtresiz
  if (frames[0].states.length && new Set(frames[0].states).size !== 1) issues.add(`karartmada şıklar farklı: ${frames[0].states.join(',')}`);
  if (fin.states.length && (fin.states.filter((x: string) => x === 'win').length !== 1 || fin.states.some((x: string) => x !== 'win' && x !== 'lose'))) issues.add(`açılış sonu durum: ${fin.states.join(',')}`);
  if (new Set(fin.loseBg).size > 1) issues.add(`yanlış şıklar farklı renk: ${fin.loseBg.join(' | ')}`);
  for (const f of frames) if (f.filters.length) { issues.add(`pano/fotoğraf karardı: ${f.filters[0]}`); break; }
  if (moved(before.img, fin.img)) issues.add(`fotoğraf yer/boyut değiştirdi ${JSON.stringify(before.img)} → ${JSON.stringify(fin.img)}`);
  before.opts.forEach((o: number[], i: number) => { if (moved(o, fin.opts[i])) issues.add(`şık ${i + 1} yer/boyut değiştirdi ${JSON.stringify(o)} → ${JSON.stringify(fin.opts[i])}`); });
  report[tag] = { before, frames, issues: [...issues] };
  for (const i of issues) problems.push(`${tag}: ${i}`);
  console.log(issues.size ? `⚠ ${tag}: ${[...issues].join(' · ')}` : `✓ ${tag}`);
  done.add(tag);
  await sleep(2500);
  await emit('host:next', { stepId: room().view().stepId }).catch(() => {});
}
writeFileSync(join(out, 'report.json'), JSON.stringify({ problems, errors, report }, null, 1));
await browser.close();
server.http.close();
console.log(problems.length || errors.length ? `SORUNLAR (${problems.length + errors.length}):\n- ${[...problems, ...errors].join('\n- ')}` : '✓ açılış sorunsuz');
process.exit(0);
