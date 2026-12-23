// Soru bankası kalite denetimi. Hem CLI (npm run validate:questions) hem test (tests/questions.test.ts) kullanır.
// Yapı: data/categories.json (üst/alt kategori ağacı) + data/questions/<alt-kategori>.json
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DIFFICULTIES, LYRIC_LINE_MAX_CHARS, LYRIC_MAX_LINES, MIN_PLAYABLE, QUESTION_TYPES, type CategoryPool, type QuestionType } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import { IMAGE_FOCUS, ISO2, optionCount, poolErrors, sharedFiles, type CategoryDef, type Question } from '../server/game/questionBank.js';
import { safeImagePath } from '../server/game/images.js';
import { normalizeAnswer } from '../server/game/final.js';

export const LIMITS = {
  questionMaxChars: 90,
  optionMaxChars: 28,
  explanationMaxChars: 110,
  emojiMaxChars: 24,
  /** Kelime kümesi Jaccard benzerliği bu değerin üstündeyse "çok benzer" sayılır. */
  similarity: 0.75,
  /** Üst kategori zorluk payları (hedef ≈ %40 / %40 / %20); en az bu kadar sorusu olan üst kategoride denetlenir. */
  shareMinQuestions: 40,
  share: { easy: [0.3, 0.5], medium: [0.3, 0.5], hard: [0.12, 0.3] } as Record<string, [number, number]>,
  /** Doğru cevabın tek başına en uzun şık olduğu soruların oranı en fazla (üst kategori, 4 şıklı sorular). */
  longestCorrectMax: 0.4,
};

export const TF_OPTIONS = ['Doğru', 'Yanlış'];

/** Zamana bağlı ya da yasak kalıplar (soru ve şıklarda). */
export const BANNED = [/\bhepsi\b/iu, /\bhiçbiri\b/iu, /şu anki/iu, /\ben son\b/iu, /\bgüncel\b/iu, /\bhâlâ\b/iu, /\bhala\b/iu, /\bbugün\b/iu, /\bnüfus/iu, /\brekor/iu];

export function normalize(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Doğru cevabın normalize metni soru metninde (kelime sınırıyla) geçiyor mu. 2 karakterden kısa cevaplar sayılmaz. */
export function answerInQuestion(question: string, answer: string): boolean {
  const a = normalize(answer);
  if ([...a].length < 2) return false;
  return ` ${normalize(question)} `.includes(` ${a} `);
}

/** Kısmi sızıntıda sayılmayan genel kelimeler (tür/yer/nesne adları). */
const LEAK_GENERIC = new Set(
  'film filmi filmleri dizi dizisi sarki sarkisi album albumu grup grubu peynir kulup kulubu takim takimi spor oyun oyunu program programi yarisma yarismasi kanal kanali sehir sehri kule kulesi kopru koprusu cami camii saray sarayi muze muzesi park parki stadyum stadyumu stadi ada adasi dagi nehir nehri golu deniz denizi universite universitesi turk turkiye kupa kupasi odul odulu festival festivali sezon sezonu kebap kebabi kebabi corba corbasi tatli tatlisi pasta borek baklava sosu salata kahve cay bira sarap ekmek ekmegi pilav pilavi dolma kofte koftesi tavuk balik marka markasi sirket sirketi reklam reklami kampanya roman romani kitap kitabi seri serisi bolum bolumu karakter karakteri bale balesi gram metre internet video videosu kamera kamerayi youtube the and los las del von van'
    .split(' '),
);
const LEAK_SOFT: Record<string, string> = { p: 'b', c: 'c', t: 'd', k: 'g' };
const ifold = (s: string) => s.replace(/ı/g, 'i');
/**
 * Kısmi sızıntı: doğru cevabın ayırt edici bir kelimesi (marka, isim; 4+ harf, genel kelime değil) soru metninde geçiyor mu.
 * Türkçe ekler için kök eşleşmesi (soru kelimesi cevap kelimesiyle başlıyor; son ünsüz yumuşaması dahil). Bulunan kelimeyi döndürür.
 */
export function partialLeak(question: string, answer: string): string | null {
  const qw = ifold(normalize(question)).split(' ');
  for (const t of ifold(normalize(answer)).split(' ')) {
    if (t.length < 4 || /\d/.test(t) || LEAK_GENERIC.has(t)) continue;
    const stems = [t];
    const soft = LEAK_SOFT[t.at(-1)!];
    if (soft) stems.push(t.slice(0, -1) + soft);
    if (qw.some((w) => stems.some((s) => w.startsWith(s)) && !LEAK_GENERIC.has(w))) return t;
  }
  return null;
}

/** Sayı tahmini: miktar sorularında cevap en az bu kadar olmalı (küçük sayı tahmin oyununu bozar). */
export const NUMBER_QUANTITY_MIN = 20;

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
  parent: string | null;
  test: boolean;
  count: number;
  easy: number;
  medium: number;
  hard: number;
  types: Record<QuestionType, number>;
  /** 4 şıklı sorularda doğru şıkkın dosyadaki yeri (A–D). */
  positions: number[];
  longestCorrect: number;
  /** Alt kategori lobide seçilebilir mi (≥ MIN_PLAYABLE). Üst kategoride: en az bir alt kategori. */
  playable: boolean;
}

