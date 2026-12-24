// feat/fun-audit — eğlence, sayı ve final sorularının denetimi ve tamamlanması.
//
// Aşamalar (her biri .data/gen/fun-audit/ altına önbellekler; yeniden çalıştırınca kaldığı yerden sürer):
//   collect  yeni soruları (6c175df'te olmayan), kullanılmamış kabul havuzunu ve geri alınacak final adaylarını topla;
//            elle atılacaklar, kısmi sızıntı ve küçük miktar cevabı burada elenir
//   audit    denetçi model (üreticinin tersi): parti tepkisi, savunulabilir başka cevap, olay gerçek mi, kaynak açık mı,
//            konu/dönem uyumu, ana varlık (yapım/kişi/marka)
//   dups     tüm bankada (klasik + eğlence + final) cevap + konu eşleşen çiftler → model "aynı bilgi mi?"
//   apply    yoğunluk (alt kategoride aynı varlık ≤ 2), final 6-10 (yarısı geri alınan grup), eğlence ≥ 20, sayı ≥ 45;
//            bankaya yaz, removed.json'a ekle, rapor
// Kullanım: npx tsx scripts/gen/fun-audit.ts <collect|audit|dups|apply|all>
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question } from '../../server/game/questionBank.js';
import { normalizeAnswer } from '../../server/game/final.js';
import { NUMBER_QUANTITY_MIN, normalize, partialLeak } from '../validate-questions.js';
import { CACHE, DATA, LimitError, REVIEW, extractJson, fetchPage, llm, log, nextIds, readSub, usage, writeSub, type Model } from './common.js';

const DRY = !!process.env.DRY;
const BASE = '6c175df'; // eğlence içeriğinden önceki main
const ADIR = join(CACHE, 'fun-audit');
const FDIR = join(CACHE, 'fun');
mkdirSync(ADIR, { recursive: true });
const rd = <T>(f: string, d: T): T => (existsSync(join(ADIR, f)) ? JSON.parse(readFileSync(join(ADIR, f), 'utf8')) : d);
const wr = (f: string, v: unknown) => writeFileSync(join(ADIR, f), JSON.stringify(v, null, 2));

const FUN_SUBS = ['turkce-rap', 'turk-pop', 'emojiyle-sarki', 'sarki-sozu', 'dizi-karakteri', 'emoji-film-dizi', 'unluyu-bil', 'magazin', 'yarisma-programlari', 'yayincilar', 'internet-kulturu', '2000ler-cocuklugu', 'reklamlar-markalar', 'futbol-magazin'];
const FINAL_SUBS = ['final-yilbasi', 'final-turk-sinemasi', 'final-90lar-2000ler', 'final-unlu-yapilar', 'final-sehirler', 'final-futbol-efsaneleri', 'final-yemekler', 'final-bilim-insanlari', 'final-romanlar', 'final-markalar'];
const NUMBER_CATS = ['sinema', 'turk-muzigi', 'yabanci-muzik', 'diziler', 'futbol', 'dunya-tarihi', 'turk-tarihi', 'turkiye', 'dunya-cografyasi', 'teknoloji', 'uzay', 'genel-bilim', 'sanat', 'video-oyunlari'];

/** Kullanıcının tek tek verdiği kararlar. */
const MANUAL_DROP: Record<string, string> = {
  'final-unlu-yapilar-102': 'olay yaşanmadı',
  'final-yilbasi-105': 'obskür, yazımı zor',
  'final-90lar-2000ler-106': 'dönem yanlış (80\'ler)',
  'futbol-140': 'cevap çok küçük sayı',
  'sanat-128': 'cevap çok küçük sayı',
  'turk-pop-102': 'aşırı detay/belirsiz',
  'dizi-karakteri-108': 'aşırı detay/belirsiz',
  'internet-kulturu-101': 'aşırı detay/belirsiz',
  'internet-kulturu-121': 'aşırı detay/belirsiz',
  'reklamlar-markalar-106': 'marka adı soruda',
  'futbol-magazin-120': 'futbol-102 ile aynı',
  '2000ler-cocuklugu-108': 'dönem/okul öncesi',
  '2000ler-cocuklugu-109': 'dönem/okul öncesi',
  '2000ler-cocuklugu-110': 'dönem/okul öncesi',
};

const SUB_INFO: Record<string, string> = {
  '2000ler-cocuklugu': "2000'ler çocukluğu: bugün 20-30 yaşındakilerin ilkokul çağı; yayın/çıkış 2000–2008 arası. Okul öncesi yapımlar ve 2008 sonrası çıkanlar dönem dışı.",
  'final-90lar-2000ler': "90'lar-2000'ler: cevap 1990–2009 dönemine ait olmalı (80'ler ya da 2010 sonrası dönem dışı).",
  'final-yilbasi': 'Yılbaşı, Noel ve kış gelenekleri.',
  'final-turk-sinemasi': 'Türk sineması: Türk yönetmen, oyuncu, film.',
  'final-unlu-yapilar': 'Ünlü yapılar ve anıtlar.',
  'final-sehirler': 'Şehirler (cevap bir şehir).',
  'final-futbol-efsaneleri': 'Futbol efsaneleri (cevap futbolcu).',
  'final-yemekler': 'Yemekler (cevap bir yemek).',
  'final-bilim-insanlari': 'Bilim insanları (cevap bir bilim insanı).',
  'final-romanlar': 'Romanlar (cevap bir roman).',
  'final-markalar': 'Markalar (cevap bir marka).',
};

