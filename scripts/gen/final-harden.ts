// Final sorularını zorlaştırma: kolay soru yok; kategori başına ~%40 orta, ~%60 zor. Zorluk ipucunda, cevap aynı kalır.
// Ölçü (cevabı görmeden çözen Codex tahmin eder): firstPct = harf yardımı olmadan ilk denemede bilen oranı,
// halfPct = harflerin yarısı açılınca bulan oran. orta 30-50, zor 10-30; >50 kolay (zorlaştır); <10 ya da halfPct < 60 → at.
// Yeniden yazım Claude (web, kaynak + alıntı); doğrulama Codex (kör çözüm + ölçü) + kaynak sayfası. Bir kez yeniden denenir.
// Hedef: bankadaki final soruları (id aynı kalır → host geçmişi korunur) + state-v8 adayları (stage ok).
// İçerik yazdırmaz. Kullanım: npx tsx scripts/gen/final-harden.ts [rate|harden|apply|report]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAnswer } from '../../server/game/final.js';
import { partialLeak } from '../validate-questions.js';
import { LimitError, REVIEW, categoryDefs, extractJson, fetchPage, llm, readSub, rootMatch, writeSub } from './common.js';
import { normalize } from '../validate-questions.js';

const DIR = join(process.cwd(), '.data', 'gen', 'v7');
const SF = join(DIR, 'harden.json');
const CANDS = join(DIR, 'state-v8.json');
type Diff = 'medium' | 'hard';
interface Item {
  key: string;
  src: 'bank' | 'cand';
  id: string; // bank id ya da aday anahtarı
  sub: string;
  answer: string;
  aliases: string[];
  orig: string;
  question: string;
  source?: string;
  quote?: string;
  rate?: { firstPct: number; halfPct: number; ok: boolean; multiple: boolean };
  difficulty?: Diff | 'easy';
  status: 'new' | 'keep' | 'rewrite' | 'changed' | 'removed' | 'gone';
  tries: number;
  why: string[];
  goal?: Diff;
}
interface S { items: Item[] }
const load = (): S => (existsSync(SF) ? JSON.parse(readFileSync(SF, 'utf8')) : { items: [] });
const save = (s: S) => writeFileSync(SF, JSON.stringify(s, null, 2));
const subName = (id: string) => categoryDefs().find((d) => d.id === id)?.name ?? id;
const finalSubs = () => categoryDefs().filter((d) => d.parent === 'final').map((d) => d.id);
const CONC = Number(process.env.HARDEN_CONC ?? 4);

function collect(s: S) {
  const have = new Set(s.items.map((i) => i.key));
  for (const sub of finalSubs())
    for (const q of readSub(sub) as any[]) {
      const key = `bank:${q.id}`;
      if (have.has(key)) continue;
      s.items.push({ key, src: 'bank', id: q.id, sub, answer: String(q.answer), aliases: q.aliases ?? [], orig: q.question, question: q.question, source: q.source, status: 'new', tries: 0, why: [] });
    }
  if (existsSync(CANDS)) {
    const st = JSON.parse(readFileSync(CANDS, 'utf8'));
    // aday sonradan (tekrar denetimi vb.) elendiyse zorlaştırmaya girmez
    const okKeys = new Set(st.cands.filter((x: any) => x.kind === 'final' && x.stage === 'ok').map((x: any) => `cand:${x.key}`));
    for (const it of s.items) if (it.src === 'cand' && !okKeys.has(it.key) && it.status !== 'changed') it.status = 'gone';
    for (const c of st.cands.filter((x: any) => x.kind === 'final' && x.stage === 'ok')) {
      const key = `cand:${c.key}`;
      if (have.has(key)) continue;
      s.items.push({ key, src: 'cand', id: c.key, sub: c.sub, answer: String(c.q.answer), aliases: c.q.aliases ?? [], orig: c.q.question, question: c.q.question, source: c.sources?.[0]?.url, quote: c.sources?.[0]?.quote, status: 'new', tries: 0, why: [] });
    }
  }
}

