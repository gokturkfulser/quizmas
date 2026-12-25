// Soru üretim pipeline'ı ortak parçaları: banka okuma/yazma, ön denetim, tekrar tespiti,
// kör doğrulama kararı, kaynak kontrolü, LLM çağrıları (Codex CLI / Claude Code CLI), ilerleme bildirimi.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DIFFICULTIES, type Difficulty, type QuestionType } from '../../shared/protocol.js';
import { findRoot } from '../../server/config.js';
import { optionCount, type CategoryDef, type Question } from '../../server/game/questionBank.js';
import { BANNED, LIMITS, TF_OPTIONS, normalize } from '../validate-questions.js';

export const ROOT = findRoot();
export const DATA = join(ROOT, 'data');
export const QDIR = join(DATA, 'questions');
export const REVIEW = join(DATA, 'review');
export const CACHE = join(ROOT, '.data', 'gen');
mkdirSync(CACHE, { recursive: true });
mkdirSync(REVIEW, { recursive: true });

export const EXPLANATION_MAX = 90; // istek: "tek cümle, en fazla ~80 karakter"
export const RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

// ------------------------------------------------------------------ banka

export function categoryDefs(): CategoryDef[] {
  return JSON.parse(readFileSync(join(DATA, 'categories.json'), 'utf8'));
}

