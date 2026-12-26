// Soru bankası v7: sayı tahmini (120'ye), final / eğlence / klasik takviyesi (en fazla 150).
// Üretim Codex (web aramalı), kör doğrulama Claude (üreten model dışındaki model). Sayılarda iki bağımsız kaynak.
// Hiçbir aşama soru metni, şık ya da cevap YAZDIRMAZ: konsola yalnız sayılar gider. Ayrıntı .data/gen/v7/ altında.
//
//   npx tsx scripts/gen/v7.ts gen-number      sayı adayları (10 alan)
//   npx tsx scripts/gen/v7.ts gen-other       final / eğlence / klasik adayları
//   npx tsx scripts/gen/v7.ts check           ön denetim + kaynak + kör doğrulama / inceleme (yarım kalırsa kaldığı yerden)
//   npx tsx scripts/gen/v7.ts dups            anlamca tekrar (banka + atılanlar + yeniler)
//   npx tsx scripts/gen/v7.ts select [DRY=1]  bankaya yazar, new-questions.json + rapor
//   npx tsx scripts/gen/v7.ts status          aşama sayıları
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { normalizeAnswer } from '../../server/game/final.js';
import { BANNED, normalize, partialLeak } from '../validate-questions.js';
import { CACHE, LimitError, REVIEW, allQuestions, blindVerify, categoryDefs, difficultyFromPct, extractJson, fetchPage, llm, nextIds, precheck, readSub, rootMatch, shuffled, usage, writeSub, type Draft } from './common.js';

const DIR = join(CACHE, 'v7');
mkdirSync(DIR, { recursive: true });
const STATE = join(DIR, process.env.V7_STATE ?? 'state.json');

/** Final kategorisi için ek yönerge (v8 yeni kategoriler). */
const FINAL_HINTS: Record<string, string> = {
  'final-atasozleri': 'Atasözü ya da deyimin ANLAMINI ya da kullanıldığı DURUMU anlat; cevap atasözü/deyimin kendisi. Yalnız tek ve yaygın söylenişi olanları seç; küçük söyleniş farklarını "aliases"a koy. Cevap en fazla 3-4 kelimelik kısa deyimler olsun (uzun atasözü seçme).',
  'final-dunya-sinemasi': 'Yabancı filmler, yönetmenler, karakterler. Film adı sorulacaksa Türkiye\'de bilinen adı cevap, orijinal adı aliases.',
  'final-diziler': 'En az yarısı Türk dizisi. Hangi dizi olduğu soruda bağlamla belli olsun.',
  'final-sarkicilar': 'Şarkıcılar ve gruplar; en az yarısı Türk. ŞARKI SÖZÜ ALINTILAMA.',
  'final-hayvanlar': 'Herkesin bildiği hayvanlar; şaşırtıcı ama doğrulanabilir özelliklerinden sor.',
  'final-ulkeler': 'Ülkeler; bayrak, simge, ünlü şeyler üzerinden ipucu ver, başkent adını soruda kullanma.',
  'final-video-oyunlari': 'Herkesin duyduğu oyunlar ve oyun karakterleri; oyunun hangisi olduğu bağlamla net olsun.',
  'final-cizgi-filmler': 'Çizgi filmler ve karakterleri (Türkiye\'de yayınlanmış, 20-30 yaşın çocukluğundan ya da çok bilinen); Türkçe adı cevap, orijinal adı aliases.',
  'final-tarihe-gecenler': 'Tarihe geçen ünlü kişiler (herkesin duyduğu); kim olduğu bağlamla net olsun.',
  'final-mitoloji': 'Yunan, Roma, İskandinav, Türk mitolojisinden herkesin duyduğu tanrılar, kahramanlar, yaratıklar.',
  'final-insan-vucudu': 'İnsan vücudu: organlar, kemikler, kaslar, duyular, vücut parçaları. Cevap herkesin bildiği bir organ/parça/kavram; ipucu onun az bilinen, şaşırtıcı ama doğrulanabilir bir özelliğinden gitsin.',
  'final-super-kahramanlar': 'Süper kahramanlar ve kötüler (Marvel, DC ve çok bilinen diğerleri): kahraman adı, gerçek adı, şehri, gücü, eşyası. Cevap herkesin duyduğu bir isim; Türkçe yaygın adı cevap, orijinal adı aliases.',
};
const FINAL_EXTRA = `- UZUNLUK: soru EN FAZLA 85 karakter (boşluk dahil say; 90'ı geçen soru otomatik atılır).
- Cevap 20-30 yaşında HERKESİN duyduğu bir şey olsun; az bilinen kişi/eser/terim seçme.
- Cevap ya da cevabın herhangi bir kelimesi soruda geçmesin.
- Soru TEK CÜMLE, akıcı ve doğal Türkçe. Konunun adını verecek bağlamı atlama: hangi film, oyun, dizi ya da olaydan söz edildiği belli olsun.
- Harfler açıldıkça "aa tabii" dedirtsin: cevap 20-30 yaş herkesin duyduğu bir şey olsun.
- Kabul edilen yazımlar ("aliases"): Türkçe yazım, orijinal yazım ve yaygın kısaltmalar.`;

// ------------------------------------------------------------------ plan

/** Sayı: 10 alan; her birinden aday. Alan → bankadaki klasik kategori (sayı soruları klasik dosyalarında durur). */
const NUMBER_AREAS: { id: string; name: string; cat: string; hint: string }[] = [
  { id: 'vucut', name: 'insan vücudu', cat: 'insan-vucudu', hint: 'kemik, diş, kas, organ sayıları/ölçüleri; tanımı kesin olan değerler' },
  { id: 'hayvan', name: 'hayvanlar', cat: 'hayvanlar', hint: 'diş/bacak/kalp sayısı, gebelik süresi gün olarak (kaynakta tek değer olanlar)' },
  { id: 'uzay', name: 'uzay', cat: 'uzay', hint: 'görev süreleri, uydu/ay sayısı değil (değişir), Apollo görevleri, tanımlı mesafeler, ISS gibi değişen şeylerden kaçın' },
  { id: 'yapi', name: 'yapılar ve mesafeler', cat: 'dunya-cografyasi', hint: 'ünlü yapıların basamak/metre/kat sayısı, köprü açıklıkları, maraton gibi tanımlı mesafeler' },
  { id: 'yemek', name: 'yemek', cat: 'yemek', hint: 'tarifte tanımlı sayılar, standart ölçüler, ünlü ürünlerin tescilli/sabit özellikleri' },
  { id: 'spor', name: 'spor kuralları ve rekorları', cat: 'diger-sporlar', hint: 'saha ölçüleri, kural sayıları (cm, saniye, oyuncu), tarihli kesin sonuçlar; "rekor" kelimesini kullanma' },
  { id: 'sinema', name: 'sinema ve müzik', cat: 'sinema', hint: 'bitmiş dizilerin bölüm sayısı, film süresi dakika, albümdeki şarkı sayısı, piyano tuşları gibi' },
  { id: 'teknoloji', name: 'teknoloji ve internet', cat: 'teknoloji', hint: 'standartlarda tanımlı sayılar (ASCII, IPv4 bit, piksel), ilk ürünlerin sabit özellikleri, tweet karakter sınırının tarihi' },
  { id: 'gundelik', name: 'gündelik hayat', cat: 'genel-bilim', hint: 'iskambil, satranç, zar, Rubik küpü, paralar, takvim, standart kâğıt ölçüleri' },
  { id: 'turkiye', name: 'Türkiye', cat: 'turkiye', hint: 'il sayısı gibi tanımlı sayılar, ünlü yapıların ölçüleri, anayasal/kanuni sabitler, tarihli kesin olaylar' },
];
const NUMBER_PER_AREA = Number(process.env.NUMBER_PER_AREA ?? 16);