/** Kör çözüm + ölçü (Codex). Önce sorular, cevap listesi en sonda. */
async function rateBatch(batch: Item[], useText: (i: Item) => string) {
  const prompt = `Bir parti yarışmasının FİNAL soruları. Hedef kitle: 20-30 yaş Türk arkadaş grubu. Oyuncu cevabı yazar; her yanlışta cevabın birkaç harfi açılır.
ÖNCE cevap anahtarına bakmadan her soruyu çöz (solved, 1-3 kelime), birden fazla cevap uyuyorsa multiple=true.
SONRA en alttaki cevap listesine bakıp her biri için tahmin et:
- firstPct: hedef kitlenin harf yardımı OLMADAN ilk denemede bileceği oran (%)
- halfPct: cevabın harflerinin YARISI açıkken bulacağı oran (%)
Gerçekçi ol: bir grup arkadaşın gerçekten ne kadarının bileceğini düşün.
${batch.map((c, k) => `${k + 1}. [${subName(c.sub)}] ${useText(c)}`).join('\n')}
Cevaplar: ${batch.map((c, k) => `${k + 1}=${c.answer}`).join(' | ')}
Çıktı yalnız JSON: [{"n":1,"solved":"…","multiple":false,"firstPct":35,"halfPct":75}]`;
  const arr = extractJson<any[]>(await llm('codex', prompt, { effort: 'medium', timeoutMs: 15 * 60_000 }));
  return batch.map((c, k) => {
    const v = arr.find((a) => Number(a.n) === k + 1);
    if (!v) return null;
    const keys = [c.answer, ...c.aliases].map(normalizeAnswer);
    return { firstPct: Number(v.firstPct), halfPct: Number(v.halfPct), ok: keys.includes(normalizeAnswer(String(v.solved ?? ''))), multiple: v.multiple === true };
  });
}

const classify = (r: { firstPct: number; halfPct: number }): Diff | 'easy' | 'tooHard' | 'noHalf' =>
  !(r.halfPct >= 60) ? 'noHalf' : r.firstPct > 50 ? 'easy' : r.firstPct >= 30 ? 'medium' : r.firstPct >= 10 ? 'hard' : 'tooHard';

async function pool<T>(xs: T[], fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < xs.length) {
      const x = xs[i++]!;
      await fn(x);
    }
  }));
}
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** 1) mevcut metinleri ölç. */
async function rate(s: S) {
  const todo = s.items.filter((i) => i.status === 'new');
  await pool(chunks(todo, 10), async (b) => {
    try {
      const rs = await rateBatch(b, (i) => i.question);
      b.forEach((it, k) => {
        const r = rs[k];
        if (!r) return;
        it.rate = r;
        const c = classify(r);
        if (r.multiple) (it.status = 'rewrite'), (it.goal = 'medium'), it.why.push('birden fazla cevap');
        else if (c === 'easy') (it.status = 'rewrite'), (it.goal = 'medium'), it.why.push('kolay');
        else if (c === 'tooHard') (it.status = 'rewrite'), (it.goal = 'hard'), it.why.push('çok zor');
        else if (c === 'noHalf') (it.status = 'rewrite'), (it.goal = 'hard'), it.why.push('yarı harfle bulunmaz');
        else (it.status = 'keep'), (it.difficulty = c);
      });
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log('ölçü partisi başarısız');
    }
    save(s);
  });
  // kategori dengesi: orta > %40 ise fazla ortaları zora doğru yeniden yazmayı dene (olmazsa orta kalır)
  for (const sub of new Set(s.items.map((i) => i.sub))) {
    const live = s.items.filter((i) => i.sub === sub && i.status !== 'removed');
    const mids = live.filter((i) => i.status === 'keep' && i.difficulty === 'medium');
    const extra = mids.length - Math.round(live.length * 0.4) - live.filter((i) => i.status === 'rewrite' && i.goal === 'medium').length * 0;
    for (const it of mids.slice(0, Math.max(0, extra))) (it.status = 'rewrite'), (it.goal = 'hard'), it.why.push('dengede zora');
  }
  save(s);
}