export function readSub(sub: string): Question[] {
  const def = categoryDefs().find((d) => d.id === sub);
  const f = join(QDIR, def?.file ?? `${sub}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
}

export function writeSub(sub: string, list: Question[]): void {
  const def = categoryDefs().find((d) => d.id === sub);
  writeFileSync(join(QDIR, def?.file ?? `${sub}.json`), JSON.stringify(list, null, 2) + '\n', 'utf8');
}

/** Test dışı tüm alt kategoriler. */
export function realSubs(): CategoryDef[] {
  const defs = categoryDefs();
  const test = new Set(defs.filter((d) => !d.parent && d.testOnly).map((d) => d.id));
  return defs.filter((d) => d.parent && !test.has(d.parent));
}

export function allQuestions(): Question[] {
  return realSubs().flatMap((d) => readSub(d.id));
}

/** Yeni soru id'leri: <alt-kategori>-101, -102 … (eski id'ler eski kategori önekli, çakışmaz). */
export function nextIds(sub: string, existing: Question[], n: number): string[] {
  const used = new Set(existing.map((q) => q.id));
  // trimmed.json'daki id'ler de dolu sayılır (geri alınırsa çakışmasın)
  const tf = join(REVIEW, 'trimmed.json');
  if (existsSync(tf)) for (const q of JSON.parse(readFileSync(tf, 'utf8')) as Question[]) used.add(q.id);
  // atılan soruların id'leri de yeniden kullanılmaz (istatistik satırları karışmasın)
  const rf = join(REVIEW, 'removed.json');
  if (existsSync(rf)) for (const r of JSON.parse(readFileSync(rf, 'utf8')) as { id: string }[]) used.add(r.id);
  const out: string[] = [];
  for (let i = 101; out.length < n; i++) {
    const id = `${sub}-${i}`;
    if (!used.has(id)) out.push(id);
  }
  return out;
}

/** Hedef: ~30 soru (Emojiyle tahmin, Yılbaşı özel 25), %40 / %40 / %20. */
export function targetFor(sub: string): Record<Difficulty, number> {
  const total = sub === 'emoji-tahmin' || sub === 'yilbasi' ? 25 : 30;
  const easy = Math.round(total * 0.4);
  const medium = Math.round(total * 0.4);
  return { easy, medium, hard: total - easy - medium };
}

export function countBy(list: { difficulty: Difficulty }[]): Record<Difficulty, number> {
  const c = { easy: 0, medium: 0, hard: 0 };
  for (const q of list) c[q.difficulty]++;
  return c;
}

// ------------------------------------------------------------------ Türkçe

/** Özel ismin tamlayan eki: Japonya'nın, Mısır'ın, Peru'nun, Mali'nin, Türkiye'nin … (son kelimeye göre). */
export function genitive(name: string): string {
  const last = name.trim().split(/\s+/).pop()!.toLocaleLowerCase('tr');
  const vowels = [...last].filter((ch) => 'aıoueiöü'.includes(ch));
  const v = vowels.at(-1) ?? 'e';
  const suffix = { a: 'ın', ı: 'ın', o: 'un', u: 'un', e: 'in', i: 'in', ö: 'ün', ü: 'ün' }[v]!;
  const endsVowel = 'aıoueiöü'.includes(last.at(-1)!);
  return `${name}'${endsVowel ? 'n' : ''}${suffix}`;
}

// ------------------------------------------------------------------ taslak, ön denetim, tekrar

export interface Draft {
  type: QuestionType;
  question: string;
  options: string[];
  answerIndex: number;
  difficulty: Difficulty;
  explanation?: string;
  source?: string;
  /** Kaynak sayfada aynen geçen, cevabı kanıtlayan kısa ifade (tf için zorunlu). */
  evidence?: string;
  /** Çeşitlilik denetimi: sorunun odağı (kişi, eser, seri, olay). */
  topic?: string;
  /** emoji: film | dizi | şarkı */
  kind?: string;
  flag?: string;
  emoji?: string;
}

export interface Verdict {
  answer: string;
  confidence: number;
  multipleDefensible: boolean;
  timeSensitive: boolean;
  estimatedDifficulty: Difficulty;
  /** Kitle bilme oranı (%): verilmişse zorluk buradan belirlenir. */
  knowPct?: number;
  /** Emoji: şıklar görülmeden yapılan tahmin. */
  freeGuess?: string;
}

const longestIsCorrect = (d: { options: string[]; answerIndex: number }) => {
  const lens = d.options.map((o) => [...o].length);
  const max = Math.max(...lens);
  return d.options.length === 4 && lens[d.answerIndex] === max && lens.filter((l) => l === max).length === 1;
};
export { longestIsCorrect };

/** Şema + içerik kuralları (validate-questions ile aynı sınırlar). Boş dizi = geçti. */
export function precheck(d: Draft, opts: { requireSource?: boolean } = {}): string[] {
  const e: string[] = [];
  if (!['mcq', 'tf', 'flag', 'emoji'].includes(d.type)) return ['tip'];
  const n = optionCount(d.type);
  if (typeof d.question !== 'string' || d.question.trim().length < 8) e.push('soru metni');
  else if ([...d.question].length > LIMITS.questionMaxChars) e.push('soru uzun');
  if (!Array.isArray(d.options) || d.options.length !== n) return [...e, 'şık sayısı'];
  if (d.options.some((o) => typeof o !== 'string' || !o.trim())) e.push('boş şık');
  if (new Set(d.options.map((o) => normalize(o))).size !== n) e.push('tekrarlı şık');
  if (d.options.some((o) => [...o].length > LIMITS.optionMaxChars)) e.push('şık uzun');
  if (!Number.isInteger(d.answerIndex) || d.answerIndex < 0 || d.answerIndex >= n) e.push('answerIndex');
  if (!DIFFICULTIES.includes(d.difficulty)) e.push('zorluk');
  if (d.type === 'tf' && (d.options[0] !== TF_OPTIONS[0] || d.options[1] !== TF_OPTIONS[1])) e.push('tf şıkları');
  if (d.type === 'emoji' && (!d.emoji || !/\p{Extended_Pictographic}/u.test(d.emoji))) e.push('emoji');
  if (d.type === 'emoji' && d.emoji) {
    const count = [...new Intl.Segmenter('tr', { granularity: 'grapheme' }).segment(d.emoji.replace(/\s+/g, ''))].length;
    if (count < 2 || count > 5) e.push('emoji sayısı 2-5 değil');
  }
  for (const re of BANNED) if ([d.question, ...d.options].some((t) => re.test(t))) e.push(`yasak ifade ${re.source}`);
  if (opts.requireSource) {
    if (!d.source || !/^https:\/\/(tr|en)\.wikipedia\.org\/wiki\/./.test(d.source)) e.push('kaynak tr/en Wikipedia değil');
    if (!d.explanation || !d.explanation.trim()) e.push('explanation yok');
    else if ([...d.explanation].length > EXPLANATION_MAX || /\n/.test(d.explanation)) e.push('explanation uzun');
    if (d.type === 'tf' && !d.evidence) e.push('tf evidence yok');
  }
  return e;
}

const STOP = new Set(['hangi', 'hangisi', 'hangisidir', 'nedir', 'kimdir', 'kim', 'kac', 'bir', 've', 'ile', 'mi', 'midir', 'de', 'da', 'olan', 'neresidir', 'yil', 'yilda', 'yilinda', 'bu', 'su']);
const words = (s: string) => new Set(normalize(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)));
const jaccard = (a: Set<string>, b: Set<string>) => {
  let i = 0;
  for (const w of a) if (b.has(w)) i++;
  return i / (a.size + b.size - i || 1);
};

