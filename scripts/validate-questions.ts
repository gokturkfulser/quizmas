// Soru bankası kalite denetimi. Hem CLI (npm run validate:questions) hem test (tests/questions.test.ts) kullanır.
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHOICE_COUNT } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import type { CategoryDef, Question } from '../server/game/questionBank.js';

export const LIMITS = {
  minPerCategory: 40,
  questionMaxChars: 90,
  optionMaxChars: 28,
  /** Kelime kümesi Jaccard benzerliği bu değerin üstündeyse "çok benzer" sayılır. */
  similarity: 0.75,
  /** Zorluk payları (hedef ≈ %40 / %40 / %20) için kabul aralığı. */
  share: { easy: [0.3, 0.5], medium: [0.3, 0.5], hard: [0.12, 0.3] } as Record<string, [number, number]>,
  /** Doğru cevabın tek başına en uzun şık olduğu soruların oranı en fazla. */
  longestCorrectMax: 0.4,
};

/** Zamana bağlı ya da yasak kalıplar (soru ve şıklarda). */
const BANNED = [/\bhepsi\b/iu, /\bhiçbiri\b/iu, /şu anki/iu, /\ben son\b/iu, /\bgüncel\b/iu, /\bhâlâ\b/iu, /\bhala\b/iu, /\bbugün\b/iu, /\bnüfus/iu, /\brekor/iu];

export function normalize(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const STOP = new Set(['hangi', 'hangisi', 'hangisidir', 'nedir', 'kimdir', 'kim', 'kac', 'bir', 've', 'ile', 'mi', 'midir', 'de', 'da', 'olan', 'neresidir', 'yil', 'yilda', 'yilinda']);
function words(s: string): Set<string> {
  return new Set(normalize(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)));
}
function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

export interface CategoryReport {
  id: string;
  name: string;
  count: number;
  easy: number;
  medium: number;
  hard: number;
  positions: number[];
  longestCorrect: number;
}

export interface BankCheck {
  errors: string[];
  warnings: string[];
  categories: CategoryReport[];
  total: number;
}

export function checkQuestionBank(dataDir = join(findRoot(), 'data')): BankCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const defs = JSON.parse(readFileSync(join(dataDir, 'categories.json'), 'utf8')) as CategoryDef[];
  const ids = new Map<string, string>();
  const seen: { id: string; norm: string; words: Set<string> }[] = [];
  const reports: CategoryReport[] = [];

  const files = new Set(readdirSync(join(dataDir, 'questions')).filter((f) => f.endsWith('.json')));
  for (const def of defs) {
    const file = def.file ?? `${def.id}.json`;
    files.delete(file);
    let list: Question[];
    try {
      list = JSON.parse(readFileSync(join(dataDir, 'questions', file), 'utf8'));
    } catch (e) {
      errors.push(`${def.id}: ${file} okunamadı (${(e as Error).message})`);
      continue;
    }
    const rep: CategoryReport = { id: def.id, name: def.name, count: list.length, easy: 0, medium: 0, hard: 0, positions: [0, 0, 0, 0], longestCorrect: 0 };
    for (const [i, q] of list.entries()) {
      const at = `${def.id}/${q?.id ?? '#' + i}`;
      if (typeof q.id !== 'string' || !q.id) errors.push(`${at}: id eksik`);
      else if (ids.has(q.id)) errors.push(`${at}: id tekrarı (${ids.get(q.id)})`);
      else ids.set(q.id, at);
      if (q.category !== def.id) errors.push(`${at}: category "${q.category}" ≠ "${def.id}"`);
      if (typeof q.question !== 'string' || q.question.trim().length < 8) errors.push(`${at}: soru metni eksik`);
      else if ([...q.question].length > LIMITS.questionMaxChars) errors.push(`${at}: soru ${[...q.question].length} karakter (> ${LIMITS.questionMaxChars})`);
      if (!Array.isArray(q.options) || q.options.length !== CHOICE_COUNT) {
        errors.push(`${at}: 4 şık olmalı`);
        continue;
      }
      if (q.options.some((o) => typeof o !== 'string' || !o.trim())) errors.push(`${at}: boş şık`);
      const normOpts = q.options.map((o) => normalize(String(o)));
      if (new Set(normOpts).size !== CHOICE_COUNT) errors.push(`${at}: şıklar benzersiz değil`);
      for (const o of q.options) if ([...o].length > LIMITS.optionMaxChars) errors.push(`${at}: şık "${o}" ${[...o].length} karakter (> ${LIMITS.optionMaxChars})`);
      if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= CHOICE_COUNT) errors.push(`${at}: answerIndex 0–3 olmalı`);
      if (!['easy', 'medium', 'hard'].includes(q.difficulty)) errors.push(`${at}: difficulty easy|medium|hard olmalı`);
      else rep[q.difficulty]++;
      for (const re of BANNED) {
        if ([q.question, ...q.options].some((t) => re.test(t))) errors.push(`${at}: yasak/zamana bağlı ifade (${re.source})`);
      }
      if (Number.isInteger(q.answerIndex)) {
        rep.positions[q.answerIndex]!++;
        const lens = q.options.map((o) => [...o].length);
        const max = Math.max(...lens);
        if (lens[q.answerIndex] === max && lens.filter((l) => l === max).length === 1) rep.longestCorrect++;
      }
      // Tekrar / çok benzer soru (kategori içi ve kategoriler arası)
      const norm = normalize(q.question);
      const w = words(q.question);
      for (const s of seen) {
        if (s.norm === norm) errors.push(`${at}: ${s.id} ile birebir aynı soru`);
        else if (jaccard(w, s.words) >= LIMITS.similarity) errors.push(`${at}: ${s.id} ile çok benzer soru`);
      }
      seen.push({ id: at, norm, words: w });
    }
    if (rep.count < LIMITS.minPerCategory) errors.push(`${def.id}: ${rep.count} soru (< ${LIMITS.minPerCategory})`);
    for (const d of ['easy', 'medium', 'hard'] as const) {
      const share = rep[d] / (rep.count || 1);
      const [lo, hi] = LIMITS.share[d]!;
      if (share < lo || share > hi) errors.push(`${def.id}: ${d} payı %${Math.round(share * 100)} (hedef %${lo * 100}–%${hi * 100})`);
    }
    if (rep.longestCorrect / (rep.count || 1) > LIMITS.longestCorrectMax)
      errors.push(`${def.id}: doğru cevap ${rep.longestCorrect}/${rep.count} soruda tek başına en uzun şık`);
    reports.push(rep);
  }
  for (const f of files) warnings.push(`questions/${basename(f)} categories.json'da kayıtlı değil (yüklenmez)`);
  return { errors, warnings, categories: reports, total: reports.reduce((s, r) => s + r.count, 0) };
}

// CLI
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = checkQuestionBank();
  for (const c of r.categories) {
    const pct = (n: number) => `${Math.round((n / c.count) * 100)}%`;
    console.log(
      `${c.name.padEnd(18)} ${String(c.count).padStart(3)} soru · kolay ${c.easy} (${pct(c.easy)}) / orta ${c.medium} (${pct(c.medium)}) / zor ${c.hard} (${pct(c.hard)}) · doğru şık A-B-C-D ${c.positions.join('-')} · en uzun=doğru ${c.longestCorrect}`,
    );
  }
  console.log(`Toplam ${r.total} soru`);
  r.warnings.forEach((w) => console.warn(`uyarı: ${w}`));
  if (r.errors.length) {
    console.error(`\n✗ ${r.errors.length} hata:\n- ${r.errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('✓ Soru bankası geçerli');
}
