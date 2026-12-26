// Tur yapısı: havuzlar, varsayılan akış, ayar doğrulama ve sayı tahmini sorusu seçimi.
import { DIFFICULTIES, DURATIONS_SEC, FINAL_TURNS, MAX_ROUNDS, PRESETS, ROUND_COUNTS, ROUND_KINDS, type CategoryInfo, type CategoryPool, type Difficulty, type RoundKind, type RoundSetting } from '../../shared/protocol.js';
import { FINAL_BOARD_SIZE } from '../config.js';
import { numberPool, shuffle, type Question, type QuestionBank, type Rng } from './questionBank.js';

export const poolOfKind = (kind: RoundKind): CategoryPool | null => (kind === 'classic' || kind === 'fun' || kind === 'final' ? kind : null);
export const catPool = (c: CategoryInfo): CategoryPool => c.round ?? 'classic';

/** Havuzun alt kategorileri (test ya da gerçek), categories.json sırasıyla. */
export function poolSubs(bank: QuestionBank, pool: CategoryPool, test: boolean): CategoryInfo[] {
  return bank.categories.filter((c) => c.parent && catPool(c) === pool && !!c.test === test);
}

/** Sayı tahmini soruları: final dışı tüm alt kategorilerden (test ya da gerçek). */
export function numberSubs(bank: QuestionBank, test: boolean): string[] {
  return bank.categories.filter((c) => c.parent && catPool(c) !== 'final' && !!c.test === test).map((c) => c.id);
}

/** Final havuzundaki oynanabilir (sorusu olan) kategoriler; `off` host'un lobide kapattıkları. */
export function finalCandidates(bank: QuestionBank, test: boolean, off: ReadonlySet<string> = new Set()): CategoryInfo[] {
  return poolSubs(bank, 'final', test).filter((c) => c.count > 0 && !off.has(c.id));
}

/** Lobide en az bu kadar final kategorisi açık kalmalı. */
export const FINAL_MIN_OPEN = 4;

/**
 * Final tahtası (sunucuda bir kez seçilir, TV / telefon / kumanda aynı sırayı görür):
 * açık kategorilerden FINAL_BOARD_SIZE tanesi rastgele. 10'dan az açıksa hepsi.
 * Öncelik: görmediği sorusu olan ve son oyunda finalistlerin seçmediği → görmediği sorusu olan ama son oyunda seçilmiş →
 * görmediği sorusu kalmamış. Bir kademe ancak öncekiler 10'u doldurmazsa kullanılır.
 */
export function pickFinalBoard(
  bank: QuestionBank,
  test: boolean,
  opts: { off?: ReadonlySet<string>; lastPicked?: ReadonlySet<string>; seen?: ReadonlyMap<string, string>; asked?: ReadonlySet<string>; rng: Rng },
): CategoryInfo[] {
  const cands = finalCandidates(bank, test, opts.off);
  const fresh = (c: CategoryInfo) => (bank.byCategory.get(c.id) ?? []).some((q) => !opts.seen?.has(q.id) && !opts.asked?.has(q.id));
  // kademe: görmediği sorusu olan + son oyunda seçilmemiş (0) → görmediği sorusu olan ama son oyunda seçilmiş (1)
  // → görmediği sorusu kalmamış (2) → ikisi birden (3). Soru tekrarı, kategori tekrarından daha kötü sayılır.
  const tier = (c: CategoryInfo) => (fresh(c) ? 0 : 2) + (opts.lastPicked?.has(c.id) ? 1 : 0);
  const chosen = shuffle(cands, opts.rng)
    .sort((a, b) => tier(a) - tier(b))
    .slice(0, FINAL_BOARD_SIZE);
  return shuffle(chosen, opts.rng);
}

/** Geriye uyum: sırasız ilk 10 (yalnız tur uygunluğu için). */
export function finalBoard(bank: QuestionBank, test: boolean, off: ReadonlySet<string> = new Set()): CategoryInfo[] {
  return finalCandidates(bank, test, off).slice(0, FINAL_BOARD_SIZE);
}

/** Tur oynanabilir mi (havuzda yeterli soru var mı). */
export function roundAvailable(bank: QuestionBank, kind: RoundKind, test: boolean): boolean {
  if (kind === 'number') return numberPool(bank, numberSubs(bank, test)).length > 0;
  if (kind === 'final') return finalBoard(bank, test).filter((c) => c.count > 0).length >= FINAL_TURNS;
  if (kind !== 'classic' && kind !== 'fun') return false; // sosyal turlar: içerik Room'da denetlenir
  return poolSubs(bank, kind, test).some((c) => c.playable);
}