/** Tüm bankada birebir / çok benzer soru tespiti (validate-questions'daki eşik), ayrıca aynı soru+aynı doğru cevap. */
export interface BannedTopic { id: string; category: string; answer: string; topic: string }
/** Elle atılan soruların cevap ve konu listesi (data/review/banned-topics.json): üretim bunları bir daha yazmaz. */
export function bannedTopics(): BannedTopic[] {
  const f = join(REVIEW, 'banned-topics.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as BannedTopic[]) : [];
}

export class Dedupe {
  private items: { key: string; norm: string; w: Set<string>; ans: string; type: string }[] = [];
  private banned: { ans: string; w: Set<string> }[];
  constructor(seed: { question: string; options: string[]; answerIndex: number; type?: string; flag?: string; emoji?: string }[] = [], banned: BannedTopic[] = bannedTopics()) {
    for (const q of seed) this.add(q);
    // atılan soruların metinleri de "çok benzer" kontrolüne girer
    const rf = join(REVIEW, 'removed.json');
    const ids = new Set(banned.map((x) => x.id));
    if (existsSync(rf)) for (const r of JSON.parse(readFileSync(rf, 'utf8')) as { id: string; question?: string }[]) if (ids.has(r.id) && r.question) this.add({ question: r.question, options: [], answerIndex: 0 });
    this.banned = banned.map((x) => ({ ans: normalize(x.answer ?? ''), w: words(x.topic) }));
  }
  /** Atılmış konu: aynı cevap ya da cevabın soru metninde geçmesi. */
  private bannedHit(q: { question: string; options?: string[]; answerIndex: number; answer?: string }): boolean {
    const ans = normalize(q.answer ?? q.options?.[q.answerIndex] ?? '');
    const text = normalize(q.question);
    return this.banned.some((b) => !!b.ans && b.ans.length >= 3 && (b.ans === ans || ` ${text} `.includes(` ${b.ans} `)));
  }
  private keyOf(q: { question: string; flag?: string; emoji?: string }) {
    return `${q.question} ${q.flag ?? ''} ${q.emoji ?? ''}`;
  }
  find(q: { question: string; options: string[]; answerIndex: number; type?: string; flag?: string; emoji?: string }): string | null {
    const key = this.keyOf(q);
    const norm = normalize(key) + (q.emoji ?? '');
    const w = words(key);
    const visual = q.type === 'flag' || q.type === 'emoji';
    if (this.bannedHit(q as never)) return 'atılmış konu';
    for (const s of this.items) {
      if (s.norm === norm) return 'birebir aynı';
      if (!visual && s.type !== 'flag' && s.type !== 'emoji' && jaccard(w, s.w) >= LIMITS.similarity) return 'çok benzer';
    }
    // Emoji: aynı eseri iki kez sorma
    if (q.type === 'emoji') {
      const ans = normalize(q.options?.[q.answerIndex] ?? '');
      if (this.items.some((s) => s.type === 'emoji' && s.ans === ans)) return 'aynı eser (emoji)';
    }
    return null;
  }
  add(q: { question: string; options: string[]; answerIndex: number; type?: string; flag?: string; emoji?: string }) {
    const key = this.keyOf(q);
    this.items.push({ key, norm: normalize(key) + (q.emoji ?? ''), w: words(key), ans: normalize(q.options?.[q.answerIndex] ?? ''), type: q.type ?? 'mcq' });
  }
}

// ------------------------------------------------------------------ karar

export interface Decision {
  ok: boolean;
  reasons: string[];
  difficulty: Difficulty;
}

/**
 * FLAG koşulları: doğrulayıcının cevabı farklı · confidence ≤ 3 · multipleDefensible · timeSensitive ·
 * kaynak kontrolü geçmedi · zorluk tahmini 2 seviye farklı. 1 seviye farkta "orta" alınır.
 */
export function decide(d: Draft, v: Verdict | undefined, source: { ok: boolean; reason?: string }): Decision {
  const reasons: string[] = [];
  let difficulty = d.difficulty;
  if (!v) reasons.push('doğrulayıcı cevap vermedi');
  else {
    if (normalize(String(v.answer ?? '')) !== normalize(d.options[d.answerIndex]!)) reasons.push('doğrulayıcının cevabı farklı');
    if (!(Number(v.confidence) > 3)) reasons.push(`confidence ${v.confidence}`);
    if (v.multipleDefensible === true) reasons.push('birden fazla savunulabilir');
    if (v.timeSensitive === true) reasons.push('zamana bağlı');
    const pct = Number(v.knowPct);
    if (Number.isFinite(pct) && v.knowPct !== undefined) {
      // Kitle zorluğu: LLM'in kolay/orta/zor tahmini yerine bilme oranı
      const d2 = difficultyFromPct(pct);
      if (d2 === 'obscure') reasons.push(`çok obskür (%${pct})`);
      else difficulty = d2;
    } else {
      const est = DIFFICULTIES.includes(v.estimatedDifficulty) ? v.estimatedDifficulty : null;
      if (est) {
        const gap = Math.abs(RANK[est] - RANK[d.difficulty]);
        if (gap === 2) reasons.push(`zorluk ${d.difficulty} ↔ ${est}`);
        else if (gap === 1) difficulty = 'medium';
      }
    }
  }
  if (!source.ok) reasons.push(`kaynak: ${source.reason}`);
  return { ok: reasons.length === 0, reasons, difficulty };
}

// ------------------------------------------------------------------ kaynak kontrolü

const pageCache = new Map<string, Promise<{ status: number; text: string }>>();

export async function fetchPage(url: string): Promise<{ status: number; text: string }> {
  if (!pageCache.has(url)) {
    pageCache.set(
      url,
      (async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const r = await fetch(url, { headers: { 'User-Agent': 'quizmas-question-gen/1.0 (https://github.com/gokturkfulser/quizmas)' }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
            if (r.status === 429 || r.status >= 500) {
              await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
              continue;
            }
            const html = r.ok ? await r.text() : '';
            const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
            const text = body.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
            return { status: r.status, text: ` ${normalize(text)} ` };
          } catch {
            await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
          }
        }
        return { status: 0, text: '' };
      })(),
    );
  }
  return pageCache.get(url)!;
}