/** Diğer sorular: alt kategori → istenen yeni (en fazla). Sıra: final, eğlence, klasik; stoğu az olan önce. */
const OTHER_PLAN: { sub: string; kind: 'final' | 'mcq'; want: number }[] = process.env.PLAN ? JSON.parse(process.env.PLAN) : [
  ...['final-90lar-2000ler', 'final-sehirler', 'final-markalar', 'final-unlu-yapilar', 'final-yemekler', 'final-bilim-insanlari', 'final-yilbasi', 'final-turk-sinemasi', 'final-romanlar', 'final-futbol-efsaneleri'].map((sub) => ({ sub, kind: 'final' as const, want: 5 })),
  { sub: 'internet-kulturu', kind: 'mcq', want: 8 },
  { sub: 'yayincilar', kind: 'mcq', want: 8 },
  { sub: 'turkce-rap', kind: 'mcq', want: 7 },
  { sub: 'reklamlar-markalar', kind: 'mcq', want: 7 },
  { sub: 'turk-pop', kind: 'mcq', want: 6 },
  { sub: 'yarisma-programlari', kind: 'mcq', want: 6 },
  { sub: 'magazin', kind: 'mcq', want: 6 },
  { sub: 'futbol-magazin', kind: 'mcq', want: 6 },
  { sub: 'dizi-karakteri', kind: 'mcq', want: 6 },
  { sub: 'yilbasi', kind: 'mcq', want: 10 },
  { sub: 'diger-sporlar', kind: 'mcq', want: 6 },
  { sub: 'video-oyunlari', kind: 'mcq', want: 6 },
  { sub: 'dunya-tarihi', kind: 'mcq', want: 6 },
  { sub: 'turkiye', kind: 'mcq', want: 6 },
  { sub: 'sanat', kind: 'mcq', want: 6 },
];
const OVERGEN = Number(process.env.OVERGEN ?? 2.2);

// ------------------------------------------------------------------ durum

interface Src { url: string; quote: string; ok?: boolean; why?: string; primary?: boolean }
interface Cand {
  key: string;
  kind: 'number' | 'final' | 'mcq';
  sub: string; // alt kategori (sayıda: alan id)
  q: Record<string, any>;
  sources: Src[];
  stage: 'new' | 'ok' | 'drop';
  reasons: string[];
  review?: Record<string, any>;
  dupOf?: string;
}
interface State { cands: Cand[]; done: Record<string, boolean> }
const load = (): State => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { cands: [], done: {} });
const save = (s: State) => writeFileSync(STATE, JSON.stringify(s, null, 1));
const keyOf = (q: Record<string, any>) => normalize(String(q.question ?? '')) + '|' + String(q.answer ?? q.options?.[q.answerIndex] ?? '');

const AUDIENCE = `Hedef kitle: 20-30 yaş, yılbaşında oynayan Türk arkadaş grubu. Ölçü: cevap açıklanınca "aa evet" ya da "yok artık" dedirtsin. Kimsenin umursamayacağı tarih, isim ve ayrıntı soruları YAZMA. Zor soru tanıdık bir şeyin şaşırtıcı yanını sorar; bilinmeyen bir şeyi sormak zorluk değildir.`;
const COMMON_RULES = `Yasak: "şu an", "şu anki", "en son", "güncel", "hâlâ", "bugün", "nüfus", "rekor" kelimeleri; zamanla değişen bilgi; kaynağa göre değişen değer. Soru en fazla 90 karakter, Türkçe yazım doğru (özel isimler Türkçe yazımıyla).`;

function existingTexts(filter: (q: Question) => boolean, max = 400): string {
  return allQuestions()
    .filter(filter)
    .slice(0, max)
    .map((q) => `- ${q.question}`)
    .join('\n');
}

// ------------------------------------------------------------------ üretim

async function genNumber(st: State) {
  const existing = existingTexts((q) => q.type === 'number');
  const wave = process.env.WAVE ?? '1';
  const tag = wave === '1' ? 'num' : `num${wave}`;
  const areas = NUMBER_AREAS.filter((a) => !st.done[`${tag}:${a.id}`]);
  const taken = st.cands.filter((c) => c.kind === 'number').map((c) => `- ${c.q.question}`).join('\n');
  const feedback =
    wave === '1'
      ? ''
      : `\nÖNCEKİ DENEMEDE ELENME SEBEPLERİ: cevap 20'den küçük; şaşırtmıyor ya da kitleye uzak (kimsenin umursamadığı teknik sayılar); akıl yürütülemez; tanımı/kaynağı tartışmalı değer; tek kaynakta doğrulanan değer. Bunlardan kaçın. Her soru şu testten geçsin: "masada biri tahmin edip cevabı duyunca 'yok artık' der mi?"\nŞU ADAYLAR ZATEN YAZILDI, TEKRAR ETME:\n${taken}`;
  await Promise.all(
    areas.map(async (a) => {
      const prompt = `Bir parti bilgi yarışmasının SAYI TAHMİNİ turu için ${NUMBER_PER_AREA} soru yaz. Alan: ${a.name} (${a.hint}).
${AUDIENCE}
Sayı tahmini kuralları:
- En iyi soru: herkesin bir fikri olduğu ama cevabı duyunca şaşırdığı, akıl yürüterek yaklaşılabilen soru.
- YIL SORUSU YAZMA. "Kaç gün, kaç kilo, kaç metre, kaç tane, kaç dakika, kaç santimetre" gibi farklı türler kullan.
- Cevap TAM SAYI ve TEK bir değer. Birim soruda açıkça yazsın ("kaç metredir?", "kaç tanedir?").
- Kaynağa göre değişen, "yaklaşık/ortalama/civarında" ile verilen ya da yıldan yıla eskiyen değerleri ALMA. Kırılabilecek bir sonuçta soruya yıl/etkinlik koy.
- Cevapların çoğu 10 ile 100.000 arasında olsun (telefonda yazması kolay). Miktar cevabı en az 20.
- ${COMMON_RULES}
- Her soru için webde arama yap ve değeri AYNEN veren İKİ BAĞIMSIZ kaynak bul (farklı siteler; biri Vikipedi olabilir). quote: sayfada aynen geçen, sayıyı içeren kısa ifade. Kaynaklar farklı sayı veriyorsa o soruyu yazma.
- Bankada zaten olan sorulara benzer soru yazma:
${existing}${feedback}
Çıktı yalnız JSON dizisi:
[{"question":"…kaç metredir?","answer":324,"unit":"metre","explanation":"tek cümle, en fazla 80 karakter","difficulty":"easy|medium|hard (tahminin doğruya ne kadar yakın olacağına göre)","topic":"ana konu","sources":[{"url":"https://…","quote":"…"},{"url":"https://…","quote":"…"}]}]`;
      try {
        const raw = await llm('codex', prompt, { web: true, effort: 'medium', timeoutMs: 20 * 60_000 });
        const arr = extractJson<any[]>(raw);
        let added = 0;
        for (const x of arr) {
          const q = { type: 'number', question: String(x.question ?? '').trim(), answer: Number(x.answer), kind: 'quantity', unit: String(x.unit ?? '').trim(), category: a.cat, difficulty: ['easy', 'medium', 'hard'].includes(x.difficulty) ? x.difficulty : 'medium', explanation: String(x.explanation ?? '').trim(), topic: String(x.topic ?? '') };
          const key = keyOf(q);
          if (st.cands.some((c) => c.key === key)) continue;
          st.cands.push({ key, kind: 'number', sub: a.id, q, sources: (Array.isArray(x.sources) ? x.sources : []).slice(0, 3).map((s: any) => ({ url: String(s.url ?? ''), quote: String(s.quote ?? '') })), stage: 'new', reasons: [] });
          added++;
        }
        st.done[`${tag}:${a.id}`] = true;
        save(st);
        console.log(`sayı ${a.id}: ${added} aday`);
      } catch (e) {
        console.log(`sayı ${a.id}: üretim hatası (${(e as Error).message.slice(0, 60)})`);
        if (e instanceof LimitError) throw e;
      }
    }),
  );
}