/** Varsayılan akış: Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final (oynanamayan turlar atlanır). */
export function defaultRounds(bank: QuestionBank, test = false): RoundSetting[] {
  const rounds: RoundSetting[] = [];
  const cats = (pool: CategoryPool) => poolSubs(bank, pool, test).filter((c) => c.playable).map((c) => c.id);
  for (const [kind, count] of [['classic', 10], ['fun', 10], ['number', 5], ['final', FINAL_TURNS]] as [RoundKind, number][]) {
    if (!roundAvailable(bank, kind, test)) continue;
    rounds.push({ kind, count, categories: kind === 'classic' || kind === 'fun' ? cats(kind) : [], preset: 'balanced', golden: false });
  }
  const lastNormal = lastNormalIndex(rounds);
  if (lastNormal >= 0) rounds[lastNormal]!.golden = true;
  return rounds;
}

export const isNormal = (kind: RoundKind) => kind === 'classic' || kind === 'fun';
export function lastNormalIndex(rounds: readonly { kind: RoundKind }[]): number {
  for (let i = rounds.length - 1; i >= 0; i--) if (isNormal(rounds[i]!.kind)) return i;
  return -1;
}

export type RoundsError = 'bad_request' | 'test_exclusive';

/** Host'tan gelen tur listesini doğrular ve temizler. Hata kodu döndürür ya da temiz liste. */
export function sanitizeRounds(bank: QuestionBank, raw: unknown): RoundSetting[] | RoundsError {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ROUNDS) return 'bad_request';
  const out: RoundSetting[] = [];
  for (const [i, r] of raw.entries()) {
    const o = r as Partial<RoundSetting>;
    if (!o || typeof o !== 'object' || !ROUND_KINDS.includes(o.kind as RoundKind)) return 'bad_request';
    const kind = o.kind as RoundKind;
    if (!ROUND_COUNTS[kind].includes(o.count as number)) return 'bad_request';
    // Final en fazla bir kez ve en sonda
    if (kind === 'final' && i !== raw.length - 1) return 'bad_request';
    const preset = o.preset ?? 'balanced';
    if (!PRESETS.includes(preset)) return 'bad_request';
    if (o.golden !== undefined && typeof o.golden !== 'boolean') return 'bad_request';
    let categories: string[] = [];
    if (isNormal(kind)) {
      if (o.categories !== undefined && !Array.isArray(o.categories)) return 'bad_request';
      // Yalnızca bu turun havuzundaki seçilebilir alt kategoriler (diğerleri yok sayılır)
      const known = new Set(bank.categories.filter((c) => c.parent && c.playable && catPool(c) === kind).map((c) => c.id));
      categories = [...new Set((o.categories ?? []).filter((c) => typeof c === 'string' && known.has(c)))];
    }
    if (o.durationSec !== undefined && (kind === 'final' || !DURATIONS_SEC.includes(o.durationSec))) return 'bad_request';
    out.push({ kind, count: o.count as number, categories, preset, golden: !!o.golden, ...(o.durationSec !== undefined ? { durationSec: o.durationSec } : {}) });
  }
  // Test ve gerçek kategoriler tüm turlar boyunca birbirini dışlar
  const all = out.flatMap((r) => r.categories);
  const tests = all.filter((id) => bank.categories.find((c) => c.id === id)?.test);
  if (tests.length && tests.length !== all.length) return 'test_exclusive';
  return out;
}

/** Oyun test bankasıyla mı (normal turlardaki kategoriler test kategorisi). */
export function roundsAreTest(bank: QuestionBank, rounds: readonly RoundSetting[]): boolean {
  const all = rounds.flatMap((r) => r.categories);
  return all.length > 0 && all.every((id) => bank.categories.find((c) => c.id === id)?.test);
}

const RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** Sayı turunda en fazla üçte biri yıl sorusu (fazlası miktar sorusuyla değişir; miktar yoksa kalır). */
export function capYears(picked: Question[], pool: readonly Question[], avoid: ReadonlySet<string>, rng: Rng, seen?: ReadonlyMap<string, string>): Question[] {
  const max = Math.floor(picked.length / 3);
  const isYear = (q: Question) => (q as { kind?: string }).kind === 'year';
  const out = [...picked];
  let years = out.filter(isYear).length;
  if (years <= max) return out;
  const taken = new Set(out.map((q) => q.id));
  const spare = shuffle(pool.filter((q) => !isYear(q) && !taken.has(q.id)), rng).sort(
    (a, b) => Number(avoid.has(a.id)) - Number(avoid.has(b.id)) || Number(!!seen?.has(a.id)) - Number(!!seen?.has(b.id)) || (seen?.get(a.id) ?? '').localeCompare(seen?.get(b.id) ?? ''),
  );
  for (let i = out.length - 1; i >= 0 && years > max && spare.length; i--) {
    if (!isYear(out[i]!)) continue;
    out[i] = spare.shift()!;
    years--;
  }
  return out.sort((a, b) => RANK[a.difficulty] - RANK[b.difficulty]);
}

/**
 * Aynı oyunda birlikte çıkmayacak gruplar: `used` (oyunda şimdiye kadarki gruplar) ile çakışan ya da
 * listede ikinci kez gelen gruptaki soru, aynı havuzdan (tercihen aynı zorluk, taze) başka bir soruyla değişir.
 */
export function enforceExclusive(list: Question[], poolOf: (q: Question) => readonly Question[], exclusive: ReadonlyMap<string, number> | undefined, used: Set<number>, taken: Set<string>, avoid: ReadonlySet<string>, rng: Rng, seen?: ReadonlyMap<string, string>): Question[] {
  if (!exclusive?.size) return list;
  const out: Question[] = [];
  const inList = new Set(list.map((q) => q.id));
  for (const q of list) {
    const g = exclusive.get(q.id);
    if (g === undefined || !used.has(g)) {
      if (g !== undefined) used.add(g);
      out.push(q);
      continue;
    }
    const cands = shuffle(
      poolOf(q).filter((x) => x.id !== q.id && !inList.has(x.id) && !taken.has(x.id) && !(exclusive.has(x.id) && used.has(exclusive.get(x.id)!))),
      rng,
    ).sort(
      (a, b) =>
        Number(a.difficulty !== q.difficulty) - Number(b.difficulty !== q.difficulty) ||
        Number(avoid.has(a.id)) - Number(avoid.has(b.id)) ||
        Number(!!seen?.has(a.id)) - Number(!!seen?.has(b.id)),
    );
    const alt = cands[0];
    if (!alt) continue; // yerine konacak soru yok: bu soru düşer (oyunda tekrar grubu çıkmasın)
    const ag = exclusive.get(alt.id);
    if (ag !== undefined) used.add(ag);
    inList.add(alt.id);
    out.push(alt);
  }
  return out;
}

/** Sayı tahmini soruları: taze sorular önce, zorluklar dengeli, kolaydan zora sıralı. */
export function pickNumbers(pool: readonly Question[], count: number, avoid: ReadonlySet<string>, rng: Rng, seen?: ReadonlyMap<string, string>): Question[] {
  if (seen?.size) {
    const fresh = pickNumbers(pool.filter((q) => !seen.has(q.id) && !avoid.has(q.id)), count, new Set(), rng);
    const taken = new Set(fresh.map((q) => q.id));
    return [...fresh, ...shuffle(pool.filter((q) => !taken.has(q.id)), rng)
      .sort((a, b) => Number(avoid.has(a.id)) - Number(avoid.has(b.id)) || (seen.get(a.id) ?? '').localeCompare(seen.get(b.id) ?? ''))
      .slice(0, count - fresh.length)];
  }
  const fresh = shuffle(pool.filter((q) => !avoid.has(q.id)), rng);
  const used = shuffle(pool.filter((q) => avoid.has(q.id)), rng);
  const byDiff = (list: Question[]) => DIFFICULTIES.map((d) => list.filter((q) => q.difficulty === d));
  const picked: Question[] = [];
  for (const list of [byDiff(fresh), byDiff(used)]) {
    // Zorluklar arasında sırayla çek (dağılım dengeli kalsın)
    while (picked.length < count && list.some((l) => l.length)) {
      for (const l of list) if (l.length && picked.length < count) picked.push(l.shift()!);
    }
  }
  return picked.sort((a, b) => RANK[a.difficulty] - RANK[b.difficulty]);
}