/** URL 200 dönmeli ve normalize edilmiş `needle` sayfa metninde geçmeli. */
export async function checkSource(url: string | undefined, needle: string): Promise<{ ok: boolean; reason?: string; status?: number }> {
  if (!url || !/^https:\/\/(tr|en)\.wikipedia\.org\/wiki\/./.test(url)) return { ok: false, reason: 'Wikipedia linki değil' };
  const p = await fetchPage(url);
  if (p.status !== 200) return { ok: false, reason: `HTTP ${p.status}`, status: p.status };
  const n = normalize(needle);
  if (!n) return { ok: false, reason: 'boş cevap' };
  if (!p.text.includes(` ${n} `) && !rootMatch(p.text, needle)) return { ok: false, reason: 'cevap sayfada geçmiyor', status: 200 };
  return { ok: true, status: 200 };
}

const SOFT: Record<string, string> = { p: 'b', ç: 'c', t: 'd', k: 'ğ' };
/** Cevabın her kelimesinin kökü sayfada bir kelimenin başında geçiyorsa true (Türkçe ekler tolere edilir). `pageText` normalize edilmiş olmalı. */
export function rootMatch(pageText: string, answer: string): boolean {
  const toks = normalize(answer).split(' ').filter(Boolean);
  if (!toks.length) return false;
  const words = pageText.split(' ');
  return toks.every((t) => {
    if (/^\d+$/.test(t) || t.length <= 3) return words.includes(t);
    const stems = [t];
    const last = t.at(-1)!;
    if (SOFT[last]) stems.push(normalize(t.slice(0, -1) + SOFT[last]));
    if (t.length >= 6) stems.push(t.slice(0, -1)); // ünlü düşmesi vb. için 1 harf tolerans
    return words.some((w) => stems.some((s) => w.startsWith(s)));
  });
}