function subInfo(sub: string) {
  const defs = categoryDefs();
  const d = defs.find((x) => x.id === sub)!;
  const parent = defs.find((x) => x.id === d.parent);
  return { name: d.name, parent: parent?.name ?? '' };
}

async function genOther(st: State) {
  const finals = allQuestions().filter((q) => q.type === 'final');
  const finalAnswers = finals.map((q) => String(q.answer)).join(', ');
  const boardNames = categoryDefs().filter((d) => d.parent === 'final').map((d) => d.name).join(', ');
  const W = process.env.WAVE ? `oth${process.env.WAVE}` : 'oth';
  const jobs = OTHER_PLAN.filter((p) => !st.done[`${W}:${p.sub}`]);
  await Promise.all(
    jobs.map(async (p) => {
      const info = subInfo(p.sub);
      const n = Math.ceil(p.want * OVERGEN);
      const existing = [...readSub(p.sub).map((q) => `- ${q.question}${q.type === 'final' ? ` (${q.answer})` : ''}`), ...st.cands.filter((c) => c.sub === p.sub && c.kind === p.kind).map((c) => `- ${c.q.question}${c.kind === 'final' ? ` (${c.q.answer})` : ''}`)].join('\n');
      const diff = `Zorluk dağılımı yaklaşık %40 kolay, %40 orta, %20 zor. Zorluk = 20-30 yaş üniversiteli ortalama Türk gencinin bilme oranı: kolay ≥ %60, orta %30-60, zor %10-30.`;
      const prompt =
        p.kind === 'final'
          ? `Bir parti bilgi yarışmasının FİNAL turu için "${info.name}" kategorisinde ${n} soru yaz. Finalde şık yok, oyuncu cevabı telefona yazar.
${AUDIENCE}
- Cevap herkesin bildiği, yazımı kolay, 1-3 kelimelik bir şey olsun (rakam ve noktalama yok, en fazla ~20 harf). Yaygın yazım farklarını "aliases"a koy.
- Cevap ya da cevabın bir kelimesi soruda geçmesin; marka/kişi adı soruda cevabı ele vermesin.
- Cevap şu final kategori adlarından biri olmasın: ${boardNames}.
- Bankadaki final cevaplarını tekrar etme: ${finalAnswers}
- Soru bir ipucu bilmecesi gibi olabilir ama tek bir doğru cevabı olsun.
${FINAL_HINTS[p.sub] ? `- Kategoriye özel: ${FINAL_HINTS[p.sub]}\n${FINAL_EXTRA}` : ''}
- ${process.env.FINAL_HARD ? "Zorluk: KOLAY SORU YAZMA. Yaklaşık %40 orta (hedef kitlenin %30-50'si harf yardımı olmadan ilk denemede bilir), %60 zor (%10-30). Zorluk cevapta değil İPUCUNDA: cevap herkesin bildiği şey, ipucu dolaylı, şaşırtıcı ya da az bilinen bir yanından gitsin. Harflerin yarısı açılınca en az %60 bulabilmeli. Tek doğru cevap kalsın." : diff}
- ${COMMON_RULES}
- Her soru için webde ara: cevabı doğrulayan kaynak sayfa (tercihen tr/en Vikipedi) ve sayfada aynen geçen kısa alıntı (quote).
Bankada bu kategoride olan sorular (tekrar etme):
${existing}
Çıktı yalnız JSON dizisi:
[{"question":"…","answer":"…","aliases":["…"],"difficulty":"easy|medium|hard","explanation":"tek cümle ≤ 80 karakter","topic":"ana konu","sources":[{"url":"https://…","quote":"…"}]}]`
          : `Bir parti bilgi yarışması için "${info.parent} / ${info.name}" kategorisinde ${n} çoktan seçmeli soru yaz (4 şık).
${AUDIENCE}
- Çeldiriciler inandırıcı ve doğru cevapla aynı türden olsun. Doğru şık hep en uzunu olmasın. Cevap ya da cevabın belirgin bir kelimesi soruda geçmesin. "Hepsi/hiçbiri" yok.
- Şık en fazla 28 karakter.
- Şarkı sözü sorusu YAZMA.
- Dönem/konu kategoriye uysun.
- ${diff}
- ${COMMON_RULES}
- Her soru için webde ara: cevabı doğrulayan kaynak sayfa (tercihen tr/en Vikipedi) ve sayfada aynen geçen kısa alıntı (quote).
Bankada bu kategoride olan sorular (tekrar etme):
${existing}
Çıktı yalnız JSON dizisi:
[{"question":"…","options":["…","…","…","…"],"answerIndex":0,"difficulty":"easy|medium|hard","explanation":"tek cümle ≤ 80 karakter","topic":"ana konu","sources":[{"url":"https://…","quote":"…"}]}]`;
      try {
        const raw = await llm('codex', prompt, { web: true, effort: 'medium', timeoutMs: 20 * 60_000 });
        const arr = extractJson<any[]>(raw);
        let added = 0;
        for (const x of arr) {
          const q =
            p.kind === 'final'
              ? { type: 'final', category: p.sub, question: String(x.question ?? '').trim(), answer: String(x.answer ?? '').trim(), aliases: (Array.isArray(x.aliases) ? x.aliases : []).map(String).filter((a: string) => a.trim() && normalizeAnswer(a) !== normalizeAnswer(String(x.answer ?? ''))), difficulty: x.difficulty, explanation: String(x.explanation ?? '').trim(), topic: String(x.topic ?? '') }
              : { type: 'mcq', category: p.sub, question: String(x.question ?? '').trim(), options: (x.options ?? []).map((o: any) => String(o).trim()), answerIndex: Number(x.answerIndex), difficulty: x.difficulty, explanation: String(x.explanation ?? '').trim(), topic: String(x.topic ?? '') };
          const key = keyOf(q);
          if (st.cands.some((c) => c.key === key)) continue;
          st.cands.push({ key, kind: p.kind, sub: p.sub, q, sources: (Array.isArray(x.sources) ? x.sources : []).slice(0, 2).map((s: any) => ({ url: String(s.url ?? ''), quote: String(s.quote ?? '') })), stage: 'new', reasons: [] });
          added++;
        }
        st.done[`${W}:${p.sub}`] = true;
        save(st);
        console.log(`${p.sub}: ${added} aday`);
      } catch (e) {
        console.log(`${p.sub}: üretim hatası (${(e as Error).message.slice(0, 60)})`);
        if (e instanceof LimitError) throw e;
      }
    }),
  );
}

// ------------------------------------------------------------------ denetim

const domainOf = (u: string) => {
  try {
    const h = new URL(u).hostname.replace(/^www\./, '').replace(/^(m|mobile)\./, '');
    const parts = h.split('.');
    return parts.slice(-2).join('.') === 'wikipedia.org' ? 'wikipedia.org' : parts.slice(-3).join('.');
  } catch {
    return '';
  }
};
/** Sayının sayfada geçişi: 1234, 1 234 (1.234 / 1,234 normalize sonrası). */
function numberOnPage(text: string, n: number): boolean {
  const s = String(n);
  const grouped = s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return text.includes(` ${s} `) || (grouped !== s && text.includes(` ${grouped} `));
}
const EXTRA_BANNED = [/yaklaşık/iu, /civar/iu, /ortalama/iu, /\bşu an/iu, /\ben son\b/iu, /\bhâlâ\b/iu];