export interface BankCheck {
  errors: string[];
  warnings: string[];
  /** Üst kategori raporu ardından alt kategorileri (categories.json sırası). */
  categories: CategoryReport[];
  total: number;
}

export interface CheckOptions {
  /** Bayrak SVG'lerinin bulunduğu klasör (varsayılan node_modules/flag-icons/flags/4x3). */
  flagDir?: string;
}

const emptyReport = (id: string, name: string, parent: string | null, test: boolean): CategoryReport => ({
  id,
  name,
  parent,
  test,
  count: 0,
  easy: 0,
  medium: 0,
  hard: 0,
  types: Object.fromEntries(QUESTION_TYPES.map((t) => [t, 0])) as Record<QuestionType, number>,
  positions: [0, 0, 0, 0],
  longestCorrect: 0,
  playable: false,
});

export function checkQuestionBank(dataDir = join(findRoot(), 'data'), opts: CheckOptions = {}): BankCheck {
  const flagDir = opts.flagDir ?? join(findRoot(), 'node_modules', 'flag-icons', 'flags', '4x3');
  const errors: string[] = [];
  const warnings: string[] = [];
  const defs = JSON.parse(readFileSync(join(dataDir, 'categories.json'), 'utf8')) as CategoryDef[];

  // ---- kategori ağacı
  const defIds = new Set<string>();
  for (const d of defs) {
    if (!d.id || !d.name || !d.icon) errors.push(`categories.json: ${d.id ?? '?'} id/name/icon eksik`);
    if (defIds.has(d.id)) errors.push(`categories.json: ${d.id} tekrarlı`);
    defIds.add(d.id);
  }
  const parents = defs.filter((d) => !d.parent);
  const parentIds = new Set(parents.map((p) => p.id));
  for (const d of defs.filter((x) => x.parent)) {
    if (!parentIds.has(d.parent!)) errors.push(`categories.json: ${d.id} → üst kategori "${d.parent}" yok`);
  }
  for (const p of parents) if (!defs.some((d) => d.parent === p.id)) errors.push(`categories.json: ${p.id} üst kategorisinin alt kategorisi yok`);

  const ids = new Map<string, string>();
  const seen: { id: string; norm: string; words: Set<string> }[] = [];
  const reports: CategoryReport[] = [];
  const files = new Set(readdirSync(join(dataDir, 'questions')).filter((f) => f.endsWith('.json')));

  for (const parent of parents) {
    const test = !!parent.testOnly;
    // Final turu: oyun sunucusu 1+ soruyu oynanabilir sayar; zorluk orta-zor olarak tasarlanır (40/40/20 kuralı yok)
    const finalPool = parent.round === 'final';
    const pr = emptyReport(parent.id, parent.name, null, test);
    const subReports: CategoryReport[] = [];
    for (const def of defs.filter((d) => d.parent === parent.id)) {
      const file = def.file ?? `${def.id}.json`;
      files.delete(file);
      const rep = emptyReport(def.id, def.name, parent.id, test);
      subReports.push(rep);
      const path = join(dataDir, 'questions', file);
      if (!existsSync(path)) continue; // soru dosyası olmayan alt kategori: 0 soru, "yakında"
      let list: Question[];
      try {
        list = JSON.parse(readFileSync(path, 'utf8'));
      } catch (e) {
        errors.push(`${def.id}: ${file} okunamadı (${(e as Error).message})`);
        continue;
      }
      list = ownQuestions(list, def, defs);
      rep.count = list.length;
      for (const [i, q] of list.entries()) {
        const at = `${def.id}/${q?.id ?? '#' + i}`;
        if (typeof q.id !== 'string' || !q.id) errors.push(`${at}: id eksik`);
        else if (ids.has(q.id)) errors.push(`${at}: id tekrarı (${ids.get(q.id)})`);
        else ids.set(q.id, at);
        if (q.category !== def.id) errors.push(`${at}: category "${q.category}" ≠ "${def.id}"`);
        const type = q.type as QuestionType;
        if (!QUESTION_TYPES.includes(type)) {
          errors.push(`${at}: type ${QUESTION_TYPES.join('|')} olmalı`);
          continue;
        }
        rep.types[type]++;
        if (typeof q.question !== 'string' || q.question.trim().length < 8) errors.push(`${at}: soru metni eksik`);
        else if ([...q.question].length > LIMITS.questionMaxChars) errors.push(`${at}: soru ${[...q.question].length} karakter (> ${LIMITS.questionMaxChars})`);
        errors.push(...checkPool(q, at, parent.round ?? 'classic'));
        if (type === 'number' || type === 'final') {
          errors.push(...(type === 'number' ? checkNumberQuestion(q, at) : checkFinalQuestion(q, at)));
          if (DIFFICULTIES.includes(q.difficulty)) rep[q.difficulty]++;
          else errors.push(`${at}: difficulty easy|medium|hard olmalı`);
          if (!test && type === 'number' && q.kind === 'quantity' && Number(q.answer) < NUMBER_QUANTITY_MIN) errors.push(`${at}: miktar cevabı ${NUMBER_QUANTITY_MIN}'den küçük`);
          if (!test && type === 'final') {
            // Final tahtasında kategori adları görünür: cevap bir final kategori adıyla aynı olmasın
            const boardNames = new Set(defs.filter((d) => d.parent === parent.id).map((d) => normalize(d.name)));
            if ([String(q.answer ?? ''), ...(q.aliases ?? [])].some((a) => boardNames.has(normalize(a)))) errors.push(`${at}: final cevabı tahtadaki bir kategori adıyla aynı`);
            for (const a of [String(q.answer ?? ''), ...(q.aliases ?? [])]) {
              const w = partialLeak(q.question, a);
              if (w) {
                errors.push(`${at}: cevabın ayırt edici kelimesi soruda geçiyor (${w})`);
                break;
              }
            }
          }
          continue;
        }
        const n = optionCount(type);
        if (!Array.isArray(q.options) || q.options.length !== n) {
          errors.push(`${at}: ${type} sorusunda ${n} şık olmalı`);
          continue;
        }
        if (q.options.some((o) => typeof o !== 'string' || !o.trim())) errors.push(`${at}: boş şık`);
        if (new Set(q.options.map((o) => normalize(String(o)))).size !== n) errors.push(`${at}: şıklar benzersiz değil`);
        for (const o of q.options) if ([...o].length > LIMITS.optionMaxChars) errors.push(`${at}: şık "${o}" ${[...o].length} karakter (> ${LIMITS.optionMaxChars})`);
        if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= n) errors.push(`${at}: answerIndex 0–${n - 1} olmalı`);
        if (!DIFFICULTIES.includes(q.difficulty)) errors.push(`${at}: difficulty easy|medium|hard olmalı`);
        else rep[q.difficulty]++;

        // tipe özel kurallar
        if (type === 'tf' && (q.options[0] !== TF_OPTIONS[0] || q.options[1] !== TF_OPTIONS[1])) errors.push(`${at}: tf şıkları ["Doğru", "Yanlış"] olmalı`);
        if (type === 'flag') {
          if (typeof q.flag !== 'string' || !ISO2.test(q.flag)) errors.push(`${at}: flag ISO 3166-1 alpha-2 (küçük harf) olmalı`);
          else if (!existsSync(join(flagDir, `${q.flag}.svg`))) errors.push(`${at}: flag "${q.flag}" için SVG yok (flag-icons)`);
        } else if (q.flag !== undefined) errors.push(`${at}: flag alanı yalnızca type=flag sorularda olur`);
        if (type === 'emoji') {
          if (typeof q.emoji !== 'string' || !q.emoji.trim()) errors.push(`${at}: emoji alanı boş`);
          else if (!/\p{Extended_Pictographic}/u.test(q.emoji)) errors.push(`${at}: emoji alanında emoji yok`);
          else if ([...q.emoji].length > LIMITS.emojiMaxChars) errors.push(`${at}: emoji dizisi çok uzun`);
        } else if (q.emoji !== undefined) errors.push(`${at}: emoji alanı yalnızca type=emoji sorularda olur`);
        errors.push(...checkImageQuestion(q, at, join(dataDir, 'images')), ...checkLyricQuestion(q, at));
        if (q.explanation !== undefined) {
          if (typeof q.explanation !== 'string' || !q.explanation.trim()) errors.push(`${at}: explanation boş`);
          else if ([...q.explanation].length > LIMITS.explanationMaxChars || /\n/.test(q.explanation))
            errors.push(`${at}: explanation tek satır ve en fazla ${LIMITS.explanationMaxChars} karakter olmalı`);
        }
        if (q.source !== undefined && (typeof q.source !== 'string' || !q.source.trim())) errors.push(`${at}: source boş`);

        // Test kategorisi bilerek kalıplı ("Test sorusu 7 …"): içerik kuralları uygulanmaz
        if (test) continue;
        for (const re of BANNED) {
          if ([q.question, ...q.options].some((t) => re.test(t))) errors.push(`${at}: yasak/zamana bağlı ifade (${re.source})`);
        }
        // Cevap sızıntısı: doğru şıkkın (normalize) metni soru metninde geçiyorsa hata (D/Y hariç)
        if (type !== 'tf' && Number.isInteger(q.answerIndex) && answerInQuestion(q.question, q.options[q.answerIndex] ?? ''))
          errors.push(`${at}: doğru cevap soru metninde geçiyor`);
        // Kısmi sızıntı (Eğlence turu): cevabın ayırt edici kelimesi (marka, isim) soruda geçmesin
        if (parent.round === 'fun' && type !== 'tf' && Number.isInteger(q.answerIndex) && q.answerIndex >= 0) {
          const w = partialLeak(q.question, q.options[q.answerIndex] ?? '');
          if (w) errors.push(`${at}: cevabın ayırt edici kelimesi soruda geçiyor (${w})`);
        }
        if (n === 4 && Number.isInteger(q.answerIndex)) {
          rep.positions[q.answerIndex]!++;
          const lens = q.options.map((o) => [...o].length);
          const max = Math.max(...lens);
          if (lens[q.answerIndex] === max && lens.filter((l) => l === max).length === 1) rep.longestCorrect++;
        }
        // Tekrar / çok benzer soru (tüm banka). Bayrak/emoji sorularında metin kalıplıdır; görsel alanı da hesaba katılır.
        const key = `${q.question} ${q.flag ?? ''} ${q.emoji ?? ''} ${q.image ?? ''} ${q.lyric ?? ''}`;
        const norm = normalize(key) + (q.emoji ?? '');
        const w = words(key);
        if (q.flag) w.add(`flag:${q.flag}`);
        if (q.emoji) w.add(`emoji:${q.emoji}`);
        for (const s of seen) {
          if (s.norm === norm) errors.push(`${at}: ${s.id} ile birebir aynı soru`);
          else if (type !== 'flag' && type !== 'emoji' && type !== 'image' && jaccard(w, s.words) >= LIMITS.similarity) errors.push(`${at}: ${s.id} ile çok benzer soru`);
        }
        seen.push({ id: at, norm, words: w });
      }
      rep.playable = test || finalPool ? rep.count > 0 : rep.count >= MIN_PLAYABLE;
    }
    for (const r of subReports) {
      pr.count += r.count;
      for (const d of DIFFICULTIES) pr[d] += r[d];
      for (const t of QUESTION_TYPES) pr.types[t] += r.types[t];
      r.positions.forEach((v, i) => (pr.positions[i]! += v));
      pr.longestCorrect += r.longestCorrect;
    }
    pr.playable = subReports.some((r) => r.playable);
    if (!test && !finalPool && pr.count >= LIMITS.shareMinQuestions) {
      for (const d of DIFFICULTIES) {
        const share = pr[d] / pr.count;
        const [lo, hi] = LIMITS.share[d]!;
        // Eğlence turu: oyun eksik zorluğu komşusundan tamamladığı için sapma uyarıdır (klasik turda hata)
        if (share < lo || share > hi) (parent.round === 'fun' ? warnings : errors).push(`${parent.id}: ${d} payı %${Math.round(share * 100)} (hedef %${lo * 100}–%${hi * 100})`);
      }
      const four = pr.types.mcq + pr.types.flag + pr.types.emoji + pr.types.image + pr.types.lyric;
      if (four && pr.longestCorrect / four > LIMITS.longestCorrectMax) errors.push(`${parent.id}: doğru cevap ${pr.longestCorrect}/${four} soruda tek başına en uzun şık`);
    }
    if (!test && !pr.playable) warnings.push(`${parent.id}: hiçbir alt kategoride ${finalPool ? 1 : MIN_PLAYABLE} soru yok, lobide tamamen "yakında"`);
    reports.push(pr, ...subReports);
  }
  for (const f of files) warnings.push(`questions/${basename(f)} categories.json'da kayıtlı değil (yüklenmez)`);
  return { errors, warnings, categories: reports, total: reports.filter((r) => r.parent).reduce((s, r) => s + r.count, 0) };
}

