// feat/question-fixes:
//  check  — source başlığı soru konusuyla eşleşiyor mu + explanation bu soruyla ilgili ve doğru mu (Opus); sonuç önbellekte
//  apply  — eşleşmeyen source'u boşaltır, şüpheli explanation'ı siler, hayvanlar-130'u atar
//  traps  — "tuzak başkentler": Wikidata ile doğrulanmış taslaklar → kör doğrulama + web teyidi + kitle zorluğu → baskentler
// Kullanım: npx tsx scripts/gen/fixes.ts <check|apply|traps>
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question } from '../../server/game/questionBank.js';
import { answerInQuestion, normalize } from '../validate-questions.js';
import {
  CACHE,
  Dedupe,
  REVIEW,
  ROOT,
  allQuestions,
  blindVerify,
  checkSource,
  difficultyFromPct,
  extractJson,
  genitive,
  llm,
  log,
  nextIds,
  precheck,
  readSub,
  realSubs,
  rootMatch,
  usage,
  writeSub,
  type Draft,
} from './common.js';
import { webVerify, type Item } from './audit.js';

const FDIR = join(CACHE, 'fixes');
mkdirSync(FDIR, { recursive: true });
const load = <T>(n: string, d: T): T => (existsSync(join(FDIR, n)) ? JSON.parse(readFileSync(join(FDIR, n), 'utf8')) : d);
const save = (n: string, d: unknown) => writeFileSync(join(FDIR, n), JSON.stringify(d, null, 2) + '\n', 'utf8');

/** Kullanıcının işaret ettiği yanlış kaynaklar / açıklama. */
const BAD_SOURCE = ['yabanci-muzik-129', 'video-oyunlari-144', 'uzay-125', 'hayvanlar-130', 'basketbol-137', 'basketbol-122'];
const BAD_EXPLANATION = ['basketbol-122'];
const DROP: Record<string, string> = { 'hayvanlar-130': 'cevap tartışmalı, açıklama sorunun ifadesiyle çelişiyor' };

export const titleOf = (url: string) => {
  try {
    return decodeURIComponent(url.split('/wiki/')[1] ?? '').replace(/_/g, ' ');
  } catch {
    return url;
  }
};

interface Check {
  sourceOk?: boolean;
  sourceHow?: string;
  explanationOk?: boolean;
  note?: string;
}

// ------------------------------------------------------------------ check

