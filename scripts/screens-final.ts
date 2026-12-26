// Final kategori ekranı ve lobideki final kategori ayarı: gerçek kategori adlarıyla (soru içeriği hiç çekilmez).
// Kullanım: npm run build:client && VW=1920 VH=1080 npx tsx scripts/screens-final.ts [çıktı]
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
import { finalCandidates } from '../server/game/rounds.js';

const VW = Number(process.env.VW ?? 1920);
const VH = Number(process.env.VH ?? 1080);
const root = findRoot();
const theme = parseUiTheme(process.env.UI_THEME ?? 'studio');
const out = resolve(process.argv[2] ?? join(root, 'artifacts', `final-board-${VW}x${VH}`));
mkdirSync(out, { recursive: true });
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-final-'));
const bank = { ...loadQuestionBank(join(root, 'data')), social: EMPTY_SOCIAL };
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: false, statsFile: null, profilesFile: join(tmp, 'hosts.json'), uiTheme: theme },
  bank,
  stats: nullStats,
  recordGames: false,
  timings: { answerGraceMs: 300, countdownMs: 600, goldenMs: 600, revealMs: 800 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: VW, height: VH } });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
const errors: string[] = [];
for (const [p, l] of [[host, 'tv'], [phone, 'telefon']] as const) p.on('pageerror', (e) => errors.push(`${l}: ${e.message}`));
const problems: string[] = [];

