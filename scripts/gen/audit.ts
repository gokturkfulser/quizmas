// Soru bankası denetimi (feat/question-audit):
//  1) flagged.json'dan kurtarma (yalnız zorluk farkı ya da yalnız kaynak hatası + doğrulayıcı doğru + confidence ≥ 4)
//  2) Opus denetimi: tek doğru cevap, savunulabilir başka şık, dönem/kategori, cevap sızıntısı, kitle bilme oranı
//  3) Türk müziği / 2000'ler / Diziler / Türkiye: web araması ile cevap teyidi (teyit yoksa atılır)
//  4) Kaynak onarımı: 404 / eşleşmeyen linkler Wikipedia arama API'siyle düzeltilir, bulunamazsa source boş kalır
// Her aşama .data/gen/audit/ altına önbelleklenir; yeniden çalıştırınca kaldığı yerden devam eder.
// Kullanım: npx tsx scripts/gen/audit.ts <rescue|audit|web|sources|all>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { normalize } from '../validate-questions.js';
import {
  CACHE,
  Dedupe,
  REVIEW,
  allQuestions,
  blindVerify,
  categoryDefs,
  difficultyFromPct,
  extractJson,
  fetchPage,
  llm,
  log,
  nextIds,
  precheck,
  readSub,
  realSubs,
  rootMatch,
  usage,
  type Draft,
  type FlagRecord,
} from './common.js';

export const ADIR = join(CACHE, 'audit');
mkdirSync(ADIR, { recursive: true });
const load = <T>(name: string, def: T): T => (existsSync(join(ADIR, name)) ? JSON.parse(readFileSync(join(ADIR, name), 'utf8')) : def);
const save = (name: string, data: unknown) => writeFileSync(join(ADIR, name), JSON.stringify(data, null, 2) + '\n', 'utf8');

export const WEB_SUBS = ['turk-muzigi', 'nostalji-2000', 'diziler', 'turkiye'];

// ------------------------------------------------------------------ Türkçe-toleranslı eşleşme (rootMatch: common.ts)

async function pageMatches(url: string, needles: string[]): Promise<{ status: number; ok: boolean }> {
  const p = await fetchPage(url);
  if (p.status !== 200) return { status: p.status, ok: false };
  return { status: 200, ok: needles.filter(Boolean).some((n) => rootMatch(p.text, n)) };
}