// ------------------------------------------------------------------ LLM

export type Model = 'codex' | 'opus';
export const CODEX_BIN = process.env.CODEX_BIN ?? findCodex();

/** Codex Windows uygulaması güncellenince klasör adı (sürüm) değişir: en yeni OpenAI.Codex_* klasörünü bul. */
function findCodex(): string {
  const base = 'C:/Program Files/WindowsApps';
  try {
    const dirs = readdirSync(base).filter((d) => /^OpenAI\.Codex_[\d.]+_x64__/.test(d)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const d of dirs) {
      const exe = join(base, d, 'app/resources/codex.exe');
      if (existsSync(exe)) return exe;
    }
  } catch {
    /* WindowsApps listelenemiyor (erişim izni): paket konumunu PowerShell'den al */
  }
  try {
    const loc = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-AppxPackage OpenAI.Codex).InstallLocation'], { encoding: 'utf8' }).trim().split(/\r?\n/).pop();
    if (loc && existsSync(join(loc, 'app/resources/codex.exe'))) return join(loc, 'app/resources/codex.exe');
  } catch {
    /* PowerShell yok */
  }
  return 'codex';
}
export const CLAUDE_BIN =
  process.env.CLAUDE_BIN ?? join(process.env.LOCALAPPDATA ?? '', 'Microsoft/WinGet/Packages/Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe/claude.exe');

export const usage = { opusCalls: 0, opusUsd: 0, codexCalls: 0, codexTokens: 0 };

class Semaphore {
  private queue: (() => void)[] = [];
  constructor(private n: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.n <= 0) await new Promise<void>((r) => this.queue.push(r));
    this.n--;
    try {
      return await fn();
    } finally {
      this.n++;
      this.queue.shift()?.();
    }
  }
}
const sem: Record<Model, Semaphore> = { codex: new Semaphore(Number(process.env.CODEX_CONCURRENCY ?? 3)), opus: new Semaphore(Number(process.env.OPUS_CONCURRENCY ?? 3)) };

