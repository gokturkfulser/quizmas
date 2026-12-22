// 8 sahte oyuncuyla 4 turlu uçtan uca simülasyon: Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final.
// Kullanım: npm run simulate   (tek turluk eski akış: npm run simulate:single)
// Doğrulananlar: tur girişleri ve tur sonu genel sıralamaları, şıklı sorularda sunucu ölçümlü hız puanı +
// seri bonusu (sayı tahmini seriyi bozmaz/artırmaz), sayı tahmini puanı (kazanan hepsini alır, tam isabet ×2),
// altın soru yalnızca son normal turun son sorusunda, final: ilk iki kişi, seçim sırası, deneme sırası,
// deneme puanı (1000/900/800/700), host override, ipucu kuralı, puanlar turlar boyunca birikir,
// reveal öncesi hiçbir payload'da cevap (answerIndex, sayı cevabı, final cevabı) yok, reconnect.
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, PlayerView, ServerToClientEvents } from '../shared/protocol.js';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { attempterFor, finalPoints, pickerFor, scoreNumber } from '../server/game/final.js';
import { compareStandings, multiplierFor, questionPoints, streakBonus } from '../server/game/scoring.js';
import type { StatEntry } from '../server/game/stats.js';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
const PASSWORD = 'sim';
const DURATION = 15;
const GRACE = 400;