async function wikiSearch(lang: 'tr' | 'en', query: string): Promise<string[]> {
  const u = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=4&srsearch=${encodeURIComponent(query)}`;
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'quizmas-question-audit/1.0 (https://github.com/gokturkfulser/quizmas)' }, signal: AbortSignal.timeout(20_000) });
    const j = (await r.json()) as { query?: { search?: { title: string }[] } };
    return (j.query?.search ?? []).map((s) => `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}`);
  } catch {
    return [];
  }
}

/** Kaynağı doğrula/onar: mevcut link → arama (tr, sonra en). Bulunamazsa undefined (soru atılmaz). */
export async function repairSource(src: string | undefined, answer: string, answerEn: string | undefined, query: string): Promise<{ url?: string; how: string }> {
  const needlesFor = (url: string) => (url.includes('://en.') ? [answer, answerEn ?? ''] : [answer]);
  if (src && /^https:\/\/(tr|en)\.wikipedia\.org\/wiki\/./.test(src)) {
    const m = await pageMatches(src, needlesFor(src));
    if (m.ok) return { url: src, how: 'mevcut link (ek toleranslı)' };
  }
  const prefer: ('tr' | 'en')[] = src?.includes('://en.') ? ['en', 'tr'] : ['tr', 'en'];
  for (const lang of prefer) {
    for (const q of [query, `${query} ${lang === 'en' && answerEn ? answerEn : answer}`]) {
      for (const url of await wikiSearch(lang, q)) {
        const m = await pageMatches(url, lang === 'en' ? [answer, answerEn ?? ''] : [answer]);
        if (m.ok) return { url, how: `arama (${lang})` };
      }
    }
  }
  return { how: 'bulunamadı' };
}

// ------------------------------------------------------------------ 1) kurtarma

export interface Item {
  id: string;
  sub: string;
  q: Question;
  /** Kurtarılan sorular için flag nedeni türü; 'trim' = Faz B'de 30 sınırıyla ayrılmış kabul edilmiş soru. */
  rescued?: 'difficulty' | 'source' | 'trim';
}
export interface Removed {
  id: string;
  subcategory: string;
  stage: string;
  reasons: string[];
  question?: string;
  answer?: string;
}

const kind = (r: string) => (r.startsWith('zorluk') ? 'difficulty' : r.startsWith('kaynak') ? 'source' : 'other');

/** Faz B'de yalnızca 30 sınırı yüzünden ayrılan (kabul edilmiş) sorular: 40 sınırıyla havuza geri döner. */
export function trimmedBack(): Question[] {
  const f = join(REVIEW, 'trimmed.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Question[]) : [];
}

export function rescue(): { items: Item[]; removed: Removed[] } {
  const flagged: FlagRecord[] = JSON.parse(readFileSync(join(REVIEW, 'flagged.json'), 'utf8'));
  const items: Item[] = [];
  const removed: Removed[] = [];
  const pending = new Map<string, Question[]>();
  const dedupe = new Dedupe([...allQuestions(), ...trimmedBack()]);
  flagged.forEach((f, i) => {
    const kinds = new Set(f.reasons.map(kind));
    const ref = `flagged#${i}`;
    const only = kinds.size === 1 ? [...kinds][0] : 'mixed';
    if (only !== 'difficulty' && only !== 'source') {
      removed.push({ id: ref, subcategory: f.subcategory, stage: 'kurtarma', reasons: f.reasons });
      return;
    }
    const v = f.verdict;
    const right = !!v && normalize(String(v.answer ?? '')) === normalize(f.correctAnswer);
    if (!right || !(Number(v!.confidence) >= 4)) {
      removed.push({ id: ref, subcategory: f.subcategory, stage: 'kurtarma', reasons: [...f.reasons, right ? `confidence ${v?.confidence}` : 'doğrulayıcı cevabı yanlış'] });
      return;
    }
    const d = f.question as Draft;
    const dup = dedupe.find(d);
    if (dup) {
      removed.push({ id: ref, subcategory: f.subcategory, stage: 'kurtarma', reasons: [...f.reasons, `tekrar: ${dup}`] });
      return;
    }
    dedupe.add(d);
    const existing = [...readSub(f.subcategory), ...trimmedBack().filter((t) => t.category === f.subcategory), ...(pending.get(f.subcategory) ?? [])];
    const [id] = nextIds(f.subcategory, existing, 1);
    const q: Question = { id: id!, category: f.subcategory, type: d.type, question: d.question.trim(), options: d.options.map((o) => o.trim()), answerIndex: d.answerIndex, difficulty: d.difficulty };
    if (d.type === 'emoji' && d.emoji) q.emoji = d.emoji.replace(/\s+/g, '');
    if (d.type === 'flag' && d.flag) q.flag = d.flag;
    if (d.explanation) q.explanation = d.explanation.trim();
    if (d.source) q.source = d.source;
    pending.set(f.subcategory, [...(pending.get(f.subcategory) ?? []), q]);
    items.push({ id: q.id, sub: f.subcategory, q, rescued: only });
  });
  return { items, removed };
}

// ------------------------------------------------------------------ 2) Opus denetimi

export interface AuditVerdict {
  keyCorrect: boolean;
  otherDefensible: boolean;
  leak: boolean;
  periodOk: boolean;
  categoryOk: boolean;
  knowPct: number;
  answerEn?: string;
  action: 'keep' | 'fix' | 'drop';
  fix?: { question?: string; options?: string[]; answerIndex?: number };
  note?: string;
}

const SUB_NOTES: Record<string, string> = {
  'nostalji-2000': "Yalnızca 2000'li yıllara (2000–2009) ait popüler kültür; başka dönemse periodOk=false.",
  'turk-muzigi': 'Türk müziği (pop, rock, arabesk, halk, sanat).',
  diziler: 'Yerli ve yabancı TV dizileri.',
  yilbasi: 'Yılbaşı / Noel / kış gelenekleri.',
  'emoji-tahmin': 'Emoji dizisiyle anlatılan film/dizi/şarkı.',
};

export { difficultyFromPct };