// ------------------------------------------------------------------ v3: turlar ve yeni tipler (ayrı fonksiyonlar)

export const LIMITS_V3 = {
  finalAnswerMaxChars: 40,
  /** Kaynak görsel bundan büyükse uyarı yerine hata (build yine küçültür ama repo şişmesin). */
  imageSourceMaxBytes: 4 * 1024 * 1024,
};

/** Paylaşılan dosya (test bankası): alt kategori yalnızca kendi category'li sorularını alır. */
export function ownQuestions(list: Question[], def: CategoryDef, defs: CategoryDef[]): Question[] {
  const file = def.file ?? `${def.id}.json`;
  return sharedFiles(defs).has(file) ? list.filter((q) => q?.category === def.id) : list;
}

/** Havuz kuralı: final soruları yalnızca final kategorilerinde ve tersi. */
export function checkPool(q: Question, at: string, pool: CategoryPool): string[] {
  return poolErrors(q, pool).map((e) => `${at}: ${e}`);
}

/** type=image: dosya data/images altında var mı, imageFocus geçerli mi. image alanı başka tipte olmaz. */
export function checkImageQuestion(q: Question, at: string, imagesDir: string): string[] {
  const errs: string[] = [];
  if (q.type !== 'image') {
    if (q.image !== undefined || q.imageFocus !== undefined) errs.push(`${at}: image/imageFocus alanı yalnızca type=image sorularda olur`);
    return errs;
  }
  const abs = safeImagePath(imagesDir, q.image);
  if (!abs) errs.push(`${at}: image data/images altında göreli bir .jpg/.png/.webp yolu olmalı`);
  else if (!existsSync(abs)) errs.push(`${at}: görsel dosyası yok (data/images/${q.image})`);
  else if (statSync(abs).size > LIMITS_V3.imageSourceMaxBytes) errs.push(`${at}: kaynak görsel ${Math.round(statSync(abs).size / 1024)} KB (> ${LIMITS_V3.imageSourceMaxBytes / 1024} KB)`);
  if (q.imageFocus !== undefined && (typeof q.imageFocus !== 'string' || !IMAGE_FOCUS.test(q.imageFocus))) errs.push(`${at}: imageFocus "top" | "center" | "50% 20%" biçiminde olmalı`);
  return errs;
}