async function check() {
  const done: Record<string, Check> = load('check.json', {});
  const todo: { q: Question; needSource: boolean; needExpl: boolean }[] = [];
  for (const q of allQuestions()) {
    if (done[q.id]) continue;
    const answer = q.options[q.answerIndex]!;
    let needSource = false;
    const c: Check = {};
    if (q.source) {
      const core = titleOf(q.source).replace(/\s*\(.*\)\s*$/, '');
      const hay = ` ${normalize(`${q.question} ${answer} ${q.emoji ? '' : ''}`)} `;
      if (rootMatch(hay, core)) Object.assign(c, { sourceOk: true, sourceHow: 'başlık eşleşti' });
      else needSource = true;
    }
    const needExpl = !!q.explanation;
    if (!needSource && !needExpl) done[q.id] = c;
    else {
      done[q.id] = c; // kısmi; Opus doldurur
      todo.push({ q, needSource, needExpl });
    }
  }
  save('check.json', done);
  log(`kontrol: Opus'a gidecek ${todo.length} soru (başlık ${todo.filter((t) => t.needSource).length}, açıklama ${todo.filter((t) => t.needExpl).length})`);
  const jobs: Promise<void>[] = [];
  for (let i = 0; i < todo.length; i += 20) {
    const batch = todo.slice(i, i + 20);
    const lines = batch.map((t, j) => {
      const q = t.q;
      const parts = [`${j + 1}. Soru: ${q.question}${q.emoji ? ` [emoji: ${q.emoji}]` : ''}${q.flag ? ` [bayrak: ${q.flag}]` : ''}`, `   Doğru cevap: ${JSON.stringify(q.options[q.answerIndex])}`];
      if (t.needSource) parts.push(`   Kaynak sayfa başlığı: ${JSON.stringify(titleOf(q.source!))}`);
      if (t.needExpl) parts.push(`   Açıklama: ${JSON.stringify(q.explanation)}`);
      return parts.join('\n');
    });
    const prompt = `Bir bilgi yarışması bankasını denetliyorsun. Her soru için yalnızca verilen alanları değerlendir:
- sourceOk (yalnızca "Kaynak sayfa başlığı" verildiyse): bu Wikipedia sayfası sorunun konusuyla (doğru cevap ya da sorudaki ana varlık) ilgili mi? Alakasız bir sayfaysa false.
- explanationOk (yalnızca "Açıklama" verildiyse): açıklama BU soruyla ilgili VE doğru mu? Başka bir şeyden bahsediyorsa, yanlış bir bilgi içeriyorsa ya da emin değilsen false.
- note: en fazla 8 kelime

${lines.join('\n')}

Çıktı: [{"n":1,"sourceOk":true,"explanationOk":true,"note":"…"}] biçiminde JSON dizisi (verilmeyen alanı yazma).`;
    jobs.push(
      llm('opus', prompt, { timeoutMs: 10 * 60_000 })
        .then((raw) => {
          const arr = extractJson<{ n: number; sourceOk?: boolean; explanationOk?: boolean; note?: string }[]>(raw);
          batch.forEach((t, j) => {
            const r = arr.find((a) => a.n === j + 1);
            const c = done[t.q.id]!;
            if (t.needSource) Object.assign(c, { sourceOk: r?.sourceOk === true, sourceHow: r ? 'Opus' : 'Opus yanıtsız' });
            if (t.needExpl) c.explanationOk = r?.explanationOk === true;
            if (r?.note) c.note = r.note;
          });
          save('check.json', done);
          log(`kontrol: ${Math.min(i + 20, todo.length)}/${todo.length} · $${usage.opusUsd.toFixed(2)}`);
        })
        .catch((e) => log(`kontrol hata: ${(e as Error).message}`)),
    );
  }
  await Promise.all(jobs);
  log(`kullanım ${JSON.stringify(usage)}`);
}

// ------------------------------------------------------------------ apply

function apply() {
  const done: Record<string, Check> = load('check.json', {});
  const stats = { sourceCleared: 0, explanationDeleted: 0, dropped: 0, unchecked: 0, bySub: {} as Record<string, { source: number; explanation: number }> };
  const removed = JSON.parse(readFileSync(join(REVIEW, 'removed.json'), 'utf8')) as unknown[];
  for (const d of realSubs()) {
    const list: Question[] = [];
    const s = (stats.bySub[d.id] = { source: 0, explanation: 0 });
    for (const q0 of readSub(d.id)) {
      const q = { ...q0 };
      if (DROP[q.id]) {
        removed.push({ id: q.id, subcategory: d.id, stage: 'question-fixes', reasons: [DROP[q.id]], question: q.question, answer: q.options[q.answerIndex] });
        stats.dropped++;
        continue;
      }
      const c = done[q.id];
      if (!c) stats.unchecked++;
      if (q.source && (BAD_SOURCE.includes(q.id) || c?.sourceOk === false || (c && c.sourceOk === undefined))) {
        delete q.source;
        s.source++;
        stats.sourceCleared++;
      }
      if (q.explanation && (BAD_EXPLANATION.includes(q.id) || c?.explanationOk !== true)) {
        delete q.explanation;
        s.explanation++;
        stats.explanationDeleted++;
      }
      list.push(q);
    }
    writeSub(d.id, list);
  }
  writeFileSync(join(REVIEW, 'removed.json'), JSON.stringify(removed, null, 2) + '\n', 'utf8');
  save('apply.json', stats);
  log(`uygula: source boşaltılan ${stats.sourceCleared} · explanation silinen ${stats.explanationDeleted} · atılan ${stats.dropped} · kontrolsüz ${stats.unchecked}`);
}

// ------------------------------------------------------------------ tuzak başkentler