async function auditBatch(sub: string, subName: string, batch: Item[]): Promise<Record<string, AuditVerdict>> {
  const lines = batch.map((it, i) => {
    const q = it.q;
    const visual = q.type === 'flag' ? ` [bayrak ISO: ${q.flag}]` : q.type === 'emoji' ? ` [emoji: ${q.emoji}]` : '';
    return `${i + 1}. (${q.type}) ${q.question}${visual}\n   Şıklar: ${q.options.map((o, j) => `${j === q.answerIndex ? '✔' : ' '}${JSON.stringify(o)}`).join(' | ')}`;
  });
  const prompt = `Alt kategori: "${subName}". ${SUB_NOTES[sub] ?? ''}
Aşağıdaki bilgi yarışması sorularını denetle. İşaretli (✔) şık cevap anahtarıdır.
Her soru için:
- keyCorrect: ✔ şık gerçekten doğru mu (emin değilsen false)
- otherDefensible: başka bir şık da doğru ya da savunulabilir mi, ya da soru belirsiz mi
- leak: doğru cevap soru metninde geçiyor ya da sorudan doğrudan çıkarılabiliyor mu
- periodOk: dönem doğru mu (soru bir dönem/yıl iddia ediyorsa ya da alt kategori dönem şartı koyuyorsa)
- categoryOk: soru bu alt kategoriye uygun mu
- knowPct: "20-30 yaş arası, üniversite mezunu ortalama bir Türk genci bu soruyu bilme oranı yüzde kaç?" (0–100, tahmin şansını katma)
- answerEn: doğru cevabın İngilizce Wikipedia'daki adı (yoksa aynısı)
- action: "keep" (sorunsuz) | "fix" (küçük bir düzeltmeyle kurtarılabilir; fix alanını doldur) | "drop"
- fix: yalnızca action="fix" ise {"question"?: "...", "options"?: [...], "answerIndex"?: n}. Şık sayısı aynı kalmalı, D/Y şıkları ["Doğru","Yanlış"] kalmalı.
- note: en fazla 12 kelime gerekçe

${lines.join('\n')}

Çıktı: [{"n":1,"keyCorrect":true,"otherDefensible":false,"leak":false,"periodOk":true,"categoryOk":true,"knowPct":55,"answerEn":"…","action":"keep","note":"…"}] biçiminde JSON dizisi.`;
  const arr = extractJson<(AuditVerdict & { n: number })[]>(await llm('opus', prompt, { timeoutMs: 10 * 60_000 }));
  const out: Record<string, AuditVerdict> = {};
  batch.forEach((it, i) => {
    const v = arr.find((a) => a.n === i + 1);
    if (v) out[it.id] = v;
  });
  return out;
}

export async function auditAll(items: Item[]): Promise<Record<string, AuditVerdict>> {
  const done: Record<string, AuditVerdict> = load('audit.json', {});
  const names = new Map(categoryDefs().map((c) => [c.id, c.name]));
  const todo = items.filter((it) => !done[it.id]);
  const bySub = new Map<string, Item[]>();
  for (const it of todo) bySub.set(it.sub, [...(bySub.get(it.sub) ?? []), it]);
  const jobs: Promise<void>[] = [];
  for (const [sub, list] of bySub) {
    for (let i = 0; i < list.length; i += 12) {
      const batch = list.slice(i, i + 12);
      jobs.push(
        auditBatch(sub, names.get(sub) ?? sub, batch)
          .then((r) => {
            Object.assign(done, r);
            save('audit.json', done);
            log(`denetim ${sub}: +${Object.keys(r).length} (toplam ${Object.keys(done).length}/${items.length}) · $${usage.opusUsd.toFixed(2)}`);
          })
          .catch((e) => log(`denetim ${sub} hata: ${(e as Error).message}`)),
      );
    }
  }
  await Promise.all(jobs);
  return done;
}