function precheckNumber(q: any): string[] {
  const e: string[] = [];
  if (!Number.isInteger(q.answer) || q.answer <= 0) e.push('cevap tam sayı değil');
  else if (q.answer < 20) e.push('miktar < 20');
  if (!q.question || [...q.question].length > 90) e.push('soru uzun/boş');
  if (!q.unit) e.push('birim yok');
  else {
    const stem = normalize(q.unit).split(' ')[0]!.slice(0, Math.max(3, normalize(q.unit).split(' ')[0]!.length - 2));
    if (!normalize(q.question).includes(stem)) e.push('birim soruda yok');
  }
  for (const re of [...BANNED, ...EXTRA_BANNED]) if (re.test(q.question)) e.push(`yasak ifade ${re.source}`);
  if (/\b(1[0-9]{3}|20[0-9]{2})\b/.test(String(q.answer)) && /yıl/i.test(q.unit)) e.push('yıl sorusu');
  if (q.explanation && [...q.explanation].length > 110) q.explanation = '';
  return e;
}

async function checkNumbers(st: State) {
  const todo = st.cands.filter((c) => c.kind === 'number' && c.stage === 'new' && !c.review);
  // 1) ön denetim + iki bağımsız kaynakta aynı sayı
  for (const c of todo) {
    c.reasons = precheckNumber(c.q);
    if (c.reasons.length) {
      c.stage = 'drop';
      continue;
    }
    const doms = new Set<string>();
    for (const s of c.sources) {
      const p = await fetchPage(s.url);
      s.ok = p.status === 200 && numberOnPage(p.text, c.q.answer);
      s.why = p.status !== 200 ? `HTTP ${p.status}` : s.ok ? '' : 'sayı sayfada yok';
      if (s.ok) doms.add(domainOf(s.url));
    }
    if (doms.size < 2) c.reasons.push('iki bağımsız kaynakta doğrulanmadı');
  }
  save(st);
  // 2) kaynağı eksik kalanlara bir kez ek kaynak arat (Codex, web) ve yeniden getir
  const need = todo.filter((c) => c.stage === 'new' && c.reasons.includes('iki bağımsız kaynakta doğrulanmadı') && !c.q._repaired);
  for (let i = 0; i < need.length; i += 10) {
    const batch = need.slice(i, i + 10);
    const prompt = `Aşağıdaki her soru için cevaptaki sayıyı AYNEN veren iki bağımsız web sayfası bul (farklı siteler). Sayfalar farklı sayı veriyorsa "conflict": true yaz. Bulamazsan boş dizi döndür.
${batch.map((c, k) => `${k + 1}. ${c.q.question} → ${c.q.answer} ${c.q.unit}`).join('\n')}
Çıktı: [{"n":1,"conflict":false,"sources":[{"url":"https://…","quote":"sayıyı içeren alıntı"}]}]`;
    try {
      const arr = extractJson<any[]>(await llm('codex', prompt, { web: true, effort: 'medium', timeoutMs: 20 * 60_000 }));
      for (const r of arr) {
        const c = batch[Number(r.n) - 1];
        if (!c) continue;
        c.q._repaired = true;
        if (r.conflict === true) {
          c.reasons = ['kaynaklar farklı sayı veriyor'];
          c.stage = 'drop';
          continue;
        }
        for (const s of (r.sources ?? []).slice(0, 3)) c.sources.push({ url: String(s.url ?? ''), quote: String(s.quote ?? '') });
        const doms = new Set<string>();
        for (const s of c.sources) {
          if (s.ok === undefined) {
            const p = await fetchPage(s.url);
            s.ok = p.status === 200 && numberOnPage(p.text, c.q.answer);
          }
          if (s.ok) doms.add(domainOf(s.url));
        }
        if (doms.size >= 2) c.reasons = c.reasons.filter((x) => x !== 'iki bağımsız kaynakta doğrulanmadı');
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
    }
    save(st);
  }
  for (const c of todo) if (c.stage === 'new' && c.reasons.length) c.stage = 'drop';
  save(st);
  // 3) inceleme (Claude): önce cevabı görmeden tahmin, sonra kalite ve kalıcılık
  //    3. dalga (Claude yazdı): Codex inceler, ölçü "fikri olur mu, tahminler dağılır mı" + birincil kaynak
  if (st.cands.some((c) => c.kind === 'number' && c.stage === 'new' && !c.review && c.q._wave === 3)) await reviewWave3(st);
  const rev = st.cands.filter((c) => c.kind === 'number' && c.stage === 'new' && !c.review);
  for (let i = 0; i < rev.length; i += 12) {
    const batch = rev.slice(i, i + 12);
    const prompt = `Bir yılbaşı parti yarışmasının sayı tahmini sorularını değerlendir. ${AUDIENCE}
Her soru için:
- guess: cevabı görmeden önce senin tahminin (sayı)
- contested: değer kaynağa/tanıma göre değişiyor ya da tartışmalıysa true
- changes: değer zamanla değişebilirse (rekor kırılabilir, yeni bölüm, yeni bina vb.) ve soruda bunu sabitleyen yıl/etkinlik yoksa true
- unitClear: birim ve ne sorulduğu tek anlamlıysa true
- surprise: 1-5, cevap duyulunca "yok artık" etkisi
- reason: 1-5, akıl yürüterek yaklaşılabilir mi
- party: 1-5, 20-30 yaş arkadaş grubu umursar mı
- wrongValue: verilen cevabın bildiğin gerçek değerle çeliştiğini düşünüyorsan true
Sorular (cevaplar en sonda ayrı listede; önce guess değerlerini sorulara bakarak belirle):
${batch.map((c, k) => `${k + 1}. ${c.q.question} (birim: ${c.q.unit})`).join('\n')}
Cevaplar: ${batch.map((c, k) => `${k + 1}=${c.q.answer}`).join(', ')}
Çıktı: [{"n":1,"guess":0,"contested":false,"changes":false,"unitClear":true,"surprise":4,"reason":4,"party":4,"wrongValue":false}]`;
    try {
      const arr = extractJson<any[]>(await llm('opus', prompt, { timeoutMs: 10 * 60_000 }));
      for (const r of arr) {
        const c = batch[Number(r.n) - 1];
        if (!c) continue;
        c.review = r;
        const why: string[] = [];
        if (r.contested) why.push('tartışmalı değer');
        if (r.changes) why.push('zamanla değişir');
        if (r.unitClear === false) why.push('birim belirsiz');
        if (r.wrongValue) why.push('değer şüpheli');
        if (Number(r.surprise) < 3) why.push('şaşırtmıyor');
        if (Number(r.reason) < 3) why.push('akıl yürütülemez');
        if (Number(r.party) < 3) why.push('eğlence puanı düşük');
        // zorluk: tahminin doğruya oranı
        const g = Number(r.guess);
        if (Number.isFinite(g) && g > 0) {
          const ratio = Math.max(g, c.q.answer) / Math.min(g, c.q.answer);
          c.q.difficulty = ratio <= 1.25 ? 'easy' : ratio <= 2 ? 'medium' : 'hard';
        }
        c.reasons = why;
        c.stage = why.length ? 'drop' : 'ok';
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`sayı inceleme partisi başarısız (${i / 12 + 1})`);
    }
    save(st);
  }
}

async function checkOthers(st: State) {
  const todo = st.cands.filter((c) => c.kind !== 'number' && c.stage === 'new' && !c.review);
  // 1) ön denetim + kaynak
  for (const c of todo) {
    const q = c.q;
    const r: string[] = [];
    if (c.kind === 'mcq') {
      if (!['easy', 'medium', 'hard'].includes(q.difficulty)) q.difficulty = 'medium';
      r.push(...precheck(q as Draft));
      const lens = (q.options ?? []).map((o: string) => [...o].length);
      if (lens.length === 4 && lens[q.answerIndex] === Math.max(...lens) && lens.filter((l: number) => l === Math.max(...lens)).length === 1) c.q._longest = true;
      const leak = partialLeak(q.question, q.options?.[q.answerIndex] ?? '');
      if (leak && categoryDefs().find((d) => d.id === c.sub)?.parent && isFun(c.sub)) r.push('cevap soruda ipucu');
      if (normalize(q.question).includes(` ${normalize(q.options?.[q.answerIndex] ?? '')} `)) r.push('cevap soruda');
    } else {
      if (!q.question || [...q.question].length > 90) r.push('soru uzun/boş');
      if (!q.answer || /\d/.test(q.answer) || [...q.answer].length > 24 || q.answer.split(/\s+/).length > 3) r.push('final cevabı uygun değil');
      for (const re of BANNED) if (re.test(q.question)) r.push(`yasak ifade ${re.source}`);
      for (const a of [q.answer, ...(q.aliases ?? [])]) if (partialLeak(q.question, a)) r.push('cevap soruda ipucu');
    }
    for (const re of EXTRA_BANNED) if (re.test(q.question)) r.push(`yasak ifade ${re.source}`);
    if (q.explanation && [...q.explanation].length > 110) q.explanation = '';
    // kaynak: sayfa açılmalı, cevap sayfada geçmeli (ek toleranslı)
    const ans = c.kind === 'mcq' ? q.options?.[q.answerIndex] ?? '' : q.answer;
    let srcOk = false;
    for (const s of c.sources) {
      const p = await fetchPage(s.url);
      // cevap kökü sayfada ya da üreticinin alıntısı sayfada aynen (en az 4 kelime; en.wikipedia'da Türkçe cevap geçmez)
      const quote = normalize(s.quote ?? '');
      const quoteOn = quote.split(' ').length >= 4 && p.text.includes(` ${quote} `);
      s.ok = p.status === 200 && (rootMatch(p.text, ans) || quoteOn || (c.kind === 'final' && (q.aliases ?? []).some((a: string) => rootMatch(p.text, a))));
      if (s.ok) {
        srcOk = true;
        q.source = s.url;
        break;
      }
    }
    if (!srcOk) r.push('kaynakta doğrulanmadı');
    c.reasons = [...new Set(r)];
    if (c.reasons.length) c.stage = 'drop';
  }
  save(st);
  // 2) kör doğrulama (Claude; üretici Codex). mcq: şıklı, cevapsız. final: şıksız serbest cevap.
  const mcq = st.cands.filter((c) => c.kind === 'mcq' && c.stage === 'new' && !c.review);
  for (let i = 0; i < mcq.length; i += 12) {
    const batch = mcq.slice(i, i + 12);
    try {
      const vs = await blindVerify('opus', batch.map((c) => c.q as Draft));
      batch.forEach((c, k) => {
        const v = vs[k];
        const why: string[] = [];
        if (!v) why.push('doğrulayıcı cevap vermedi');
        else {
          if (normalize(String(v.answer ?? '')) !== normalize(c.q.options[c.q.answerIndex])) why.push('kör çözüm uyuşmadı');
          if (!(Number(v.confidence) >= 4)) why.push(`güven ${v.confidence}`);
          if (v.multipleDefensible) why.push('birden fazla şık savunulabilir');
          if (v.timeSensitive) why.push('zamana bağlı');
          const d = difficultyFromPct(Number(v.knowPct));
          if (d === 'obscure') why.push('çok bilinmez');
          else if (Number.isFinite(Number(v.knowPct))) c.q.difficulty = d;
        }
        c.review = v ?? { none: true };
        c.reasons = why;
        c.stage = why.length ? 'drop' : 'new';
      });
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`kör doğrulama partisi başarısız (${i / 12 + 1})`);
    }
    save(st);
  }
  const fin = st.cands.filter((c) => c.kind === 'final' && c.stage === 'new' && !c.review);
  for (let i = 0; i < fin.length; i += 12) {
    const batch = fin.slice(i, i + 12);
    const prompt = `Aşağıdaki final sorularını cevap anahtarı olmadan çöz (şık yok, cevabı yaz). Her biri için:
- answer: cevabın (1-3 kelime)
- confidence: 1-5
- multiple: birden fazla cevap uyuyorsa true
- knowPct: 20-30 yaş üniversiteli ortalama Türk gencinin bu soruyu bilme oranı (%)
${batch.map((c, k) => `${k + 1}. [${subInfo(c.sub).name}] ${c.q.question}`).join('\n')}
Çıktı: [{"n":1,"answer":"…","confidence":5,"multiple":false,"knowPct":40}]`;
    try {
      const arr = extractJson<any[]>(await llm('opus', prompt, { timeoutMs: 10 * 60_000 }));
      batch.forEach((c, k) => {
        const v = arr.find((a) => Number(a.n) === k + 1);
        const why: string[] = [];
        if (!v) why.push('doğrulayıcı cevap vermedi');
        else {
          const got = normalizeAnswer(String(v.answer ?? ''));
          const keys = [c.q.answer, ...(c.q.aliases ?? [])].map((a: string) => normalizeAnswer(a));
          if (!keys.includes(got)) why.push('kör çözüm uyuşmadı');
          if (!(Number(v.confidence) >= 4)) why.push(`güven ${v.confidence}`);
          if (v.multiple) why.push('birden fazla cevap uyuyor');
          const d = difficultyFromPct(Number(v.knowPct));
          if (d === 'obscure') why.push('çok bilinmez');
          else if (Number.isFinite(Number(v.knowPct))) c.q.difficulty = d;
        }
        c.review = v ?? { none: true };
        c.reasons = why;
        c.stage = why.length ? 'drop' : 'new';
      });
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`final doğrulama partisi başarısız (${i / 12 + 1})`);
    }
    save(st);
  }
  // 3) kalite incelemesi (Claude, cevap görünür): parti ölçüsü, çeldirici, dönem
  const q2 = st.cands.filter((c) => c.kind !== 'number' && c.stage === 'new' && c.review && !c.review.party);
  for (let i = 0; i < q2.length; i += 15) {
    const batch = q2.slice(i, i + 15);
    const prompt = `Yılbaşı parti yarışması soru incelemesi. ${AUDIENCE}
Her soru için:
- party: 1-5 (cevap açıklanınca tepki verirler mi; 1 = kimsenin umursamayacağı ayrıntı)
- fits: soru kategorisine (ve varsa dönemine) uyuyorsa true
- distractorsOk: (şıklı) çeldiriciler inandırıcı ve aynı türdense true; finalde cevap 1-3 kelime, yazımı kolay ve herkesin bildiği bir şeyse true
- stale: zamanla eskiyecek bir ifade/bilgi varsa true
- turkishOk: soru tek cümle, akıcı ve yazım/anlatım bakımından doğru Türkçeyse true
- contextOk: konunun (film, oyun, dizi, olay) hangisi olduğu soruda belliyse true
${batch.map((c, k) => `${k + 1}. [${subInfo(c.sub).parent} / ${subInfo(c.sub).name}] ${c.q.question}${c.kind === 'mcq' ? `\n   Şıklar: ${c.q.options.join(' | ')} · Doğru: ${c.q.options[c.q.answerIndex]}` : `\n   Cevap: ${c.q.answer}`}`).join('\n')}
Çıktı: [{"n":1,"party":4,"fits":true,"distractorsOk":true,"stale":false,"turkishOk":true,"contextOk":true}]`;
    try {
      const arr = extractJson<any[]>(await llm('opus', prompt, { timeoutMs: 10 * 60_000 }));
      batch.forEach((c, k) => {
        const v = arr.find((a) => Number(a.n) === k + 1);
        if (!v) return;
        c.review = { ...c.review, party: Number(v.party), fits: v.fits, distractorsOk: v.distractorsOk, stale: v.stale };
        const why: string[] = [];
        if (Number(v.party) < 3) why.push('eğlence puanı düşük');
        if (v.fits === false) why.push('kategoriye uymuyor');
        if (v.distractorsOk === false) why.push(c.kind === 'mcq' ? 'çeldirici zayıf' : 'final cevabı uygun değil');
        if (v.stale) why.push('eskiyen ifade');
        if (v.turkishOk === false) why.push('Türkçe/anlatım');
        if (v.contextOk === false) why.push('bağlam eksik');
        c.reasons = why;
        c.stage = why.length ? 'drop' : 'ok';
      });
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`kalite incelemesi partisi başarısız (${i / 15 + 1})`);
    }
    save(st);
  }
}