/** 2) yeniden yaz (Claude, web) → kör çözüm + ölçü (Codex) + kaynak. En fazla 2 deneme. */
async function harden(s: S) {
  for (let round = 0; round < 2; round++) {
    const todo = s.items.filter((i) => i.status === 'rewrite' && i.tries === round);
    if (!todo.length) continue;
    await pool(chunks(todo, 8), async (b) => {
      const prompt = `Bir parti yarışmasının FİNAL sorularını ZORLAŞTIR. Hedef kitle 20-30 yaş Türk arkadaş grubu. Oyuncu cevabı yazar, yanlışta harf açılır.
CEVAP AYNI KALIR (herkesin bildiği şey); zorluk İPUCUNDA olsun: cevabın dolaylı, şaşırtıcı ya da az bilinen bir yanından git.
Kurallar:
- En fazla 85 karakter, tek cümle, akıcı ve doğru Türkçe.
- Tek doğru cevap kalsın; muğlaklık zorluk değildir. Konunun bağlamı (hangi film/dizi/olay) atlanmasın.
- Cevap ya da cevabın herhangi bir kelimesi soruda geçmesin.
- "şu an", "en son", "güncel", "hâlâ", "bugün", "rekor" kullanma; zamanla eskiyen bilgi verme.
- Hedef zorluk: "orta" = hedef kitlenin %30-50'si harf yardımı olmadan ilk denemede bilir; "zor" = %10-30. Ama harflerin yarısı açılınca en az %60'ı bulabilmeli.
- Webde ara: ipucundaki bilgiyi doğrulayan kaynak sayfa ve sayfada AYNEN geçen kısa alıntı (quote; tercihen cevabı da içersin).
${b.map((c, k) => `${k + 1}. [${subName(c.sub)}] hedef: ${c.goal === 'hard' ? 'zor' : 'orta'} · cevap: ${c.answer}${c.aliases.length ? ` (kabul: ${c.aliases.join(', ')})` : ''}\n   mevcut ipucu: ${c.question}${c.tries ? `\n   önceki deneme tutmadı: ${c.why.slice(-1)[0]}` : ''}`).join('\n')}
Çıktı yalnız JSON: [{"n":1,"question":"…","url":"https://…","quote":"…"}]`;
      let arr: any[] = [];
      try {
        arr = extractJson<any[]>(await llm('opus', prompt, { web: true, timeoutMs: 25 * 60_000 }));
      } catch (e) {
        if (e instanceof LimitError) throw e;
        console.log('yazım partisi başarısız');
      }
      const drafts: { it: Item; q: string; url: string; quote: string }[] = [];
      b.forEach((it, k) => {
        it.tries++;
        const v = arr.find((a) => Number(a.n) === k + 1);
        const q = String(v?.question ?? '').trim();
        const why: string[] = [];
        if (!q) why.push('yazılmadı');
        else {
          if ([...q].length > 90) why.push('90 karakteri aşıyor');
          if ([it.answer, ...it.aliases].some((a) => partialLeak(q, a))) why.push('cevap soruda');
          if (normalize(q) === normalize(it.question)) why.push('değişmedi');
        }
        if (why.length) it.why.push(why.join(', '));
        else drafts.push({ it, q, url: String(v.url ?? ''), quote: String(v.quote ?? '') });
      });
      if (drafts.length) {
        // kaynak sayfa
        const pages = await Promise.all(drafts.map((d) => (d.url ? fetchPage(d.url).catch(() => ({ status: 0, text: '' })) : Promise.resolve({ status: 0, text: '' }))));
        let rs: (Awaited<ReturnType<typeof rateBatch>>[number])[] = [];
        try {
          rs = await rateBatch(drafts.map((d) => ({ ...d.it, question: d.q })), (i) => i.question);
        } catch (e) {
          if (e instanceof LimitError) throw e;
        }
        drafts.forEach((d, k) => {
          const p = pages[k]!;
          const r = rs[k];
          const why: string[] = [];
          const srcOk = p.status === 200 && ([d.it.answer, ...d.it.aliases].some((a) => rootMatch(p.text, a)) || (d.quote.length > 12 && p.text.includes(normalize(d.quote).slice(0, 60))));
          if (!srcOk) why.push('kaynakta doğrulanmadı');
          if (!r) why.push('doğrulayıcı cevap vermedi');
          else {
            if (!r.ok) why.push('kör çözüm uyuşmadı');
            if (r.multiple) why.push('birden fazla cevap');
            const c = classify(r);
            if (c === 'easy') why.push('hâlâ kolay');
            if (c === 'tooHard') why.push('çok zor');
            if (c === 'noHalf') why.push('yarı harfle bulunmaz');
          }
          if (why.length) {
            d.it.why.push(why.join(', '));
            return;
          }
          d.it.question = d.q;
          d.it.source = d.url;
          d.it.quote = d.quote;
          d.it.rate = r!;
          d.it.difficulty = classify(r!) as Diff;
          d.it.status = 'changed';
        });
      }
      save(s);
    });
  }
  // iki denemede olmayanlar: yalnız "kolay" kaldığı için olmayanlar eski metniyle orta olarak kalır (kullanıcı kararı:
  // kategori sayısı düşmesin); gerçek kusurlu olanlar (yarı harfle bulunmaz, çok zor, muğlak, kaynak) finalden çıkar
  const EASY = new Set(['hâlâ kolay', 'kolay', 'dengede zora']);
  for (const it of s.items.filter((i) => i.status === 'rewrite' && i.tries >= 2)) {
    if (it.why.join(', ').split(', ').every((w) => EASY.has(w))) (it.status = 'keep'), (it.difficulty = 'medium'), (it.question = it.orig);
    else it.status = 'removed';
  }
  for (const it of s.items.filter((i) => i.status === 'removed' && i.why.join(', ').split(', ').every((w) => EASY.has(w)))) (it.status = 'keep'), (it.difficulty = 'medium'), (it.question = it.orig);
  save(s);
}

