// 8 sahte oyuncuyla 4 turlu uçtan uca simülasyon (elle ilerleme): Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final.
// Kullanım: npm run simulate · PORT=3100 (varsayılan; doluysa rastgele porta düşer) · SIM_SPEED=0.3 (bot gecikmelerini kısaltır)
// Akış elle ilerler: yalnızca soru fazı zamanlıdır (süre + tolerans ya da bağlı herkesin cevabı); geri sayım, okuma kilidi,
// sonuç, sıralama ve tur girişleri "devam" komutunu bekler. Simülasyonda kumanda (remote) bir bota verilir ve adımlar
// kumanda sahibinin player:remote-next'iyle ilerletilir; host:next yalnızca iki kontrolde kullanılır (tur girişinde host
// yolu, kumanda geri alınınca). Beklenen herkes cevaplayınca soru sunucu kendiliğinden kapatır; kapanmazsa sürücü kapatır.
// Doğrulananlar: tur girişleri ve tur sonu genel sıralamaları, şıklı sorularda sunucu ölçümlü hız puanı + seri bonusu
// (sayı tahmini seriyi bozmaz/artırmaz), sayı tahmini puanı (kazanan hepsini alır, tam isabet ×2), altın soru yalnızca
// son normal turun son sorusunda, final: ilk iki kişi, seçim sırası, deneme sırası, deneme puanı (1000/900/800/700),
// host override, kumanda override (finalist olmayan), ipucu kuralı, puanlar turlar boyunca birikir, reveal öncesi hiçbir
// payload'da cevap (answerIndex, sayı cevabı, final cevabı) yok, reconnect, okuma kilidi (question_locked),
// kumanda: yalnız host verir/geri alır, kumandasız oyuncu devam edemez, bayat adım numarası faz ilerletmez.
import { appendFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, PlayerView, ServerToClientEvents } from '../shared/protocol.js';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { attempterFor, finalPoints, pickerFor, scoreNumber } from '../server/game/final.js';
import { compareStandings, multiplierFor, questionPoints, streakBonus } from '../server/game/scoring.js';
import type { StatEntry } from '../server/game/stats.js';

type C = Socket<ServerToClientEvents, ClientToServerEvents>;
/** Simülasyonun kullandığı görünüm alanları (tam tip: shared/protocol.ts RoomView). */
interface View {
  phase: string;
  stepId: number;
  remote: { id: string; nickname: string } | null;
  [k: string]: any;
}
const PASSWORD = 'sim';
const PORT = Number(process.env.PORT ?? 3100);
const DURATION = 15;
const GRACE = 400;
/** Bot cevap gecikmesi çarpanı (SIM_SPEED=0.3: ~3 dakikalık koşuyu ~1 dakikaya indirir; puan toleransı içinde kalır). */
const SPEED = Number(process.env.SIM_SPEED ?? 1);
/** SIM_REAL=1: gerçek kategorilerle (Klasik + Eğlence alt kategorileri, gerçek sayı ve final havuzu). Loglara soru/cevap metni yazılmaz. */
const REAL = process.env.SIM_REAL === '1';
/** Kumanda sahibinin final kararını (doğru cevabı reddetmek) sınadığı final turu; 2. tur host override içindir. */
const REMOTE_TURN = 0;
/** Bu kadar süre yeni görünüm gelmezse akış durmuş demektir (en uzun sessizlik: geç botun sorusu, ~16 sn). */
const STALL_MS = 60_000;

const statRows: StatEntry[] = [];
const server = createServer({
  // Yalnızca test kategorileri (TEST_MODE): loglara gerçek soru metni girmez; test oyunu istatistiğe yazılmaz
  config: { port: PORT, hostPassword: PASSWORD, publicUrl: null, transports: ['websocket'], production: false, root: findRoot(), testMode: true, statsFile: null },
  stats: { record: (e: StatEntry) => statRows.push(e) },
  serveClient: false,
  // Elle ilerleme: soru dışındaki fazlar zamanlayıcısızdır. Okuma kilidi var (readScale > 0) ama süreyle değil "devam"la açılır.
  timings: { answerGraceMs: GRACE, readScale: 0.25 },
});
const listen = (port: number) =>
  new Promise<number>((res, rej) => {
    const onErr = (e: NodeJS.ErrnoException) => {
      server.http.off('listening', onOk);
      rej(e);
    };
    const onOk = () => {
      server.http.off('error', onErr);
      res((server.http.address() as AddressInfo).port);
    };
    server.http.once('error', onErr);
    server.http.once('listening', onOk);
    server.http.listen(port, '127.0.0.1');
  });
