// Soru bankası: data/categories.json (üst/alt kategori ağacı) + data/questions/<alt-kategori>.json
// Yeni alt kategori = bir JSON dosyası + categories.json'a { id, name, icon, parent } satırı.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHOICE_COUNT,
  CHOICE_TYPES,
  DIFFICULTIES,
  MIN_PLAYABLE,
  PRESET_SHARES,
  QUESTION_TYPES,
  TF_CHOICE_COUNT,
  type CategoryInfo,
  type CategoryPool,
  type Difficulty,
  type NumberKind,
  type Preset,
  type QuestionType,
} from '../../shared/protocol.js';
import { imageHash, imageUrl, safeImagePath } from './images.js';

export interface Question {
  id: string;
  /** Alt kategori id'si. */
  category: string;
  type: QuestionType;
  question: string;
  options: string[];
  answerIndex: number;
  difficulty: Difficulty;
  explanation?: string;
  source?: string;
  /** type=flag: ISO 3166-1 alpha-2, küçük harf. */
  flag?: string;
  /** type=emoji */
  emoji?: string;
  /** type=image: data/images/ altındaki kaynak dosya (göreli yol). */
  image?: string;
  /** type=image: CSS object-position, örn. "50% 20%" ya da "top". */
  imageFocus?: string;
  /** type=image: yükleyicinin hesapladığı yayın adresi (/images/<hash>.webp). */
  imageUrl?: string;
  /** type=lyric: en fazla 2 satır şarkı sözü. */
  lyric?: string;
  /** type=number: sayı · type=final: metin cevap. (number/final'de options boş, answerIndex -1.) */
  answer?: number | string;
  /** type=number */
  unit?: string;
  kind?: NumberKind;
  /** type=final: kabul edilen diğer yazımlar. */
  aliases?: string[];
}

export interface CategoryDef {
  id: string;
  name: string;
  icon: string;
  parent?: string | null;
  /** Üst kategoride: yalnızca TEST_MODE'da yüklenir. */
  testOnly?: boolean;
  /** Üst kategoride: hangi turun havuzu (varsayılan classic). */
  round?: CategoryPool;
  /** Birden çok alt kategori aynı dosyayı paylaşabilir (test bankası): her biri kendi category'li sorularını alır. */
  file?: string;
}

export interface QuestionBank {
  /** Üst kategoriler ve hemen ardından alt kategorileri (categories.json sırası). */
  categories: CategoryInfo[];
  /** Alt kategori → sorular (Klasik/Eğlenceli: şıklı tipler · final: final soruları). */
  byCategory: Map<string, Question[]>;
  /** Alt kategori → sayı tahmini soruları (Sayı tahmini turu). */
  numbers?: Map<string, Question[]>;
  byId: Map<string, Question>;
  /** Sosyal turların içeriği (data/social). */
  social?: import('./social.js').SocialContent;
  /** Soru id → grup no: aynı gruptan bir oyunda en fazla bir soru (data/exclusive-groups.json). */
  exclusive?: Map<string, number>;
}

export const optionCount = (type: QuestionType) => (type === 'tf' ? TF_CHOICE_COUNT : CHOICE_COUNT);
export const ISO2 = /^[a-z]{2}$/;
/** imageFocus: CSS object-position (anahtar kelimeler ya da iki yüzde). */
export const IMAGE_FOCUS = /^((top|center|bottom|left|right)( (top|center|bottom|left|right))?|\d{1,3}% \d{1,3}%)$/;

