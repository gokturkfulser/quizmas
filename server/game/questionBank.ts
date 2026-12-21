// Soru bankası: data/categories.json + data/questions/<kategori>.json
// Yeni kategori eklemek = bir JSON dosyası + categories.json'a bir satır.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CHOICE_COUNT, type CategoryInfo, type Difficulty } from '../../shared/protocol.js';

export interface Question {
  id: string;
  category: string;
  question: string;
  options: string[];
  answerIndex: number;
  difficulty: Difficulty;
}

export interface CategoryDef {
  id: string;
  name: string;
  icon: string;
  file?: string;
}

export interface QuestionBank {
  categories: CategoryInfo[];
  byCategory: Map<string, Question[]>;
  byId: Map<string, Question>;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

export function validateQuestion(q: unknown, category: string): string[] {
  const errs: string[] = [];
  const o = q as Record<string, unknown>;
  if (!o || typeof o !== 'object') return ['soru nesne değil'];
  if (typeof o.id !== 'string' || !o.id) errs.push('id eksik');
  if (o.category !== category) errs.push(`category "${String(o.category)}" ≠ "${category}"`);
  if (typeof o.question !== 'string' || o.question.trim().length < 5) errs.push('question eksik');
  if (!Array.isArray(o.options) || o.options.length !== CHOICE_COUNT) errs.push('options 4 elemanlı olmalı');
  else {
    if (o.options.some((x) => typeof x !== 'string' || !x.trim())) errs.push('boş şık');
    const norm = o.options.map((x) => String(x).trim().toLocaleLowerCase('tr'));
    if (new Set(norm).size !== norm.length) errs.push('tekrarlı şık');
  }
  if (!Number.isInteger(o.answerIndex) || (o.answerIndex as number) < 0 || (o.answerIndex as number) >= CHOICE_COUNT)
    errs.push('answerIndex 0–3 olmalı');
  if (!DIFFICULTIES.includes(o.difficulty as Difficulty)) errs.push('difficulty easy|medium|hard olmalı');
  return errs;
}

export function loadQuestionBank(dataDir: string): QuestionBank {
  const defs = JSON.parse(readFileSync(join(dataDir, 'categories.json'), 'utf8')) as CategoryDef[];
  const byCategory = new Map<string, Question[]>();
  const byId = new Map<string, Question>();
  const categories: CategoryInfo[] = [];
  const problems: string[] = [];

  for (const def of defs) {
    const file = join(dataDir, 'questions', def.file ?? `${def.id}.json`);
    if (!existsSync(file)) {
      problems.push(`${def.id}: dosya yok (${file})`);
      continue;
    }
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown[];
    const list: Question[] = [];
    raw.forEach((q, i) => {
      const errs = validateQuestion(q, def.id);
      const id = (q as { id?: string })?.id ?? `#${i}`;
      if (errs.length) problems.push(`${def.id}/${id}: ${errs.join(', ')}`);
      else if (byId.has(id)) problems.push(`${def.id}/${id}: id tekrarı`);
      else {
        const qq = q as Question;
        list.push(qq);
        byId.set(id, qq);
      }
    });
    byCategory.set(def.id, list);
    categories.push({ id: def.id, name: def.name, icon: def.icon, count: list.length });
  }
  if (problems.length) throw new Error(`Soru bankası hatalı:\n- ${problems.join('\n- ')}`);
  return { categories, byCategory, byId };
}

export type Rng = () => number;

export function shuffle<T>(arr: readonly T[], rng: Rng = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Seçilen kategorilerden eşit dağılımla, tekrarsız soru çeker.
 * - Kalan (count % k) soru rastgele kategorilere dağıtılır.
 * - Bir kategoride yeterli soru yoksa açık diğer kategorilerden tamamlanır.
 * - `avoid` (bu odada daha önce sorulanlar) mümkün olduğunca tekrar edilmez.
 * - Sonuç, art arda aynı kategori gelmeyecek şekilde (mümkünse) sıralanır.
 */
export function pickQuestions(
  bank: QuestionBank,
  categories: string[],
  count: number,
  avoid: ReadonlySet<string> = new Set(),
  rng: Rng = Math.random,
): Question[] {
  const cats = shuffle(categories.filter((c) => (bank.byCategory.get(c)?.length ?? 0) > 0), rng);
  if (!cats.length) return [];
  const pools = new Map<string, Question[]>();
  for (const c of cats) {
    const all = bank.byCategory.get(c)!;
    const fresh = shuffle(all.filter((q) => !avoid.has(q.id)), rng);
    const used = shuffle(all.filter((q) => avoid.has(q.id)), rng);
    pools.set(c, [...fresh, ...used]);
  }
  const totalAvailable = [...pools.values()].reduce((s, p) => s + p.length, 0);
  const target = Math.min(count, totalAvailable);

  const quota = new Map<string, number>();
  const base = Math.floor(target / cats.length);
  cats.forEach((c, i) => quota.set(c, base + (i < target % cats.length ? 1 : 0)));

  // Yetersiz kategorilerin açığını, kapasitesi olanlara dağıt.
  let deficit = 0;
  for (const c of cats) {
    const cap = pools.get(c)!.length;
    if (quota.get(c)! > cap) {
      deficit += quota.get(c)! - cap;
      quota.set(c, cap);
    }
  }
  while (deficit > 0) {
    const open = cats.filter((c) => quota.get(c)! < pools.get(c)!.length);
    if (!open.length) break;
    for (const c of open) {
      if (deficit === 0) break;
      quota.set(c, quota.get(c)! + 1);
      deficit--;
    }
  }

  const buckets = cats.map((c) => pools.get(c)!.slice(0, quota.get(c)!));
  return interleave(buckets, rng);
}

/** En kalabalık kovadan, bir önceki kategori hariç seçerek art arda aynı kategoriyi önler. */
function interleave(buckets: Question[][], rng: Rng): Question[] {
  const out: Question[] = [];
  const bs = buckets.map((b) => b.slice());
  let prev = -1;
  for (;;) {
    const candidates = bs.map((b, i) => ({ i, n: b.length })).filter((x) => x.n > 0);
    if (!candidates.length) break;
    const pool = candidates.length > 1 ? candidates.filter((x) => x.i !== prev) : candidates;
    const max = Math.max(...pool.map((x) => x.n));
    const top = pool.filter((x) => x.n === max);
    const pick = top[Math.floor(rng() * top.length)]!;
    out.push(bs[pick.i]!.shift()!);
    prev = pick.i;
  }
  return out;
}

/** Şıkları oyun anında karıştırır; doğru cevabın yeni indeksini döndürür. */
export function shuffleOptions(q: Question, rng: Rng = Math.random): { options: string[]; answerIndex: number } {
  const order = shuffle([0, 1, 2, 3], rng);
  return { options: order.map((i) => q.options[i]!), answerIndex: order.indexOf(q.answerIndex) };
}