const port = await listen(PORT).catch((e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.warn(`⚠ ${PORT} kullanımda, rastgele porta geçildi (PORT= ile değiştir)`);
  return listen(0);
});
const url = `http://127.0.0.1:${port}`;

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
  { kind: 'classic', count: 10, categories: REAL ? ['futbol', 'sinema', 'turkiye', 'yemek'] : ['test-sorulari'], preset: 'balanced', golden: false },
  { kind: 'fun', count: 10, categories: REAL ? ['turkce-rap', 'sarki-sozu', 'unluyu-bil', 'emojiyle-sarki', 'internet-kulturu', 'yarisma-programlari'] : ['test-eglence'], preset: 'balanced', golden: true },
  { kind: 'number', count: 5, categories: [], preset: 'balanced', golden: false },
  { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
];
const set = await emit(host, 'host:settings', { mode: 'rounds', rounds, durationSec: DURATION });
if (!set.ok) throw new Error(set.message);
console.log(`oda ${code} · ${url} · ${rounds.map((r) => `${r.kind}${r.kind === 'final' ? '' : ` ${r.count}`}`).join(' → ')}`);
const room = () => server.manager.get(code) as any;
const hostView = () => room().hostView() as View;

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
  /** Kendi görünümünde kumanda sahibi olarak göründü mü. */
  sawRemote: boolean;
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
const finalSecrets = () => [...room().bank.byCategory.entries()].filter(([c]: [string, unknown]) => c.startsWith(REAL ? 'final-' : 'test-final-')).flatMap(([, qs]: [string, any[]]) => qs.map((q) => q.answer as string));

function leakCheck(bot: Bot, v: any) {
  // stepId/remote yeni alanlar: taramaya dahil edilmez (sayı cevabıyla yanlış eşleşme olmasın)
  const json = JSON.stringify({ ...v, stepId: undefined, remote: undefined });
  if (['question', 'countdown', 'reading', 'round', 'golden'].includes(v.phase)) {
    if (json.includes('answerIndex')) bot.leaks.push(`${v.phase}: answerIndex`);
    if (v.question?.type === 'number' && v.phase !== 'reveal') for (const a of secret()) if (new RegExp(`\\b${a}\\b`).test(JSON.stringify(v.question))) bot.leaks.push(`${v.phase}: sayı cevabı ${a}`);
    if (v.phase === 'reading' && v.question.options.some((o: string) => o !== '')) bot.leaks.push('reading: şık metni');
  }
  if (v.final && v.phase !== 'final-reveal') {
    if (v.final.answer !== undefined) bot.leaks.push(`${v.phase}: final answer alanı`);
    // Oyuncunun yazdığı metin (typed/tries) kendi cevabıdır; sızıntı taraması dışında
    const scan = JSON.stringify({ ...v, stepId: undefined, remote: undefined, final: { ...v.final, typed: undefined, tries: undefined } });
    for (const a of finalSecrets())
      if (scan.includes(a)) {
        bot.leaks.push(`${v.phase}: final cevabı ${REAL ? '(gizli)' : `"${a}"`}`);
        // Gerçek modda ayrıntı yalnız yerel dosyaya (Telegram/log'a soru metni gitmez)
        if (REAL && process.env.SIM_DEBUG_FILE) appendFileSync(process.env.SIM_DEBUG_FILE, `${v.phase} ${a} :: ${scan.slice(Math.max(0, scan.indexOf(a) - 80), scan.indexOf(a) + 40)}\n`);
      }
    if (v.final.question && v.final.attempt === 0 && v.final.hint) bot.leaks.push(`${v.phase}: 1. denemede harf uzunluğu`);
    if (v.final.hint && v.final.hint.filter((c: any) => c.box && c.ch).length !== Math.max(0, v.final.attempt - 1)) bot.leaks.push(`${v.phase}: açılan harf sayısı ${v.final.attempt}. denemede yanlış`);
  }
}

// Soru fazı: beklenen cevap sayısı (kopan bot 4. soruda cevaplamaz). Herkes cevaplayınca soru kapanmalı.
const expected = new Map<number, number>();
const got = new Map<number, number>();
const expectAnswer = (idx: number) => expected.set(idx, (expected.get(idx) ?? 0) + 1);
function answered(idx: number) {
  const n = (got.get(idx) ?? 0) + 1;
  got.set(idx, n);
  if (n >= (expected.get(idx) ?? 0)) void closeQuestionIfOpen(idx);
}