/** Çalışma anı doğrulaması (yükleyici). Daha sıkı içerik kuralları scripts/validate-questions.ts'de. */
export function validateQuestion(q: unknown, category: string): string[] {
  const errs: string[] = [];
  const o = q as Record<string, unknown>;
  if (!o || typeof o !== 'object') return ['soru nesne değil'];
  if (typeof o.id !== 'string' || !o.id) errs.push('id eksik');
  if (o.category !== category) errs.push(`category "${String(o.category)}" ≠ "${category}"`);
  const type = (o.type ?? 'mcq') as QuestionType;
  if (!QUESTION_TYPES.includes(type)) errs.push(`type ${QUESTION_TYPES.join('|')} olmalı`);
  if (typeof o.question !== 'string' || o.question.trim().length < 5) errs.push('question eksik');
  if (type === 'number' || type === 'final') return [...errs, ...validateOpenQuestion(o, type)];
  const n = optionCount(type);
  if (!Array.isArray(o.options) || o.options.length !== n) errs.push(`options ${n} elemanlı olmalı`);
  else {
    if (o.options.some((x) => typeof x !== 'string' || !x.trim())) errs.push('boş şık');
    const norm = o.options.map((x) => String(x).trim().toLocaleLowerCase('tr'));
    if (new Set(norm).size !== norm.length) errs.push('tekrarlı şık');
  }
  if (!Number.isInteger(o.answerIndex) || (o.answerIndex as number) < 0 || (o.answerIndex as number) >= n) errs.push(`answerIndex 0–${n - 1} olmalı`);
  if (!DIFFICULTIES.includes(o.difficulty as Difficulty)) errs.push('difficulty easy|medium|hard olmalı');
  if (type === 'flag' && (typeof o.flag !== 'string' || !ISO2.test(o.flag))) errs.push('flag: ISO 3166-1 alpha-2 (küçük harf) olmalı');
  if (type === 'emoji' && (typeof o.emoji !== 'string' || !o.emoji.trim())) errs.push('emoji alanı boş');
  if (type === 'image' && (typeof o.image !== 'string' || !o.image.trim())) errs.push('image alanı boş');
  if (type === 'image' && o.imageFocus !== undefined && (typeof o.imageFocus !== 'string' || !IMAGE_FOCUS.test(o.imageFocus))) errs.push('imageFocus geçersiz');
  if (type === 'lyric' && (typeof o.lyric !== 'string' || !o.lyric.trim())) errs.push('lyric alanı boş');
  if (o.explanation !== undefined && (typeof o.explanation !== 'string' || !o.explanation.trim())) errs.push('explanation boş');
  return errs;
}

/** Şıksız tipler: number (answer sayı, kind) ve final (answer metin, aliases). */
function validateOpenQuestion(o: Record<string, unknown>, type: 'number' | 'final'): string[] {
  const errs: string[] = [];
  if (!DIFFICULTIES.includes(o.difficulty as Difficulty)) errs.push('difficulty easy|medium|hard olmalı');
  if (o.options !== undefined || o.answerIndex !== undefined) errs.push(`${type}: options/answerIndex olmaz`);
  if (type === 'number') {
    if (typeof o.answer !== 'number' || !Number.isFinite(o.answer) || o.answer < 0) errs.push('number: answer ≥ 0 bir sayı olmalı');
    if (o.kind !== 'year' && o.kind !== 'quantity') errs.push('number: kind year|quantity olmalı');
    if (o.unit !== undefined && (typeof o.unit !== 'string' || !o.unit.trim())) errs.push('number: unit boş');
  } else {
    if (typeof o.answer !== 'string' || !/[\p{L}\p{N}]/u.test(o.answer)) errs.push('final: answer metin olmalı');
    if (o.aliases !== undefined && (!Array.isArray(o.aliases) || o.aliases.some((a) => typeof a !== 'string' || !a.trim()))) errs.push('final: aliases metin dizisi olmalı');
  }
  return errs;
}

export interface LoadOptions {
  /** TEST_MODE: test üst kategorisi ve alt kategorileri yüklensin mi. */
  testMode?: boolean;
}

