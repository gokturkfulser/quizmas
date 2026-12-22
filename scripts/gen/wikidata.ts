// Wikidata'dan Başkentler ve Bayraklar soruları.
// - BM üyesi egemen devletler, Türkçe etiketleriyle (tr etiketi olmayan ülke/başkent atlanır).
// - Birden fazla ya da tartışmalı/değişen başkenti olan ülkeler hariç.
// - Yanlış şıklar aynı kıtadan; birbirine benzeyen bayraklar zor sorulara konur.
// - Zorluk: ülkenin Wikidata sitelink sayısı (çok = bilinir = kolay).
// - Kör doğrulama: başkent soruları Opus'a (metin), bayrak soruları Codex'e (bayrak görseliyle), cevap anahtarı olmadan.
// Kullanım: npx tsx scripts/gen/wikidata.ts [--dry]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { normalize } from '../validate-questions.js';
import {
  CACHE,
  Dedupe,
  ROOT,
  allQuestions,
  appendFlagged,
  blindVerify,
  checkSource,
  countBy,
  decide,
  genitive,
  log,
  nextIds,
  precheck,
  readSub,
  shuffled,
  targetFor,
  usage,
  writeSub,
  type Draft,
  type FlagRecord,
} from './common.js';

const UA = 'quizmas-question-gen/1.0 (https://github.com/gokturkfulser/quizmas)';

export interface Country {
  iso: string;
  name: string;
  capital: string | null;
  capitalCount: number;
  continents: string[];
  sitelinks: number;
  wiki: string | null;
  flagWiki: string | null;
}

/** Başkenti tartışmalı, birden fazla ya da yakın zamanda değişmiş/değişmekte olanlar (başkent sorularından hariç). */
export const CAPITAL_EXCLUDE = new Set([
  'bo', 'za', 'il', 'nl', 'ci', 'bj', 'lk', 'my', 'tz', 'sz', 'nr', 'me', 'bi', 'mm', 'kz', 'gq', 'id', 'ye', 'cy', 'ps', 'eg', 'ng',
]);
/** Türkiye bağlamında hassas (iki soru tipinden de hariç). */
export const ALL_EXCLUDE = new Set(['cy']);
/** Wikidata tr etiketi düzeltmeleri (yalnızca yazım; olgu değil). */
export const LABEL_FIX: Record<string, string> = { 'Brüksel Şehri': 'Brüksel' };

/** Birbirine çok benzeyen bayrak grupları (zor sorularda yanlış şık olarak). */
export const LOOKALIKES: string[][] = [
  ['id', 'mc', 'pl'],
  ['ro', 'td', 'ad', 'md'],
  ['ie', 'ci', 'it'],
  ['nl', 'lu', 'hr', 'py'],
  ['au', 'nz', 'fj'],
  ['sn', 'ml', 'gn', 'cm'],
  ['no', 'is', 'dk', 'fi', 'se'],
  ['ve', 'ec', 'co'],
  ['si', 'sk', 'ru', 'rs'],
  ['qa', 'bh'],
  ['jo', 'sd', 'ae', 'kw'],
  ['ht', 'li'],
  ['hn', 'ni', 'sv', 'gt'],
  ['tr', 'tn'],
  ['ar', 'uy'],
  ['bd', 'jp', 'pw'],
  ['ye', 'eg', 'sy', 'iq'],
  ['at', 'lv', 'lb'],
  ['ng', 'nu'],
];

