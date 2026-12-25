// Canlıda botlarla tam oyun (yalnız test kategorileri): klasik, eğlence, Kim Yazdı?, Çoğunluk, sayı, final.
// Kullanım: BASE=https://... HOST_PASSWORD=... npx tsx scripts/live-game.ts  (soru metni yazdırılmaz)
import type { HostView, PlayerPublic } from '../shared/protocol.js';
import { emit, LoadTarget, nextView, ok, sleep, type Client } from './load-client.js';

const base = process.env.BASE ?? 'http://127.0.0.1:3310';
const invite = process.env.HOST_PASSWORD;
if (!invite) throw new Error('HOST_PASSWORD gerekli');
const target = new LoadTarget(base);
const cookie = await target.register(invite);
const host = await target.socket(cookie);
const views = new Map<number, HostView>();
let roster: PlayerPublic[] = [];
host.on('state', (v: HostView) => views.set(v.stepId, v));
host.on('roster', (r: PlayerPublic[]) => { roster = r; });
const created = ok(await emit(host, 'host:create'), 'create');
const code = created.code;
ok(await emit(host, 'host:settings', {
  mode: 'rounds', durationSec: 15, recordGame: false,
  rounds: [
    { kind: 'classic', count: 5, categories: ['test-sorulari'], golden: false, preset: 'balanced' },
    { kind: 'fun', count: 5, categories: ['test-eglence'], golden: false, preset: 'balanced' },
    { kind: 'whose', count: 5, categories: [], golden: false, preset: 'balanced' },
    { kind: 'majority', count: 5, categories: [], golden: false, preset: 'balanced' },
    { kind: 'number', count: 3, categories: [], golden: false, preset: 'balanced' },
    { kind: 'final', count: 4, categories: [], golden: false, preset: 'balanced' },
  ],
} as never), 'settings');
// SHOTS=klasör: aynı host oturumuyla TV ekranını izleyip sayı sonucu ve spikerli sıralamayı çeker
const shotsDir = process.env.SHOTS;
const tv = shotsDir ? await (async () => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
  const u = new URL(base);
  const [name, value] = cookie.split('=');
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, ...(process.env.HOST_HEADER ? { extraHTTPHeaders: { host: process.env.HOST_HEADER } } : {}) });
  await ctx.addCookies([{ name: name!, value: value!, domain: u.hostname, path: '/' }]);
  await ctx.addInitScript((c) => localStorage.setItem('quizmas.hostRoom', JSON.stringify(c)), code);
  const page = await ctx.newPage();
  await page.goto(`${base}/host`);
  return { browser, page, shot: async (f: string) => page.screenshot({ path: `${shotsDir}/${f}` }) };
})() : null;
const shot = { number: false, board: false };
const bots: { id: string; name: string; s: Client }[] = [];
for (let i = 0; i < 6; i++) {
  const s = await target.socket();
  const name = `Bot ${i + 1}`;
  const j = ok(await emit(s, 'player:join', { code, nickname: name }), 'join');
  for (const slot of [0, 1]) await (emit as any)(s, 'player:whose-answer', { slot, text: `Test cevabı ${i + 1}.${slot + 1}` });
  bots.push({ id: j.playerId, name, s });
}
const started = Date.now();
ok(await emit(host, 'host:start'), 'start');
let processed = created.state.stepId;
const intros: string[] = [];
const reveals: Record<string, number> = {};
let answered = 0;
const next = async (v: HostView) => { ok(await emit(host, 'host:next', { stepId: v.stepId }), `next ${v.phase}`); };
for (;;) {
  const v = await nextView(() => {
    const ks = [...views.keys()].filter((k) => k > processed).sort((a, b) => a - b);
    return ks.length ? views.get(ks[0]!) : undefined;
  }, `step ${processed + 1}`, 60_000);
  processed = v.stepId;
  const latest = () => views.get(Math.max(...views.keys()))!;
  switch (v.phase) {
    case 'round': intros.push(v.round.kind); await next(v); break;
    case 'question': {
      const q = v.question;
      await Promise.all(bots.map(async (b, k) => {
        if (q.tiebreak && !q.tiebreak.includes(b.id)) return;
        const r = q.type === 'number'
          ? await emit(b.s, 'player:guess', { index: q.index, value: 100 + k * 37 })
          : await emit(b.s, 'player:answer', { index: q.index, choice: k % q.options.length });
        if ((r as any).ok) answered++;
      }));
      break;
    }
    case 'reveal': {
      const kind = intros.at(-1) ?? 'unknown';
      if (tv && !shot.number && kind === 'number' && (v as any).number?.stage === 'count' && latest().stepId === v.stepId) {
        await sleep(13_000);
        await tv.shot('canli-sayi-sonucu.png');
        shot.number = true;
      }
      if (latest().stepId === v.stepId) {
        reveals[kind] = (reveals[kind] ?? 0) + 1;
        await sleep(kind === 'number' ? 1500 : 2500);
        if (latest().stepId === v.stepId) await next(v).catch(() => {});
      }
      break;
    }
    case 'leaderboard':
      if (tv && !shot.board && (v as any).headline && (v as any).top?.length >= 6) {
        await sleep(3000);
        await tv.shot('canli-siralama-spiker.png');
        shot.board = true;
      }
      await sleep(1200); if (latest().stepId === v.stepId) await next(v); break;
    case 'final-board': {
      const cell = v.final.board.find((c) => c.available && !c.taken)!;
      const picker = bots.find((b) => b.id === v.final.picker)!;
      ok(await emit(picker.s, 'player:final-pick', { category: cell.id }), 'final pick');
      break;
    }
    case 'final-say': {
      const a = bots.find((b) => b.id === v.final.attempter)!;
      ok(await emit(a.s, 'player:final-answer', { text: 'bot' }), 'final answer');
      break;
    }
    case 'final-judge':
      if (!v.final.overridden) ok(await emit(host, 'host:final-override', { stepId: v.stepId, accept: v.final.attempt >= 2 } as never), 'override');
      else await next(v);
      break;
    case 'final-reveal': case 'final-tie': await sleep(800); await next(v); break;
    case 'podium': {
      const top = v.ranking.slice(0, 3).map((r) => `${r.nickname} ${r.score}`);
      console.log(JSON.stringify({ code, rounds: intros, reveals, answered, players: roster.length, podium: top, seconds: Math.round((Date.now() - started) / 1000), verdict: 'pass' }));
      await emit(host, 'host:end').catch(() => {});
      // bot odası kapatılır (canlıda açık oda kalmasın)
      await emit(host, 'host:close').catch(() => {});
      for (const b of bots) b.s.disconnect();
      if (tv) await tv.browser.close();
      host.disconnect();
      await sleep(500);
      process.exit(0);
    }
    case 'lobby': throw new Error('lobiye döndü');
    default: break;
  }
}