const FUN_PARENTS = new Set(categoryDefs().filter((d) => !d.parent && (d as any).round === 'fun').map((d) => d.id));
function isFun(sub: string) {
  const d = categoryDefs().find((x) => x.id === sub);
  return !!d && FUN_PARENTS.has(String(d.parent));
}

// ------------------------------------------------------------------ tekrar (anlamca)

const STOP = new Set(['hangi', 'hangisi', 'nedir', 'kimdir', 'kac', 'kactir', 'bir', 've', 'ile', 'mi', 'de', 'da', 'olan', 'bu', 'su', 'icin', 'en', 'olarak', 'tane', 'metre', 'yil', 'yilinda']);
const words = (s: string) => new Set(normalize(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.slice(0, 5)));
const overlap = (a: Set<string>, b: Set<string>) => {
  let i = 0;
  for (const w of a) if (b.has(w)) i++;
  return i / Math.max(1, Math.min(a.size, b.size));
};

async function dups(st: State) {
  const bank = allQuestions().map((q) => ({ id: q.id, text: q.question, ans: String((q as any).answer ?? q.options?.[q.answerIndex] ?? '') }));
  const rf = join(REVIEW, 'removed.json');
  const removed = existsSync(rf) ? (JSON.parse(readFileSync(rf, 'utf8')) as any[]).filter((r) => r.question).map((r) => ({ id: `removed:${r.id}`, text: String(r.question), ans: String(r.answer ?? '') })) : [];
  const ok = st.cands.filter((c) => c.stage === 'ok' && !c.dupOf);
  const pool = [...bank, ...removed];
  const pairs: { c: Cand; other: { id: string; text: string; ans: string } }[] = [];
  ok.forEach((c, i) => {
    const w = words(c.q.question);
    const ans = normalize(String(c.q.answer ?? c.q.options?.[c.q.answerIndex] ?? ''));
    const others = [...pool, ...ok.slice(0, i).map((o) => ({ id: `new:${o.key}`, text: o.q.question, ans: String(o.q.answer ?? o.q.options?.[o.q.answerIndex] ?? '') }))];
    const hits = others
      .map((o) => ({ o, s: overlap(w, words(o.text)) + (ans && normalize(o.ans) === ans ? 0.35 : 0) }))
      .filter((x) => x.s >= 0.45)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3);
    for (const h of hits) pairs.push({ c, other: h.o });
  });
  console.log(`tekrar adayı çift: ${pairs.length}`);
  for (let i = 0; i < pairs.length; i += 25) {
    const batch = pairs.slice(i, i + 25);
    const prompt = `Her çiftte iki bilgi yarışması sorusu var. Aynı bilgiyi soruyorlarsa ya da birinin cevabı diğerini ele veriyorsa "same": true.
${batch.map((p, k) => `${k + 1}. A: ${p.c.q.question} [${p.c.q.answer ?? p.c.q.options?.[p.c.q.answerIndex]}]\n   B: ${p.other.text} [${p.other.ans}]`).join('\n')}
Çıktı: [{"n":1,"same":false}]`;
    try {
      const arr = extractJson<any[]>(await llm('codex', prompt, { effort: 'low' }));
      for (const r of arr) {
        const p = batch[Number(r.n) - 1];
        if (p && r.same === true && !p.c.dupOf) {
          p.c.dupOf = p.other.id;
          p.c.stage = 'drop';
          p.c.reasons = [p.other.id.startsWith('removed:') ? 'atılanlar listesinde var' : p.other.id.startsWith('new:') ? 'yeni sorular arasında tekrar' : 'bankada var'];
        }
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`tekrar partisi başarısız (${i / 25 + 1})`);
    }
    save(st);
  }
}

