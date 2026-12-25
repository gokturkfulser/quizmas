// Spiker + yeni cevap açılışı videosu (yalnız test içeriği, gerçek hız).
// Botlar kontrollü cevap verir; her sıralamanın spiker olayı kaydedilir; host sayfası Playwright ile video olarak çekilir,
// ardından ffmpeg ile seçilen bölümler (2 açılış, 5+ farklı olay, sayı sonucu) birleştirilir.
// Çalıştırma: npx tsx scripts/screens-announcer.ts [çıktı klasörü]
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { io as connect } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';
import { EMPTY_SOCIAL } from '../server/game/social.js';
import { ANNOUNCER } from '../shared/quips.js';

process.env.TEST_MODE = 'true';
const VW = 1920;
const VH = 1080;
const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'announcer-video'));
mkdirSync(join(out, 'raw'), { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'qm-ann-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const bank = {
  categories: cats,
  byCategory: new Map([...all.byCategory].filter(([id]) => ids.has(id))),
  byId: new Map([...all.byId].filter(([, q]) => ids.has(q.category))),
  numbers: new Map([...(all.numbers ?? new Map())].filter(([id]) => ids.has(id))),
  social: EMPTY_SOCIAL,
};
const INVITE = 'an-' + Math.random().toString(36).slice(2);
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'h.json'), uiTheme: 'studio' },
  bank,
  stats: nullStats,
  recordGames: false,
  timings: { answerGraceMs: 200, countdownMs: 900, goldenMs: 600, revealMs: 2600 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, recordVideo: { dir: join(out, 'raw'), size: { width: VW, height: VH } } });