interface Trap {
  qid: string;
  country: string;
  capital: string;
  capitalEn: string;
  largest: string;
  largestEn: string;
  others: string[];
}
const TRAPS: Trap[] = [
  { qid: 'Q155', country: 'Brezilya', capital: 'Brasília', capitalEn: 'Brasília', largest: 'São Paulo', largestEn: 'São Paulo', others: ['Rio de Janeiro', 'Salvador'] },
  { qid: 'Q1033', country: 'Nijerya', capital: 'Abuja', capitalEn: 'Abuja', largest: 'Lagos', largestEn: 'Lagos', others: ['Kano', 'İbadan'] },
  { qid: 'Q843', country: 'Pakistan', capital: 'İslamabad', capitalEn: 'Islamabad', largest: 'Karaçi', largestEn: 'Karachi', others: ['Lahor', 'Peşaver'] },
  { qid: 'Q232', country: 'Kazakistan', capital: 'Astana', capitalEn: 'Astana', largest: 'Almatı', largestEn: 'Almaty', others: ['Şımkent', 'Karaganda'] },
  { qid: 'Q836', country: 'Myanmar', capital: 'Nepido', capitalEn: 'Naypyidaw', largest: 'Yangon', largestEn: 'Yangon', others: ['Mandalay', 'Bago'] },
  { qid: 'Q233', country: 'Malta', capital: 'Valletta', capitalEn: 'Valletta', largest: 'Birkirkara', largestEn: 'Birkirkara', others: ['Mosta', 'Sliema'] },
  { qid: 'Q347', country: 'Lihtenştayn', capital: 'Vaduz', capitalEn: 'Vaduz', largest: 'Schaan', largestEn: 'Schaan', others: ['Triesen', 'Balzers'] },
  { qid: 'Q962', country: 'Benin', capital: 'Porto-Novo', capitalEn: 'Porto-Novo', largest: 'Kotonu', largestEn: 'Cotonou', others: ['Parakou', 'Abomey'] },
  { qid: 'Q668', country: 'Hindistan', capital: 'Yeni Delhi', capitalEn: 'New Delhi', largest: 'Mumbai', largestEn: 'Mumbai', others: ['Kalküta', 'Bangalor'] },
  { qid: 'Q754', country: 'Trinidad ve Tobago', capital: 'Port of Spain', capitalEn: 'Port of Spain', largest: 'Chaguanas', largestEn: 'Chaguanas', others: ['San Fernando', 'Arima'] },
  { qid: 'Q967', country: 'Burundi', capital: 'Gitega', capitalEn: 'Gitega', largest: 'Bujumbura', largestEn: 'Bujumbura', others: ['Ngozi', 'Muyinga'] },
  { qid: 'Q878', country: 'Birleşik Arap Emirlikleri', capital: 'Abu Dabi', capitalEn: 'Abu Dhabi', largest: 'Dubai', largestEn: 'Dubai', others: ['Şarika', 'Acman'] },
  { qid: 'Q983', country: 'Ekvator Ginesi', capital: 'Malabo', capitalEn: 'Malabo', largest: 'Bata', largestEn: 'Bata', others: ['Ebebiyín', 'Mongomo'] },
  { qid: 'Q1005', country: 'Gambiya', capital: 'Banjul', capitalEn: 'Banjul', largest: 'Serekunda', largestEn: 'Serekunda', others: ['Brikama', 'Bakau'] },
  { qid: 'Q695', country: 'Palau', capital: 'Ngerulmud', capitalEn: 'Ngerulmud', largest: 'Koror', largestEn: 'Koror', others: ['Airai', 'Melekeok'] },
  { qid: 'Q702', country: 'Mikronezya', capital: 'Palikir', capitalEn: 'Palikir', largest: 'Weno', largestEn: 'Weno', others: ['Kolonia', 'Tofol'] },
  { qid: 'Q736', country: 'Ekvador', capital: 'Quito', capitalEn: 'Quito', largest: 'Guayaquil', largestEn: 'Guayaquil', others: ['Cuenca', 'Manta'] },
  { qid: 'Q242', country: 'Belize', capital: 'Belmopan', capitalEn: 'Belmopan', largest: 'Belize City', largestEn: 'Belize City', others: ['Orange Walk', 'San Ignacio'] },
  { qid: 'Q1009', country: 'Kamerun', capital: 'Yaoundé', capitalEn: 'Yaoundé', largest: 'Douala', largestEn: 'Douala', others: ['Garoua', 'Bamenda'] },
  { qid: 'Q924', country: 'Tanzanya', capital: 'Dodoma', capitalEn: 'Dodoma', largest: 'Darüsselam', largestEn: 'Dar es Salaam', others: ['Arusha', 'Mwanza'] },
  { qid: 'Q1008', country: 'Fildişi Sahili', capital: 'Yamoussoukro', capitalEn: 'Yamoussoukro', largest: 'Abidjan', largestEn: 'Abidjan', others: ['Bouaké', 'San Pedro'] },
];