// ------------------------------------------------------------------ seçim

/** 3. dalga: sayı sorularını Claude yazar (web), Codex inceler. Yıl sorusu yok, cevap ≥ 20. */
const WAVE3_AREAS: { id: string; name: string; cat: string; n: number; hint: string }[] = [
  { id: 'gundelik', name: 'gündelik hayat', cat: 'genel-bilim', n: 14, hint: 'evdeki ve sokaktaki tanıdık şeylerin standart sayıları/ölçüleri (oyunlar, paralar, kâğıt, trafik, spor salonu, ulaşım)' },
  { id: 'yemek', name: 'yemek', cat: 'yemek', n: 12, hint: 'ünlü ürün ve yemeklerin tescilli/sabit ölçüleri, resmi tarif ve standartlardaki sayılar' },
  { id: 'hayvan', name: 'hayvanlar', cat: 'hayvanlar', n: 12, hint: 'tanıdık hayvanların sayılabilir özellikleri (diş, ayak, yumurta, gebelik günü), resmi kayıtlı değerler' },
  { id: 'turkiye', name: 'Türkiye', cat: 'turkiye', n: 12, hint: 'kanunla/resmi olarak sabit sayılar, ünlü yapıların resmi ölçüleri, tarihli kesin olaylar (yıl sorma)' },
  { id: 'spor', name: 'spor kuralları ve rekorları', cat: 'diger-sporlar', n: 12, hint: 'resmi kural kitabındaki ölçüler ve sayılar, tarihli kesin maç/turnuva sonuçları; "rekor" kelimesini kullanma' },
  { id: 'yapi', name: 'yapılar ve mesafeler', cat: 'dunya-cografyasi', n: 12, hint: 'ünlü yapıların resmi basamak/metre/oda/pencere sayıları, resmi tanımlı mesafeler' },
  { id: 'teknoloji', name: 'teknoloji ve internet', cat: 'teknoloji', n: 6, hint: 'standartlarda tanımlı sayılar, ilk ürünlerin sabit özellikleri' },
  { id: 'uzay', name: 'uzay', cat: 'uzay', n: 6, hint: 'tamamlanmış görevlerin kesin sayıları (gün, kişi), tanımlı sabitler' },
  { id: 'vucut', name: 'insan vücudu', cat: 'insan-vucudu', n: 6, hint: 'kemik sayısı DIŞINDA tanımı kesin sayılar' },
  { id: 'sinema', name: 'sinema ve müzik', cat: 'sinema', n: 6, hint: 'dizi bölüm sayısı ve film süresi DIŞINDA kesin sayılar (çalgıların tel/tuş sayısı, ödül sayıları gibi tarihli kesin değerler)' },
];

