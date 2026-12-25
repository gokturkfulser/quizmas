// Sosyal turlar (Kim Yazdı? · Çoğunluk Kazanır): içerik, env durumu ve saf oyun mantığı.
// Gizlilik: oyuncu cevapları yalnızca Room belleğinde durur; bu modül dosyaya, log'a ya da istatistiğe hiçbir şey yazmaz.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { POINTS } from '../../shared/points.js';
import { AMONG_MAX_CHOICES, WHOSE_ANSWER_MAX, WHOSE_MAX_CHOICES, type RoundStatus, type SocialKind } from '../../shared/protocol.js';
import { shuffle, type Rng } from './questionBank.js';

export interface PersonalPrompt { id: string; text: string }
export interface MajorityQuestion { id: string; text: string; options: string[] }
export interface AmongQuestion { id: string; text: string }
export interface SocialContent {
  personal: PersonalPrompt[];
  majority: MajorityQuestion[];
  among: AmongQuestion[];
}

const ENV: Record<SocialKind, string> = { whose: 'ROUND_WHOSE', majority: 'ROUND_MAJORITY' };

/**
 * Tur durumu: ROUND_WHOSE / ROUND_MAJORITY = on | soon | off (bilinmeyen/boş → soon).
 * TEST_MODE açıkken "soon" turlar denenebilir (on); "off" her zaman kapalı kalır.
 */
export function roundStatus(kind: SocialKind, env: NodeJS.ProcessEnv = process.env): RoundStatus {
  const raw = env[ENV[kind]]?.trim().toLowerCase();
  const v: RoundStatus = raw === 'on' || raw === 'off' || raw === 'soon' ? raw : 'soon';
  if (v === 'soon' && /^(1|true|yes|on)$/i.test(env.TEST_MODE ?? '')) return 'on';
  return v;
}

/** Test içeriği: TEST_MODE'da ve test kategorili oyunlarda (ekran görüntülerinde gerçek soru görünmez). */
export const TEST_SOCIAL: SocialContent = {
  personal: Array.from({ length: 8 }, (_, i) => ({ id: `test-personal-${i + 1}`, text: `Test kişisel soru ${i + 1}` })),
  majority: Array.from({ length: 12 }, (_, i) => ({ id: `test-majority-${i + 1}`, text: `Test çoğunluk sorusu ${i + 1}`, options: ['Test şık A', 'Test şık B', 'Test şık C', 'Test şık D'] })),
  among: Array.from({ length: 12 }, (_, i) => ({ id: `test-among-${i + 1}`, text: `Test aramızda kim sorusu ${i + 1}` })),
};

export const EMPTY_SOCIAL: SocialContent = { personal: [], majority: [], among: [] };
const EMPTY = EMPTY_SOCIAL;
export const testModeOn = (env: NodeJS.ProcessEnv = process.env) => /^(1|true|yes|on)$/i.test(env.TEST_MODE ?? '');

function readList<T>(file: string, ok: (x: any) => boolean): T[] {
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(raw) ? (raw.filter(ok) as T[]) : [];
  } catch (e) {
    console.warn(`[quizmas] sosyal içerik okunamadı (${file}):`, (e as Error).message);
    return [];
  }
}

const str = (x: unknown, max = 200) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;

/** data/social/{personal,majority,among}.json — eksik dosya boş liste demektir (tur "içerik yok" olur). */
export function loadSocialContent(dataDir: string): SocialContent {
  const dir = join(dataDir, 'social');
  if (!existsSync(dir)) return EMPTY;
  return {
    personal: readList<PersonalPrompt>(join(dir, 'personal.json'), (x) => str(x?.id) && str(x?.text)),
    majority: readList<MajorityQuestion>(join(dir, 'majority.json'), (x) => str(x?.id) && str(x?.text) && Array.isArray(x?.options) && x.options.length === 4 && x.options.every((o: unknown) => str(o, 28))),
    among: readList<AmongQuestion>(join(dir, 'among.json'), (x) => str(x?.id) && str(x?.text)),
  };
}