// ------------------------------------------------------------------ yardımcılar

const correct = (q: Partial<Question>): string => (q.type === 'number' || q.type === 'final' ? String(q.answer ?? '') : (q.options?.[q.answerIndex ?? -1] ?? ''));
const qkey = (q: Partial<Question>) => normalize(`${q.question} ${q.lyric ?? ''} ${q.emoji ?? ''} ${q.image ?? ''} ${correct(q)}`);
function headSub(rev: string, sub: string): Question[] {
  try {
    return JSON.parse(execSync(`git show ${rev}:data/questions/${sub}.json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return [];
  }
}
const ALL_SUBS = readdirSync(join(DATA, 'questions')).map((f) => f.replace(/\.json$/, '')).filter((s) => !s.startsWith('test'));

interface Item {
  key: string;
  origin: 'bank' | 'pool' | 'restore';
  /** Bankadaki/yazılacak alt kategori */
  sub: string;
  /** Üretim durumu (state) id'si: number için 'number' */
  stateSub: string;
  id?: string;
  q: Question;
  source: string;
  evidence: string;
  generator: Model;
  knowPct?: number;
  drop?: string[];
}

// ------------------------------------------------------------------ collect

function collect() {
  const states = readdirSync(FDIR).filter((f) => f.endsWith('.json') && f !== 'summary.json').map((f) => JSON.parse(readFileSync(join(FDIR, f), 'utf8')));
  const byKey = new Map<string, { st: string; c: any }>();
  for (const s of states) for (const c of s.cands) if (c.status === 'accepted') byKey.set(qkey(c.q), { st: s.id, c });
  const items: Item[] = [];
  const used = new Set<string>();
  // 1) Bankadaki yeni sorular
  for (const sub of ALL_SUBS) {
    const old = new Set(headSub(BASE, sub).map((q) => q.id));
    for (const q of readSub(sub)) {
      if (old.has(q.id)) continue;
      const k = qkey(q);
      const m = byKey.get(k);
      if (m) used.add(k);
      items.push({ key: k, origin: 'bank', sub, stateSub: m?.st ?? sub, id: q.id, q, source: q.source ?? m?.c.source ?? '', evidence: m?.c.evidence ?? '', generator: m?.c.generator ?? 'opus', knowPct: m?.c.knowPct });
    }
  }
  // 2) Kullanılmamış kabul havuzu (tamamlama için) — daha önce atılanlar (removed.json) asla geri gelmez
  const removedKeys = new Set(
    (JSON.parse(readFileSync(join(REVIEW, 'removed.json'), 'utf8')) as { question: string; answer: string }[]).map((r) => normalize(`${r.question} ${r.answer}`)),
  );
  for (const s of states)
    for (const c of s.cands) {
      if (c.status !== 'accepted' || used.has(qkey(c.q))) continue;
      if (removedKeys.has(normalize(`${c.q.question} ${correct(c.q)}`))) continue;
      const sub = s.id === 'number' ? String(c.q.category) : s.id;
      items.push({ key: qkey(c.q), origin: 'pool', sub, stateSub: s.id, q: { ...c.q, category: sub, difficulty: c.difficulty, ...(c.source ? { source: c.source } : {}) }, source: c.source, evidence: c.evidence, generator: c.generator, knowPct: c.knowPct });
    }
  // 3) Final geri alma adayları: tek nedeni "final için fazla kolay", bilme oranı 60–75
  for (const s of states.filter((x) => x.id.startsWith('final-')))
    for (const c of s.cands)
      if (c.status === 'flagged' && c.reasons?.length === 1 && /final için fazla kolay/.test(c.reasons[0]) && c.knowPct >= 60 && c.knowPct <= 75)
        items.push({ key: qkey(c.q), origin: 'restore', sub: s.id, stateSub: s.id, q: { ...c.q, category: s.id, difficulty: c.difficulty, ...(c.source ? { source: c.source } : {}) }, source: c.source, evidence: c.evidence, generator: c.generator, knowPct: c.knowPct });
  // Belirleyici elemeler
  const finalNames = new Set(
    (JSON.parse(readFileSync(join(DATA, 'categories.json'), 'utf8')) as { id: string; name: string; parent?: string }[]).filter((c) => c.parent === 'final').map((c) => normalizeAnswer(c.name)),
  );
  for (const it of items) {
    const d: string[] = [];
    if (it.id && MANUAL_DROP[it.id]) d.push(`elle: ${MANUAL_DROP[it.id]}`);
    const q = it.q;
    if (q.type === 'final' && [String(q.answer), ...(q.aliases ?? [])].some((a) => finalNames.has(normalizeAnswer(a)))) d.push('cevap final kategori adıyla aynı (tahtada görünüyor)');
    if (q.type === 'final') {
      for (const a of [String(q.answer), ...(q.aliases ?? [])]) {
        const w = partialLeak(q.question, a);
        if (w) {
          d.push(`kısmi sızıntı (${w})`);
          break;
        }
      }
    } else if (q.type !== 'number' && q.type !== 'tf') {
      const w = partialLeak(q.question, correct(q));
      if (w) d.push(`kısmi sızıntı (${w})`);
    }
    if (q.type === 'number' && q.kind === 'quantity' && Number(q.answer) < NUMBER_QUANTITY_MIN) d.push(`miktar < ${NUMBER_QUANTITY_MIN}`);
    if (d.length) it.drop = d;
  }
  // dunya-cografyasi-144: "adım" çeviri hatası → "basamak" (soru ve birim)
  const fix = items.find((i) => i.id === 'dunya-cografyasi-144');
  if (fix) {
    fix.q = { ...fix.q, question: fix.q.question.replace(/adımdır\?/, 'basamaktır?').replace(/\badım\b/g, 'basamak'), unit: 'basamak' };
  }
  wr('items.json', items);
  const cnt = (o: string) => items.filter((i) => i.origin === o).length;
  log(`collect: bank ${cnt('bank')}, pool ${cnt('pool')}, restore ${cnt('restore')}, belirleyici eleme ${items.filter((i) => i.drop).length}`);
}

// ------------------------------------------------------------------ audit

interface Verdict {
  party: boolean;
  defensible: boolean;
  happened: boolean;
  sourceExplicit: boolean;
  fits: boolean;
  entity: string;
  note?: string;
}

function auditPrompt(batch: Item[], web: boolean): string {
  const lines = batch.map((it, i) => {
    const q = it.q;
    const body =
      q.type === 'number'
        ? `Sayı tahmini: ${q.question} → cevap ${q.answer} ${q.unit ?? ''} (${q.kind})`
        : q.type === 'final'
          ? `Açık uçlu (final): ${q.question} → cevap ${JSON.stringify(q.answer)}${q.aliases?.length ? ` (diğer yazımlar: ${q.aliases.join(', ')})` : ''}`
          : `${q.question}${q.emoji ? ` [emoji: ${q.emoji}]` : ''}${q.lyric ? ` [söz: ${q.lyric.replace(/\n/g, ' / ')}]` : ''}\n   Şıklar: ${(q.options ?? []).map((o) => JSON.stringify(o)).join(' | ')} → doğru: ${JSON.stringify(correct(q))}`;
    return `${i + 1}. [alt kategori: ${it.sub}${SUB_INFO[it.sub] ? ` — ${SUB_INFO[it.sub]}` : ''}]\n   ${body}\n   Kaynak: ${it.source || '-'}\n   Kaynak alıntısı: ${JSON.stringify(it.evidence || '-')}`;
  });
  return `Bir yılbaşı partisi bilgi yarışması için soruları denetliyorsun. Oyuncular 20-30 yaşında Türk gençleri.
Her soru için değerlendir:
- party: 20-30 yaşında arkadaşlar partide bu soruya tepki verir mi (true), yoksa kimsenin umursamadığı bir detay mı (false)?
- defensible: başka bir şık ya da cevap da savunulabilir mi, soru belirsiz mi (sayı sorusunda: değer tek ve net değil mi, hangi yıl/miktar kastedildiği belirsiz mi)? Savunulabilir/belirsizse true.
- happened: sorudaki olay/bilgi gerçekten yaşandı/doğru mu?
- sourceExplicit: kaynak (alıntı${web ? ' ya da kaynak sayfa; gerekirse web\'de doğrula' : ''}) bunu açıkça söylüyor mu? Çıkarım ya da yorum gerekiyorsa false.
- fits: soru/cevap alt kategorinin konusuna ve (belirtilmişse) dönemine uyuyor mu? Final sorularında cevap kategoriye ait mi?
- entity: sorunun ana konusu olan tek yapım/kişi/marka/olay (kısa ad, ör. "Ezel", "Tarkan", "Ülker"). Genel konu ise "-".
Emin değilsen olumsuz tarafı seç (party false, defensible true, sourceExplicit false).

${lines.join('\n\n')}

Çıktı: yalnızca JSON dizisi: [{"n":1,"party":true,"defensible":false,"happened":true,"sourceExplicit":true,"fits":true,"entity":"…","note":"kısa gerekçe"}]`;
}

async function audit() {
  const items = rd<Item[]>('items.json', []);
  const verdicts = rd<Record<string, Verdict>>('audit.json', {});
  // Ünlüyü bil: fotoğraf + kimlik daha önce görselle doğrulandı; burada yalnız belirleyici kontroller
  // Havuz yalnız gerekince denetlenir: varsayılan final + sayı; eğlence için AUDIT_POOL_SUBS=a,b
  const poolSubs = new Set((process.env.AUDIT_POOL_SUBS ?? '').split(',').filter(Boolean));
  const poolWanted = (i: Item) => i.origin !== 'pool' || i.q.type === 'final' || i.q.type === 'number' || poolSubs.has(i.sub);
  const todo = items.filter((i) => !i.drop && i.q.type !== 'image' && !verdicts[i.key] && poolWanted(i));
  log(`audit: ${todo.length} soru denetlenecek`);
  const groups: { model: Model; batch: Item[] }[] = [];
  for (const model of ['codex', 'opus'] as Model[]) {
    const mine = todo.filter((i) => (i.generator === 'codex' ? 'opus' : 'codex') === model);
    for (let i = 0; i < mine.length; i += 15) groups.push({ model, batch: mine.slice(i, i + 15) });
  }
  let done = 0;
  const worker = async () => {
    for (let g = groups.shift(); g; g = groups.shift()) {
      try {
        const raw = await llm(g.model, auditPrompt(g.batch, g.model === 'codex'), { web: g.model === 'codex', effort: 'medium', timeoutMs: 20 * 60_000 });
        const arr = extractJson<(Verdict & { n: number })[]>(raw);
        g.batch.forEach((it, i) => {
          const v = (Array.isArray(arr) ? arr : []).find((a) => Number(a.n) === i + 1);
          if (v) verdicts[it.key] = { party: v.party === true, defensible: v.defensible !== false, happened: v.happened === true, sourceExplicit: v.sourceExplicit === true, fits: v.fits === true, entity: String(v.entity ?? '-'), note: v.note };
        });
      } catch (e) {
        if (e instanceof LimitError) throw e;
        log(`audit hata: ${(e as Error).message}`);
      }
      done++;
      wr('audit.json', verdicts);
      if (done % 5 === 0) log(`audit: ${done} parti · ${Object.keys(verdicts).length} karar · ${JSON.stringify(usage)}`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  wr('audit.json', verdicts);
  log(`audit bitti · ${Object.keys(verdicts).length} karar · ${JSON.stringify(usage)}`);
}

const auditFail = (v?: Verdict, it?: Item): string[] => {
  if (!v) return ['denetim kararı yok'];
  // Kaynak ölçütü: emoji sorusunda kaynak yalnız eserin varlığını gösterir (emoji eşleşmesi kaynakta olmaz) → uygulanmaz;
  // şarkı sözünde söz, kaynak sayfa çekilip satır satır doğrulandıysa geçer (lyrics aşaması)
  const lyricOk = it?.q.type === 'lyric' && LYRICS[it.key] === true;
  const r: string[] = [];
  if (!v.party) r.push('partide tepki yok (detay)');
  if (v.defensible) r.push('başka cevap savunulabilir/belirsiz');
  if (!v.happened) r.push('olay/bilgi doğru değil');
  if (!v.sourceExplicit && it?.q.type !== 'emoji' && !lyricOk) r.push('kaynak açıkça söylemiyor');
  if (!v.fits) r.push('konu/dönem uyumsuz');
  return r;
};
const LYRICS: Record<string, boolean> = rd('lyrics.json', {});

/** Şarkı sözü: kaynak sayfayı çek, sözün her satırı sayfada geçiyor mu (normalize). */
async function lyrics() {
  const items = rd<Item[]>('items.json', []);
  const out = rd<Record<string, boolean>>('lyrics.json', {});
  for (const it of items.filter((i) => i.q.type === 'lyric' && !i.drop && out[i.key] === undefined)) {
    let ok = false;
    if (/^https?:\/\//.test(it.source)) {
      const p = await fetchPage(it.source).catch(() => null);
      if (p?.status === 200) {
        const page = ` ${normalize(p.text)} `;
        ok = String(it.q.lyric ?? '').split('\n').every((l) => page.includes(` ${normalize(l)} `));
      }
    }
    out[it.key] = ok;
    wr('lyrics.json', out);
  }
  log(`lyrics: ${Object.values(out).filter(Boolean).length}/${Object.keys(out).length} söz kaynak sayfada doğrulandı`);
}

// ------------------------------------------------------------------ dups

const STOP = new Set(['hangi', 'hangisi', 'nedir', 'kimdir', 'kim', 'kac', 'bir', 've', 'ile', 'mi', 'de', 'da', 'olan', 'yil', 'yilinda', 'bu', 'su', 'ne', 'icin', 'olarak', 'en', 'ilk', 'turk', 'turkiye']);
const toks = (s: string) => new Set(normalize(s).replace(/ı/g, 'i').split(' ').filter((w) => w.length > 3 && !STOP.has(w)));
const overlap = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const w of a) if ([...b].some((x) => x.startsWith(w.slice(0, Math.max(4, w.length - 2))))) n++;
  return n;
};

async function dups() {
  const items = rd<Item[]>('items.json', []);
  const verdicts = rd<Record<string, Verdict>>('audit.json', {});
  const live = items.filter((i) => !i.drop && (i.q.type === 'image' || !auditFail(verdicts[i.key], i).length));
  const newKeys = new Set(live.map((i) => i.key));
  // Karşılaştırma evreni: eski banka (yeni olmayan tüm sorular) + canlı yeni adaylar
  const oldQs: { key: string; q: Question; sub: string }[] = [];
  for (const sub of ALL_SUBS) for (const q of readSub(sub)) if (!items.some((i) => i.id === q.id)) oldQs.push({ key: qkey(q), q, sub });
  const uni = [...oldQs.map((o) => ({ ...o, isNew: false })), ...live.map((i) => ({ key: i.key, q: i.q, sub: i.sub, isNew: true }))];
  const feat = uni.map((u) => ({ ...u, qt: toks(`${u.q.question} ${u.q.lyric ?? ''}`), at: toks(correct(u.q)), an: normalize(correct(u.q)) }));
  const pairs: [number, number][] = [];
  for (let i = 0; i < feat.length; i++) {
    if (!feat[i]!.isNew) continue;
    for (let j = 0; j < feat.length; j++) {
      if (i === j || (feat[j]!.isNew && j < i)) continue;
      const A = feat[i]!;
      const B = feat[j]!;
      if (A.q.type === 'image' || B.q.type === 'image') {
        if (A.q.type === 'image' && B.q.type === 'image' && A.an === B.an) pairs.push([i, j]);
        continue;
      }
      const sameAns = A.an.length >= 3 && A.an === B.an && !/^\d+$/.test(A.an);
      const sameNum = /^\d+$/.test(A.an) && A.an === B.an && overlap(A.qt, B.qt) >= 2;
      const cross = A.at.size && B.at.size && overlap(A.at, B.qt) >= 1 && overlap(B.at, A.qt) >= 1;
      const topical = overlap(A.qt, B.qt) >= 3 && (sameAns || overlap(A.at, B.at) >= 1);
      if (sameAns || sameNum || cross || topical) pairs.push([i, j]);
    }
  }
  log(`dups: ${pairs.length} aday çift`);
  const decided = rd<Record<string, boolean>>('dups.json', {});
  const pk = (i: number, j: number) => `${feat[i]!.key}||${feat[j]!.key}`;
  const todo = pairs.filter(([i, j]) => decided[pk(i, j)] === undefined);
  const show = (u: (typeof feat)[number]) => `${u.q.question}${u.q.emoji ? ` [${u.q.emoji}]` : ''}${u.q.lyric ? ` [söz: ${u.q.lyric.replace(/\n/g, ' / ')}]` : ''} → ${correct(u.q)}`;
  for (let s = 0; s < todo.length; s += 30) {
    const batch = todo.slice(s, s + 30);
    const prompt = `Her çift için: iki soru AYNI BİLGİYİ mi soruyor (biri bilinince diğeri de bilinir; aynı olay/eser/kişi hakkında aynı gerçek, cevap ve soru yer değiştirmiş olsa bile)? Sadece aynı konudan farklı bilgiler soruyorsa false.
${batch.map(([i, j], n) => `${n + 1}. A: ${show(feat[i]!)}\n   B: ${show(feat[j]!)}`).join('\n')}
Çıktı: [{"n":1,"same":true}] biçiminde JSON dizisi.`;
    try {
      const arr = extractJson<{ n: number; same: boolean }[]>(await llm('codex', prompt, { effort: 'low', timeoutMs: 10 * 60_000 }));
      batch.forEach(([i, j], n) => (decided[pk(i, j)] = (Array.isArray(arr) ? arr : []).find((a) => Number(a.n) === n + 1)?.same === true));
    } catch (e) {
      if (e instanceof LimitError) throw e;
      log(`dups hata: ${(e as Error).message}`);
    }
    wr('dups.json', decided);
  }
  // Kalacak olan: eski banka > yeni banka > havuz > geri alma; aynı sınıfta ilk gelen
  const rank = (k: string) => (!newKeys.has(k) ? 0 : ({ bank: 1, pool: 2, restore: 3 } as const)[items.find((i) => i.key === k)!.origin]);
  const losers: Record<string, string> = {};
  for (const [i, j] of pairs) {
    if (!decided[pk(i, j)]) continue;
    const a = feat[i]!.key;
    const b = feat[j]!.key;
    if (losers[a] || losers[b]) continue;
    const [keep, lose] = rank(a) <= rank(b) ? [feat[i]!, feat[j]!] : [feat[j]!, feat[i]!];
    if (!newKeys.has(lose.key)) continue; // eski soruya dokunma
    losers[lose.key] = `tekrar (${keep.q.id ?? keep.sub} ile aynı bilgi)`;
  }
  wr('dup-losers.json', losers);
  log(`dups bitti: ${Object.keys(losers).length} tekrar elendi · ${JSON.stringify(usage)}`);
}

// ------------------------------------------------------------------ apply

function apply() {
  const items = rd<Item[]>('items.json', []);
  const verdicts = rd<Record<string, Verdict>>('audit.json', {});
  const losers = rd<Record<string, string>>('dup-losers.json', {});
  const reasonOf = (it: Item): string[] => (it.drop?.length ? it.drop : [...(it.q.type === 'image' ? [] : auditFail(verdicts[it.key], it)), ...(losers[it.key] ? [losers[it.key]!] : [])]);
  const ok = (it: Item) => !reasonOf(it).length;
  const removed: { id: string; subcategory: string; stage: string; reasons: string[]; question: string; answer: string }[] = [];
  const report: Record<string, { dropped: number; restored: number; added: number; final: number }> = {};
  const rep = (sub: string) => (report[sub] ??= { dropped: 0, restored: 0, added: 0, final: 0 });
  const entityOf = (it: Item) => normalize(verdicts[it.key]?.entity ?? (it.q.type === 'image' ? correct(it.q) : '-'));

  // Bankadaki yeni sorular: elenenleri çıkar
  const keepBank = new Map<string, Item[]>(); // sub → kalan yeni sorular
  for (const it of items.filter((i) => i.origin === 'bank')) {
    if (ok(it)) (keepBank.get(it.sub) ?? keepBank.set(it.sub, []).get(it.sub)!).push(it);
    else {
      rep(it.sub).dropped++;
      removed.push({ id: it.id!, subcategory: it.sub, stage: 'fun-audit', reasons: reasonOf(it), question: it.q.question, answer: correct(it.q) });
    }
  }
  // Yoğunluk: alt kategoride aynı varlık en fazla 2 (sayı soruları ve final hariç değil: final'de cevap zaten tekil)
  for (const [sub, list] of keepBank) {
    if (NUMBER_CATS.includes(sub)) continue;
    const seen = new Map<string, number>();
    const kept: Item[] = [];
    for (const it of list) {
      const e = entityOf(it);
      const n = e && e !== '-' ? (seen.get(e) ?? 0) + 1 : 0;
      if (n) seen.set(e, n);
      if (n > 2) {
        rep(sub).dropped++;
        removed.push({ id: it.id!, subcategory: sub, stage: 'fun-audit', reasons: [`yoğunluk: aynı varlık 3+ (${verdicts[it.key]?.entity})`], question: it.q.question, answer: correct(it.q) });
      } else kept.push(it);
    }
    keepBank.set(sub, kept);
  }
  const finalAnswers = new Set<string>();
  for (const sub of ALL_SUBS) for (const q of readSub(sub)) if (q.type === 'final' && keepBank.get(sub)?.some((i) => i.id === q.id)) finalAnswers.add(normalizeAnswer(String(q.answer)));
  const pool = (sub: string, origin: 'pool' | 'restore') => items.filter((i) => i.origin === origin && i.sub === sub && ok(i));
  const entCount = (sub: string) => {
    const m = new Map<string, number>();
    for (const it of keepBank.get(sub) ?? []) m.set(entityOf(it), (m.get(entityOf(it)) ?? 0) + 1);
    return m;
  };
  const additions = new Map<string, Item[]>();
  const add = (sub: string, it: Item, restored: boolean) => {
    (additions.get(sub) ?? additions.set(sub, []).get(sub)!).push(it);
    restored ? rep(sub).restored++ : rep(sub).added++;
  };
  /** Zorluk dengesine göre havuzdan seç: en büyük açığı olan dilimden. */
  const pickBalanced = (cands: Item[], have: Item[], n: number, sub: string): Item[] => {
    const out: Item[] = [];
    const ents = entCount(sub);
    const left = cands.slice();
    while (out.length < n && left.length) {
      const all = [...have, ...out];
      const share = (d: string) => all.filter((x) => x.q.difficulty === d).length / Math.max(1, all.length);
      const want = (['easy', 'medium', 'hard'] as const).map((d) => ({ d, gap: ({ easy: 0.4, medium: 0.4, hard: 0.2 } as const)[d] - share(d) })).sort((a, b) => b.gap - a.gap);
      let idx = -1;
      for (const w of want) {
        idx = left.findIndex((x) => x.q.difficulty === w.d && (entityOf(x) === '-' || (ents.get(entityOf(x)) ?? 0) < 2));
        if (idx >= 0) break;
      }
      if (idx < 0) idx = left.findIndex((x) => entityOf(x) === '-' || (ents.get(entityOf(x)) ?? 0) < 2);
      if (idx < 0) break;
      const it = left.splice(idx, 1)[0]!;
      ents.set(entityOf(it), (ents.get(entityOf(it)) ?? 0) + 1);
      out.push(it);
    }
    return out;
  };

  // Eğlence: toplam 20'nin altına düştüyse havuzdan tamamla
  for (const sub of FUN_SUBS) {
    const old = headSub(BASE, sub).length;
    const have = keepBank.get(sub) ?? [];
    const need = 20 - (old + have.length);
    if (need > 0) for (const it of pickBalanced(pool(sub, 'pool'), have, need, sub)) add(sub, it, false);
  }
  // Sayı: en az 45 (yıl/miktar dengesi gözetilerek)
  const numKept = NUMBER_CATS.flatMap((c) => (keepBank.get(c) ?? []).filter((i) => i.q.type === 'number'));
  if (numKept.length < 45) {
    const cands = items.filter((i) => i.origin === 'pool' && i.q.type === 'number' && ok(i));
    const byKind = (k: string) => numKept.filter((i) => i.q.kind === k).length;
    for (const it of cands) {
      if (numKept.length >= 45) break;
      const k = byKind('year') <= byKind('quantity') ? 'year' : 'quantity';
      const pickIt = cands.find((c) => c.q.kind === k && !numKept.includes(c)) ?? it;
      if (numKept.includes(pickIt)) continue;
      numKept.push(pickIt);
      add(pickIt.sub, pickIt, false);
    }
  }
  // Final: 6–10, yarısı geri alınan gruptan (bilme oranı 60–75); cevap bankada tekil
  for (const sub of FINAL_SUBS) {
    const existing = keepBank.get(sub) ?? [];
    const uniq = (l: Item[]) => l.filter((i) => !finalAnswers.has(normalizeAnswer(String(i.q.answer))));
    const R = uniq(pool(sub, 'restore'));
    const P = uniq(pool(sub, 'pool'));
    const r = Math.min(R.length, 5);
    const eWant = Math.min(10 - r, Math.max(r, 6 - r));
    const eKeep = existing.slice(0, eWant);
    for (const it of existing.slice(eWant)) {
      rep(sub).dropped++;
      removed.push({ id: it.id!, subcategory: sub, stage: 'fun-audit', reasons: ['final dengesi: yarısı geri alınan gruptan'], question: it.q.question, answer: correct(it.q) });
    }
    keepBank.set(sub, eKeep);
    const take = (l: Item[], n: number, restored: boolean) => {
      let k = 0;
      for (const it of l) {
        if (k >= n) break;
        const a = normalizeAnswer(String(it.q.answer));
        if (finalAnswers.has(a)) continue;
        finalAnswers.add(a);
        add(sub, it, restored);
        k++;
      }
      return k;
    };
    const gotR = take(R, r, true);
    let e = eKeep.length;
    if (e < eWant) e += take(P, eWant - e, false);
    // 6'ya ulaşmazsa kalan geri alma adaylarıyla doldur
    if (e + gotR < 6) take(R.slice(gotR), 6 - e - gotR, true);
  }

  // Yaz
  for (const sub of ALL_SUBS) {
    const list = readSub(sub);
    const dropIds = new Set(removed.filter((x) => x.subcategory === sub).map((x) => x.id));
    const fixed = items.find((i) => i.id === 'dunya-cografyasi-144');
    let out = list.filter((q) => !dropIds.has(q.id)).map((q) => (fixed && q.id === fixed.id ? { ...q, question: fixed.q.question, unit: fixed.q.unit } : q));
    const adds = additions.get(sub) ?? [];
    if (adds.length) {
      const ids = nextIds(sub, [...list, ...out], adds.length);
      out = [
        ...out,
        ...adds.map((it, i) => {
          const { id: _i, ...rest } = it.q as Question & { id?: string };
          void _i;
          const q = { ...rest, id: ids[i]!, category: sub } as Question;
          if (q.type === 'number' || q.type === 'final') {
            delete (q as Partial<Question>).options;
            delete (q as Partial<Question>).answerIndex;
          }
          return q;
        }),
      ];
    }
    if (!DRY && (dropIds.size || adds.length || out.some((q, i) => q !== list[i]))) writeSub(sub, out);
  }
  for (const sub of [...FUN_SUBS, ...FINAL_SUBS]) rep(sub).final = readSub(sub).length;
  const nums = NUMBER_CATS.flatMap((c) => readSub(c).filter((q) => q.type === 'number'));
  report['sayı-tahmini'] = {
    dropped: removed.filter((x) => NUMBER_CATS.includes(x.subcategory)).length,
    restored: 0,
    added: NUMBER_CATS.reduce((s, c) => s + (report[c]?.added ?? 0), 0),
    final: nums.length,
  };
  for (const c of NUMBER_CATS) delete report[c];
  const rf = join(REVIEW, 'removed.json');
  const prev = JSON.parse(readFileSync(rf, 'utf8'));
  if (!DRY) writeFileSync(rf, JSON.stringify([...prev, ...removed], null, 2) + '\n');
  if (DRY) for (const r of removed) if (r.reasons.includes('denetim kararı yok')) console.log('NOV', r.id, r.subcategory);
  wr('report.json', { report, numbers: { total: nums.length, year: nums.filter((q) => q.kind === 'year').length, quantity: nums.filter((q) => q.kind === 'quantity').length } });
  console.table(report);
  console.log(`sayı: yıl ${nums.filter((q) => q.kind === 'year').length}, miktar ${nums.filter((q) => q.kind === 'quantity').length}`);
  // Neden dağılımı (yalnız sayılar)
  const why: Record<string, number> = {};
  for (const r of removed) for (const x of r.reasons) why[x.replace(/\(.*\)/, '').trim()] = (why[x.replace(/\(.*\)/, '').trim()] ?? 0) + 1;
  console.log(JSON.stringify(why));
}

// ------------------------------------------------------------------ topup

/**
 * Hedefli tamamlama: TOPUP="magazin:25,final-yilbasi:8,sarki-sozu:25:easy,number:+8:hard"
 * Yalnız denetimden geçen, tekrar olmayan havuz soruları eklenir; alt kategoride aynı varlık ≤ 2; final cevabı tekil.
 * ":easy"/":hard" verilirse yalnız o zorluk eklenir (etiket değiştirilmez, sayı tutmazsa eksik kalır).
 */
function topup() {
  const items = rd<Item[]>('items.json', []);
  const verdicts = rd<Record<string, Verdict>>('audit.json', {});
  const losers = rd<Record<string, string>>('dup-losers.json', {});
  const ok = (it: Item) => !it.drop?.length && (it.q.type === 'image' || !auditFail(verdicts[it.key], it).length) && !losers[it.key];
  const entityOf = (it: Item) => normalize(verdicts[it.key]?.entity ?? '-');
  const finalAnswers = new Set<string>();
  for (const sub of FINAL_SUBS) for (const q of readSub(sub)) finalAnswers.add(normalizeAnswer(String(q.answer)));
  const report: Record<string, { before: number; added: number; after: number }> = {};
  for (const spec of String(process.env.TOPUP ?? '').split(',').filter(Boolean)) {
    const [sub, tgt, only] = spec.split(':') as [string, string, string | undefined];
    const isNum = sub === 'number';
    const cur = isNum ? NUMBER_CATS.reduce((s, c) => s + readSub(c).filter((q) => q.type === 'number').length, 0) : readSub(sub).length;
    const need = tgt.startsWith('+') ? Number(tgt.slice(1)) : Number(tgt) - cur;
    const ents = new Map<string, number>();
    for (const it of items.filter((i) => i.origin === 'bank' && i.sub === sub && ok(i))) ents.set(entityOf(it), (ents.get(entityOf(it)) ?? 0) + 1);
    const cands = items.filter((i) => i.origin === 'pool' && (isNum ? i.q.type === 'number' : i.sub === sub) && ok(i) && (!only || i.q.difficulty === only));
    // Zorluk dengesi: en büyük açığı olan dilimden seç
    const have = (isNum ? NUMBER_CATS.flatMap((c) => readSub(c).filter((q) => q.type === 'number')) : readSub(sub)).map((q) => q.difficulty);
    const added: Item[] = [];
    while (added.length < need) {
      const all = [...have, ...added.map((a) => a.q.difficulty)];
      const share = (d: string) => all.filter((x) => x === d).length / Math.max(1, all.length);
      const order = (['easy', 'medium', 'hard'] as const).map((d) => ({ d, gap: ({ easy: 0.4, medium: 0.4, hard: 0.2 } as const)[d] - share(d) })).sort((a, b) => b.gap - a.gap);
      let idx = -1;
      const fits = (x: Item) =>
        !added.includes(x) && (entityOf(x) === '-' || (ents.get(entityOf(x)) ?? 0) < 2) && (x.q.type !== 'final' || !finalAnswers.has(normalizeAnswer(String(x.q.answer))));
      for (const o of order) if ((idx = cands.findIndex((x) => x.q.difficulty === o.d && fits(x))) >= 0) break;
      if (idx < 0) idx = cands.findIndex(fits);
      if (idx < 0) break;
      const it = cands.splice(idx, 1)[0]!;
      ents.set(entityOf(it), (ents.get(entityOf(it)) ?? 0) + 1);
      if (it.q.type === 'final') finalAnswers.add(normalizeAnswer(String(it.q.answer)));
      added.push(it);
    }
    // Yaz (sayı soruları kendi klasik kategorilerine)
    const bySub = new Map<string, Item[]>();
    for (const it of added) (bySub.get(it.sub) ?? bySub.set(it.sub, []).get(it.sub)!).push(it);
    for (const [s, adds] of bySub) {
      const list = readSub(s);
      const ids = nextIds(s, list, adds.length);
      const out = [
        ...list,
        ...adds.map((it, i) => {
          const { id: _i, ...rest } = it.q as Question & { id?: string };
          void _i;
          const q = { ...rest, id: ids[i]!, category: s } as Question;
          if (q.type === 'number' || q.type === 'final') {
            delete (q as Partial<Question>).options;
            delete (q as Partial<Question>).answerIndex;
          }
          return q;
        }),
      ];
      if (!DRY) writeSub(s, out);
    }
    report[sub] = { before: cur, added: added.length, after: cur + added.length };
  }
  wr('topup-report.json', report);
  console.table(report);
}

const cmd = process.argv[2];
if (cmd === 'topup') topup();
if (cmd === 'collect' || cmd === 'all') collect();
if (cmd === 'audit' || cmd === 'all') await audit();
if (cmd === 'dups' || cmd === 'all') await dups();
if (cmd === 'lyrics') await lyrics();
if (cmd === 'apply') apply();
