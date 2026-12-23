// 8 sahte oyuncuyla uçtan uca oyun simülasyonu.
// Kullanım: npm run simulate   (sunucuyu süreç içinde, kısa geçiş süreleriyle başlatır)
// Doğrulananlar: sunucu ölçümlü hız puanı, seri bonusu, sıralama, çift cevap, tolerans penceresi,
// oyun ortası reconnect (puan/seri korunur), reveal öncesi cevap sızıntısı yok.
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, PlayerView, ServerToClientEvents } from '../shared/protocol.js';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { compareStandings, multiplierFor, questionPoints, streakBonus } from '../server/game/scoring.js';
import type { StatEntry } from '../server/game/stats.js';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
const PASSWORD = 'sim';
const DURATION = 15;
const QUESTIONS = Number(process.env.SIM_QUESTIONS ?? 10) as 10 | 15 | 20; // SIM_QUESTIONS=20: test bankasının dört tipi de gelir
const GRACE = 400;

const statRows: StatEntry[] = [];
const server = createServer({
  // Yalnızca test kategorisi (TEST_MODE): loglara gerçek soru metni girmez; test oyunu istatistiğe yazılmamalı
  config: { port: 0, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), testMode: true, statsFile: null },
  stats: { record: (e: StatEntry) => statRows.push(e) },
  serveClient: false,
  timings: { answerGraceMs: GRACE, readScale: 0.25 },
});
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emit = <T = any>(s: C, ev: string, ...args: unknown[]): Promise<T> => new Promise((res) => (s.emit as any)(ev, ...args, res));
const sock = (cookie?: string) =>
  new Promise<C>((res, rej) => {
    const s: C = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: cookie ? { cookie } : undefined });
    s.once('connect', () => res(s));
    s.once('connect_error', rej);
  });

const problems: string[] = [];
const check = (ok: boolean, msg: string) => {
  if (!ok) problems.push(msg);
};