export async function fetchCountries(): Promise<Country[]> {
  const cache = join(CACHE, 'wd.json');
  let json: any;
  if (existsSync(cache) && process.env.WD_REFRESH !== '1') json = JSON.parse(readFileSync(cache, 'utf8'));
  else {
    const q = readFileSync(join(ROOT, 'scripts', 'gen', 'countries.rq'), 'utf8');
    const r = await fetch(`https://query.wikidata.org/sparql?query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA } });
    if (!r.ok) throw new Error(`Wikidata ${r.status}`);
    json = await r.json();
    writeFileSync(cache, JSON.stringify(json));
  }
  const by = new Map<string, Country>();
  for (const b of json.results.bindings) {
    const iso = String(b.iso.value).toLowerCase();
    const c: Country = by.get(iso) ?? {
      iso,
      name: b.cTr.value,
      capital: null,
      capitalCount: Number(b.nCap.value),
      continents: [],
      sitelinks: Number(b.sl.value),
      wiki: b.trwiki ? decodeURI(b.trwiki.value) : null,
      flagWiki: b.flagTrwiki ? decodeURI(b.flagTrwiki.value) : null,
    };
    const caps = new Set<string>(c.capital ? [c.capital] : []);
    if (b.capTr) caps.add(LABEL_FIX[b.capTr.value] ?? b.capTr.value);
    c.capital = caps.size === 1 ? [...caps][0]! : caps.size > 1 ? null : c.capital;
    if (caps.size > 1) c.capitalCount = Math.max(c.capitalCount, caps.size);
    for (const x of String(b.conts?.value ?? '').split('|').filter(Boolean)) if (!c.continents.includes(x)) c.continents.push(x);
    by.set(iso, c);
  }
  return [...by.values()].filter((c) => !ALL_EXCLUDE.has(c.iso));
}

const okLabel = (s: string | null) => !!s && [...s].length <= 28 && !/[()]/.test(s) && !/ Şehri$/.test(s);
const sameContinent = (a: Country, b: Country) => a.continents.some((x) => b.continents.includes(x));

/** Sitelink yüzdeliğine göre zorluk: üst %35 kolay, sonraki %40 orta, alt %25 zor. */
export function tierBySitelinks(list: Country[]): Map<string, Difficulty> {
  const sorted = [...list].sort((a, b) => b.sitelinks - a.sitelinks);
  const m = new Map<string, Difficulty>();
  sorted.forEach((c, i) => m.set(c.iso, i < sorted.length * 0.35 ? 'easy' : i < sorted.length * 0.75 ? 'medium' : 'hard'));
  return m;
}

function pickDistractors(pool: Country[], target: Country, n: number, prefer: string[] = []): Country[] {
  const preferred = prefer.map((iso) => pool.find((c) => c.iso === iso)).filter((c): c is Country => !!c && c.iso !== target.iso);
  const same = shuffled(pool.filter((c) => c.iso !== target.iso && sameContinent(c, target) && !preferred.includes(c)));
  const rest = shuffled(pool.filter((c) => c.iso !== target.iso && !preferred.includes(c) && !same.includes(c)));
  return [...shuffled(preferred), ...same, ...rest].slice(0, n);
}

function asOptions<T>(correct: T, wrong: T[], label: (x: T) => string): { options: string[]; answerIndex: number } {
  const all = shuffled([correct, ...wrong]);
  return { options: all.map(label), answerIndex: all.indexOf(correct) };
}

interface Candidate {
  draft: Draft;
  country: Country;
  sourceNeedle: string;
  image?: string;
}

/** Bayrağı PNG'ye çevirir (yalnızca kör doğrulama için; oyunda SVG kullanılır). */
async function renderFlags(codes: string[]): Promise<Map<string, string>> {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
  const p = await b.newPage({ viewport: { width: 320, height: 240 } });
  const out = new Map<string, string>();
  for (const code of codes) {
    const svg = readFileSync(join(ROOT, 'node_modules', 'flag-icons', 'flags', '4x3', `${code}.svg`)).toString('base64');
    await p.setContent(`<body style="margin:0;background:#888"><img src="data:image/svg+xml;base64,${svg}" style="width:320px;height:240px;display:block"></body>`);
    const file = join(CACHE, 'flags', `${code}.png`);
    await p.screenshot({ path: file });
    out.set(code, file);
  }
  await b.close();
  return out;
}

async function verifyAndPick(sub: 'baskentler' | 'bayraklar', candidates: Candidate[], need: Record<Difficulty, number>, verifier: 'opus' | 'codex', dedupe: Dedupe) {
  const accepted: Question[] = [];
  const flagged: FlagRecord[] = [];
  const got: Record<Difficulty, number> = { easy: 0, medium: 0, hard: 0 };
  let generated = 0;
  const queue = candidates.slice();
  const full = () => (['easy', 'medium', 'hard'] as const).every((d) => got[d] >= need[d]);
  while (!full() && queue.length) {
    // Açığı olan zorluklardan 10'luk batch
    const batch: Candidate[] = [];
    const want = { easy: need.easy - got.easy, medium: need.medium - got.medium, hard: need.hard - got.hard };
    for (let i = 0; i < queue.length && batch.length < 10; ) {
      const c = queue[i]!;
      if (want[c.draft.difficulty] > 0) {
        batch.push(c);
        want[c.draft.difficulty]--;
        queue.splice(i, 1);
      } else i++;
    }
    // O zorlukta aday kalmadıysa komşu zorluktan dene (doğrulayıcı 1 seviye farkla "orta"ya çekebilir)
    if (!batch.length) batch.push(...queue.splice(0, 10));
    if (!batch.length) break;
    generated += batch.length;
    const verdicts = await blindVerify(verifier, batch.map((c) => c.draft), { images: batch.map((c) => c.image) });
    for (const [i, c] of batch.entries()) {
      const src = await checkSource(c.draft.source, c.sourceNeedle);
      const dec = decide(c.draft, verdicts[i], src);
      if (!dec.ok) {
        flagged.push({ subcategory: sub, generator: 'wikidata', verifier, reasons: dec.reasons, question: c.draft, correctAnswer: c.draft.options[c.draft.answerIndex]!, verdict: verdicts[i], source: src });
        continue;
      }
      if (got[dec.difficulty] >= need[dec.difficulty]) continue; // fazlalık
      if (dedupe.find(c.draft)) continue;
      got[dec.difficulty]++;
      dedupe.add(c.draft);
      const { evidence, topic, kind, ...q } = c.draft;
      void evidence, topic, kind;
      accepted.push({ ...(q as Question), difficulty: dec.difficulty });
    }
    log(`${sub}: +${accepted.length} kabul, ${flagged.length} flag, ${generated} üretilen (hedef açığı ${JSON.stringify(need)} → ${JSON.stringify(got)})`);
  }
  return { accepted, flagged, generated };
}

export async function runWikidata(opts: { dry?: boolean } = {}) {
  const countries = await fetchCountries();
  const bank = allQuestions();
  const dedupe = new Dedupe(bank);
  const result: Record<string, { added: number; generated: number; flagged: number }> = {};

  // ------------------------------------------------ Başkentler
  {
    const sub = 'baskentler' as const;
    const existing = readSub(sub);
    const usedText = normalize(existing.map((q) => `${q.question} ${q.options[q.answerIndex]}`).join(' '));
    const eligible = countries.filter(
      (c) => !CAPITAL_EXCLUDE.has(c.iso) && c.capitalCount === 1 && okLabel(c.capital) && okLabel(c.name) && c.wiki && c.continents.length,
    );
    const tiers = tierBySitelinks(eligible);
    // Mevcut başkent sorularındaki ülke/başkentler tekrar sorulmaz (iki yönde de)
    const fresh = eligible.filter((c) => !` ${usedText} `.includes(` ${normalize(c.name)} `) && !` ${usedText} `.includes(` ${normalize(c.capital!)} `));
    const t = targetFor(sub);
    const have = countBy(existing);
    const need = { easy: Math.max(0, t.easy - have.easy), medium: Math.max(0, t.medium - have.medium), hard: Math.max(0, t.hard - have.hard) };
    let dir = 0;
    const candidates: Candidate[] = shuffled(fresh).map((c) => {
      const difficulty = tiers.get(c.iso)!;
      const forward = dir++ % 2 === 0;
      const wrong = pickDistractors(eligible, c, 3);
      const draft: Draft = forward
        ? { type: 'mcq', question: `${genitive(c.name)} başkenti neresidir?`, ...asOptions(c, wrong, (x) => x.capital!), difficulty, source: c.wiki! }
        : { type: 'mcq', question: `${c.capital} hangi ülkenin başkentidir?`, ...asOptions(c, wrong, (x) => x.name), difficulty, source: c.wiki! };
      return { draft, country: c, sourceNeedle: c.capital! };
    });
    const bad = candidates.filter((c) => precheck(c.draft).length);
    if (bad.length) log(`başkentler: ${bad.length} aday ön denetimde elendi`);
    const res = await verifyAndPick(sub, candidates.filter((c) => !precheck(c.draft).length), need, 'opus', dedupe);
    if (!opts.dry) {
      const ids = nextIds(sub, existing, res.accepted.length);
      writeSub(sub, [...existing, ...res.accepted.map((q, i) => ({ ...q, id: ids[i]!, category: sub }))]);
      appendFlagged(res.flagged);
    }
    result[sub] = { added: res.accepted.length, generated: res.generated, flagged: res.flagged.length };
  }

  // ------------------------------------------------ Bayraklar
  {
    const sub = 'bayraklar' as const;
    const existing = readSub(sub);
    const usedText = ` ${normalize(existing.map((q) => q.options[q.answerIndex]).join(' '))} `;
    const flagFile = (iso: string) => existsSync(join(ROOT, 'node_modules', 'flag-icons', 'flags', '4x3', `${iso}.svg`));
    const eligible = countries.filter((c) => okLabel(c.name) && c.continents.length && flagFile(c.iso) && (c.flagWiki || c.wiki));
    const tiers = tierBySitelinks(eligible);
    const fresh = eligible.filter((c) => !usedText.includes(` ${normalize(c.name)} `));
    const t = targetFor(sub);
    const have = countBy(existing);
    const need = { easy: Math.max(0, t.easy - have.easy), medium: Math.max(0, t.medium - have.medium), hard: Math.max(0, t.hard - have.hard) };
    const group = (iso: string) => LOOKALIKES.find((g) => g.includes(iso));
    const candidates: Candidate[] = [];
    // Zor: benzer bayrak grubundan, yanlış şıklar o grubun diğer ülkeleri (önce) + aynı kıta
    for (const c of shuffled(fresh.filter((x) => group(x.iso)))) {
      const peers = group(c.iso)!.filter((x) => x !== c.iso && eligible.some((e) => e.iso === x));
      if (!peers.length) continue;
      const wrong = pickDistractors(eligible, c, 3, peers);
      candidates.push({ draft: { type: 'flag', question: 'Bu bayrak hangi ülkenin?', ...asOptions(c, wrong, (x) => x.name), difficulty: 'hard', flag: c.iso, source: c.flagWiki ?? c.wiki! }, country: c, sourceNeedle: c.name });
    }
    for (const c of shuffled(fresh.filter((x) => !group(x.iso)))) {
      const difficulty = tiers.get(c.iso)!;
      const wrong = pickDistractors(eligible, c, 3);
      candidates.push({ draft: { type: 'flag', question: 'Bu bayrak hangi ülkenin?', ...asOptions(c, wrong, (x) => x.name), difficulty, flag: c.iso, source: c.flagWiki ?? c.wiki! }, country: c, sourceNeedle: c.name });
    }
    const imgs = await renderFlags(candidates.map((c) => c.country.iso));
    for (const c of candidates) c.image = imgs.get(c.country.iso);
    // Aynı ülke iki kez (zor + normal) gelmesin
    const seen = new Set<string>();
    const uniq = candidates.filter((c) => (seen.has(c.country.iso) ? false : (seen.add(c.country.iso), true)));
    const res = await verifyAndPick(sub, uniq, need, 'codex', dedupe);
    if (!opts.dry) {
      const ids = nextIds(sub, existing, res.accepted.length);
      writeSub(sub, [...existing, ...res.accepted.map((q, i) => ({ ...q, id: ids[i]!, category: sub }))]);
      appendFlagged(res.flagged);
    }
    result[sub] = { added: res.accepted.length, generated: res.generated, flagged: res.flagged.length };
  }
  log(`wikidata bitti ${JSON.stringify(result)} · kullanım ${JSON.stringify(usage)}`);
  if (!opts.dry) writeFileSync(join(CACHE, 'wikidata-result.json'), JSON.stringify(result, null, 2));
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(CACHE, 'flags'), { recursive: true });
  const r = await runWikidata({ dry: process.argv.includes('--dry') });
  console.log(JSON.stringify(r));
}