function run(bin: string, args: string[], input: string, cwd: string, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((res) => {
    const p = spawn(bin, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.stdout.on('data', (b) => (stdout += b));
    p.stderr.on('data', (b) => (stderr += b));
    p.on('close', (code) => {
      clearTimeout(t);
      res({ code: code ?? -1, stdout, stderr });
    });
    p.on('error', (err) => {
      clearTimeout(t);
      res({ code: -1, stdout, stderr: String(err) });
    });
    p.stdin.end(input, 'utf8');
  });
}

/** Claude kullanım limiti (5 saatlik/haftalık): pipeline durur, önbellek korunur, soru atılmaz. */
export class LimitError extends Error {}

const SYS = 'Sen titiz bir Türkçe bilgi yarışması editörü ve denetçisisin. Yalnızca istenen JSON çıktısını verirsin; açıklama, markdown ya da kod bloğu yazmazsın.';
let callSeq = 0;

export async function llm(model: Model, prompt: string, opts: { images?: string[]; timeoutMs?: number; effort?: 'low' | 'medium' | 'high'; web?: boolean } = {}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 8 * 60_000;
  return sem[model].run(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const dir = resolve(CACHE, 'calls', `c${process.pid}-${++callSeq}`);
      mkdirSync(dir, { recursive: true });
      if (model === 'codex') {
        const out = join(dir, 'out.txt');
        const args = [...(opts.web ? ['--search'] : []), 'exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-c', `model_reasoning_effort="${opts.effort ?? 'medium'}"`, ...(opts.images ?? []).map((i) => `--image=${i}`), '-o', out, '-'];
        const r = await run(process.env.CODEX_BIN ?? (existsSync(CODEX_BIN) ? CODEX_BIN : findCodex()), args, `${SYS}\n\n${prompt}`, dir, timeoutMs);
        usage.codexCalls++;
        const m = /tokens used\s+([\d.,]+)/i.exec(r.stderr);
        if (m) usage.codexTokens += Number(m[1]!.replace(/[.,]/g, ''));
        if (r.code === 0 && existsSync(out)) return readFileSync(out, 'utf8');
        writeFileSync(join(dir, 'err.txt'), r.stderr.slice(-4000));
      } else {
        // web: yalnızca WebSearch + WebFetch açık (web teyidi için); aksi halde hiçbir araç yok
        const tools = opts.web ? ['--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch', 'WebFetch'] : ['--tools', ''];
        const args = ['-p', '--model', 'opus', '--output-format', 'json', '--system-prompt', SYS, ...tools, '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'];
        const r = await run(CLAUDE_BIN, args, prompt, dir, timeoutMs);
        usage.opusCalls++;
        try {
          const j = JSON.parse(r.stdout);
          usage.opusUsd += Number(j.total_cost_usd ?? 0);
          if (!j.is_error && typeof j.result === 'string') return j.result as string;
          // Kullanım limiti: yeniden denemek boşuna; çağıran taraf işi durdurup durumu korusun
          if (j.api_error === 'usage_limit_reached' || /hit your .*limit/i.test(String(j.result ?? ''))) {
            writeFileSync(join(dir, 'err.txt'), String(j.result));
            throw new LimitError(String(j.result));
          }
        } catch (e) {
          if (e instanceof LimitError) throw e;
          /* yeniden dene */
        }
        writeFileSync(join(dir, 'err.txt'), (r.stdout + '\n' + r.stderr).slice(-4000));
      }
      await new Promise((res) => setTimeout(res, 5000));
    }
    throw new Error(`${model} çağrısı başarısız`);
  });
}

/** Model çıktısından ilk JSON dizisini/nesnesini çıkarır. */
export function extractJson<T = unknown>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/g, '').trim();
  const start = cleaned.search(/[[{]/);
  if (start < 0) throw new Error('JSON yok');
  const open = cleaned[start]!;
  const close = open === '[' ? ']' : '}';
  const end = cleaned.lastIndexOf(close);
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch (e) {
    // Arkasından metin/ikinci blok gelirse: ilk dengeli bloğu al (string içindeki parantezler sayılmaz)
    let depth = 0;
    let inStr = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i]!;
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') {
        depth--;
        if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1)) as T;
      }
    }
    throw e;
  }
}

// ------------------------------------------------------------------ kör doğrulama

/** Fisher–Yates; doğrulayıcıya şıklar karıştırılmış gider (cevap anahtarı hiç gitmez). */
export function shuffled<T>(a: T[]): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j]!, b[i]!];
  }
  return b;
}

const DIFF_GUIDE =
  'estimatedDifficulty, Türkiye\'deki ortalama yetişkin bir yarışmacıya göre: "easy" = çoğu kişi bilir, "medium" = genel kültürü iyi olan bilir, "hard" = konuya meraklı olan bilir.\n- knowPct: "20-30 yaş arası, üniversite mezunu ortalama bir Türk genci bu soruyu bilme oranı yüzde kaç?" (0–100, tahmin şansını katma)';

/** Kitle bilme oranından zorluk: ≥60 kolay, 30–60 orta, 10–30 zor, <10 çok obskür. */
export function difficultyFromPct(p: number): Difficulty | 'obscure' {
  if (p >= 60) return 'easy';
  if (p >= 30) return 'medium';
  if (p >= 10) return 'hard';
  return 'obscure';
}

/**
 * Kör doğrulama: soru + karıştırılmış şıklar, cevap anahtarı YOK. Emoji sorularında önce şıksız tahmin (ayrı çağrı).
 * `images[i]` verilirse (bayrak) i. soru o görselle sorulur (yalnızca Codex).
 */
