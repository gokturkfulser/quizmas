// Soru istatistik raporu: gerçek doğru oranı ile etiketlenen zorluğu yan yana gösterir,
// "etiketi yanlış görünen" soruları listeler.
// Kullanım: npm run stats:report -- [stats.jsonl] [--min 8] [--all] [--json]
// Sunucudaki dosyayı yerele alıp çalıştırın (imajda tsx yok):
//   ssh deploy@<vps> 'cd /opt/quizmas && docker compose -f compose.yaml -f compose.vps.yaml cp quizmas:/data/stats.jsonl -' > stats.jsonl
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Difficulty } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, type QuestionBank } from '../server/game/questionBank.js';
import type { StatEntry } from '../server/game/stats.js';

/** Gerçek doğru oranına göre beklenen etiket: ≥ %70 kolay · %40–70 orta · < %40 zor. */
export const BANDS = { easyMin: 0.7, hardMax: 0.4 };
const RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
const TR: Record<Difficulty, string> = { easy: 'kolay', medium: 'orta', hard: 'zor' };

export function suggestDifficulty(rate: number): Difficulty {
  return rate >= BANDS.easyMin ? 'easy' : rate < BANDS.hardMax ? 'hard' : 'medium';
}

export interface QuestionStats {
  questionId: string;
  category: string;
  labeled: Difficulty | null;
  text: string;
  /** Kaç oyunda gösterildi. */
  games: number;
  /** Toplam gören oyuncu. */
  shown: number;
  correct: number;
  rate: number;
  /** Cevap süresi ortalaması (oyun başına ortalamaların gösterim ağırlıklı ortalaması, ms). */
  avgMs: number | null;
  suggested: Difficulty;
  /** Etiket ile gerçek oran arasındaki seviye farkı (0, 1, 2). */
  gap: number;
  mislabeled: boolean;
}

export function parseStats(raw: string): { rows: StatEntry[]; bad: number } {
  const rows: StatEntry[] = [];
  let bad = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as StatEntry;
      if (typeof r.questionId === 'string' && Number.isFinite(r.shown) && Number.isFinite(r.correct)) rows.push(r);
      else bad++;
    } catch {
      bad++; // yarım yazılmış son satır vb.
    }
  }
  return { rows, bad };
}

export function aggregate(rows: StatEntry[], bank: QuestionBank, minShown = 8): QuestionStats[] {
  const by = new Map<string, { games: number; shown: number; correct: number; msSum: number; msW: number }>();
  for (const r of rows) {
    const a = by.get(r.questionId) ?? { games: 0, shown: 0, correct: 0, msSum: 0, msW: 0 };
    a.games++;
    a.shown += r.shown;
    a.correct += r.correct;
    if (r.avgMs !== null && Number.isFinite(r.avgMs)) {
      a.msSum += r.avgMs * r.shown;
      a.msW += r.shown;
    }
    by.set(r.questionId, a);
  }
  return [...by.entries()].map(([id, a]) => {
    const q = bank.byId.get(id);
    const rate = a.shown ? a.correct / a.shown : 0;
    const suggested = suggestDifficulty(rate);
    const gap = q ? Math.abs(RANK[q.difficulty] - RANK[suggested]) : 0;
    return {
      questionId: id,
      category: q?.category ?? '?',
      labeled: q?.difficulty ?? null,
      text: q?.question ?? '(bankada yok)',
      games: a.games,
      shown: a.shown,
      correct: a.correct,
      rate,
      avgMs: a.msW ? Math.round(a.msSum / a.msW) : null,
      suggested,
      gap,
      mislabeled: !!q && a.shown >= minShown && gap > 0,
    };
  });
}

// CLI
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const flag = (n: string) => args.includes(n);
  const minIdx = args.indexOf('--min');
  const minShown = minIdx >= 0 ? Number(args[minIdx + 1]) || 8 : 8;
  const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--min') ?? process.env.STATS_FILE ?? join(findRoot(), '.data', 'stats.jsonl');
  if (!existsSync(file)) {
    console.error(`İstatistik dosyası yok: ${file}`);
    process.exit(1);
  }
  const { rows, bad } = parseStats(readFileSync(file, 'utf8'));
  const bank = loadQuestionBank(join(findRoot(), 'data'), { testMode: true });
  const stats = aggregate(rows, bank, minShown).sort((a, b) => b.gap - a.gap || a.rate - b.rate);
  if (flag('--json')) {
    console.log(JSON.stringify(stats, null, 2));
    process.exit(0);
  }
  const pct = (x: number) => `%${Math.round(x * 100)}`.padStart(4);
  const sec = (ms: number | null) => (ms === null ? '  —  ' : `${(ms / 1000).toFixed(1)} sn`.padStart(7));
  const line = (s: QuestionStats) =>
    `${s.questionId.padEnd(22)} ${(s.labeled ? TR[s.labeled] : '?').padEnd(5)} → ${pct(s.rate)} doğru (${String(s.correct).padStart(3)}/${String(s.shown).padEnd(3)}, ${s.games} oyun) ${sec(s.avgMs)}  öneri: ${TR[s.suggested].padEnd(5)} ${s.text.slice(0, 60)}`;

  console.log(`${file}\n${rows.length} kayıt · ${stats.length} farklı soru${bad ? ` · ${bad} okunamayan satır atlandı` : ''}`);
  console.log(`Bantlar: ≥ %${BANDS.easyMin * 100} kolay · %${BANDS.hardMax * 100}–${BANDS.easyMin * 100} orta · < %${BANDS.hardMax * 100} zor · en az ${minShown} gösterim\n`);
  const wrong = stats.filter((s) => s.mislabeled);
  console.log(`Etiketi yanlış görünen: ${wrong.length}`);
  for (const s of wrong) console.log(`  ${s.gap === 2 ? '‼' : '•'} ${line(s)}`);
  const few = stats.filter((s) => s.shown < minShown).length;
  if (few) console.log(`\n(${few} soru henüz ${minShown} gösterime ulaşmadı, değerlendirilmedi)`);
  if (flag('--all')) {
    console.log('\nTüm sorular (etiket · gerçek oran):');
    for (const s of stats) console.log(`  ${line(s)}`);
  }
}