async function genNumberClaude(st: State) {
  const existing = existingTexts((q) => q.type === 'number');
  const taken = st.cands.filter((c) => c.kind === 'number').map((c) => `- ${c.q.question}`).join('\n');
  const areas = WAVE3_AREAS.filter((a) => !st.done[`num3:${a.id}`]);
  await Promise.all(
    areas.map(async (a) => {
      const prompt = `Bir yılbaşı parti yarışmasının SAYI TAHMİNİ turu için ${a.n} soru yaz. Alan: ${a.name} (${a.hint}).
${AUDIENCE}
Ölçü: 20-30 yaşında birinin bu soru hakkında BİR FİKRİ olsun ve masadaki tahminler BİRBİRİNDEN FARKLI çıksın (biri 50 der, biri 500). Kimsenin hiç fikri olmadığı teknik sayılar ya da herkesin aynı tahmini yapacağı sayılar olmasın.
Kurallar:
- YIL SORUSU YAZMA. Dizi bölüm sayısı, film süresi ve kemik sayısı sorma.
- Cevap TAM SAYI, TEK değer ve EN AZ 20. Çoğu 20 ile 100.000 arasında. Birim soruda açıkça yazsın.
- Kaynağa göre değişen, "yaklaşık/ortalama/civarında" ile verilen ya da yıldan yıla eskiyen değer ALMA. Kırılabilecek sonuçta soruya yıl/etkinlik koy.
- ${COMMON_RULES}
- Webde ara. Her soru için iki kaynak: 1) RESMİ ya da BİRİNCİL kaynak (kurumun, federasyonun, üreticinin, yapının resmi sitesi, kanun/standart metni), 2) ondan BAĞIMSIZ ikinci kaynak (farklı site). quote: sayfada aynen geçen, sayıyı içeren kısa ifade. Kaynaklar farklı sayı veriyorsa o soruyu yazma.
- Bankada olan ve daha önce yazılmış sorulara benzer soru yazma:
${existing}
${taken}
Çıktı yalnız JSON dizisi:
[{"question":"…kaç tanedir?","answer":64,"unit":"…","explanation":"tek cümle, en fazla 80 karakter","topic":"ana konu","sources":[{"url":"https://resmi…","quote":"…","primary":true},{"url":"https://…","quote":"…","primary":false}]}]`;
      try {
        const raw = await llm('opus', prompt, { web: true, timeoutMs: 30 * 60_000 });
        const arr = extractJson<any[]>(raw);
        let added = 0;
        for (const x of arr) {
          const q = { type: 'number', question: String(x.question ?? '').trim(), answer: Number(x.answer), kind: 'quantity', unit: String(x.unit ?? '').trim(), category: a.cat, difficulty: 'medium', explanation: String(x.explanation ?? '').trim(), topic: String(x.topic ?? ''), _wave: 3 };
          const key = keyOf(q);
          if (st.cands.some((c) => c.key === key)) continue;
          st.cands.push({ key, kind: 'number', sub: a.id, q, sources: (Array.isArray(x.sources) ? x.sources : []).slice(0, 3).map((s: any) => ({ url: String(s.url ?? ''), quote: String(s.quote ?? ''), primary: s.primary === true }) as Src), stage: 'new', reasons: [] });
          added++;
        }
        st.done[`num3:${a.id}`] = true;
        save(st);
        console.log(`sayı3 ${a.id}: ${added} aday`);
      } catch (e) {
        console.log(`sayı3 ${a.id}: üretim hatası (${(e as Error).message.slice(0, 60)})`);
        if (e instanceof LimitError) throw e;
      }
    }),
  );
}