/** "fix" önerilerini uygula + Codex ile kör yeniden doğrula. */
export async function applyFixes(items: Item[], audit: Record<string, AuditVerdict>): Promise<Record<string, { ok: boolean; q?: Question; reason?: string }>> {
  const done: Record<string, { ok: boolean; q?: Question; reason?: string }> = load('fixes.json', {});
  const todo = items.filter((it) => audit[it.id]?.action === 'fix' && !done[it.id]);
  for (let i = 0; i < todo.length; i += 10) {
    const batch = todo.slice(i, i + 10);
    const fixed = batch.map((it) => {
      const f = audit[it.id]!.fix ?? {};
      const q: Question = { ...it.q, ...(f.question ? { question: f.question.trim() } : {}), ...(Array.isArray(f.options) ? { options: f.options.map((o) => String(o).trim()) } : {}), ...(Number.isInteger(f.answerIndex) ? { answerIndex: f.answerIndex! } : {}) };
      return { it, q, pre: precheck(q as Draft) };
    });
    const ok = fixed.filter((x) => !x.pre.length);
    for (const x of fixed) if (x.pre.length) done[x.it.id] = { ok: false, reason: `düzeltme ön denetimi: ${x.pre.join(', ')}` };
    if (ok.length) {
      const verdicts = await blindVerify('codex', ok.map((x) => x.q as Draft)).catch(() => [] as undefined[]);
      ok.forEach((x, j) => {
        const v = verdicts[j];
        const right = !!v && normalize(String(v.answer ?? '')) === normalize(x.q.options[x.q.answerIndex]!);
        if (right && Number(v!.confidence) >= 4 && !v!.multipleDefensible && !v!.timeSensitive) done[x.it.id] = { ok: true, q: x.q };
        else done[x.it.id] = { ok: false, reason: v ? `düzeltme doğrulanmadı (cevap ${right ? 'aynı' : 'farklı'}, conf ${v.confidence}${v.multipleDefensible ? ', savunulabilir' : ''})` : 'düzeltme doğrulanmadı' };
      });
    }
    save('fixes.json', done);
    log(`düzeltme: ${Object.keys(done).length}/${todo.length + Object.keys(done).length - todo.length + i}`);
  }
  return done;
}

// ------------------------------------------------------------------ 3) web teyidi

export interface WebCheck {
  confirmed: boolean;
  found?: string;
  url?: string;
  quote?: string;
  verified: boolean;
  how: string;
}

async function webBatch(batch: Item[], audit: Record<string, AuditVerdict>): Promise<Record<string, WebCheck>> {
  const lines = batch.map((it, i) => `${i + 1}. ${it.q.question}\n   Şıklar: ${it.q.options.map((o) => JSON.stringify(o)).join(' | ')}\n   İddia edilen doğru cevap: ${JSON.stringify(it.q.options[it.q.answerIndex])}`);
  const prompt = `Aşağıdaki bilgi yarışması sorularının iddia edilen doğru cevaplarını WEB ARAMASI yaparak teyit et. Model hafızasına güvenme; her soru için en az bir arama yap ve güvenilir bir sayfada (Wikipedia, resmi site, haber sitesi, discogs vb.) cevabı gör.
Her soru için:
- confirmed: iddia edilen cevap kaynakta açıkça doğrulandıysa true; çelişki ya da bulunamazsa false
- found: kaynağa göre doğru cevap
- url: cevabı gösteren sayfa (tam URL)
- quote: sayfadan cevabı içeren kısa alıntı (en fazla 25 kelime, sayfadaki gibi)

${lines.join('\n')}

Çıktı: [{"n":1,"confirmed":true,"found":"…","url":"https://…","quote":"…"}] biçiminde JSON dizisi.`;
  const arr = extractJson<{ n: number; confirmed: boolean; found?: string; url?: string; quote?: string }[]>(await llm('opus', prompt, { web: true, timeoutMs: 15 * 60_000 }));
  const out: Record<string, WebCheck> = {};
  for (const [i, it] of batch.entries()) {
    const r = arr.find((a) => a.n === i + 1);
    const answer = it.q.options[it.q.answerIndex]!;
    if (!r) {
      out[it.id] = { confirmed: false, verified: false, how: 'yanıt yok' };
      continue;
    }
    let verified = false;
    let how = 'teyit edilmedi';
    if (r.confirmed && r.url) {
      const m = await pageMatches(r.url, [answer, audit[it.id]?.answerEn ?? '']);
      if (m.ok) {
        verified = true;
        how = 'sayfada eşleşti';
      } else if (m.status !== 200 && r.quote && rootMatch(` ${normalize(r.quote)} `, answer)) {
        verified = true;
        how = `sayfa erişilemedi (HTTP ${m.status}), alıntı eşleşti`;
      } else how = m.status === 200 ? 'sayfada cevap yok' : `HTTP ${m.status}`;
    }
    out[it.id] = { confirmed: !!r.confirmed, found: r.found, url: r.url, quote: r.quote, verified, how };
  }
  return out;
}