export function loadQuestionBank(dataDir: string, opts: LoadOptions = {}): QuestionBank {
  const defs = JSON.parse(readFileSync(join(dataDir, 'categories.json'), 'utf8')) as CategoryDef[];
  const byCategory = new Map<string, Question[]>();
  const byId = new Map<string, Question>();
  const problems: string[] = [];
  const parents = defs.filter((d) => !d.parent);
  const testParents = new Set(parents.filter((p) => p.testOnly).map((p) => p.id));
  for (const d of defs) if (d.parent && !parents.some((p) => p.id === d.parent)) problems.push(`${d.id}: üst kategori "${d.parent}" yok`);

  const numbers = new Map<string, Question[]>();
  const fileOf = (d: CategoryDef) => d.file ?? `${d.id}.json`;
  const shared = sharedFiles(defs);
  const imagesDir = join(dataDir, 'images');
  const categories: CategoryInfo[] = [];
  for (const parent of parents) {
    const isTest = testParents.has(parent.id);
    if (isTest && !opts.testMode) continue;
    const pool: CategoryPool = parent.round ?? 'classic';
    const subs: CategoryInfo[] = [];
    for (const def of defs.filter((d) => d.parent === parent.id)) {
      const file = join(dataDir, 'questions', fileOf(def));
      // Dosyası olmayan alt kategori geçerlidir: 0 soru, lobide "yakında".
      let raw = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as unknown[]) : [];
      // Paylaşılan dosya (test bankası): her alt kategori yalnızca kendi category'li sorularını alır
      if (shared.has(fileOf(def))) raw = raw.filter((q) => (q as { category?: string })?.category === def.id);
      const list: Question[] = [];
      const nums: Question[] = [];
      raw.forEach((q, i) => {
        const errs = [...validateQuestion(q, def.id), ...poolErrors(q, pool)];
        const id = (q as { id?: string })?.id ?? `#${i}`;
        if (errs.length) problems.push(`${def.id}/${id}: ${errs.join(', ')}`);
        else if (byId.has(id)) problems.push(`${def.id}/${id}: id tekrarı`);
        else {
          const qq = normalizeQuestion(q as Question);
          if (qq.type === 'image') {
            const abs = safeImagePath(imagesDir, qq.image);
            if (!abs || !existsSync(abs)) return void problems.push(`${def.id}/${id}: görsel yok (${qq.image})`);
            qq.imageUrl = imageUrl(imageHash(readFileSync(abs)));
          }
          (qq.type === 'number' ? nums : list).push(qq);
          byId.set(id, qq);
        }
      });
      byCategory.set(def.id, list);
      if (nums.length) numbers.set(def.id, nums);
      // Test kategorisi az sorulu olsa da seçilebilir (yalnızca deneme içindir). Final: her kategoriden 1 soru yeter.
      const playable = isTest || pool === 'final' ? list.length > 0 : list.length >= MIN_PLAYABLE;
      subs.push({
        id: def.id,
        name: def.name,
        icon: def.icon,
        parent: parent.id,
        count: list.length,
        playable,
        ...(isTest ? { test: true } : {}),
        ...(parent.round ? { round: pool } : {}),
        ...(nums.length ? { numberCount: nums.length } : {}),
      });
    }
    categories.push({
      id: parent.id,
      name: parent.name,
      icon: parent.icon,
      parent: null,
      count: subs.reduce((s, c) => s + c.count, 0),
      playable: subs.some((c) => c.playable),
      ...(isTest ? { test: true } : {}),
      ...(parent.round ? { round: pool } : {}),
    });
    categories.push(...subs);
  }
  // Paylaşılan dosyada hiçbir alt kategoriye ait olmayan soru
  for (const [f, owners] of shared) {
    const path = join(dataDir, 'questions', f);
    if (!existsSync(path)) continue;
    for (const q of JSON.parse(readFileSync(path, 'utf8')) as { id?: string; category?: string }[]) {
      if (!owners.includes(q?.category ?? '')) problems.push(`${f}/${q?.id ?? '?'}: category "${q?.category}" bu dosyayı kullanan alt kategorilerden biri değil`);
    }
  }
  // Aynı oyunda birlikte çıkmayacak soru grupları (data/exclusive-groups.json: [["id1","id2"], …])
  const exclusive = new Map<string, number>();
  const exFile = join(dataDir, 'exclusive-groups.json');
  if (existsSync(exFile)) {
    (JSON.parse(readFileSync(exFile, 'utf8')) as string[][]).forEach((group, g) => {
      for (const id of group) {
        if (!byId.has(id)) problems.push(`exclusive-groups.json: ${id} bankada yok`);
        exclusive.set(id, g);
      }
    });
  }
  if (problems.length) throw new Error(`Soru bankası hatalı:\n- ${problems.join('\n- ')}`);
  return { categories, byCategory, numbers, byId, ...(exclusive.size ? { exclusive } : {}) };
}