/** 3. dalga incelemesi (Codex, web): fikir + dağılım, birincil kaynak, çelişen kaynak, kalıcılık. Zorluk: kör tahminin doğruya oranı. */
async function reviewWave3(st: State) {
  const rev = st.cands.filter((c) => c.kind === 'number' && c.stage === 'new' && !c.review && c.q._wave === 3);
  for (let i = 0; i < rev.length; i += 8) {
    const batch = rev.slice(i, i + 8);
    const prompt = `Yılbaşı parti yarışmasının sayı tahmini sorularını denetle. Hedef kitle 20-30 yaş Türk arkadaş grubu.
Her soru için:
- guess: cevabı görmeden önceki tahminin (sayı; önce sorulara bak, cevap listesi en sonda)
- idea: 1-5, 20-30 yaşında birinin bu soru hakkında bir fikri olur mu
- spread: 1-5, masadaki tahminler birbirinden farklı çıkar mı (5 = çok farklı)
- primaryOk: verilen kaynaklardan biri bu bilgi için resmi ya da birincil kaynak mı (webde kontrol et)
- conflict: güvenilir kaynaklar farklı bir sayı veriyor mu (webde kontrol et)
- changes: değer zamanla değişebilir ve soruda bunu sabitleyen yıl/etkinlik yok mu
- unitClear: ne sorulduğu ve birim tek anlamlı mı
- wrongValue: verilen cevap gerçek değerle çelişiyor mu
${batch.map((c, k) => `${k + 1}. ${c.q.question} (birim: ${c.q.unit})\n   Kaynaklar: ${c.sources.map((s) => s.url).join(' , ')}`).join('\n')}
Cevaplar: ${batch.map((c, k) => `${k + 1}=${c.q.answer}`).join(', ')}
Çıktı: [{"n":1,"guess":0,"idea":4,"spread":4,"primaryOk":true,"conflict":false,"changes":false,"unitClear":true,"wrongValue":false}]`;
    try {
      const arr = extractJson<any[]>(await llm('codex', prompt, { web: true, effort: 'medium', timeoutMs: 20 * 60_000 }));
      for (const r of arr) {
        const c = batch[Number(r.n) - 1];
        if (!c) continue;
        c.review = { ...r, by: 'codex' };
        const why: string[] = [];
        if (Number(r.idea) < 3) why.push('fikri olmaz');
        if (Number(r.spread) < 3) why.push('tahminler dağılmaz');
        if (r.primaryOk !== true) why.push('birincil kaynak yok');
        if (r.conflict) why.push('kaynaklar farklı sayı veriyor');
        if (r.changes) why.push('zamanla değişir');
        if (r.unitClear === false) why.push('birim belirsiz');
        if (r.wrongValue) why.push('değer şüpheli');
        const g = Number(r.guess);
        if (Number.isFinite(g) && g > 0) {
          const ratio = Math.max(g, c.q.answer) / Math.min(g, c.q.answer);
          c.q.difficulty = ratio <= 1.25 ? 'easy' : ratio <= 2 ? 'medium' : 'hard';
        }
        c.reasons = why;
        c.stage = why.length ? 'drop' : 'ok';
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
      console.log(`sayı3 inceleme partisi başarısız (${i / 8 + 1})`);
    }
    save(st);
  }
}

function select(st: State) {
  const dry = !!process.env.DRY;
  const out: any[] = [];
  const bankFinals = new Set(allQuestions().filter((q) => q.type === 'final').flatMap((q) => [String((q as any).answer), ...(((q as any).aliases ?? []) as string[])].map(normalizeAnswer)));
  // sayı: alan başına en fazla %15 (yeni sayıların), ≥ 10 ve ≤ 100.000 öncelikli. Bankaya önceden girmiş adaylar atlanır.
  const inBank = new Set(allQuestions().map((q) => normalize(q.question)));
  const nums = shuffled(st.cands.filter((c) => c.kind === 'number' && c.stage === 'ok' && !inBank.has(normalize(c.q.question))));
  const bankNum = allQuestions().filter((q) => q.type === 'number').length;
  const wantNum = Math.max(0, Number(process.env.NUMBER_TOTAL ?? 124) - bankNum);
  const cap = Math.max(1, Math.ceil(Math.min(wantNum, nums.length) * 0.15));
  const per = new Map<string, number>();
  const pickedNum: Cand[] = [];
  const score = (c: Cand) => (c.q.answer <= 100000 ? 0 : 1) * 10 - (Number(c.review?.surprise ?? 0) + Number(c.review?.party ?? 0) + Number(c.review?.idea ?? 0) + Number(c.review?.spread ?? 0));
  for (const c of nums.sort((a, b) => score(a) - score(b))) {
    if (pickedNum.length >= wantNum) break;
    if ((per.get(c.sub) ?? 0) >= cap) continue;
    per.set(c.sub, (per.get(c.sub) ?? 0) + 1);
    pickedNum.push(c);
  }
  for (const c of nums) if (!pickedNum.includes(c)) (c.reasons = ['seçilmedi (alan sınırı/hedef doldu)']), (c.stage = 'drop');
  // diğerleri: alt kategori başına plan kadar, 40/40/20'ye yakın; final cevapları bankada tekil (ONLY=number: atla)
  const pickedOther: Cand[] = [];
  for (const p of process.env.ONLY === 'number' ? [] : OTHER_PLAN) {
    const list = st.cands.filter((c) => c.sub === p.sub && c.stage === 'ok');
    const want = { easy: Math.round(p.want * 0.4), medium: Math.round(p.want * 0.4), hard: p.want - 2 * Math.round(p.want * 0.4) };
    const chosen: Cand[] = [];
    const seenAns = new Set<string>();
    const okFinal = (c: Cand) => c.kind !== 'final' || (!bankFinals.has(normalizeAnswer(c.q.answer)) && !seenAns.has(normalizeAnswer(c.q.answer)));
    for (const d of ['hard', 'easy', 'medium'] as Difficulty[])
      for (const c of list.filter((x) => x.q.difficulty === d)) {
        if (chosen.filter((x) => x.q.difficulty === d).length >= want[d] || !okFinal(c)) continue;
        chosen.push(c);
        if (c.kind === 'final') seenAns.add(normalizeAnswer(c.q.answer));
      }
    // eksik zorluk komşudan dolar (zorluk etiketi değişmez)
    for (const c of list) {
      if (chosen.length >= p.want) break;
      if (!chosen.includes(c) && okFinal(c)) {
        chosen.push(c);
        if (c.kind === 'final') seenAns.add(normalizeAnswer(c.q.answer));
      }
    }
    for (const c of list) if (!chosen.includes(c)) (c.reasons = ['seçilmedi (hedef doldu)']), (c.stage = 'drop');
    pickedOther.push(...chosen);
  }
  // doğru şık konumu dengeli; en uzun şık doğru olanları karıştırmaz (validator oranı denetler)
  let pos = 0;
  const bySub = new Map<string, Question[]>();
  for (const c of [...pickedNum, ...pickedOther]) {
    const sub = c.kind === 'number' ? c.q.category : c.sub;
    if (!bySub.has(sub)) bySub.set(sub, readSub(sub));
  }
  const newOut: Question[] = [];
  for (const c of [...pickedNum, ...pickedOther]) {
    const sub = c.kind === 'number' ? c.q.category : c.sub;
    const list = bySub.get(sub)!;
    const id = nextIds(sub, [...list, ...newOut], 1)[0]!;
    let q: any;
    if (c.kind === 'number') q = { id, category: sub, type: 'number', question: c.q.question, answer: c.q.answer, kind: 'quantity', unit: c.q.unit, difficulty: c.q.difficulty, explanation: c.q.explanation || undefined, source: c.sources.find((s) => s.ok)?.url };
    else if (c.kind === 'final') q = { id, category: sub, type: 'final', question: c.q.question, answer: c.q.answer, aliases: c.q.aliases?.length ? c.q.aliases : undefined, difficulty: c.q.difficulty, explanation: c.q.explanation || undefined, source: c.q.source };
    else {
      const correct = c.q.options[c.q.answerIndex];
      const wrong = shuffled(c.q.options.filter((_: string, i: number) => i !== c.q.answerIndex));
      const at = pos++ % 4;
      const options = [...wrong.slice(0, at), correct, ...wrong.slice(at)];
      q = { id, category: sub, type: 'mcq', question: c.q.question, options, answerIndex: at, difficulty: c.q.difficulty, explanation: c.q.explanation || undefined, source: c.q.source };
    }
    for (const k of Object.keys(q)) if (q[k] === undefined) delete q[k];
    list.push(q);
    newOut.push(q);
    out.push({ ...q, cevap: c.kind === 'mcq' ? q.options[q.answerIndex] : q.answer, birim: c.kind === 'number' ? q.unit : undefined, kaynaklar: c.kind === 'number' ? c.sources.filter((s) => s.ok).map((s) => s.url) : [q.source] });
  }
  if (!dry) {
    for (const [sub, list] of bySub) writeSub(sub, list);
    writeFileSync(join(DIR, 'new-questions.json'), JSON.stringify(out, null, 2) + '\n');
  }
  save(st);
  const reasons = new Map<string, number>();
  for (const c of st.cands.filter((x) => x.stage === 'drop')) for (const r of c.reasons.length ? c.reasons : ['?']) reasons.set(r.replace(/ \d+$/, ''), (reasons.get(r.replace(/ \d+$/, '')) ?? 0) + 1);
  const rep = {
    üretilen: st.cands.length,
    üretilenSayı: st.cands.filter((c) => c.kind === 'number').length,
    eklenenSayı: pickedNum.length,
    eklenenDiğer: pickedOther.length,
    eklenenFinal: pickedOther.filter((c) => c.kind === 'final').length,
    elenen: st.cands.filter((c) => c.stage === 'drop').length,
    alan: Object.fromEntries(per),
    sebepler: Object.fromEntries([...reasons].sort((a, b) => b[1] - a[1])),
    altKategori: Object.fromEntries(OTHER_PLAN.map((p) => [p.sub, pickedOther.filter((c) => c.sub === p.sub).length])),
  };
  writeFileSync(join(DIR, 'report.json'), JSON.stringify(rep, null, 1));
  console.log(JSON.stringify(rep));
}

function status(st: State) {
  const by = (k: Cand['kind']) => {
    const l = st.cands.filter((c) => c.kind === k);
    return { aday: l.length, yeni: l.filter((c) => c.stage === 'new').length, ok: l.filter((c) => c.stage === 'ok').length, drop: l.filter((c) => c.stage === 'drop').length };
  };
  console.log(JSON.stringify({ number: by('number'), final: by('final'), mcq: by('mcq'), usage }));
}

/** Düzeltilebilir sebeple düşenleri yeniden sıraya alır: yalnız kaynak eşleşmesi tutmayanlar; 90 karakteri aşan final soruları kısaltılır. */
async function recheck(st: State) {
  let n = 0;
  const reset = (c: Cand) => {
    c.stage = 'new';
    c.reasons = [];
    delete c.review;
    for (const s2 of c.sources) delete s2.ok;
    n++;
  };
  for (const c of st.cands) if (c.kind !== 'number' && c.stage === 'drop' && c.reasons.length === 1 && c.reasons[0] === 'kaynakta doğrulanmadı') reset(c);
  const long = st.cands.filter((c) => c.kind === 'final' && c.stage === 'drop' && c.reasons.includes('soru uzun/boş') && c.reasons.every((r) => r === 'soru uzun/boş' || r === 'kaynakta doğrulanmadı') && [...String(c.q.question)].length > 90);
  for (let i = 0; i < long.length; i += 20) {
    const batch = long.slice(i, i + 20);
    const prompt = `Aşağıdaki yarışma sorularını anlamı ve tek doğru cevabı koruyarak EN FAZLA 85 karaktere kısalt. Cevabı ya da cevabın bir kelimesini soruya ekleme. Türkçe yazım doğru olsun.
${batch.map((c, k) => `${k + 1}. ${c.q.question}`).join('\n')}
Çıktı: [{"n":1,"question":"…"}]`;
    try {
      const arr = extractJson<any[]>(await llm('codex', prompt, { effort: 'low' }));
      for (const r of arr) {
        const c = batch[Number(r.n) - 1];
        const t = String(r.question ?? '').trim();
        if (c && t && [...t].length <= 90) {
          c.q.question = t;
          reset(c);
        }
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
    }
  }
  save(st);
  console.log(`yeniden denetime alınan: ${n}`);
}

const cmd = process.argv[2];
const st = load();
try {
  if (cmd === 'gen-number3') await genNumberClaude(st);
  else if (cmd === 'gen-number') await genNumber(st);
  else if (cmd === 'gen-other') await genOther(st);
  else if (cmd === 'check') {
    await checkNumbers(st);
    await checkOthers(st);
  }  else if (cmd === 'dups') await dups(st);
  else if (cmd === 'recheck') await recheck(st);
  else if (cmd === 'select') select(st);
  status(st);
} catch (e) {
  save(st);
  if (e instanceof LimitError) {
    console.log('MODEL SINIRI: durum kaydedildi, aynı komutla devam edilir');
    process.exit(3);
  }
  throw e;
}