// kesilen ya da taşan yazı (final tahtası ve lobideki final ayarı)
const CHECK = `(() => {
  const out = [];
  for (const el of document.querySelectorAll('[data-final-board] span, [data-final-board] button, [data-final-toggles] span, [data-final-toggles] button')) {
    const r = el.getBoundingClientRect();
    if (r.width < 2) continue;
    const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (own && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) && getComputedStyle(el).overflow !== 'visible') out.push('kesik: ' + el.textContent.trim().slice(0, 30));
    if (r.right > innerWidth + 1 || r.left < -1) out.push('ekran dışı: ' + el.textContent.trim().slice(0, 30));
  }
  return [...new Set(out)];
})()`;
const shot = async (p: Page, name: string, wait = 900) => {
  await sleep(wait);
  await p.evaluate('document.fonts.ready');
  await p.screenshot({ path: join(out, `${name}.png`) });
  const bad = (await p.evaluate(CHECK)) as string[];
  for (const b of bad) problems.push(`${name}: ${b}`);
  console.log(bad.length ? `⚠ ${name}: ${bad.length}` : `📸 ${name}`);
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
const next = () => emit(ctl, 'host:next', { stepId: room().view().stepId });
const finals = finalCandidates(bank as never, false);
const classic = bank.categories.find((c) => c.parent && !c.round && c.count >= 10)!.id;
const set = await emit(ctl, 'host:settings', {
  mode: 'rounds',
  durationSec: 30,
  rounds: [
    { kind: 'classic', count: 5, categories: [classic], preset: 'balanced', golden: false },
    { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
  ],
  finalOff: finals.slice(-3).map((c) => c.id),
});
if (!set.ok) throw new Error('ayar ' + set.message);
// en az 4 açık sınırı sunucuda da geçerli
const tooMany = await emit(ctl, 'host:settings', { finalOff: finals.slice(0, finals.length - 3).map((c) => c.id) });
if (tooMany.ok) problems.push('4 kategori alt sınırı uygulanmadı');
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForTimeout(1200);
const bots: Socket[] = [];
for (const n of ['Ayşegül', 'Bora']) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  await emit(s, 'player:join', { code, nickname: n });
  bots.push(s);
}
// lobide final turunu seç: ayar paneli görünsün
await host.locator('[role=button]:has-text("Final"), div[tabindex]:has-text("Final")').last().click();
await host.locator('[data-final-toggles]:visible').first().waitFor();
await host.locator('[data-final-toggles]:visible').first().scrollIntoViewIfNeeded();
await shot(host, 't01-lobi-final-kategorileri', 900);
await host.locator('[data-final-toggles]:visible').first().screenshot({ path: join(out, 't01b-lobi-final-ayari-yakin.png') });
await emit(ctl, 'host:start');
const players = () => [...room()['players'].values()] as any[];
for (let g = 0; g < 300 && room().phase !== 'final-board'; g++) {
  const ph = room().phase;
  if (ph === 'question') {
    const q = room().questions[room().index];
    players().forEach((p, k) => { try { room().answer(p.id, q.public.index, k === 0 ? q.answerIndex : (q.answerIndex + k) % q.public.options.length); } catch {} });
    for (let w = 0; w < 20 && room().phase === 'question'; w++) await sleep(100);
  } else if (ph === 'countdown') await sleep(300);
  else await next();
  await sleep(150);
}
if (room().phase !== 'final-board') throw new Error('finale ulaşılamadı: ' + room().phase);
await phone.waitForSelector('[data-final-board]', { timeout: 8000 }).catch(() => {});
await shot(host, 't02-final-kategori-tahtasi', 2200);
await shot(phone, 'p02-final-kategori-tahtasi', 300);
const board = room().view().final.board.map((c: { id: string }) => c.id);
// gerçek bankayla final akışı (görüntü alınmaz): kategori seçilir, soru gelir, yanlışta harf açılır, kabul edilen yazım doğru sayılır
{
  const view = () => room().view();
  room().finalPick(view().final.picker, board[0]);
  const fq = room().final.q;
  if (!fq?.text || !fq.answer) problems.push('final sorusu gelmedi');
  const openCount = () => (view().final.hint ?? []).filter((c: { ch: string | null; box: boolean }) => c.box && c.ch).length;
  const opens: number[] = [];
  for (let k = 0; k < 2; k++) {
    room().finalAnswer(view().final.attempter, 'zzqqxx yanlış');
    if (room().final.verdict !== false) problems.push('yanlış cevap doğru sayıldı');
    await next();
    opens.push(openCount());
  }
  if (!(opens[1]! > 0 && opens[1]! >= opens[0]!)) problems.push(`harfler açılmadı: ${opens.join('→')}`);
  const typed = fq.aliases?.[0] ?? fq.answer;
  room().finalAnswer(view().final.attempter, typed);
  if (room().final.verdict !== true) problems.push('kabul edilen yazım doğru sayılmadı');
  console.log(`final akışı: soru geldi, açılan harf ${opens.join('→')}, ${fq.aliases?.length ? 'kabul edilen yazım' : 'cevap'} doğru sayıldı`);
  // bankadaki her final sorusunda cevap ve kabul edilen yazımların hepsi doğru sayılır
  const { isFinalCorrect } = await import('../server/game/final.js');
  let bad = 0, n = 0;
  for (const c of finals) for (const q of bank.byCategory.get(c.id) ?? []) for (const t of [q.answer as string, ...(q.aliases ?? [])]) (n++, isFinalCorrect(t, q.answer as string, q.aliases ?? []) || bad++);
  if (bad) problems.push(`${bad} yazım doğru sayılmadı`);
  console.log(`kabul edilen yazım denetimi: ${n} yazım, ${bad} hata`);
}
if (board.length !== 10) problems.push('tahtada 10 kategori yok: ' + board.length);
for (const id of finals.slice(-3).map((c) => c.id)) if (board.includes(id)) problems.push('kapalı kategori tahtada: ' + id);
console.log(`tahta: ${board.length} kategori, açık aday ${finals.length - 3}`);
console.log(problems.length ? 'SORUNLAR:\n- ' + problems.join('\n- ') : 'sorun yok');
if (errors.length) console.log('sayfa hataları:\n- ' + errors.join('\n- '));
for (const s of [ctl, ...bots]) s.close();
await browser.close();
server.io.close();
server.http.close();
process.exit(problems.length || errors.length ? 1 : 0);
