// Yerel puan simülasyonu: gerçek Room, gerçek soru bankası ve puan tablosu (shared/points.ts), sahte saat.
// N oyun × 8 bot (isabet %35–%80), akış: klasik 10, eğlenceli 10, Kim Yazdı? 5, Çoğunluk 5, sayı 5, final.
// Ölçülen: finale girerken 1. ile 2. arasındaki puan farkı ve finalde birincinin değişme oranı. Soru metni yazdırılmaz.
// Kullanım: npx tsx scripts/game-sim.ts [oyun=100] [tohum=2026]
import { join } from 'node:path';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, playableSubs } from '../server/game/questionBank.js';
import { Room } from '../server/game/room.js';
import { defaultRounds } from '../server/game/rounds.js';
import { loadSocialContent } from '../server/game/social.js';
import { FakeClock, RecordingSink, seeded } from '../tests/helpers.js';

process.env.ROUND_WHOSE = 'on';
process.env.ROUND_MAJORITY = 'on';
const GAMES = Number(process.argv[2] ?? 100);
const SEED = Number(process.argv[3] ?? 2026);
const root = findRoot();
const bank = loadQuestionBank(join(root, 'data'));
bank.social = loadSocialContent(join(root, 'data'));
const rng = seeded(SEED);
const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
const SKILLS = [0.8, 0.72, 0.65, 0.58, 0.52, 0.46, 0.4, 0.35];
const NAMES = ['Ayşe', 'Bora', 'Cem', 'Deniz', 'Ece', 'Fırat', 'Gül', 'Hakan'];
const base = defaultRounds(bank);
const rounds = [
  base.find((r) => r.kind === 'classic')!,
  base.find((r) => r.kind === 'fun')!,
  { kind: 'whose' as const, count: 5, categories: [], preset: 'balanced' as const, golden: false },
  { kind: 'majority' as const, count: 5, categories: [], preset: 'balanced' as const, golden: false },
  base.find((r) => r.kind === 'number')!,
  base.find((r) => r.kind === 'final')!,
];
void playableSubs;

interface Out { gap: number; changed: boolean; leaderScore: number; secondScore: number; finalPts: number[]; tie: boolean }
const results: Out[] = [];
for (let g = 0; g < GAMES; g++) {
  const clock = new FakeClock();
  const room = new Room(String(1000 + g), bank, new RecordingSink(), clock, { answerGraceMs: 300 }, seeded(SEED + g)) as any;
  const players = NAMES.map((n) => room.join(n).player.id as string);
  const skill = new Map(players.map((id, i) => [id, SKILLS[i]!]));
  room.updateSettings({ mode: 'rounds', rounds });
  for (const [i, id] of players.entries()) for (let s = 0; s < 3; s++) try { room.whoseAnswer(id, s, `sim cevap ${g}-${i}-${s} gizli`); } catch {}
  room.start();
  let entry: { leader: string; gap: number; l: number; s: number } | null = null;
  let finalSay = 0;
  for (let guard = 0; guard < 5000 && room.phase !== 'podium'; guard++) {
    const v = room.hostView();
    const q = room.questions[room.index];
    switch (room.phase) {
      case 'round':
        if (v.round.kind === 'final' && !entry) {
          const top = room.ranked();
          entry = { leader: top[0].id, gap: top[0].score - top[1].score, l: top[0].score, s: top[1].score };
        }
        room.advance(v.stepId);
        break;
      case 'countdown': case 'golden': clock.advance(v.remainingMs); break;
      case 'question': {
        const n = q.public.options.length;
        for (const id of players) {
          if (q.public.tiebreak && !q.public.tiebreak.includes(id)) continue;
          try {
            if (q.number) {
              const a = q.number.answer as number;
              const spread = q.number.kind === 'year' ? 1 + (1 - skill.get(id)!) * 40 : Math.abs(a) * (0.02 + (1 - skill.get(id)!) * 0.6);
              room.guess(id, q.public.index, Math.max(0, Math.round(a + gauss() * spread)));
            } else if (q.social) {
              const c = q.social.kind === 'whose' ? (rng() < 0.3 ? q.answerIndex : Math.floor(rng() * n)) : (rng() < 0.55 ? 0 : Math.floor(rng() * n));
              room.answer(id, q.public.index, Math.max(0, c));
            } else {
              const right = rng() < skill.get(id)!;
              room.answer(id, q.public.index, right ? q.answerIndex : (q.answerIndex + 1 + Math.floor(rng() * (n - 1))) % n);
            }
          } catch {}
        }
        if (room.phase === 'question') room.closeAnswers(room.hostView().stepId);
        break;
      }
      case 'reveal':
        if (room.numberStage || q?.social) room.advance(v.stepId);
        else clock.advance(v.remainingMs);
        break;
      case 'leaderboard': room.advance(v.stepId); break;
      case 'final-board': {
        const f = room.view().final;
        const cell = f.board.find((c: any) => c.available && !c.taken);
        room.finalPick(f.picker, cell.id);
        break;
      }
      case 'final-say': {
        const f = room.view().final;
        // denemeyle (harf ipuçları açıldıkça) bilme olasılığı artar; beceriye bağlı
        const p = Math.min(0.95, [0.3, 0.45, 0.6, 0.75][f.attempt]! * (0.6 + skill.get(f.attempter)!));
        room.finalAnswer(f.attempter, rng() < p ? room.final.q.answer : 'yanlış tahmin');
        finalSay++;
        break;
      }
      case 'final-judge': room.advance(v.stepId); break;
      case 'final-reveal': case 'final-tie': room.advance(v.stepId); break;
      default: clock.advance(1000);
    }
  }
  if (room.phase !== 'podium' || !entry) { console.log(`oyun ${g}: bitmedi (${room.phase})`); continue; }
  const pod = room.podiumRows();
  results.push({ gap: entry.gap, changed: pod[0].id !== entry.leader, leaderScore: entry.l, secondScore: entry.s, finalPts: [], tie: !!room.finalTie });
  void finalSay;
}
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const gaps = results.map((r) => r.gap).sort((a, b) => a - b);
const med = gaps[Math.floor(gaps.length / 2)] ?? 0;
console.log(JSON.stringify({
  oyun: results.length,
  finaleGirerkenOrtalamaFark: Math.round(avg(gaps)),
  medyanFark: med,
  ortalamaLiderPuani: Math.round(avg(results.map((r) => r.leaderScore))),
  ortalamaIkinciPuani: Math.round(avg(results.map((r) => r.secondScore))),
  birinciDegismeOrani: Math.round((results.filter((r) => r.changed).length / Math.max(1, results.length)) * 1000) / 10,
  finalBerabere: results.filter((r) => r.tie).length,
  farkDagilimi: { '0-500': gaps.filter((x) => x <= 500).length, '501-1500': gaps.filter((x) => x > 500 && x <= 1500).length, '1501-3000': gaps.filter((x) => x > 1500 && x <= 3000).length, '3000+': gaps.filter((x) => x > 3000).length },
}));
