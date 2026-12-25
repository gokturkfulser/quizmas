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

/** Final tahtası: final havuzunun ilk FINAL_BOARD_SIZE alt kategorisi. */
export function finalBoard(bank: QuestionBank, test: boolean): CategoryInfo[] {
  return poolSubs(bank, 'final', test).slice(0, FINAL_BOARD_SIZE);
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