export async function blindVerify(model: Model, drafts: Draft[], opts: { images?: (string | undefined)[] } = {}): Promise<(Verdict | undefined)[]> {
  const items = drafts.map((d, i) => ({ n: i + 1, type: d.type, question: d.question, options: d.type === 'tf' ? [...d.options] : shuffled(d.options), emoji: d.emoji, kind: d.kind }));
  const free = new Map<number, string>();
  const emojiItems = items.filter((x) => x.type === 'emoji');
  if (emojiItems.length) {
    const p1 = `Aşağıdaki her emoji dizisi tanınmış bir eseri (film, dizi ya da şarkı) anlatıyor. ŞIK YOK: yalnızca tahminini yaz.
${emojiItems.map((x) => `${x.n}. (${x.kind ?? 'eser'}) ${x.emoji}`).join('\n')}
Çıktı: [{"n":1,"guess":"eser adı"}] biçiminde JSON dizisi.`;
    try {
      for (const g of extractJson<{ n: number; guess: string }[]>(await llm(model, p1))) free.set(g.n, String(g.guess ?? ''));
    } catch {
      /* şıksız tahmin alınamadı; şıklı aşama yine çalışır */
    }
  }
  const imgs = opts.images ?? [];
  const imageList = imgs.filter((x): x is string => !!x);
  const imageNo = new Map<number, number>();
  imgs.forEach((p, i) => p && imageNo.set(i + 1, imageList.indexOf(p) + 1));
  const lines = items.map((x) => {
    const visual = x.type === 'emoji' ? ` [emoji: ${x.emoji}]` : imageNo.has(x.n) ? ` [Görsel ${imageNo.get(x.n)}: bayrak]` : '';
    return `${x.n}. ${x.question}${visual}\n   Şıklar: ${x.options.map((o) => JSON.stringify(o)).join(' | ')}`;
  });
  const p2 = `Aşağıdaki bilgi yarışması sorularını cevap anahtarı olmadan çöz.${imageList.length ? ' Bayrak soruları için ekteki görseller sırayla Görsel 1, Görsel 2 … olarak numaralı.' : ''}
Her soru için:
- answer: şıklardan biri, şıktaki metinle BİREBİR aynı
- confidence: 1–5 (5 = kesin eminim)
- multipleDefensible: birden fazla şık savunulabiliyorsa ya da soru belirsiz/hatalıysa true
- timeSensitive: doğru cevap zamanla değişebilecek bir bilgiye dayanıyorsa true
- ${DIFF_GUIDE}

${lines.join('\n')}

Çıktı: [{"n":1,"answer":"…","confidence":5,"multipleDefensible":false,"timeSensitive":false,"estimatedDifficulty":"easy","knowPct":70}] biçiminde, her soru için bir nesne içeren JSON dizisi.`;
  const raw = await llm(model, p2, { images: imageList, effort: 'medium' });
  const arr = extractJson<(Verdict & { n: number })[]>(raw);
  return items.map((x) => {
    const v = arr.find((a) => a.n === x.n);
    return v ? { ...v, ...(free.has(x.n) ? { freeGuess: free.get(x.n) } : {}) } : undefined;
  });
}

// ------------------------------------------------------------------ inceleme dosyası, ilerleme

export interface FlagRecord {
  subcategory: string;
  generator: string;
  verifier: string;
  reasons: string[];
  question: Draft;
  correctAnswer: string;
  verdict?: Verdict;
  source?: { ok: boolean; reason?: string };
}

export function appendFlagged(records: FlagRecord[]): void {
  const f = join(REVIEW, process.env.FLAGGED_FILE ?? 'flagged.json');
  const prev: FlagRecord[] = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
  writeFileSync(f, JSON.stringify([...prev, ...records], null, 2) + '\n', 'utf8');
}

/** Telegram'a tek satırlık ilerleme (yalnızca sayılar ve alt kategori id'leri; soru metni ASLA). */
export async function notify(line: string): Promise<void> {
  console.log(`📣 ${line}`);
  const script = process.env.PROGRESS_TG;
  if (!script) return;
  await run('python', [script, 'msg', line], '', resolve(script, '..'), 60_000);
}

export function log(msg: string): void {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  console.log(line);
  writeFileSync(join(CACHE, 'pipeline.log'), line + '\n', { flag: 'a' });
}