async function sparql(q: string): Promise<{ [k: string]: { value: string } }[]> {
  const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, {
    headers: { 'User-Agent': 'quizmas-question-fixes/1.0 (https://github.com/gokturkfulser/quizmas)', Accept: 'application/sparql-results+json' },
    signal: AbortSignal.timeout(60_000),
  });
  return ((await r.json()) as { results: { bindings: { [k: string]: { value: string } }[] } }).results.bindings;
}

/** Wikidata: güncel başkent (P36, bitişsiz) = beklenen; tuzak şehir, başkentten ve diğer şıklardan kalabalık. */
async function wikidataCheck(t: Trap): Promise<{ ok: boolean; why: string }> {
  const caps = await sparql(`SELECT ?capL WHERE { wd:${t.qid} p:P36 ?st . ?st ps:P36 ?cap . FILTER NOT EXISTS { ?st pq:P582 ?e } ?cap rdfs:label ?capL . FILTER(LANG(?capL)="en") }`);
  const capNames = caps.map((b) => normalize(b.capL!.value));
  if (capNames.length !== 1) return { ok: false, why: `güncel başkent sayısı ${capNames.length}` };
  if (capNames[0] !== normalize(t.capitalEn)) return { ok: false, why: `Wikidata başkenti farklı (${caps[0]!.capL!.value})` };
  const names = [t.capitalEn, t.largestEn, ...t.others.map((o) => o)];
  const pops = await sparql(`SELECT ?l (MAX(?p) AS ?pop) WHERE {
    VALUES ?l { ${names.map((n) => `"${n.replace(/"/g, '')}"@en`).join(' ')} }
    ?city rdfs:label ?l ; wdt:P17 wd:${t.qid} ; wdt:P1082 ?p .
  } GROUP BY ?l`);
  const pop = new Map(pops.map((b) => [normalize(b.l!.value), Number(b.pop!.value)]));
  const big = pop.get(normalize(t.largestEn));
  if (!big) return { ok: false, why: 'tuzak şehrin nüfusu bulunamadı' };
  const capPop = pop.get(normalize(t.capitalEn)) ?? 0;
  if (!(big > capPop)) return { ok: false, why: `tuzak şehir başkentten kalabalık değil (${big} ≤ ${capPop})` };
  for (const o of t.others) {
    const p = pop.get(normalize(o));
    if (p && p > big) return { ok: false, why: `${o} tuzak şehirden kalabalık` };
  }
  return { ok: true, why: `başkent doğrulandı; ${t.largestEn} ${big} > başkent ${capPop}` };
}

async function traps() {
  const sub = 'baskentler';
  const existing = readSub(sub);
  const dedupe = new Dedupe(allQuestions());
  const log2: Record<string, unknown> = {};
  const drafts: { t: Trap; d: Draft }[] = [];
  const only = process.env.ONLY?.split(',');
  for (const t of TRAPS.filter((t) => !only || only.includes(t.country))) {
    const w = await wikidataCheck(t).catch((e) => ({ ok: false, why: `SPARQL hata: ${(e as Error).message}` }));
    if (!w.ok) {
      log2[t.country] = { stage: 'wikidata', why: w.why };
      continue;
    }
    const opts = [t.capital, t.largest, ...t.others];
    // Şık sırasını karıştır (doğru cevap sabit yerde olmasın)
    const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    const d: Draft = {
      type: 'mcq',
      question: `${genitive(t.country)} başkenti neresidir?`,
      options: order.map((i) => opts[i]!),
      answerIndex: order.indexOf(0),
      difficulty: 'hard',
      source: `https://tr.wikipedia.org/wiki/${encodeURIComponent(t.country.replace(/ /g, '_'))}`,
    };
    const pre = precheck(d);
    const dup = dedupe.find(d);
    if (pre.length || dup || answerInQuestion(d.question, t.capital)) {
      log2[t.country] = { stage: 'ön denetim', why: [...pre, dup].filter(Boolean).join(', ') || 'sızıntı' };
      continue;
    }
    drafts.push({ t, d });
    log2[t.country] = { stage: 'wikidata', why: w.why };
  }
  // Kör doğrulama (Codex, cevap anahtarı yok) + kitle zorluğu
  const verdicts = await blindVerify('codex', drafts.map((x) => x.d));
  const passed: { t: Trap; d: Draft; pct: number }[] = [];
  for (const [i, x] of drafts.entries()) {
    const v = verdicts[i];
    const right = !!v && normalize(String(v.answer)) === normalize(x.t.capital);
    const pct = Number(v?.knowPct);
    const diff = difficultyFromPct(Number.isFinite(pct) ? pct : 50);
    const src = await checkSource(x.d.source, x.t.capital);
    const why = [!right && 'doğrulayıcı cevabı farklı', v && !(Number(v.confidence) >= 4) && `confidence ${v.confidence}`, v?.multipleDefensible && 'savunulabilir', v?.timeSensitive && 'zamana bağlı', diff === 'obscure' && `çok obskür (%${pct})`, !src.ok && `kaynak: ${src.reason}`].filter(Boolean);
    Object.assign(log2[x.t.country] as object, { knowPct: pct, difficulty: diff, verdict: why.length ? why : 'geçti' });
    if (!why.length) passed.push({ ...x, pct, d: { ...x.d, difficulty: diff as Draft['difficulty'] } });
  }
  // Web teyidi (Opus + web araması, sayfada eşleşme)
  const items: Item[] = passed.map((x) => ({ id: `trap-${x.t.qid}`, sub, q: { id: `trap-${x.t.qid}`, category: sub, ...x.d } as Question }));
  const web = await webVerify(items, {});
  // İstek zor soru: kolay çıkanlar eklenmez (yalnızca orta ve zor)
  const accepted = passed.filter((x) => web[`trap-${x.t.qid}`]?.verified && x.d.difficulty !== 'easy');
  passed.forEach((x) => Object.assign(log2[x.t.country] as object, { web: web[`trap-${x.t.qid}`]?.how ?? 'yok' }));
  const ids = nextIds(sub, existing, accepted.length);
  const add: Question[] = accepted.map((x, i) => ({ id: ids[i]!, category: sub, type: 'mcq', question: x.d.question, options: x.d.options, answerIndex: x.d.answerIndex, difficulty: x.d.difficulty, source: x.d.source }));
  writeSub(sub, [...existing, ...add]);
  const prev = load<{ log: Record<string, unknown>; added: unknown[] }>('traps.json', { log: {}, added: [] });
  save('traps.json', { log: { ...prev.log, ...log2 }, added: [...prev.added, ...add.map((q) => ({ id: q.id, difficulty: q.difficulty }))] });
  log(`tuzak başkentler: aday ${TRAPS.length} · Wikidata geçen ${drafts.length} · kör doğrulama geçen ${passed.length} · eklenen ${add.length} (zor ${add.filter((q) => q.difficulty === 'hard').length}) · ${JSON.stringify(usage)}`);
}