/** type=lyric: en fazla 2 satır, satır başına sınır. lyric alanı başka tipte olmaz. */
export function checkLyricQuestion(q: Question, at: string): string[] {
  if (q.type !== 'lyric') return q.lyric !== undefined ? [`${at}: lyric alanı yalnızca type=lyric sorularda olur`] : [];
  if (typeof q.lyric !== 'string' || !q.lyric.trim()) return [`${at}: lyric alanı boş`];
  const lines = q.lyric.split('\n');
  const errs: string[] = [];
  if (lines.length > LYRIC_MAX_LINES) errs.push(`${at}: şarkı sözü ${lines.length} satır (> ${LYRIC_MAX_LINES})`);
  for (const l of lines) if ([...l].length > LYRIC_LINE_MAX_CHARS) errs.push(`${at}: şarkı sözü satırı ${[...l].length} karakter (> ${LYRIC_LINE_MAX_CHARS})`);
  if (lines.some((l) => !l.trim())) errs.push(`${at}: şarkı sözünde boş satır`);
  return errs;
}

/** type=number: answer ≥ 0 sayı (yıl ise tam sayı), kind year|quantity, unit opsiyonel; şık yok. */
export function checkNumberQuestion(q: Question, at: string): string[] {
  const errs: string[] = [];
  const o = q as unknown as Record<string, unknown>;
  if (typeof o.answer !== 'number' || !Number.isFinite(o.answer)) errs.push(`${at}: number sorusunda answer sayı olmalı`);
  else if (o.answer < 0) errs.push(`${at}: number answer negatif olamaz (tuş takımında eksi yok)`);
  else if (o.kind === 'year' && !Number.isInteger(o.answer)) errs.push(`${at}: yıl tam sayı olmalı`);
  if (o.kind !== 'year' && o.kind !== 'quantity') errs.push(`${at}: number kind year|quantity olmalı`);
  if (o.unit !== undefined && (typeof o.unit !== 'string' || !o.unit.trim() || [...o.unit].length > 16)) errs.push(`${at}: unit boş olmayan kısa bir metin olmalı`);
  if (o.options !== undefined || o.answerIndex !== undefined) errs.push(`${at}: number sorusunda options/answerIndex olmaz`);
  return errs;
}