/** 3) bankaya ve aday durumuna uygula. */
function apply(s: S) {
  const removedF = join(REVIEW, 'removed.json');
  const removed = JSON.parse(readFileSync(removedF, 'utf8'));
  for (const sub of finalSubs()) {
    const list = readSub(sub) as any[];
    const out: any[] = [];
    for (const q of list) {
      const it = s.items.find((i) => i.key === `bank:${q.id}`);
      if (!it) { out.push(q); continue; }
      if (it.status === 'removed') {
        removed.push({ id: q.id, stage: 'final-zorlastirma', subcategory: sub, reasons: it.why, question: q.question, answer: q.answer });
        continue;
      }
      if (it.status === 'changed') {
        q.question = it.question;
        if (it.source) q.source = it.source;
      }
      if (it.difficulty && it.difficulty !== 'easy') q.difficulty = it.difficulty;
      out.push(q);
    }
    writeSub(sub, out);
  }
  writeFileSync(removedF, JSON.stringify(removed, null, 2) + '\n');
  if (existsSync(CANDS)) {
    const st = JSON.parse(readFileSync(CANDS, 'utf8'));
    for (const c of st.cands) {
      const it = s.items.find((i) => i.key === `cand:${c.key}`);
      if (!it) continue;
      if (it.status === 'gone') continue;
      if (it.status === 'removed') (c.stage = 'drop'), (c.reasons = ['zorlaştırılamadı: ' + it.why.join(' / ')]);
      else {
        if (it.status === 'changed') (c.q.question = it.question), (c.sources = [{ url: it.source, quote: it.quote ?? '', ok: true }]), (c.q.source = it.source);
        if (it.difficulty && it.difficulty !== 'easy') c.q.difficulty = it.difficulty;
      }
    }
    writeFileSync(CANDS, JSON.stringify(st, null, 2));
  }
}

function report(s: S) {
  const by: Record<string, Record<string, number>> = {};
  for (const it of s.items.filter((i) => i.status !== 'gone')) {
    const r = (by[it.sub] ??= {});
    const k = it.status === 'removed' ? 'çıkarıldı' : (it.difficulty ?? it.status);
    r[k] = (r[k] ?? 0) + 1;
    if (it.status === 'changed') r['değişti'] = (r['değişti'] ?? 0) + 1;
  }
  const why: Record<string, number> = {};
  for (const it of s.items.filter((i) => i.status === 'removed')) for (const w of it.why.join(', ').split(', ')) why[w] = (why[w] ?? 0) + 1;
  console.log(JSON.stringify({ kategori: by, toplam: s.items.length, degisti: s.items.filter((i) => i.status === 'changed').length, cikarildi: s.items.filter((i) => i.status === 'removed').length, sebepler: why }));
}

const cmd = process.argv[2] ?? 'all';
const s = load();
collect(s);
save(s);
if (cmd === 'rate' || cmd === 'all') await rate(s);
if (cmd === 'harden' || cmd === 'all') await harden(s);
if (cmd === 'apply' || cmd === 'all') apply(s);
report(s);