const statRows: StatEntry[] = [];
const server = createServer({
  // Yalnızca test kategorileri (TEST_MODE): loglara gerçek soru metni girmez; test oyunu istatistiğe yazılmaz
  config: { port: 0, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), testMode: true, statsFile: null },
  stats: { record: (e: StatEntry) => statRows.push(e) },
  serveClient: false,
  timings: { countdownMs: 300, answerGraceMs: GRACE, revealMs: 300, leaderboardMs: 300, goldenIntroMs: 300, readScale: 0.25, roundIntroMs: 300, numberRevealMs: 300, finalJudgeMs: 300, finalRevealMs: 300, finalTieMs: 300 },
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
const login = await fetch(`${url}/api/host/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
const host = await sock(cookie);
const { code } = await emit(host, 'host:create');
const rounds = [
  { kind: 'classic', count: 10, categories: ['test-sorulari'], preset: 'balanced', golden: false },
  { kind: 'fun', count: 10, categories: ['test-eglence'], preset: 'balanced', golden: true },
  { kind: 'number', count: 5, categories: [], preset: 'balanced', golden: false },
  { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
];
const set = await emit(host, 'host:settings', { mode: 'rounds', rounds, durationSec: DURATION });
if (!set.ok) throw new Error(set.message);
console.log(`oda ${code} · ${url} · ${rounds.map((r) => `${r.kind}${r.kind === 'final' ? '' : ` ${r.count}`}`).join(' → ')}`);
const room = () => server.manager.get(code) as any;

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
  guesses: Map<number, number>;
  reveals: Map<number, PlayerView & { phase: 'reveal' }>;
  leaks: string[];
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
const secret = () => {
  // Reveal öncesi sızmaması gereken her şey (sunucu iç state'inden): sayı cevapları ve final cevapları
  const out = new Set<string>();
  for (const q of room().questions) if (q.number) out.add(String(q.number.answer));
  return out;
};
const finalSecrets = () => [...room().bank.byCategory.entries()].filter(([c]: [string, unknown]) => c.startsWith('test-final-')).flatMap(([, qs]: [string, any[]]) => qs.map((q) => q.answer as string));

function leakCheck(bot: Bot, v: any) {
  const json = JSON.stringify(v);
  if (['question', 'countdown', 'reading', 'round', 'golden'].includes(v.phase)) {
    if (json.includes('answerIndex')) bot.leaks.push(`${v.phase}: answerIndex`);
    if (v.question?.type === 'number' && v.phase !== 'reveal') for (const a of secret()) if (new RegExp(`\\b${a}\\b`).test(json)) bot.leaks.push(`${v.phase}: sayı cevabı ${a}`);
    if (v.phase === 'reading' && v.question.options.some((o: string) => o !== '')) bot.leaks.push('reading: şık metni');
  }
  if (v.final && v.phase !== 'final-reveal') {
    if (v.final.answer !== undefined) bot.leaks.push(`${v.phase}: final answer alanı`);
    // Oyuncunun yazdığı metin (typed/tries) kendi cevabıdır; sızıntı taraması dışında
    const scan = JSON.stringify({ ...v, final: { ...v.final, typed: undefined, tries: undefined } });
    for (const a of finalSecrets()) if (scan.includes(a)) bot.leaks.push(`${v.phase}: final cevabı "${a}"`);
    if (v.final.question && v.final.attempt === 0 && v.final.hint) bot.leaks.push(`${v.phase}: 1. denemede harf uzunluğu`);
    if (v.final.hint && v.final.hint.filter((c: any) => c.box && c.ch).length !== Math.max(0, v.final.attempt - 1)) bot.leaks.push(`${v.phase}: açılan harf sayısı ${v.final.attempt}. denemede yanlış`);
  }
}

function wire(bot: Bot) {
  bot.s.on('state', (v: any) => {
    leakCheck(bot, v);
    if (v.phase === 'question' && !bot.answers.has(v.question.index) && !bot.guesses.has(v.question.index)) void play(bot, v);
    if (v.phase === 'reveal') bot.reveals.set(v.index, v);
    if (v.phase === 'final-board' && v.final.picker === bot.id) void finalPick(bot, v);
    if (v.phase === 'final-say' && v.final.attempter === bot.id) void finalSay(bot, v);
  });
}

async function play(bot: Bot, v: any) {
  const idx: number = v.question.index;
  const live = room().questions[idx];
  if (live.number) {
    // Sayı tahmini: bilgin tam isabet, şanssız çok uzak, diğerleri cevabın %2–40 uzağı
    const ans: number = live.number.answer;
    const off = bot.style === 'bilgin' ? 0 : bot.style === 'şanssız' ? 2 : (Math.random() < 0.5 ? -1 : 1) * (0.02 + Math.random() * 0.38);
    const value = Math.max(0, live.number.kind === 'year' ? Math.round(ans + off * 60) : Math.round(ans * (1 + off)));
    bot.guesses.set(idx, value);
    await sleep(100 + Math.random() * 800);
    const r = await emit(bot.s, 'player:guess', { index: idx, value });
    if (!r.ok) bot.guesses.delete(idx);
    return;
  }
  const answerIndex: number = live.answerIndex;
  const n: number = live.public.options.length;
  const dur: number = live.public.durationMs;
  const correct = Math.random() < bot.accuracy;
  const choice = correct ? answerIndex : (answerIndex + 1 + Math.floor(Math.random() * (n - 1))) % n;
  let delay = 200 + Math.random() * 2500;
  if (bot.style === 'hızlı') delay = 150 + Math.random() * 400;
  if (bot.style === 'yavaş') delay = 4000 + Math.random() * 3000;
  if (bot.style === 'geç' && idx === 2) delay = dur + 200;
  if (bot.style === 'kopan' && idx === 4) return;
  bot.answers.set(idx, { choice, delay, accepted: false });
  await sleep(delay);
  const r = await emit(bot.s, 'player:answer', { index: idx, choice });
  bot.answers.get(idx)!.accepted = r.ok;
  if (bot.style === 'çiftTık') {
    const r2 = await emit(bot.s, 'player:answer', { index: idx, choice: (choice + 1) % n });
    check(!r2.ok && r2.error === 'already_answered', `${bot.name}: çift tık reddedilmedi`);
  }
}

// Final: seçim sırası ve deneme sırası botlarca da doğrulanır
const finalLog: { turn: number; picker: string; attempts: string[]; winner: string | null; gained: number; overridden: boolean }[] = [];
async function finalPick(bot: Bot, v: any) {
  await sleep(50);
  const free = v.final.board.filter((c: any) => !c.taken && c.available);
  // Sırası olmayan finalist seçmeye çalışırsa reddedilmeli
  const other = bots.find((b) => b.id !== bot.id && v.final.finalists.some((f: any) => f.id === b.id));
  if (other) {
    const r = await emit(other.s, 'player:final-pick', { category: free[0].id });
    check(!r.ok && r.error === 'not_your_turn', 'sırası olmayan finalist kategori seçebildi');
  }
  const r = await emit(bot.s, 'player:final-pick', { category: free[Math.floor(Math.random() * free.length)].id });
  check(r.ok, `final seçimi reddedildi: ${r.message}`);
}
async function finalSay(bot: Bot, v: any) {
  await sleep(50);
  const answer: string = room().final.q.answer;
  const turn = v.final.turn;
  // 3. turun 1. denemesinde host sözlü cevabı kabul eder (override); diğerlerinde bot yazar
  if (turn === 2 && v.final.attempt === 0) return void emit(host, 'host:final-override', { accept: true });
  const knows = bot.style === 'bilgin' ? true : Math.random() < 0.35;
  // Bilen bot bazen büyük harf/ekstra boşluk/noktalamayla yazar (normalizasyon)
  const text = knows ? (Math.random() < 0.5 ? `  ${answer.toLocaleUpperCase('tr')}! ` : answer) : 'bilmiyorum';
  const r = await emit(bot.s, 'player:final-answer', { text });
  check(r.ok, `final cevabı reddedildi: ${r.message}`);
}

const bots: Bot[] = [];
for (const [name, style, accuracy] of styles) {
  const s = await sock();
  const j = await emit(s, 'player:join', { code, nickname: name });
  if (!j.ok) throw new Error(j.message);
  const bot: Bot = { name, style, s, token: j.token, id: j.playerId, accuracy, answers: new Map(), guesses: new Map(), reveals: new Map(), leaks: [] };
  wire(bot);
  bots.push(bot);
}

// Kopan bot: 4. sorunun başında bağlantıyı keser, sıralamada geri döner.
const kopan = bots.find((b) => b.style === 'kopan')!;
let kopanBefore: { score: number } | null = null;
const phases: string[] = [];
const roundIntros: any[] = [];
const roundEnds: any[] = [];
let finalStartScores: Record<string, number> = {};
let finalStart: string[] = [];
let curFinal: (typeof finalLog)[number] | null = null;
let preFinalRanking: any[] = [];
const finished = new Promise<any>((resolve) => {
  host.on('state', async (v: any) => {
    if (phases.at(-1) !== v.phase) phases.push(v.phase);
    if (v.phase === 'round') roundIntros.push(v.round);
    if (v.phase === 'leaderboard' && v.roundEnd) {
      roundEnds.push(v);
      preFinalRanking = v.top;
    }
    if (v.phase === 'round' && v.round.kind === 'final') {
      finalStart = v.round.finalists.map((f: any) => f.id);
      finalStartScores = Object.fromEntries(v.round.finalists.map((f: any) => [f.id, f.score]));
    }
    if (v.phase === 'final-board' && (!curFinal || curFinal.turn !== v.final.turn)) {
      curFinal = { turn: v.final.turn, picker: v.final.picker, attempts: [], winner: null, gained: 0, overridden: false };
      finalLog.push(curFinal);
    }
    if (v.phase === 'final-say' && curFinal && curFinal.attempts.length === v.final.attempt) curFinal.attempts.push(v.final.attempter);
    if (v.phase === 'final-judge' && curFinal && v.final.overridden) curFinal.overridden = true;
    if (v.phase === 'final-reveal' && curFinal) {
      curFinal.winner = v.final.winner;
      curFinal.gained = v.final.gained;
    }
    if (v.phase === 'question' && v.question.index === 4 && !kopanBefore) {
      kopanBefore = { score: room().playerView(kopan.id).me.score };
      kopan.s.disconnect();
    }
    if (v.phase === 'leaderboard' && v.index === 4 && kopan.s.disconnected) {
      kopan.s = await sock();
      wire(kopan);
      const back = await emit(kopan.s, 'player:resume', { code, token: kopan.token });
      check(back.ok && back.state.me.score === kopanBefore!.score, 'kopan bot puanını koruyarak dönemedi');
    }
    if (v.phase === 'podium') resolve(v);
  });
});

const t0 = Date.now();
const started = await emit(host, 'host:start');
if (!started.ok) throw new Error(started.message);
const podium = await finished;
console.log(`oyun bitti · ${((Date.now() - t0) / 1000).toFixed(1)} sn`);

// ------------------------------------------------------------------ doğrulama
const qs: any[] = room().questions;
const total = qs.length;
check(roundIntros.map((r) => r.kind).join() === 'classic,fun,number,final', `tur girişleri: ${roundIntros.map((r) => r.kind)}`);
check(roundEnds.length === 3, `tur sonu genel sıralama sayısı ${roundEnds.length} (3 olmalı)`);
check(roundEnds.at(-1)?.finalists?.length === 2, 'finalden önceki genel sıralama finalistleri bildirmedi');
check(qs.filter((q) => q.round === 0).length === 10 && qs.filter((q) => q.round === 1).length === 10 && qs.filter((q) => q.round === 2).length === 5, 'tur soru sayıları yanlış');
check(qs.filter((q) => q.round === 2).every((q) => q.number), 'sayı turunda şıklı soru var');
check(qs.filter((q) => q.round !== 2).every((q) => !q.number), 'normal turda sayı sorusu var');
check(qs.filter((q) => q.public.golden).length === 1 && qs.at(-6)?.public.golden, 'altın soru yalnızca Eğlenceli turunun son sorusunda olmalı');
check(qs.every((q) => q.id.startsWith('test-')), 'test dışı soru seçildi');
check(statRows.length === 0, `test oyunu istatistiğe yazıldı (${statRows.length})`);

// Finalistler: final öncesi sıralamanın ilk ikisi
const pre = [...preFinalRanking].sort((a, b) => compareStandings(a, b));
check(finalStart.join() === pre.slice(0, 2).map((r) => r.id).join(), `finalistler ilk iki kişi değil: ${finalStart} vs ${pre.slice(0, 2).map((r) => r.nickname)}`);

const finalGain = new Map<string, number>();
for (const bot of bots) {
  let streak = 0;
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const q = qs[i];
    const rv = bot.reveals.get(i);
    if (!rv) {
      if (!(bot === kopan && i === 4)) problems.push(`${bot.name}: ${i}. reveal alınmadı`);
      if (!q.number) streak = 0;
      continue;
    }
    const last = rv.me.last!;
    if (q.number) {
      // Sayı tahmini: reveal'deki tüm tahminlerle bağımsız yeniden hesap
      const res = scoreNumber(rv.number!.guesses.map((g: any) => ({ id: g.id, value: g.value })), q.number.answer, q.number.kind, q.difficulty);
      const exp = res.winners.includes(bot.id) ? res.points : 0;
      check(last.points === exp && last.bonus === 0, `${bot.name}/${i}: sayı puanı ${last.points}, beklenen ${exp}`);
      check(rv.number!.guesses.length === bots.filter((b) => b.guesses.has(i)).length, `${bot.name}/${i}: tahmin sayısı tutarsız`);
      check(rv.me.streak === streak, `${bot.name}/${i}: sayı sorusu seriyi değiştirdi (${streak} → ${rv.me.streak})`);
      sum += last.gained;
      continue;
    }
    const a = bot.answers.get(i);
    const correct = !!a?.accepted && a.choice === rv.answerIndex;
    check(last.correct === correct, `${bot.name}/${i}: doğru/yanlış tutarsız`);
    streak = correct ? streak + 1 : 0;
    check(last.bonus === (correct ? streakBonus(streak) : 0), `${bot.name}/${i}: seri bonusu ${last.bonus}, beklenen ${streakBonus(streak)}`);
    const mult = multiplierFor(q.difficulty, q.public.golden, q.public.type);
    check(last.multiplier === mult, `${bot.name}/${i}: çarpan ${last.multiplier}, beklenen ${mult}`);
    if (correct) {
      const expected = questionPoints(true, a!.delay, q.public.durationMs, q.difficulty, q.public.golden, q.public.type);
      check(Math.abs(last.points - expected) <= 25 * mult, `${bot.name}/${i}: puan ${last.points}, beklenen ≈${expected}`);
    } else check(last.points === 0, `${bot.name}/${i}: yanlış ama puan ${last.points}`);
    sum += last.gained;
  }
  const gained = finalLog.filter((f) => f.winner === bot.id).reduce((s, f) => s + f.gained, 0);
  finalGain.set(bot.id, gained);
  const final = podium.ranking.find((r: any) => r.id === bot.id);
  check(final.score === sum + gained, `${bot.name}: final ${final.score} ≠ tur toplamı ${sum} + final ${gained}`);
  check(!bot.leaks.length, `${bot.name}: sızıntı: ${bot.leaks.slice(0, 3).join(' · ')}`);
}

// Final kuralları
check(finalLog.length === 4, `final ${finalLog.length} tur oynandı (4 olmalı)`);
finalLog.forEach((f, t) => {
  check(f.picker === pickerFor(t, finalStart as [string, string]), `final tur ${t + 1}: seçici sırası yanlış`);
  const opp = finalStart.find((id) => id !== f.picker)!;
  f.attempts.forEach((a, k) => check(a === attempterFor(k, f.picker, opp), `final tur ${t + 1}: ${k + 1}. deneme sırası yanlış`));
  if (f.winner) {
    const k = f.attempts.length - 1;
    check(f.gained === finalPoints(k), `final tur ${t + 1}: ${k + 1}. denemede ${f.gained} puan (beklenen ${finalPoints(k)})`);
    check(f.winner === f.attempts[k], `final tur ${t + 1}: kazanan son deneme sahibi değil`);
  } else check(f.attempts.length === 4, `final tur ${t + 1}: kimse bilemedi ama ${f.attempts.length} deneme`);
});
check(finalLog[2]?.overridden === true && finalLog[2]?.winner === finalLog[2]?.picker, 'host override (sözlü kabul) uygulanmadı');
const [fa, fb] = finalStart.map((id) => podium.ranking.find((r: any) => r.id === id).score);
check(!!podium.finalTie === (fa === fb), 'final beraberlik bayrağı tutarsız');
for (const id of finalStart) check(podium.ranking.find((r: any) => r.id === id).score === finalStartScores[id]! + finalGain.get(id)!, 'final puanları taşınmadı');
const ranking: any[] = podium.ranking;
if (!podium.finalTie) check(ranking.every((r, i) => i === 0 || compareStandings(ranking[i - 1], r) <= 0), 'sıralama kuralı bozuk');
check(phases.includes('round') && phases.includes('final-tie') === !!podium.finalTie, 'faz akışı beklenmedik');

const types = qs.reduce((m: Record<string, number>, q) => ((m[q.public.type] = (m[q.public.type] ?? 0) + 1), m), {});
console.log(`\ntipler ${JSON.stringify(types)} · altın: ${qs.find((q) => q.public.golden)?.public.type}/${qs.find((q) => q.public.golden)?.difficulty}`);
console.log('final:');
const nick = (id: string | null) => bots.find((b) => b.id === id)?.name ?? '—';
for (const f of finalLog) console.log(`  tur ${f.turn + 1}: seçen ${nick(f.picker)} · denemeler ${f.attempts.map(nick).join(' → ')} · ${f.winner ? `${nick(f.winner)} +${f.gained}` : 'kimse bilemedi'}${f.overridden ? ' (host override)' : ''}`);
console.log(`  finalistler ${finalStart.map(nick).join(' & ')}${podium.finalTie ? ' · BERABERE' : ''}`);
console.log('\nSıralama');
for (const r of podium.ranking) console.log(`  ${String(r.rank).padStart(2)}. ${r.nickname.padEnd(6)} ${String(r.score).padStart(6)}`);
console.log(problems.length ? `\n✗ ${problems.length} sorun:\n- ${problems.join('\n- ')}` : '\n✓ Tüm kontroller geçti');

bots.forEach((b) => b.s.disconnect());
await server.close();
process.exit(problems.length ? 1 : 0);