export async function webVerify(items: Item[], audit: Record<string, AuditVerdict>): Promise<Record<string, WebCheck>> {
  const done: Record<string, WebCheck> = load('web.json', {});
  const todo = items.filter((it) => !done[it.id]);
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < todo.length; i += 6) {
    const batch = todo.slice(i, i + 6);
    jobs.push(
      webBatch(batch, audit)
        .then((r) => {
          Object.assign(done, r);
          save('web.json', done);
          log(`web: ${Object.keys(done).length} · teyitli ${Object.values(done).filter((w) => w.verified).length} · $${usage.opusUsd.toFixed(2)}`);
        })
        .catch((e) => log(`web hata: ${(e as Error).message}`)),
    );
  }
  await Promise.all(jobs);
  return done;
}

// ------------------------------------------------------------------ 4) kaynak onarımı (kaynak hatasıyla kurtarılanlar)

export async function fixSources(items: Item[], audit: Record<string, AuditVerdict>): Promise<Record<string, { url?: string; how: string }>> {
  const done: Record<string, { url?: string; how: string }> = load('sources.json', {});
  const todo = items.filter((it) => it.rescued === 'source' && !done[it.id]);
  let n = 0;
  for (const it of todo) {
    const answer = it.q.options[it.q.answerIndex]!;
    const topic = it.q.type === 'tf' ? it.q.question.slice(0, 60) : answer;
    done[it.id] = await repairSource(it.q.source, answer, audit[it.id]?.answerEn, topic);
    if (++n % 10 === 0) {
      save('sources.json', done);
      log(`kaynak: ${n}/${todo.length}`);
    }
  }
  save('sources.json', done);
  return done;
}

// ------------------------------------------------------------------ çalıştırma

export function currentItems(): Item[] {
  return [
    ...realSubs().flatMap((d) => readSub(d.id).map((q) => ({ id: q.id, sub: d.id, q }))),
    ...trimmedBack().map((q) => ({ id: q.id, sub: q.category, q, rescued: 'trim' as const })),
  ];
}

async function main() {
  const stage = process.argv[2] ?? 'all';
  let resc = load<{ items: Item[]; removed: Removed[] } | null>('rescue.json', null);
  if (!resc || stage === 'rescue') {
    resc = rescue();
    save('rescue.json', resc);
  }
  const c = { difficulty: 0, source: 0, trim: 0 };
  for (const it of resc.items) c[it.rescued!]++;
  log(`kurtarma adayı: ${resc.items.length} (zorluk ${c.difficulty}, kaynak ${c.source}) · atılan ${resc.removed.length}`);
  if (stage === 'rescue') return;
  const pool = [...currentItems(), ...resc.items].slice(0, Number(process.env.AUDIT_LIMIT ?? Infinity));
  if (stage === 'audit' || stage === 'all') {
    const audit = await auditAll(pool);
    await applyFixes(pool, audit);
  }
  const audit: Record<string, AuditVerdict> = load('audit.json', {});
  if (stage === 'web' || stage === 'all') {
    const fixes = load<Record<string, { ok: boolean; q?: Question }>>('fixes.json', {});
    const alive = pool
      .filter((it) => WEB_SUBS.includes(it.sub))
      .filter((it) => {
        const a = audit[it.id];
        if (!a) return false;
        if (a.action === 'fix') return fixes[it.id]?.ok;
        return a.action === 'keep' && a.keyCorrect && !a.otherDefensible && !a.leak && a.periodOk && a.categoryOk && a.knowPct >= 10;
      })
      .map((it) => (fixes[it.id]?.q ? { ...it, q: fixes[it.id]!.q! } : it));
    await webVerify(alive, audit);
  }
  if (stage === 'sources' || stage === 'all') await fixSources(resc.items, audit);
  log(`kullanım ${JSON.stringify(usage)}`);
}

if (process.argv[1] && /(^|[\\/])audit\.ts$/.test(process.argv[1])) await main();
