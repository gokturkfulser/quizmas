// Sıkı ekran denetimi: her buton ve yazı görünür alanın içinde, üst üste binmiyor, kendi kutusunda kesilmiyor.
// 6 turluk akış (klasik, eğlence, Kim Yazdı?, Çoğunluk, sayı, final) · 15 oyuncu · yalnız test içeriği.
// Kullanım: npm run build:client && VW=1920 VH=1080 npx tsx scripts/screens-audit.ts [çıktı]
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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
const VW = Number(process.env.VW ?? 1920);
const VH = Number(process.env.VH ?? 1080);
const root = findRoot();
const theme = parseUiTheme(process.env.UI_THEME ?? 'studio');
// PLAYERS: oyuncu sayısı (telefon dahil, varsayılan 15) · VOTE: mixed | same | diff (kişi sorularında oy dağılımı)
const PLAYERS = Number(process.env.PLAYERS ?? 15);
const VOTE = process.env.VOTE ?? 'mixed';
const out = resolve(process.argv[2] ?? join(root, 'artifacts', PLAYERS === 15 && VOTE === 'mixed' ? `audit-${theme}-${VW}x${VH}` : `audit-${theme}-${VW}x${VH}-p${PLAYERS}-${VOTE}`));
mkdirSync(out, { recursive: true });
const INVITE = 'davet-' + Math.random().toString(36).slice(2);
const tmp = mkdtempSync(join(tmpdir(), 'qm-audit-'));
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
const server = createServer({
  config: { port: 0, hostPassword: INVITE, publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'hosts.json'), uiTheme: theme },
  bank,
  stats: nullStats,
  recordGames: false,
  timings: { answerGraceMs: 300, countdownMs: 1200, goldenMs: 900, revealMs: 3500 },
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

export const AUDIT = `(() => {
  const out = [];
  const W = innerWidth, H = innerHeight;
  // sayı turu: kazanan kartı (çerçeve halkası dahil) yandaki tahmin kartlarına binmez
  for (const card of document.querySelectorAll('.nsc-spot-card')) {
    const c = card.getBoundingClientRect(), ring = 6;
    for (const o of document.querySelectorAll('.nsc-open, .nsc-card')) {
      if (card.contains(o)) continue;
      const b = o.getBoundingClientRect();
      if (b.width < 2 || parseFloat(getComputedStyle(o).opacity) < 0.05 || getComputedStyle(o).visibility === 'hidden') continue;
      const x = Math.min(c.right + ring, b.right) - Math.max(c.left - ring, b.left), y = Math.min(c.bottom + ring, b.bottom) - Math.max(c.top - ring, b.top);
      if (x > 1 && y > 1) { out.push('kazanan kartı yandaki karta biniyor'); break; }
    }
  }
  // spiker başlığı: 1920 genişlikte en az 48px, tek satır
  for (const h of document.querySelectorAll('[data-headline]')) {
    const fs = parseFloat(getComputedStyle(h).fontSize), lh = parseFloat(getComputedStyle(h).lineHeight) || fs * 1.2;
    if (W >= 1900 && fs < 47.5) out.push('spiker başlığı küçük: ' + Math.round(fs) + 'px');
    if (h.getBoundingClientRect().height > lh * 1.5) out.push('spiker başlığı iki satır');
    if (h.scrollWidth > h.clientWidth + 1) out.push('spiker başlığı sığmıyor');
  }
  const hiddenBy = (el) => { for (let a = el; a; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return true; } return false; };
  const skip = (el) => el.closest('[aria-hidden=true],.st-decor,.backdrop,svg,.sr-only,[data-audit-skip],canvas');
  const items = [];
  for (const el of document.querySelectorAll('button,a,input,textarea,h1,h2,h3,p,span,li,label,div,b,strong,kbd')) {
    if (skip(el)) continue;
    const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const ctl = el.matches('button,a,input,textarea');
    if (!own && !ctl) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (hiddenBy(el)) continue;
    const label = ((ctl ? el.getAttribute('aria-label') : '') || el.textContent || el.value || '').trim().replace(/\\s+/g, ' ').slice(0, 28);
    // kayan panelin görünmeyen kısmındaki öğe: yalnız ulaşılabilirlik denetlenir, çakışma sayılmaz
    let hiddenInScroller = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (/auto|scroll/.test(cs.overflowX + cs.overflowY) && (a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1)) {
        const s = a.getBoundingClientRect();
        if (r.bottom > s.bottom + 1 || r.top < s.top - 1 || r.right > s.right + 1 || r.left < s.left - 1) hiddenInScroller = true;
        break;
      }
    }
    items.push({ el, r, ctl, own, label, hiddenInScroller });
  }
  for (const it of items) {
    const { el, r, label } = it;
    let scroller = null, clip = null;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const ov = cs.overflowX + ' ' + cs.overflowY;
      if (/auto|scroll/.test(ov) && (a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1)) { scroller = a; break; }
      if (!clip && /hidden|clip/.test(ov)) clip = a;
    }
    if (scroller) {
      const s = scroller.getBoundingClientRect();
      if (s.left < -1 || s.top < -1 || s.right > W + 1 || s.bottom > H + 1) out.push('kayan panel ekran dışı: ' + label);
    } else {
      // telefonda sayfa dikey kayar (aşağıdaki öğeye kaydırılarak ulaşılır); yalnız yatay taşma hata
      const docScroll = window.__auditDocScroll;
      if (r.left < -1 || r.right > W + 1 || (!docScroll && (r.top < -1 || r.bottom > H + 1))) out.push('ekran dışı: ' + label);
      if (clip && !(docScroll && clip === document.documentElement)) { const c = clip.getBoundingClientRect(); if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) out.push('kutusundan taşıp kesik: ' + label); }
    }
    if (it.own) {
      const cs = getComputedStyle(el);
      if (cs.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) out.push('kesilen yazı: ' + label);
      if (cs.webkitLineClamp !== 'none' && cs.webkitLineClamp && el.scrollHeight > el.clientHeight + 2) out.push('kesilen satır: ' + label);
    }
  }
  // üst üste binme: iç içe olmayan yazı/buton çiftleri
  // hareket hâlindeki öğe (kayan kart vb.) anlık çakışma sayılmaz; animasyon bitince yerine oturur
  const moving = (el) => { for (let a = el, d = 0; a && d < 5; a = a.parentElement, d++) if (a.getAnimations && a.getAnimations().some((x) => x.playState === 'running' && x.effect && x.effect.getKeyframes().some((k) => k.transform || k.translate || k.left || k.top))) return true; const t = getComputedStyle(el.closest('[style*="transition"]') || el).transitionProperty; return false; };
  const leafs = items.filter((i) => (i.own || i.ctl) && !i.hiddenInScroller && !moving(i.el));
  for (let i = 0; i < leafs.length; i++) for (let j = i + 1; j < leafs.length; j++) {
    const a = leafs[i], b = leafs[j];
    if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
    // kazanan spotu bilerek kartların üstüne açılır
    if (!!a.el.closest('.nsc-spot') !== !!b.el.closest('.nsc-spot')) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
    const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 3 && y > 3) out.push('üst üste: ' + a.label + ' / ' + b.label);
  }
  return [...new Set(out)].slice(0, 14);
})()`;

const shot = async (p: Page, name: string, wait = 900) => {
  await sleep(wait);
  await p.evaluate('document.fonts.ready');
  await p.evaluate(`window.__auditDocScroll = ${p === phone}`);
  await p.screenshot({ path: join(out, `${name}.png`) });
  const bad = (await p.evaluate(AUDIT)) as string[];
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
const set = await emit(ctl, 'host:settings', {
  mode: 'rounds',
  durationSec: 30,
  rounds: [
    { kind: 'classic', count: 5, categories: ['test-sorulari'], preset: 'balanced', golden: false },
    { kind: 'fun', count: 5, categories: ['test-eglence'], preset: 'balanced', golden: false },
    ...(PLAYERS >= 4 ? [
      { kind: 'whose', count: 5, categories: [], preset: 'balanced', golden: false },
      { kind: 'majority', count: 5, categories: [], preset: 'balanced', golden: false },
    ] : []),
    { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
    { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
  ],
});
if (!set.ok) throw new Error('ayar ' + set.message);
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
if (PLAYERS >= 4) await phone.waitForSelector('[data-whose-form]');
else await phone.waitForTimeout(1500);
const BASE_NAMES = ['Mehmetcan Akyol', 'Ayşegül Işıkçı', 'Bora', 'Cem', 'Deniz Yıldız', 'Şükrü Öztürk', 'İrem', 'Gizem Çağlar', 'Hakan', 'Zeynep Ünal', 'Kaan', 'Özge Şahin', 'Ufuk', 'Ece', 'Abdurrahman Çeli', 'Gülşen Karaağaçl', 'Ozan', 'Leyla Nur Öztürk', 'Tuna', 'Çağrı Barışoğlu'];
const NAMES = Array.from({ length: Math.max(1, PLAYERS - 1) }, (_, k) => BASE_NAMES[k] ?? `Oyuncu${String(k + 1).padStart(2, '0')} Uzunad`);
const bots: Socket[] = [];
for (const [i, n] of NAMES.entries()) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  await emit(s, 'player:join', { code, nickname: n });
  // her dördüncü bot Kim Yazdı? cevabı yazmaz (yine de aday olur)
  if (PLAYERS >= 4 && i % 4 !== 3) for (const slot of [0, 1]) await emit(s, 'player:whose-answer', { slot, text: `Test cevap ${i + 1}-${slot + 1}` });
  bots.push(s);
}
if (PLAYERS >= 4) {
  await phone.locator('[data-whose-form] form').first().locator('input').fill('Test telefon cevabı');
  await phone.locator('[data-whose-form] form').first().locator('button[type=submit]').click();
}
await shot(phone, 'p01-lobi-kisisel', 600);
await host.locator('body').click({ position: { x: 3, y: 3 } });
await shot(host, 't01-lobi-15-oyuncu-6-tur', 1200);
await emit(ctl, 'host:start');

const players = () => [...room()['players'].values()] as any[];
const seen = new Set<string>();
const once = async (key: string, fn: () => Promise<void>) => {
  if (seen.has(key)) return;
  seen.add(key);
  await fn();
};
for (let guard = 0; guard < 600 && room().phase !== 'podium'; guard++) {
  const ph = room().phase;
  const q = room().questions[room().index];
  const v = room().view();
  if (ph === 'round') {
    await once(`round-${v.round.kind}`, async () => {
      await shot(host, `t02-tur-${v.round.no}-${v.round.kind}`, 2600);
      if (v.round.kind === 'classic') await shot(phone, 'p02-tur', 0);
    });
    if (v.round.kind === 'final') break;
    await next();
  } else if (ph === 'question') {
    const type = q.number ? 'number' : q.public.type;
    const social = type === 'whose' || type === 'majority';
    const tag = social && q.social?.kind === 'majority' && q.social.among ? 'aramizda' : type;
    if (q.number) {
      // yarısı tahmin etsin → tahmin toplanırken ekranı
      const A = q.number.answer as number;
      players().forEach((p, k) => { if (k % 2 === 0) try { room().guess(p.id, q.public.index, Math.max(0, Math.round(A + (k - 7) * Math.max(1, A * 0.01)))); } catch {} });
      await once('number-wait', async () => {
        await shot(host, 't10-sayi-tahmin-toplaniyor', 1200);
      });
      players().forEach((p, k) => { if (k % 2 === 1) try { room().guess(p.id, q.public.index, Math.max(0, Math.round(A + (k - 7) * Math.max(1, A * 0.013)))); } catch {} });
    } else {
      await once(`q-${tag}`, async () => {
        await shot(host, `t03-soru-${tag}`, 1400);
        await shot(phone, `p03-soru-${tag}`, 0);
      });
      for (const [k, p] of players().entries()) {
        const n = q.public.options.length;
        const people = !!q.public.social && 'choices' in q.public.social && !!q.public.social.choices;
        const self = people ? (q.public.social as any).choices.findIndex((c: any) => c.id === p.id) : -1;
        let c = social ? (people && VOTE === 'same' ? 0 : people && VOTE === 'diff' ? (self + 1) % n : k % n) : k % 3 ? q.answerIndex : (q.answerIndex + 1) % n;
        if (q.social?.kind === 'whose' && c === self) c = (c + 1) % n;
        try { room().answer(p.id, q.public.index, c); } catch {}
      }
    }
    for (let g = 0; g < 30 && room().phase === 'question'; g++) await sleep(100);
    if (room().phase === 'question') await emit(ctl, 'host:close-answers', { stepId: room().view().stepId });
  } else if (ph === 'reveal') {
    if (q.number) {
      await once('number-reveal', async () => {
        await shot(host, 't11-sayi-tahminler', 2600);
        await next();
        await shot(host, 't12-sayi-sayac', 2600);
        await shot(host, 't13-sayi-dogru-cevap', 3400);
        await shot(phone, 'p11-sayi-sonuc', 0);
        await shot(host, 't14-sayi-kazanan', 5800);
      });
      while (room().phase === 'reveal') await next();
    } else {
      const tag = q.social?.kind === 'majority' && q.social.among ? 'aramizda' : q.public.type;
      await once(`r-${tag}`, async () => {
        await shot(host, `t04-acilis-${tag}-1`, 1000);
        await shot(host, `t05-acilis-${tag}-2`, 1900);
        await shot(phone, `p04-sonuc-${tag}`, 0);
      });
      // sosyal sonuç kendiliğinden geçmez: Devam
      if (room().phase === 'reveal' && room().questions[room().index]?.social) await next();
      for (let g = 0; g < 60 && room().phase === 'reveal'; g++) await sleep(100);
    }
  } else if (ph === 'leaderboard') {
    await once(`lb-${room().roundIdx}`, async () => {
      if (room().roundIdx <= 2) {
        await shot(host, `t06-siralama-tur${room().roundIdx + 1}`, 2600);
        await shot(phone, `p06-siralama-tur${room().roundIdx + 1}`, 0);
      }
    });
    await next();
  } else await sleep(150);
}
await emit(ctl, 'host:end');
for (let g = 0; g < 40 && room().phase !== 'podium'; g++) await sleep(100);
await shot(host, 't20-podyum', 3800);
await shot(phone, 'p20-podyum', 0);
writeFileSync(join(out, 'problems.json'), JSON.stringify({ viewport: `${VW}x${VH}`, problems, errors }, null, 1));
ctl.disconnect();
bots.forEach((b) => b.disconnect());
await browser.close();
server.http.close();
console.log(problems.length || errors.length ? `SORUNLAR (${problems.length + errors.length}):\n- ${[...problems, ...errors].join('\n- ')}` : '✓ sorun yok');
process.exit(0);