/** Birden çok alt kategorinin kullandığı dosyalar → o alt kategoriler. */
export function sharedFiles(defs: CategoryDef[]): Map<string, string[]> {
  const users = new Map<string, string[]>();
  for (const d of defs.filter((x) => x.parent)) {
    const f = d.file ?? `${d.id}.json`;
    users.set(f, [...(users.get(f) ?? []), d.id]);
  }
  return new Map([...users].filter(([, ids]) => ids.length > 1));
}

/** Havuz kuralı: final soruları yalnızca final havuzunda, final havuzunda yalnızca final soruları. */
export function poolErrors(q: unknown, pool: CategoryPool): string[] {
  const type = ((q as { type?: string })?.type ?? 'mcq') as QuestionType;
  if (pool === 'final' && type !== 'final') return ['final kategorisinde yalnızca type=final olur'];
  if (pool !== 'final' && type === 'final') return ['type=final yalnızca final kategorilerinde olur'];
  return [];
}

/** Yükleme sonrası tek biçim: şıksız tiplerde options [] ve answerIndex -1. */
function normalizeQuestion(q: Question): Question {
  const type = q.type ?? 'mcq';
  if (type === 'number' || type === 'final') return { ...q, type, options: [], answerIndex: -1 };
  return { ...q, type };
}

/** Sayı tahmini havuzu: verilen alt kategorilerdeki number soruları. */
export function numberPool(bank: QuestionBank, categories: string[]): Question[] {
  return categories.flatMap((c) => bank.numbers?.get(c) ?? []);
}

export const isChoiceType = (t: QuestionType) => CHOICE_TYPES.includes(t);

/** Lobide seçilebilen alt kategoriler. */
export const playableSubs = (bank: QuestionBank) => bank.categories.filter((c) => c.parent && c.playable);
export const isTestCategory = (bank: QuestionBank, id: string) => !!bank.categories.find((c) => c.id === id)?.test;

export type Rng = () => number;