const host = await ctx.newPage();
const T0 = Date.now(); // video başlangıcı (yaklaşık)
const at = () => (Date.now() - T0) / 1000;
const errors: string[] = [];
host.on('pageerror', (e) => errors.push(e.message));
await host.goto(`${url}/host`);
// video eşitleme: 0,6 sn tam siyah ekran; ffmpeg blackdetect ile videodaki yeri bulunur
await host.waitForTimeout(600);
await host.evaluate(() => {
  const d = document.createElement('div');
  d.id = 'sync';
  d.style.cssText = 'position:fixed;inset:0;background:#000;z-index:2147483647';
  document.body.appendChild(d);
});
const SYNC = at();
await host.waitForTimeout(700);
await host.evaluate(() => document.getElementById('sync')?.remove());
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
const set = await emit('host:settings', {
  mode: 'rounds',
  durationSec: 0,
  rounds: [
    { kind: 'classic', count: 10, categories: ['test-sorulari'], preset: 'balanced', golden: false },
    { kind: 'fun', count: 5, categories: ['test-eglence'], preset: 'balanced', golden: false },
    { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
    { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
  ],
});
if (!set.ok) throw new Error('ayar ' + set.message);
const NAMES = ['Deniz', 'Ece', 'Mert', 'Zeynep', 'Can', 'Selin', 'Burak', 'Ayşe'];
const bots = NAMES.map((n) => room().join(n).player.id as string);
// soru başına bilen botlar (indeks): olay çeşitliliği için
const PATTERNS: number[][] = [
  [0, 1, 2, 3, 4, 5, 6, 7], // herkes bildi
  [7], // tek bilen
  [], // kimse
  [0, 1, 2, 3, 7], // zirvede eşitlik / yeni lider
  [6], // tek bilen (art arda aynı tür gelmez → başka olay)
  [6, 5, 4], // yükselen
  [6, 5, 4, 3],
  [6, 5, 4, 3, 2],
  [6, 5, 4, 2],
  [6],
  [0, 6],
  [1, 2, 3],
  [7],
  [0, 1, 2, 3, 4, 5, 6, 7],
];
const typeOf = (tpl?: string) => (tpl ? (Object.entries(ANNOUNCER).find(([, v]) => (v as readonly string[]).includes(tpl))?.[0] ?? '?') : 'yok');

await emit('host:start');
const seg: { kind: string; from: number; dur: number; label: string }[] = [];
const boards: { at: number; type: string }[] = [];
let qn = 0;
let revealsShot = 0;
for (let guard = 0; guard < 3000; guard++) {
  const r = room();
  if (r.phase === 'podium' || r.phase.startsWith('final')) break;
  if (r.phase === 'round') {
    await sleep(900);
    await emit('host:next', { stepId: r.view().stepId });
    await sleep(150);
    continue;
  }
  if (r.phase !== 'question') {
    await sleep(60);
    continue;
  }
  const q = r.questions[r.index];
  await sleep(1300);
  if (q.number) {
    // sayı: Deniz tam isabet, diğerleri dağınık
    const ans = q.number.answer as number;
    bots.forEach((b, k) => {
      try {
        r.guess(b, q.public.index, k === 0 ? ans : Math.round(ans * (1 + (k % 2 ? 1 : -1) * (0.05 + k * 0.04))));
      } catch {}
    });
    await emit('host:close-answers', { stepId: r.view().stepId });
    await sleep(1800); // tahminler
    await emit('host:next', { stepId: room().view().stepId }); // sayaç
    const t = at();
    seg.push({ kind: 'number', from: t, dur: 12.5, label: 'sayı sonucu' });
    await sleep(12_800);
    await host.screenshot({ path: join(out, 'sayi-sonucu.png') });
    break;
  }
  const n = q.public.options.length;
  const pat = PATTERNS[qn] ?? [];
  bots.forEach((b, k) => {
    try {
      r.answer(b, q.public.index, pat.includes(k) ? q.answerIndex : (q.answerIndex + 1 + (k % (n - 1))) % n);
    } catch {}
  });
  await emit('host:close-answers', { stepId: r.view().stepId });
  for (let g = 0; g < 100 && room().phase !== 'reveal'; g++) await sleep(20);
  const tr = at();
  const isImg = q.public.type === 'image';
  if ((revealsShot === 0 && !isImg && q.public.type === 'mcq') || (isImg && !seg.some((s) => s.label === 'fotoğraflı açılış'))) {
    seg.push({ kind: 'reveal', from: tr - 0.3, dur: 2.4, label: isImg ? 'fotoğraflı açılış' : 'açılış' });
    revealsShot++;
    await sleep(1700);
    await host.screenshot({ path: join(out, isImg ? 'acilis-foto.png' : 'acilis.png') });
  }
  // şıklı sorunun açılışı revealMs sonra kendiliğinden sıralamaya geçer
  for (let g = 0; g < 400 && room().phase !== 'leaderboard'; g++) await sleep(15);
  const tb = at();
  const head = room().view().headline;
  const type = typeOf(head?.tpl);
  boards.push({ at: tb, type });
  console.log(`soru ${qn + 1}: spiker olayı = ${type}`);
  await sleep(2600);
  if (type !== 'yok' && !boards.slice(0, -1).some((b) => b.type === type)) await host.screenshot({ path: join(out, `siralama-${type}.png`) });
  await sleep(1300);
  qn++;
  await emit('host:next', { stepId: room().view().stepId });
  await sleep(100);
}
await ctx.close();
await browser.close();
server.http.close();

// ilk görülen farklı olaylar (en az 5)
const seen = new Set<string>();
for (const b of boards) if (b.type !== 'yok' && !seen.has(b.type) && seen.size < 6) {
  seen.add(b.type);
  seg.push({ kind: 'board', from: b.at, dur: 3.6, label: b.type });
}
const order = (s: { kind: string }) => ({ reveal: 0, board: 1, number: 2 })[s.kind as 'reveal'] ?? 3;
const chosen = seg.sort((a, b) => order(a) - order(b) || a.from - b.from);
const raw = readdirSync(join(out, 'raw')).find((f) => f.endsWith('.webm'))!;
const bd = spawnSync('ffmpeg', ['-hide_banner', '-i', join(out, 'raw', raw), '-t', '30', '-vf', 'blackdetect=d=0.3:pix_th=0.04', '-an', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
const blackAt = Number(bd.match(/black_start:([\d.]+)/)?.[1] ?? NaN);
const OFF = Number.isFinite(blackAt) ? blackAt - SYNC : 0;
console.log(`eşitleme: siyah ${blackAt} sn, fark ${OFF.toFixed(2)} sn`);

// Playwright videosu sayfa açılmadan biraz önce başlar; T0 ile arasındaki fark küçük (≤ 0,3 sn)
const parts: string[] = [];
chosen.forEach((s, i) => {
  const p = join(out, `part-${i}.mp4`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(Math.max(0, s.from + OFF)), '-t', String(s.dur), '-i', join(out, 'raw', raw), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '22', '-an', p]);
  parts.push(p);
});
writeFileSync(join(out, 'list.txt'), parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(out, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', join(out, 'spiker-acilis.mp4')]);
const total = chosen.reduce((a, s) => a + s.dur, 0);
writeFileSync(join(out, 'segments.json'), JSON.stringify({ chosen, boards, errors }, null, 1));
console.log(JSON.stringify({ olaylar: [...seen], bolum: chosen.map((s) => s.label), sure: Math.round(total * 10) / 10, hatalar: errors.length }));
process.exit(0);