function wire(bot: Bot) {
  bot.s.on('state', (v: any) => {
    leakCheck(bot, v);
    check(Number.isSafeInteger(v.stepId) && v.stepId >= 0 && 'remote' in v, `${bot.name}: görünümde stepId/remote yok`);
    if (v.remote?.id === bot.id) bot.sawRemote = true;
    if (v.phase === 'question' && !bot.answers.has(v.question.index) && !bot.guesses.has(v.question.index)) void play(bot, v);
    if (v.phase === 'reveal') bot.reveals.set(v.index, v);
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
    expectAnswer(idx);
    await sleep((100 + Math.random() * 800) * SPEED);
    const r = await emit(bot.s, 'player:guess', { index: idx, value });
    if (!r.ok) bot.guesses.delete(idx);
    answered(idx);
    return;
  }
  const answerIndex: number = live.answerIndex;
  const n: number = live.public.options.length;
  const dur: number = live.public.durationMs;
  const correct = Math.random() < bot.accuracy;
  const choice = correct ? answerIndex : (answerIndex + 1 + Math.floor(Math.random() * (n - 1))) % n;
  let delay = (200 + Math.random() * 2500) * SPEED;
  if (bot.style === 'hızlı') delay = (150 + Math.random() * 400) * SPEED;
  if (bot.style === 'yavaş') delay = (4000 + Math.random() * 3000) * SPEED;
  if (bot.style === 'geç' && idx === 2) delay = dur + 200;
  if (bot.style === 'kopan' && idx === 4) return;
  bot.answers.set(idx, { choice, delay, accepted: false });
  expectAnswer(idx);
  await sleep(delay);
  const r = await emit(bot.s, 'player:answer', { index: idx, choice });
  bot.answers.get(idx)!.accepted = r.ok;
  if (bot.style === 'çiftTık') {
    const r2 = await emit(bot.s, 'player:answer', { index: idx, choice: (choice + 1) % n });
    check(!r2.ok && r2.error === 'already_answered', `${bot.name}: çift tık reddedilmedi`);
  }
  answered(idx);
}

const bots: Bot[] = [];
for (const [name, style, accuracy] of styles) {
  const s = await sock();
  const j = await emit(s, 'player:join', { code, nickname: name });
  if (!j.ok) throw new Error(j.message);
  const bot: Bot = { name, style, s, token: j.token, id: j.playerId, accuracy, answers: new Map(), guesses: new Map(), reveals: new Map(), leaks: [], sawRemote: false };
  wire(bot);
  bots.push(bot);
}
const kopan = bots.find((b) => b.style === 'kopan')!;

// ------------------------------------------------------------------ kumanda + elle ilerleme (sürücü)
let cur: View | null = null;
let remoteId: string | null = null;
let lastStep = -1;
let remoteAdvances = 0;
let hostAdvances = 0;
let lockChecked = false;
let queue: Promise<unknown> = Promise.resolve();
let lastStateAt = Date.now();
const holders = new Set<string>();
const holder = () => bots.find((b) => b.id === remoteId) ?? null;

/** Fazı bir adım ilerletir: kumanda sahibi bağlıysa onun üzerinden, yoksa host ile (host sayısı sonunda doğrulanır). */
async function advance(v: View) {
  const h = holder();
  if (h && h.s.connected) {
    const r = await emit(h.s, 'player:remote-next', { stepId: v.stepId });
    check(r.ok, `kumanda devam reddedildi (${v.phase} #${v.stepId}): ${r.message}`);
    if (r.ok) return void remoteAdvances++;
  }
  const r = await emit(host, 'host:next', { stepId: v.stepId });
  check(r.ok, `host devam reddedildi (${v.phase}): ${r.message}`);
  hostAdvances++;
}

/** Beklenen herkes cevapladı: sunucu kendiliğinden kapatmadıysa soruyu "süreyi bitir" ile kapat. */
async function closeQuestionIfOpen(idx: number) {
  const v = cur;
  if (!v || v.phase !== 'question' || room().index !== idx) return;
  await advance(v);
}

async function hostPathChecks(v: View) {
  // İlk tur girişi: host yolu hâlâ çalışır; kumandasız oyuncu reddedilir, hatalı adım numaraları kabul edilmez/boş geçer
  const s = v.stepId;
  const other = bots.find((b) => b.id !== remoteId)!;
  const r1 = await emit(other.s, 'player:remote-next', { stepId: s });
  check(!r1.ok && r1.error === 'unauthorized', 'kumandasız oyuncu devam ettirebildi');
  const r2 = await emit(holder()!.s, 'player:remote-next', { stepId: Math.max(0, s - 1) });
  check(r2.ok && hostView().stepId === s, 'bayat adım numarası faz ilerletti');
  const r3 = await emit(host, 'host:next', { stepId: s + 1 });
  check(!r3.ok && r3.error === 'bad_request', 'ilerideki adım numarası kabul edildi');
  const r4 = await emit(host, 'host:next', { stepId: s });
  check(r4.ok, `host devam reddedildi: ${r4.message}`);
  hostAdvances++;
}

async function revokeAndRegrant(v: View) {
  // İlk sıralama: kumanda geri alınır (sahibi devam edemez, host ilerletir), sonra yeniden verilir
  const h = holder()!;
  const r0 = await emit(host, 'host:remote', { playerId: null });
  check(r0.ok && hostView().remote === null, 'kumanda geri alınamadı');
  const r1 = await emit(h.s, 'player:remote-next', { stepId: v.stepId });
  check(!r1.ok && r1.error === 'unauthorized', 'kumandası geri alınan oyuncu devam ettirebildi');
  const r2 = await emit(host, 'host:next', { stepId: v.stepId });
  check(r2.ok, `host devam reddedildi: ${r2.message}`);
  hostAdvances++;
  const r3 = await emit(host, 'host:remote', { playerId: h.id });
  check(r3.ok && hostView().remote?.id === h.id, 'kumanda yeniden verilemedi');
}

async function readingStep(v: View) {
  // Okuma kilidi elle açılır; kilit açıkken gelen cevap reddedilir (cevap hakkı yanmaz)
  if (!lockChecked) {
    lockChecked = true;
    const quick = bots.find((b) => b.style === 'hızlı')!;
    const r = await emit(quick.s, 'player:answer', { index: v.question.index, choice: 0 });
    check(!r.ok && r.error === 'question_locked', 'okuma kilidi sırasında cevap kabul edildi');
  }
  return advance(v);
}

async function handRemoteToSpectator() {
  // Finalist kumanda sahibi karar veremez: final başında kumandayı finalist olmayan bir bota devret
  if (remoteId && !finalStart.includes(remoteId)) return;
  const spectator = bots.find((b) => b !== kopan && !finalStart.includes(b.id))!;
  const r = await emit(host, 'host:remote', { playerId: spectator.id });
  check(r.ok && hostView().remote?.id === spectator.id, 'kumanda finalist olmayana devredilemedi');
}

async function finalPickStep(v: View) {
  const picker = bots.find((b) => b.id === v.final.picker)!;
  const free = v.final.board.filter((c: any) => !c.taken && c.available);
  // Sırası olmayan finalist seçmeye çalışırsa reddedilmeli
  const other = bots.find((b) => b.id !== picker.id && v.final.finalists.some((f: any) => f.id === b.id));
  if (other) {
    const r = await emit(other.s, 'player:final-pick', { category: free[0].id });
    check(!r.ok && r.error === 'not_your_turn', 'sırası olmayan finalist kategori seçebildi');
  }
  const r = await emit(picker.s, 'player:final-pick', { category: free[Math.floor(Math.random() * free.length)].id });
  check(r.ok, `final seçimi reddedildi: ${r.message}`);
}

async function finalSay(bot: Bot, forceCorrect = false) {
  const answer: string = room().final.q.answer;
  const knows = forceCorrect || bot.style === 'bilgin' ? true : Math.random() < 0.35;
  // Bilen bot bazen büyük harf/ekstra boşluk/noktalamayla yazar (normalizasyon)
  const text = knows ? (Math.random() < 0.5 ? `  ${answer.toLocaleUpperCase('tr')}! ` : answer) : 'bilmiyorum';
  const r = await emit(bot.s, 'player:final-answer', { text });
  check(r.ok, `final cevabı reddedildi: ${r.message}`);
}

async function finalSayStep(v: View) {
  const f = v.final;
  const attempter = bots.find((b) => b.id === f.attempter)!;
  // 3. turun 1. denemesinde host sözlü cevabı kabul eder (override); diğerlerinde bot yazar
  if (f.turn === 2 && f.attempt === 0) {
    const r = await emit(host, 'host:final-override', { accept: true, stepId: v.stepId });
    check(r.ok, `host override reddedildi: ${r.message}`);
    return;
  }
  // Kumanda turunda deneme sahibi doğru yazar; kararı kumanda sahibi (final-judge'de) reddeder
  await finalSay(attempter, f.turn === REMOTE_TURN && f.attempt === 0);
}

async function judgeStep(v: View) {
  const f = v.final;
  if (f.turn === REMOTE_TURN && f.attempt === 0 && !f.overridden) {
    const h = holder()!;
    check(!f.finalists.some((x: any) => x.id === h.id), 'kumanda sahibi finalist (ret testi geçersiz)');
    const live = () => room().final as { verdict: boolean; overridden: boolean };
    const stale = await emit(h.s, 'player:remote-override', { accept: true, stepId: Math.max(0, v.stepId - 1) });
    check(stale.ok && live().verdict === true && live().overridden === false, 'bayat adımlı kumanda kararı uygulandı');
    const r = await emit(h.s, 'player:remote-override', { accept: false, stepId: v.stepId });
    check(r.ok, `kumanda kararı reddedildi: ${r.message}`);
    return; // yeni final-judge görünümü (overridden) gelince sürücü devam ettirir
  }
  return advance(v);
}

// Kopan bot: 4. sorunun başında bağlantıyı keser, sıralamada geri döner.
let kopanBefore: { score: number } | null = null;
const phases: string[] = [];
const roundIntros: any[] = [];
const roundEnds: any[] = [];
let finalStartScores: Record<string, number> = {};
let finalStart: string[] = [];
type FinalTurn = { turn: number; picker: string; attempts: string[]; winner: string | null; gained: number; overridden: boolean };
let curFinal: FinalTurn | null = null;
let preFinalRanking: any[] = [];
const finalLog: FinalTurn[] = [];
let resolveFinished!: (v: View) => void;
const finished = new Promise<View>((resolve) => (resolveFinished = resolve));

async function drive(v: View) {
  check(Number.isSafeInteger(v.stepId) && v.stepId >= 0, `stepId geçersiz: ${v.stepId}`);
  check(v.remote === null || (typeof v.remote?.id === 'string' && typeof v.remote?.nickname === 'string'), `remote alanı bozuk: ${JSON.stringify(v.remote)}`);
  if (phases.at(-1) !== v.phase) phases.push(v.phase);
  if (v.phase === 'round') roundIntros.push(v.round);
  if (v.phase === 'leaderboard' && v.roundEnd) {
    roundEnds.push(v);
    preFinalRanking = v.top;
  }
  if (v.phase === 'round' && v.round.kind === 'final') {
    finalStart = v.round.finalists.map((f: any) => f.id);
    finalStartScores = Object.fromEntries(v.round.finalists.map((f: any) => [f.id, f.score]));
    await handRemoteToSpectator();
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
    return;
  }
  if (v.phase === 'leaderboard' && v.index === 4 && kopan.s.disconnected) {
    kopan.s = await sock();
    wire(kopan);
    const back = await emit(kopan.s, 'player:resume', { code, token: kopan.token });
    check(back.ok && back.state.me.score === kopanBefore!.score, 'kopan bot puanını koruyarak dönemedi');
  }

  switch (v.phase) {
    case 'lobby':
    case 'question':
      return; // lobi: host başlatır · soru: botlar cevaplar, beklenen herkes cevaplayınca kapanır
    case 'podium':
      return resolveFinished(v);
    case 'round':
      return roundIntros.length === 1 ? hostPathChecks(v) : advance(v);
    case 'golden':
    case 'countdown':
    case 'reveal':
    case 'final-reveal':
    case 'final-tie':
      return advance(v);
    case 'reading':
      return readingStep(v);
    case 'leaderboard':
      return v.index === 0 ? revokeAndRegrant(v) : advance(v);
    case 'final-board':
      return finalPickStep(v);
    case 'final-say':
      return finalSayStep(v);
    case 'final-judge':
      return judgeStep(v);
    default:
      check(false, `beklenmedik faz: ${v.phase}`);
  }
}

host.on('state', (v: View) => {
  cur = v;
  lastStateAt = Date.now();
  if (v.remote?.id) holders.add(v.remote.id);
  remoteId = v.remote?.id ?? null;
  if (v.stepId === lastStep) return; // aynı adımın yinelenen yayını (roster, kumanda, yeniden bağlanma)
  lastStep = v.stepId;
  queue = queue.then(() => drive(v)).catch((e: Error) => problems.push(`sürücü (${v.phase}): ${e.message}`));
});

// Akış durursa (ör. beklenmeyen bir faz) simülasyon asılı kalmasın
const watchdog = setInterval(() => {
  if (!cur || Date.now() - lastStateAt < STALL_MS) return;
  clearInterval(watchdog);
  console.error(`\n✗ akış durdu: faz ${cur.phase} (adım ${cur.stepId}${cur.question ? `, soru ${cur.question.index}` : ''})`);
  console.error(problems.length ? `- ${problems.join('\n- ')}` : '- sorun kaydı yok');
  process.exit(1);
}, 1000);

// ------------------------------------------------------------------ kumanda (lobi) ve başlatma
const firstHolder = bots.find((b) => b.style === 'yavaş')!; // hep bağlı kalan bot
check(hostView().remote === null, 'başlangıçta kumanda sahibi var');
const notHost = await emit(firstHolder.s, 'host:remote', { playerId: firstHolder.id });
check(!notHost.ok && notHost.error === 'unauthorized', 'oyuncu kumanda verebildi');
const badId = await emit(host, 'host:remote', { playerId: 'yok-boyle-oyuncu' });
check(!badId.ok && badId.error === 'bad_request', 'olmayan oyuncuya kumanda verildi');
const noRemote = await emit(firstHolder.s, 'player:remote-next', { stepId: hostView().stepId });
check(!noRemote.ok && noRemote.error === 'unauthorized', 'kumandasız oyuncu devam ettirebildi');
const granted = await emit(host, 'host:remote', { playerId: firstHolder.id });
check(granted.ok && hostView().remote?.id === firstHolder.id && hostView().remote?.nickname === firstHolder.name, `kumanda verilmedi: ${JSON.stringify(hostView().remote)}`);
console.log(`kumanda: ${firstHolder.name} · adımlar player:remote-next ile ilerletilir`);

const t0 = Date.now();
const started = await emit(host, 'host:start');
if (!started.ok) throw new Error(started.message);
const podium = await finished;
clearInterval(watchdog);
console.log(`oyun bitti · ${((Date.now() - t0) / 1000).toFixed(1)} sn · ilerleme: kumanda ${remoteAdvances}, host ${hostAdvances}`);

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
check(REAL ? qs.every((q) => !q.id.startsWith('test-')) : qs.every((q) => q.id.startsWith('test-')), REAL ? 'gerçek oyunda test sorusu seçildi' : 'test dışı soru seçildi');
if (!REAL) check(statRows.length === 0, `test oyunu istatistiğe yazıldı (${statRows.length})`);
// Elle ilerleme: kumanda her adımı attı, host yalnızca iki kontrolde; okuma kilidi sınandı
check(remoteAdvances > 0 && hostAdvances === 2, `ilerleme sayısı: kumanda ${remoteAdvances}, host ${hostAdvances} (host 2 olmalı: tur girişi ve geri alma kontrolü)`);
check(lockChecked && phases.includes('reading'), 'okuma kilidi fazı akışta yok / sınanmadı');
for (const id of holders) check(bots.find((b) => b.id === id)?.sawRemote === true, `${bots.find((b) => b.id === id)?.name}: kumanda sahibi kendi telefonunda görünmedi`);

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
const rt = finalLog[REMOTE_TURN];
check(rt?.overridden === true && rt.attempts.length >= 2, 'kumanda override (doğru cevabın reddi) uygulanmadı');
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
for (const f of finalLog) console.log(`  tur ${f.turn + 1}: seçen ${nick(f.picker)} · denemeler ${f.attempts.map(nick).join(' → ')} · ${f.winner ? `${nick(f.winner)} +${f.gained}` : 'kimse bilemedi'}${f.overridden ? ` (override: ${f.turn === 2 ? 'host' : 'kumanda'})` : ''}`);
console.log(`  finalistler ${finalStart.map(nick).join(' & ')}${podium.finalTie ? ' · BERABERE' : ''} · kumanda: ${[...holders].map(nick).join(' → ')}`);
console.log('\nSıralama');
for (const r of podium.ranking) console.log(`  ${String(r.rank).padStart(2)}. ${r.nickname.padEnd(6)} ${String(r.score).padStart(6)}`);
console.log(problems.length ? `\n✗ ${problems.length} sorun:\n- ${problems.join('\n- ')}` : '\n✓ Tüm kontroller geçti');

bots.forEach((b) => b.s.disconnect());
await server.close();
process.exit(problems.length ? 1 : 0);