// ------------------------------------------------------------------ host
const login = await fetch(`${url}/api/host/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD }),
});
const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
const host = await sock(cookie);
const { code } = await emit(host, 'host:create');
const set = await emit(host, 'host:settings', { categories: ['test-sorulari'], questionCount: QUESTIONS, durationSec: DURATION, preset: 'balanced', golden: true });
if (!set.ok) throw new Error(set.message);
console.log(`oda ${code} · ${url}`);

// ------------------------------------------------------------------ botlar
type Style = 'hızlı' | 'yavaş' | 'rastgele' | 'çiftTık' | 'kopan' | 'geç' | 'bilgin' | 'şanssız';
interface Bot {
  name: string;
  style: Style;
  s: C;
  token: string;
  id: string;
  accuracy: number;
  answers: Map<number, { choice: number; delay: number; accepted: boolean }>;
  reveals: Map<number, PlayerView & { phase: 'reveal' }>;
  sawAnswerEarly: boolean;
  doubleRejected: number;
  lateRejected: number;
}
const styles: [string, Style, number][] = [
  ['Ayşe', 'hızlı', 0.8],
  ['Bora', 'yavaş', 0.7],
  ['Cem', 'rastgele', 0.25],
  ['Deniz', 'çiftTık', 0.75],
  ['Ece', 'kopan', 0.8],
  ['Fırat', 'geç', 1],
  ['Gül', 'bilgin', 1],
  ['Hakan', 'şanssız', 0],
];

let truth = new Map<number, number>(); // indeks → doğru şık (yalnızca sim doğrulaması için, sunucu iç state'inden)
const lockTried = new Set<number>();
let lockRejected = 0;
const room = () => server.manager.get(code) as any;

function wire(bot: Bot) {
  bot.s.on('state', (v: any) => {
    if (v.phase === 'question' || v.phase === 'countdown' || v.phase === 'reading') {
      if (JSON.stringify(v).includes('answerIndex')) bot.sawAnswerEarly = true;
    }
    // Okuma kilidi: şık metni gelmemeli; kilitteyken basmaya çalışan "hızlı" bot reddedilmeli
    if (v.phase === 'reading' && v.question.options.some((o: string) => o !== '')) bot.sawAnswerEarly = true;
    if (v.phase === 'question' && v.me.answered === null && !bot.answers.has(v.question.index)) void play(bot, v);
    if (v.phase === 'reveal') bot.reveals.set(v.index, v);
  });
}

async function play(bot: Bot, v: any) {
  const idx: number = v.question.index;
  const live = room().questions[idx];
  const answerIndex: number = live.answerIndex;
  const n: number = live.public.options.length;
  const dur: number = live.public.durationMs;
  truth.set(idx, answerIndex);
  const correct = Math.random() < bot.accuracy;
  const choice = correct ? answerIndex : (answerIndex + 1 + Math.floor(Math.random() * (n - 1))) % n;
  let delay = 200 + Math.random() * 2500;
  if (bot.style === 'hızlı') delay = 150 + Math.random() * 400;
  if (bot.style === 'yavaş') delay = 4000 + Math.random() * 3000;
  if (bot.style === 'geç' && idx === 2) delay = dur + 200; // tolerans içinde → kabul, 500 × çarpan
  if (bot.style === 'geç' && idx === 3) delay = dur + GRACE + 300; // tolerans dışı → red (zor soruda süre +5 sn)
  if (bot.style === 'kopan' && idx === 4) return; // bu soruda koparak hiç cevap vermeyecek
  bot.answers.set(idx, { choice, delay, accepted: false });
  await sleep(delay);
  const r = await emit(bot.s, 'player:answer', { index: idx, choice });
  bot.answers.get(idx)!.accepted = r.ok;
  if (!r.ok && r.error === 'too_late') bot.lateRejected++;
  if (bot.style === 'çiftTık') {
    const r2 = await emit(bot.s, 'player:answer', { index: idx, choice: (choice + 1) % n });
    if (!r2.ok && r2.error === 'already_answered') bot.doubleRejected++;
  }
}

const bots: Bot[] = [];
for (const [name, style, accuracy] of styles) {
  const s = await sock();
  const j = await emit(s, 'player:join', { code, nickname: name });
  if (!j.ok) throw new Error(j.message);
  const bot: Bot = { name, style, s, token: j.token, id: j.playerId, accuracy, answers: new Map(), reveals: new Map(), sawAnswerEarly: false, doubleRejected: 0, lateRejected: 0 };
  wire(bot);
  bots.push(bot);
}
const dup = await emit(await sock(), 'player:join', { code, nickname: 'GÜL' });
check(!dup.ok && dup.error === 'nickname_taken', 'aynı isim reddedilmedi');

// Kopan bot: 4. sorunun başında bağlantıyı keser, reveal'den sonra token ile döner.
const kopan = bots.find((b) => b.style === 'kopan')!;
let kopanBefore: { score: number; streak: number } | null = null;
const next = async (h: C, v: { phase: string; stepId: number }) => {
  const r = await emit(h, 'host:next', { stepId: v.stepId });
  if (!r.ok) throw new Error(`host:next (${v.phase}): ${r.message}`);
};
const finished = new Promise<any>((resolve, reject) => {
  const attach = (h: C) => h.on('state', (v: any) => {
    void drive(h, v).catch(reject);
  });
  const drive = async (h: C, v: any) => {
    if (v.phase === 'question' && v.question.index === 4 && !kopanBefore) {
      const me = room().playerView(kopan.id).me;
      kopanBefore = { score: me.score, streak: me.streak };
      kopan.s.disconnect();
    }
    if (v.phase === 'question' && v.question.index === 6 && h === host) {
      h.disconnect();
      const h2 = await sock(cookie);
      attach(h2);
      const w = await emit(h2, 'host:watch', { code });
      check(w.ok && w.state.phase === 'question' && w.state.question.index === 6, 'host yenilemesi sonrası state korunmadı');
      console.log('↺ host yeniledi, oyun devam ediyor');
    }
    if (v.phase === 'reading') {
      const idx = v.question.index;
      const fast = bots.find((b) => b.style === 'hızlı')!;
      lockTried.add(idx);
      const r = await emit(fast.s, 'player:answer', { index: idx, choice: 0 });
      if (!r.ok && r.error === 'question_locked') lockRejected++;
      else problems.push(`kilit sırasında cevap kabul edildi (soru ${idx + 1})`);
      await next(h, v);
    }
    if (v.phase === 'leaderboard' && v.index === 4 && kopan.s.disconnected) {
      kopan.s = await sock();
      wire(kopan);
      const back = await emit(kopan.s, 'player:resume', { code, token: kopan.token });
      if (!back.ok) throw new Error(`player:resume: ${back.message}`);
      check(back.playerId === kopan.id, 'kopan bot aynı oyuncu olarak dönemedi');
      check(back.state.me.score === kopanBefore!.score, `kopan bot puanı değişti: ${kopanBefore!.score} → ${back.state.me.score}`);
      check(back.state.me.streak === 0, 'kopan botun serisi cevapsız soruda sıfırlanmalıydı');
      console.log(`↺ ${kopan.name} geri döndü · puan ${back.state.me.score} korundu`);
    }
    if (v.phase === 'reveal' && v.index === 3) {
      // Tolerans dışı deneme, bu sorunun reveal'i sırasında sunucuya ulaşsın.
      await sleep(500);
    }
    if (['golden', 'countdown', 'reveal', 'leaderboard'].includes(v.phase)) await next(h, v);
    if (v.phase === 'podium') resolve(v);
  };
  attach(host);
});

const t0 = Date.now();
await emit(host, 'host:start');
const podium = await finished;
console.log(`oyun bitti · ${((Date.now() - t0) / 1000).toFixed(1)} sn`);

// ------------------------------------------------------------------ doğrulama
for (const bot of bots) {
  let streak = 0;
  let total = 0;
  for (let i = 0; i < QUESTIONS; i++) {
    const rv = bot.reveals.get(i);
    if (!rv) {
      if (!(bot === kopan && i === 4)) problems.push(`${bot.name}: ${i}. reveal alınmadı`);
      // kopan bot cevapsız: sunucuda 0 puan
      streak = 0;
      continue;
    }
    const a = bot.answers.get(i);
    const last = rv.me.last!;
    check(rv.answerIndex === truth.get(i), `${bot.name}/${i}: reveal answerIndex tutarsız`);
    const accepted = !!a?.accepted;
    const correct = accepted && a!.choice === rv.answerIndex;
    check(last.correct === correct, `${bot.name}/${i}: doğru/yanlış tutarsız`);
    streak = correct ? streak + 1 : 0;
    check(last.bonus === (correct ? streakBonus(streak) : 0), `${bot.name}/${i}: seri bonusu ${last.bonus}, beklenen ${streakBonus(streak)}`);
    const q = room().questions[i];
    const mult = multiplierFor(q.difficulty, q.public.golden, q.public.type);
    check(last.multiplier === mult, `${bot.name}/${i}: çarpan ${last.multiplier}, beklenen ${mult}`);
    if (correct) {
      // İstemci gecikmesine göre beklenen puan (sunucu ölçer; yerel ağda ±25×çarpan sapma kabul)
      const expected = questionPoints(true, a!.delay, q.public.durationMs, q.difficulty, q.public.golden, q.public.type);
      check(
        Math.abs(last.points - expected) <= 25 * mult && last.points <= Math.round(1000 * mult) && last.points >= Math.round(650 * mult),
        `${bot.name}/${i}: puan ${last.points}, beklenen ≈${expected}`,
      );
      check(last.speed >= 650 && last.speed <= 1000 && last.points === Math.round(last.speed * mult), `${bot.name}/${i}: döküm tutarsız (hız ${last.speed} × ${mult} ≠ ${last.points})`);
    } else check(last.points === 0, `${bot.name}/${i}: yanlış/cevapsız ama puan ${last.points}`);
    total += last.gained;
  }
  const final = podium.ranking.find((r: any) => r.id === bot.id);
  check(final.score === total, `${bot.name}: final ${final.score} ≠ reveal toplamı ${total}`);
  check(!bot.sawAnswerEarly, `${bot.name}: reveal öncesi answerIndex gördü`);
}
const deniz = bots.find((b) => b.style === 'çiftTık')!;
check(deniz.doubleRejected === QUESTIONS, `çift tık: ${deniz.doubleRejected}/${QUESTIONS} reddedildi`);
const gec = bots.find((b) => b.style === 'geç')!;
const q2 = room().questions[2];
check(
  gec.answers.get(2)!.accepted && gec.reveals.get(2)!.me.last!.points === Math.round(650 * multiplierFor(q2.difficulty, q2.public.golden, q2.public.type)),
  `tolerans içi geç cevap kabul edilmedi ya da 650×çarpan değil (${gec.reveals.get(2)?.me.last?.points})`,
);
check(!gec.answers.get(3)!.accepted && gec.lateRejected === 1, 'tolerans dışı geç cevap reddedilmedi');
check(lockRejected > 0 && lockRejected === lockTried.size, `okuma kilidi: ${lockRejected}/${lockTried.size} erken cevap reddedildi`);
const ranking: any[] = podium.ranking;
check(ranking.every((r, i) => i === 0 || compareStandings(ranking[i - 1], r) <= 0), 'sıralama puan → doğru → süre kuralına uymuyor');
check(ranking.every((r, i) => r.rank === (i > 0 && compareStandings(ranking[i - 1], r) === 0 ? ranking[i - 1].rank : i + 1)), 'rank hatalı');
const hakan = podium.ranking.find((r: any) => r.nickname === 'Hakan');
check(hakan.score === 0, 'hep yanlış yapan botun puanı 0 değil');

// v2: tipler, zorluk, altın soru, istatistik
const qs: any[] = room().questions;
const types = qs.reduce((m: Record<string, number>, q) => ((m[q.public.type] = (m[q.public.type] ?? 0) + 1), m), {});
const diffs = qs.reduce((m: Record<string, number>, q) => ((m[q.difficulty] = (m[q.difficulty] ?? 0) + 1), m), {});
check(qs.every((q) => q.id.startsWith('test-')), 'test dışı soru seçildi');
check(qs.at(-1).public.golden && qs.at(-1).difficulty !== 'easy', 'son soru orta/zor altın soru değil');
check(qs.every((q) => q.public.durationMs === DURATION * 1000 + (q.difficulty === 'hard' ? 5000 : 0)), 'zor soru +5 sn uygulanmadı');
if (QUESTIONS === 20) check(['mcq', 'tf', 'flag', 'emoji'].every((t) => (types[t] ?? 0) > 0), `20 soruda dört tip de gelmedi: ${JSON.stringify(types)}`);
check(statRows.length === 0, `test oyunu istatistiğe yazıldı (${statRows.length} satır)`);
console.log(`\ntipler ${JSON.stringify(types)} · zorluk ${JSON.stringify(diffs)} · altın soru: ${qs.at(-1).difficulty} · istatistik satırı: ${statRows.length}`);
console.log('soru sırası (zorluk): ' + qs.map((q) => ({ easy: 'K', medium: 'O', hard: 'Z' })[q.difficulty as string]).join(' '));

console.log('\nSıralama');
for (const r of podium.ranking) console.log(`  ${String(r.rank).padStart(2)}. ${r.nickname.padEnd(6)} ${String(r.score).padStart(6)}`);
console.log(problems.length ? `\n✗ ${problems.length} sorun:\n- ${problems.join('\n- ')}` : '\n✓ Tüm kontroller geçti');

bots.forEach((b) => b.s.disconnect());
await server.close();
process.exit(problems.length ? 1 : 0);