/** type=final: answer metin (≤ 40), aliases benzersiz metinler; şık yok. */
export function checkFinalQuestion(q: Question, at: string): string[] {
  const errs: string[] = [];
  const o = q as unknown as Record<string, unknown>;
  if (typeof o.answer !== 'string' || !/[\p{L}\p{N}]/u.test(o.answer)) errs.push(`${at}: final answer metin olmalı`);
  else if ([...o.answer].length > LIMITS_V3.finalAnswerMaxChars) errs.push(`${at}: final answer ${[...o.answer].length} karakter (> ${LIMITS_V3.finalAnswerMaxChars})`);
  if (o.aliases !== undefined) {
    if (!Array.isArray(o.aliases) || o.aliases.some((a) => typeof a !== 'string' || !a.trim())) errs.push(`${at}: aliases metin dizisi olmalı`);
    // Oyundaki karşılaştırma biçimiyle (normalizeAnswer) aynı olan alias gereksizdir
    else if (new Set([o.answer, ...o.aliases].map((a) => normalizeAnswer(String(a)))).size !== o.aliases.length + 1) errs.push(`${at}: aliases tekrarlı ya da cevapla aynı (yazım farkı zaten yok sayılır)`);
  }
  if (o.options !== undefined || o.answerIndex !== undefined) errs.push(`${at}: final sorusunda options/answerIndex olmaz`);
  return errs;
}

// CLI
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const r = checkQuestionBank();
  for (const c of r.categories) {
    const pct = (n: number) => `${Math.round((n / (c.count || 1)) * 100)}%`;
    const types = QUESTION_TYPES.filter((t) => c.types[t]).map((t) => `${t} ${c.types[t]}`).join(' · ');
    const diff = `kolay ${c.easy} (${pct(c.easy)}) / orta ${c.medium} (${pct(c.medium)}) / zor ${c.hard} (${pct(c.hard)})`;
    if (!c.parent) console.log(`\n${(c.test ? '🧪 ' : '') + c.name} — ${c.count} soru · ${diff}`);
    else console.log(`  ${c.name.padEnd(22)} ${String(c.count).padStart(3)}${c.playable ? '' : '  (yakında)'}${c.count ? ` · ${diff} · ${types}` : ''}`);
  }
  console.log(`\nToplam ${r.total} soru`);
  r.warnings.forEach((w) => console.warn(`uyarı: ${w}`));
  if (r.errors.length) {
    console.error(`\n✗ ${r.errors.length} hata:\n- ${r.errors.join('\n- ')}`);
    process.exit(1);
  }
  console.log('✓ Soru bankası geçerli');
}