export function shuffle<T>(arr: readonly T[], rng: Rng = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** Preset paylarını en büyük kalan yöntemiyle tam sayılara çevirir (toplam = count). */
export function presetTargets(preset: Preset, count: number): Record<Difficulty, number> {
  const shares = PRESET_SHARES[preset];
  const raw = DIFFICULTIES.map((d) => ({ d, v: shares[d] * count }));
  const out = Object.fromEntries(raw.map((r) => [r.d, Math.floor(r.v)])) as Record<Difficulty, number>;
  let left = count - DIFFICULTIES.reduce((s, d) => s + out[d], 0);
  for (const r of [...raw].sort((a, b) => b.v - Math.floor(b.v) - (a.v - Math.floor(a.v)) || RANK[a.d] - RANK[b.d])) {
    if (left-- <= 0) break;
    out[r.d]++;
  }
  return out;
}

export interface PickOptions {
  preset?: Preset;
  /** Son soru altın soru: orta veya zor olmalı. */
  golden?: boolean;
  seen?: ReadonlyMap<string, string>;
}

export interface Picked {
  questions: Question[];
  /** Son soru altın soru mu (orta/zor soru bulunamazsa false). */
  golden: boolean;
}

/**
 * Seçilen alt kategorilerden soru çeker.
 * 1. Alt kategoriler arası dağılım eşit; yetmeyen alt kategorinin açığı diğerlerinden tamamlanır.
 * 2. Zorluk preset'e göre (Rahat 60/30/10 · Dengeli 40/40/20 · Zorlu 20/40/40). Bir zorlukta soru
 *    kalmazsa komşu zorluktan tamamlanır; oyun hiçbir zaman soru yetmediği için başlamamazlık etmez.
 * 3. `avoid` (bu odada sorulanlar) önceliklidir: alt kategoride taze soru varsa önce o çekilir.
 * 4. Zorluk eğrisi: kolaydan zora sıralı, komşu zorluklar sınırda hafifçe karışır; art arda aynı
 *    alt kategori mümkün olduğunca gelmez.
 * 5. Altın soru: orta/zor sorulardan biri (tercihen zor) sona alınır.
 */
export function pickQuestions(
  bank: QuestionBank,
  categories: string[],
  count: number,
  avoid: ReadonlySet<string> = new Set(),
  rng: Rng = Math.random,
  opts: PickOptions = {},
): Picked {
  const preset = opts.preset ?? 'balanced';
  const allowed = (q: Question) => preset !== 'medium-hard' || q.difficulty !== 'easy';
  const allowedByCat = new Map([...bank.byCategory].map(([id, qs]) => [id, qs.filter(allowed)]));
  bank = { ...bank, byCategory: allowedByCat };
  if (opts.seen?.size) {
    const seen = opts.seen;
    // Öncelik: görülmemiş ve bu oyunda sorulmamış → görülmüş (en eski önce) ve sorulmamış → bu oyunda sorulmuşlar (en son)
    const fresh = new Map([...allowedByCat].map(([id, qs]) => [id, qs.filter((q) => !seen.has(q.id) && !avoid.has(q.id))]));
    const picked = pickQuestions({ ...bank, byCategory: fresh }, categories, count, new Set(), rng, { ...opts, seen: undefined });
    if (picked.questions.length >= count) return picked;
    const taken = new Set(picked.questions.map((q) => q.id));
    const rest = [...new Set(categories)].flatMap((id) => allowedByCat.get(id) ?? []).filter((q) => !taken.has(q.id));
    const fallback = shuffle(rest, rng)
      .sort((a, b) => Number(avoid.has(a.id)) - Number(avoid.has(b.id)) || (seen.get(a.id) ?? '').localeCompare(seen.get(b.id) ?? ''))
      .slice(0, count - picked.questions.length);
    const questions = curve([...picked.questions, ...fallback], rng);
    const golden = !!opts.golden && questions.some((q) => q.difficulty !== 'easy');
    if (golden) {
      const g = questions.reduce((best, q, i) => RANK[q.difficulty] >= RANK[questions[best]!.difficulty] ? i : best, 0);
      questions.push(questions.splice(g, 1)[0]!);
    }
    return { questions, golden };
  }
  const cats = shuffle([...new Set(categories)].filter((c) => (bank.byCategory.get(c)?.length ?? 0) > 0), rng);
  if (!cats.length) return { questions: [], golden: false };

  // (alt kategori, zorluk) havuzları: taze sorular önce
  const pools = new Map<string, Record<Difficulty, { fresh: Question[]; used: Question[] }>>();
  for (const c of cats) {
    const rec = {} as Record<Difficulty, { fresh: Question[]; used: Question[] }>;
    for (const d of DIFFICULTIES) {
      const all = bank.byCategory.get(c)!.filter((q) => q.difficulty === d);
      rec[d] = { fresh: shuffle(all.filter((q) => !avoid.has(q.id)), rng), used: shuffle(all.filter((q) => avoid.has(q.id)), rng) };
    }
    pools.set(c, rec);
  }
  const size = (c: string) => bank.byCategory.get(c)!.length;
  const total = cats.reduce((s, c) => s + size(c), 0);
  const target = Math.min(count, total);

  // 1) alt kategori kotaları
  const quota = new Map<string, number>();
  const base = Math.floor(target / cats.length);
  cats.forEach((c, i) => quota.set(c, base + (i < target % cats.length ? 1 : 0)));
  let deficit = 0;
  for (const c of cats) {
    if (quota.get(c)! > size(c)) {
      deficit += quota.get(c)! - size(c);
      quota.set(c, size(c));
    }
  }
  while (deficit > 0) {
    const open = cats.filter((c) => quota.get(c)! < size(c));
    if (!open.length) break;
    for (const c of open) {
      if (deficit === 0) break;
      quota.set(c, quota.get(c)! + 1);
      deficit--;
    }
  }

  // 2) zorluk dağılımı: her slotta en büyük açığı olan zorluk; yoksa komşusu
  const want = presetTargets(preset, target);
  const levels = preset === 'medium-hard' ? DIFFICULTIES.filter((d) => d !== 'easy') : DIFFICULTIES;
  const got: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  const slots = shuffle(cats.flatMap((c) => new Array<string>(quota.get(c)!).fill(c)), rng);
  const buckets = new Map<string, Question[]>(cats.map((c) => [c, []]));
  for (const c of slots) {
    const rec = pools.get(c)!;
    const hasFresh = DIFFICULTIES.filter((d) => rec[d].fresh.length > 0);
    const avail = hasFresh.length ? hasFresh : DIFFICULTIES.filter((d) => rec[d].used.length > 0);
    if (!avail.length) continue;
    const desired = [...levels].sort((a, b) => want[b] - got[b] - (want[a] - got[a]) || rng() - 0.5)[0]!;
    let d = desired;
    if (!avail.includes(desired)) {
      d = [...avail].sort((a, b) => Math.abs(RANK[a] - RANK[desired]) - Math.abs(RANK[b] - RANK[desired]) || want[b] - got[b] - (want[a] - got[a]))[0]!;
      // Karşılanamayan hedef komşuya devredilir; yoksa açık hiç kapanmaz ve diğer zorluklar aç kalır
      want[desired]--;
      want[d]++;
    }
    const q = rec[d].fresh.shift() ?? rec[d].used.shift()!;
    buckets.get(c)!.push(q);
    got[d]++;
  }
  let chosen = interleave(cats.map((c) => buckets.get(c)!), rng);

  // 5a) altın soru adayı: seçilenlerde orta/zor yoksa, seçilen kategorilerden biriyle bir kolayı değiştir
  let golden = false;
  if (opts.golden && chosen.length) {
    if (!chosen.some((q) => q.difficulty !== 'easy')) {
      for (const c of cats) {
        const rec = pools.get(c)!;
        const pick = rec.hard.fresh[0] ?? rec.medium.fresh[0] ?? rec.hard.used[0] ?? rec.medium.used[0];
        const out = chosen.findIndex((q) => q.category === c) >= 0 ? chosen.findIndex((q) => q.category === c) : 0;
        if (pick) {
          chosen = chosen.map((q, i) => (i === out ? pick : q));
          break;
        }
      }
    }
    golden = chosen.some((q) => q.difficulty !== 'easy');
  }

  // 4) zorluk eğrisi
  const ordered = curve(chosen, rng);

  // 5b) altın soruyu sona al (en yüksek zorluk, eğride en sondaki)
  if (golden) {
    let gi = -1;
    for (let i = ordered.length - 1; i >= 0; i--) {
      if (gi < 0 || RANK[ordered[i]!.difficulty] > RANK[ordered[gi]!.difficulty]) gi = i;
    }
    const [g] = ordered.splice(gi, 1);
    ordered.push(g!);
  }
  return { questions: ordered, golden };
}

/**
 * Zorluk eğrisi: her zorluk seviyesi kendi içinde (karışık) sırasını korur ve [rank − 0,65, rank + 0,65]
 * aralığına yayılır; komşu seviyeler sınırda hafifçe iç içe geçer. İlk üçte bir kolay, son üçte bir zor ağırlıklı olur.
 */
export function curve(qs: Question[], rng: Rng = Math.random): Question[] {
  const SPREAD = 1.3;
  const keyed: { q: Question; key: number }[] = [];
  for (const d of DIFFICULTIES) {
    const level = qs.filter((q) => q.difficulty === d);
    level.forEach((q, k) => keyed.push({ q, key: RANK[d] + ((k + 0.5) / level.length - 0.5) * SPREAD + (rng() - 0.5) * 0.1 }));
  }
  keyed.sort((a, b) => a.key - b.key);
  // Art arda aynı alt kategori: yakın anahtarlı bir sonrakiyle yer değiştir
  for (let i = 1; i < keyed.length; i++) {
    if (keyed[i]!.q.category !== keyed[i - 1]!.q.category) continue;
    for (let j = i + 1; j < Math.min(keyed.length, i + 4); j++) {
      if (keyed[j]!.q.category !== keyed[i - 1]!.q.category && Math.abs(keyed[j]!.key - keyed[i]!.key) < 0.7) {
        [keyed[i], keyed[j]] = [keyed[j]!, keyed[i]!];
        break;
      }
    }
  }
  return keyed.map((k) => k.q);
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

/** Şıkları oyun anında karıştırır; doğru cevabın yeni indeksini döndürür. D/Y soruları karıştırılmaz (Doğru hep solda). */
export function shuffleOptions(q: Question, rng: Rng = Math.random): { options: string[]; answerIndex: number } {
  if (q.type === 'tf') return { options: [...q.options], answerIndex: q.answerIndex };
  const order = shuffle(
    q.options.map((_, i) => i),
    rng,
  );
  return { options: order.map((i) => q.options[i]!), answerIndex: order.indexOf(q.answerIndex) };
}