// ------------------------------------------------------------------ post: yeni sorulara web teyidi + kolay ayırma

function headIds(sub: string): Set<string> {
  try {
    const txt = execSync(`git show HEAD:data/questions/${sub}.json`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
    return new Set((JSON.parse(txt) as Question[]).map((q) => q.id));
  } catch {
    return new Set();
  }
}

async function post() {
  const audit = JSON.parse(readFileSync(join(CACHE, 'audit', 'audit.json'), 'utf8')) as Record<string, { knowPct: number }>;
  const removed = JSON.parse(readFileSync(join(REVIEW, 'removed.json'), 'utf8')) as unknown[];
  const trimmed = JSON.parse(readFileSync(join(REVIEW, 'trimmed.json'), 'utf8')) as Question[];
  const stats: Record<string, { added: number; webDropped: number; easyTrimmed: number }> = {};
  for (const sub of (process.env.POST_SUBS ?? 'turk-tarihi,turkiye,genel-bilim').split(',')) {
    const head = headIds(sub);
    let list = readSub(sub);
    const fresh = list.filter((q) => !head.has(q.id));
    const web = await webVerify(fresh.map((q) => ({ id: q.id, sub, q })), {});
    // Web çağrısı hiç sonuç döndürmediyse (ör. kullanım limiti) soruları atma, dur
    const missing = fresh.filter((q) => !web[q.id]);
    if (missing.length) throw new Error(`${sub}: ${missing.length} soru için web teyidi sonucu yok (limit/hata?), banka değiştirilmedi`);
    const bad = new Set(fresh.filter((q) => !web[q.id]?.verified).map((q) => q.id));
    for (const q of fresh.filter((q) => bad.has(q.id)))
      removed.push({ id: q.id, subcategory: sub, stage: 'question-fixes web teyidi', reasons: [`teyit edilemedi: ${web[q.id]?.how ?? 'yok'}`], question: q.question, answer: q.options[q.answerIndex] });
    list = list.filter((q) => !bad.has(q.id));
    const kept = fresh.filter((q) => !bad.has(q.id));
    // Türkiye / Genel bilim: eklenen orta kadar en bilinen kolay soruyu ayır (toplam aynı kalsın)
    let easyTrimmed = 0;
    if (sub !== 'turk-tarihi') {
      const n = kept.filter((q) => q.difficulty === 'medium').length;
      const out = list
        .filter((q) => q.difficulty === 'easy' && head.has(q.id) && audit[q.id])
        .sort((a, b) => audit[b.id]!.knowPct - audit[a.id]!.knowPct)
        .slice(0, n);
      const ids = new Set(out.map((q) => q.id));
      list = list.filter((q) => !ids.has(q.id));
      trimmed.push(...out);
      easyTrimmed = out.length;
    }
    writeSub(sub, list);
    stats[sub] = { added: kept.length, webDropped: bad.size, easyTrimmed };
  }
  writeFileSync(join(REVIEW, 'removed.json'), JSON.stringify(removed, null, 2) + '\n', 'utf8');
  writeFileSync(join(REVIEW, 'trimmed.json'), JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
  save('post.json', stats);
  log(`post: ${JSON.stringify(stats)} · ${JSON.stringify(usage)}`);
}

// ------------------------------------------------------------------ restore: limit yüzünden düşen adayları geri koy

function restore() {
  const removed = JSON.parse(readFileSync(join(REVIEW, 'removed.json'), 'utf8')) as { id: string; subcategory: string; stage: string; question?: string }[];
  const pend = removed.filter((r) => r.stage === 'question-fixes web teyidi');
  let n = 0;
  for (const sub of [...new Set(pend.map((r) => r.subcategory))]) {
    const st = JSON.parse(readFileSync(join(CACHE, 'state-fixes', `${sub}.json`), 'utf8')) as { accepted: (Draft & { evidence?: string; topic?: string; kind?: string; verdict?: unknown })[] };
    const list = readSub(sub);
    for (const r of pend.filter((x) => x.subcategory === sub)) {
      const a = st.accepted.find((x) => x.question.trim() === r.question);
      if (!a || list.some((q) => q.id === r.id)) continue;
      const q: Question = { id: r.id, category: sub, type: a.type, question: a.question.trim(), options: a.options.map((o) => o.trim()), answerIndex: a.answerIndex, difficulty: a.difficulty };
      if (a.explanation) q.explanation = a.explanation.trim();
      if (a.source) q.source = a.source;
      list.push(q);
      n++;
    }
    writeSub(sub, list);
  }
  const ids = new Set(pend.map((r) => r.id));
  writeFileSync(join(REVIEW, 'removed.json'), JSON.stringify(removed.filter((r) => !(r.stage === 'question-fixes web teyidi' && ids.has(r.id))), null, 2) + '\n', 'utf8');
  log(`geri konan aday: ${n}/${pend.length}`);
}

const stage = process.argv[2];
if (stage === 'restore') restore();
else if (stage === 'check') await check();
else if (stage === 'apply') apply();
else if (stage === 'traps') await traps();
else if (stage === 'post') await post();
else console.log('kullanım: fixes.ts <check|apply|traps>');