export const contentReady = (c: SocialContent, kind: SocialKind) => (kind === 'whose' ? c.personal.length >= 3 : c.majority.length + c.among.length > 0);

// ------------------------------------------------------------------ Kim Yazdı?

/** Karşılaştırma için normalize: Türkçe küçük harf, aksan/noktalama/boşluk farkı yok. */
export function normalizeAnswer(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Oyuncu cevabını temizler: boş → null; WHOSE_ANSWER_MAX'tan uzun ya da kontrol karakterli → hata (undefined). */
export function cleanAnswer(raw: unknown): string | null | undefined {
  if (typeof raw !== 'string') return undefined;
  const t = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if ([...t].length > WHOSE_ANSWER_MAX || /[\u0000-\u001f]/.test(t)) return undefined;
  return t;
}

export interface WhoseEntry {
  ownerId: string;
  nickname: string;
  answers: { prompt: string; text: string }[];
}

export interface WhoseItem {
  ownerId: string;
  prompt: string;
  text: string;
}

/**
 * Cevap yazanın adını içeriyor mu: adın tamamı ya da 3+ harfli bir kelimesi cevapta ayrı kelime olarak geçiyor
 * (4+ harfli kelimelerde ekli hâli de: "Elifin", "Elif'in").
 */
export function namesOwner(text: string, nickname: string): boolean {
  const words = normalizeAnswer(text).split(' ');
  const n = normalizeAnswer(nickname);
  if (!n) return false;
  if (` ${words.join(' ')} `.includes(` ${n} `)) return true;
  return n.split(' ').some((w) => w.length >= 3 && words.some((x) => x === w || (w.length >= 4 && x.startsWith(w) && x.length - w.length <= 4)));
}

/**
 * Turda sorulacak cevaplar. Normalize edilince aynı olan cevaplar (hepsi) ve yazanın adını içerenler atılır.
 * Önce herkesten 1 cevap, yetmezse ikinci cevaplar…: kimse, kendisinden fazla cevabı olan birinden 1'den fazla kez çok çıkmaz.
 * Arka arkaya aynı kişinin cevabı gelmesin diye katman sınırında yer değiştirilir.
 */
export function pickWhoseItems(entries: readonly WhoseEntry[], count: number, rng: Rng): WhoseItem[] {
  const seen = new Map<string, number>();
  for (const e of entries) for (const a of e.answers) seen.set(normalizeAnswer(a.text), (seen.get(normalizeAnswer(a.text)) ?? 0) + 1);
  const usable = entries
    .map((e) => ({ ownerId: e.ownerId, list: shuffle(e.answers.filter((a) => a.text.trim() && seen.get(normalizeAnswer(a.text)) === 1 && !namesOwner(a.text, e.nickname)), rng) }))
    .filter((e) => e.list.length > 0);
  const out: WhoseItem[] = [];
  for (let tier = 0; out.length < count; tier++) {
    const layer = shuffle(usable.filter((e) => e.list.length > tier), rng);
    if (!layer.length) break;
    if (out.length && layer.length > 1 && layer[0]!.ownerId === out[out.length - 1]!.ownerId) layer.push(layer.shift()!);
    for (const e of layer) {
      if (out.length >= count) break;
      const a = e.list[tier]!;
      out.push({ ownerId: e.ownerId, prompt: a.prompt, text: a.text });
    }
  }
  return out;
}

/** İsim şıkları: 6 ve daha az oyuncuda herkes, fazlaysa sahibi + rastgele 5 kişi (karışık sırada). */
export function whoseChoices<T extends { id: string }>(players: readonly T[], ownerId: string, rng: Rng): T[] {
  if (players.length <= WHOSE_MAX_CHOICES) return shuffle(players, rng);
  const owner = players.find((p) => p.id === ownerId);
  const others = shuffle(players.filter((p) => p.id !== ownerId), rng).slice(0, owner ? WHOSE_MAX_CHOICES - 1 : WHOSE_MAX_CHOICES);
  return shuffle(owner ? [owner, ...others] : others, rng);
}

export interface WhoseScore {
  /** Doğru tahmin eden oyuncular (sahibi hariç). */
  correct: string[];
  /** Kimse bilemedi (en az bir tahmin vardı): sahibi gizem bonusu alır. */
  mystery: boolean;
}

/** guesses: oyuncu → seçtiği şık indeksi. Sahibinin seçimi sayılmaz. */
export function scoreWhose(guesses: ReadonlyMap<string, number>, ownerId: string, ownerIndex: number): WhoseScore {
  const voters = [...guesses].filter(([id]) => id !== ownerId);
  const correct = voters.filter(([, c]) => c === ownerIndex).map(([id]) => id);
  return { correct, mystery: voters.length > 0 && correct.length === 0 };
}

// ------------------------------------------------------------------ Çoğunluk Kazanır

export interface MajorityScore {
  /** Kazanan şık(lar). */
  winners: number[];
  /** Kazanan gruptaki her oyuncunun puanı (eşitlikte yarısı; kimse yoksa 0). */
  points: number;
}

/** En kalabalık grup 300; zirvede eşitlik → o gruplar 150 (shared/points.ts); herkes farklı seçtiyse (en büyük grup 1 kişi) kimse. */
export function scoreMajority(choices: ReadonlyMap<string, number>): MajorityScore {
  const counts = new Map<number, number>();
  for (const c of choices.values()) counts.set(c, (counts.get(c) ?? 0) + 1);
  const max = Math.max(0, ...counts.values());
  if (max < 2) return { winners: [], points: 0 };
  const winners = [...counts].filter(([, n]) => n === max).map(([c]) => c).sort((a, b) => a - b);
  return { winners, points: winners.length > 1 ? POINTS.majority.tie : POINTS.majority.top };
}

/**
 * Turdaki "Aramızda kim?" soruları için isim şıkları: 6 ve daha az oyuncuda herkes,
 * fazlaysa her soruda en az çıkmış 6 kişi (eşitlikte rastgele) → tur boyunca herkes yaklaşık eşit sayıda çıkar.
 */
export function amongChoiceSets<T extends { id: string }>(players: readonly T[], questions: number, rng: Rng): T[][] {
  const used = new Map(players.map((p) => [p.id, 0]));
  const sets: T[][] = [];
  for (let q = 0; q < questions; q++) {
    if (players.length <= AMONG_MAX_CHOICES) {
      sets.push(shuffle(players, rng));
      continue;
    }
    const pick = shuffle(players, rng)
      .sort((a, b) => used.get(a.id)! - used.get(b.id)!)
      .slice(0, AMONG_MAX_CHOICES);
    pick.forEach((p) => used.set(p.id, used.get(p.id)! + 1));
    sets.push(shuffle(pick, rng));
  }
  return sets;
}

/** Görülmemiş sorular önce (avoid: bu odada sorulanlar · seen: host geçmişi), sonra rastgele. */
export function pickFresh<T extends { id: string }>(pool: readonly T[], n: number, avoid: ReadonlySet<string>, rng: Rng, seen?: ReadonlyMap<string, string>): T[] {
  const fresh = shuffle(pool.filter((q) => !avoid.has(q.id) && !seen?.has(q.id)), rng);
  const old = shuffle(pool.filter((q) => !avoid.has(q.id) && seen?.has(q.id)), rng).sort((a, b) => (seen!.get(a.id)! < seen!.get(b.id)! ? -1 : 1));
  const rest = shuffle(pool.filter((q) => avoid.has(q.id)), rng);
  return [...fresh, ...old, ...rest].slice(0, n);
}

/** Çoğunluk turunun soru sırası: genel ve "Aramızda kim?" karışık (yaklaşık yarı yarıya, havuz izin verdiği kadar). */
export function majorityMix(general: number, among: number, count: number, rng: Rng): ('g' | 'a')[] {
  let a = Math.min(among, Math.round(count / 2));
  let g = Math.min(general, count - a);
  a = Math.min(among, count - g);
  if (g + a < count) g = Math.min(general, count - a);
  return shuffle([...Array<'g'>(g).fill('g'), ...Array<'a'>(a).fill('a')], rng);
}
