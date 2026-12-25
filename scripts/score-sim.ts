// Adalet simülasyonu (Monte Carlo): puanlama formülü farklı oyuncu tiplerini nasıl ödüllendiriyor?
// Her oyun: gerçek soru bankasından Dengeli presetle 10 soru (altın soru açık, 20 sn; zorda +5 sn),
// dört bot (her profilden bir tane), gerçek puan fonksiyonları ve gerçek sıralama kuralı (puan → doğru → süre).
// Süre şıkların açıldığı andan ölçülür (okuma kilidi sonrası).
// Kullanım: npx tsx scripts/score-sim.ts [oyun=1000] [tohum=2026]
import { join } from 'node:path';
import { HARD_EXTRA_MS } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, optionCount, pickQuestions, playableSubs } from '../server/game/questionBank.js';
import { compareStandings, questionPoints, streakBonus, type Standing } from '../server/game/scoring.js';

const GAMES = Number(process.argv[2] ?? 1000);
const SEED = Number(process.argv[3] ?? 2026);
const QUESTIONS = 10;
const DURATION_SEC = 20;

/** mulberry32: tekrarlanabilir sonuç. */
function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = rngFrom(SEED);
const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

interface Profile {
  name: string;
  /** Doğru cevap olasılığı; null = rastgele şık (1 / şık sayısı). */
  accuracy: number | null;
  /** Sürenin ortalama hangi oranında cevaplar (ms sabiti verilirse onu kullanır). */
  at: number | null;
  reactionMs?: [number, number];
}
export const PROFILES: Profile[] = [
  { name: 'Bilgili-yavaş', accuracy: 0.85, at: 0.6 },
  { name: 'Orta-hızlı', accuracy: 0.7, at: 0.2 },
  { name: 'Tahminci', accuracy: null, at: null, reactionMs: [150, 450] }, // kilit açılır açılmaz basar
  { name: 'Ortalama', accuracy: 0.6, at: 0.4 },
];

const bank = loadQuestionBank(join(findRoot(), 'data'));
const cats = playableSubs(bank)
  .filter((c) => !c.test)
  .map((c) => c.id);

interface Tally {
  wins: number;
  points: number[];
  correct: number;
  answered: number;
}
const tally = new Map(PROFILES.map((p) => [p.name, { wins: 0, points: [], correct: 0, answered: 0 } as Tally]));
const mix = { tf: 0, mcq: 0, flag: 0, emoji: 0, image: 0, lyric: 0, number: 0, final: 0, easy: 0, medium: 0, hard: 0, golden: 0 };
let ties = 0;

for (let g = 0; g < GAMES; g++) {
  const { questions, golden } = pickQuestions(bank, cats, QUESTIONS, new Set(), rng, { preset: 'balanced', golden: true });
  const players = PROFILES.map((p) => ({ p, score: 0, correct: 0, hardCorrect: 0, streak: 0 }));
  questions.forEach((q, i) => {
    const isGolden = golden && i === questions.length - 1;
    const durationMs = DURATION_SEC * 1000 + (q.difficulty === 'hard' ? HARD_EXTRA_MS : 0);
    mix[q.type as keyof typeof mix]++;
    mix[q.difficulty]++;
    if (isGolden) mix.golden++;
    for (const pl of players) {
      const { p } = pl;
      const right = p.accuracy === null ? rng() < 1 / optionCount(q.type) : rng() < p.accuracy;
      const elapsed =
        p.at === null
          ? p.reactionMs![0] + rng() * (p.reactionMs![1] - p.reactionMs![0])
          : Math.min(durationMs, Math.max(300, (p.at + 0.08 * gauss()) * durationMs));
      const pts = questionPoints(right, q.difficulty, isGolden, q.type);
      pl.streak = right ? pl.streak + 1 : 0;
      pl.score += pts + (right ? streakBonus(pl.streak) : 0);
      if (right) pl.correct++;
      if (right && q.difficulty === 'hard') pl.hardCorrect++;
      const t = tally.get(p.name)!;
      t.answered++;
      if (right) t.correct++;
    }
  });
  const sorted = [...players].sort((a, b) => compareStandings(a as Standing, b as Standing));
  const top = sorted.filter((x) => compareStandings(x as Standing, sorted[0] as Standing) === 0);
  if (top.length > 1) ties++;
  for (const w of top) tally.get(w.p.name)!.wins += 1 / top.length;
  for (const pl of players) tally.get(pl.p.name)!.points.push(pl.score);
}

const pct = (x: number) => `%${(x * 100).toFixed(1).replace('.', ',')}`;
const fmt = (n: number) => Math.round(n).toLocaleString('tr-TR');
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
};
console.log(`Adalet simülasyonu · ${GAMES} oyun · ${QUESTIONS} soru · Dengeli · altın soru açık · ${DURATION_SEC} sn (zor +5) · tohum ${SEED}`);
console.log(
  `Soru karışımı (toplam ${GAMES * QUESTIONS}): kolay ${mix.easy} / orta ${mix.medium} / zor ${mix.hard} · mcq ${mix.mcq} · D/Y ${mix.tf} · bayrak ${mix.flag} · emoji ${mix.emoji} · altın ${mix.golden}`,
);
console.log('');
console.log('Profil          | Kazanma | Ort. puan | Medyan | Gerçek doğru oranı');
const rows = PROFILES.map((p) => {
  const t = tally.get(p.name)!;
  const avg = t.points.reduce((a, b) => a + b, 0) / t.points.length;
  return { name: p.name, win: t.wins / GAMES, avg, median: median(t.points), acc: t.correct / t.answered };
});
for (const r of rows) console.log(`${r.name.padEnd(15)} | ${pct(r.win).padStart(7)} | ${fmt(r.avg).padStart(9)} | ${fmt(r.median).padStart(6)} | ${pct(r.acc)}`);
console.log('');
const by = Object.fromEntries(rows.map((r) => [r.name, r]));
const guesserOk = by['Tahminci']!.win < 0.02;
const slowOk = by['Bilgili-yavaş']!.win >= by['Orta-hızlı']!.win;
console.log(`Beraberlik (tam eşitlik) olan oyun: ${ties}`);
console.log(`Beklenti 1 · Tahminci neredeyse hiç kazanmasın (< %2): ${guesserOk ? '✓' : '✗'} (${pct(by['Tahminci']!.win)})`);
console.log(`Beklenti 2 · Bilgili-yavaş ≥ Orta-hızlı: ${slowOk ? '✓' : '✗'} (${pct(by['Bilgili-yavaş']!.win)} / ${pct(by['Orta-hızlı']!.win)})`);
console.log(JSON.stringify({ games: GAMES, seed: SEED, rows, guesserOk, slowOk, ties, mix }));
