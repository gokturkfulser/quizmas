// LLM soru üretimi + kör çapraz doğrulama (Başkentler/Bayraklar hariç tüm alt kategoriler).
// Üretici alt kategoriye göre dönüşümlü: Codex ya da Claude Opus. Doğrulayıcı her zaman diğeri.
// Akış (alt kategori başına, en fazla MAX_ROUNDS tur):
//   açık (hedef − mevcut, zorluk bazında) → 10'luk batch üret → ön denetim (şema, uzunluk, yasak ifade,
//   tekrar, konu sınırı) → kör doğrulama (cevap anahtarsız, şıklar karışık; emoji'de önce şıksız tahmin)
//   + kaynak kontrolü (URL 200 + cevap sayfada) → karar (flag / kabul, 1 seviye farkta "orta").
//   Flag'lenenler data/review/flagged.json'a; yerine yenisi üretilir.
// Kullanım: npx tsx scripts/gen/llm.ts [alt-kategori …] [--dry]
//   PROGRESS_TG=<tg.py yolu> → her 3 alt kategoride bir tek satırlık ilerleme (yalnızca sayılar).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DIFFICULTIES, type Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { normalize } from '../validate-questions.js';
import {
  CACHE,
  Dedupe,
  allQuestions,
  appendFlagged,
  blindVerify,
  categoryDefs,
  checkSource,
  countBy,
  decide,
  extractJson,
  llm,
  log,
  longestIsCorrect,
  nextIds,
  notify,
  precheck,
  readSub,
  realSubs,
  targetFor,
  usage,
  writeSub,
  type Draft,
  type FlagRecord,
  type Model,
  type Verdict,
} from './common.js';

const MAX_ROUNDS = Number(process.env.MAX_ROUNDS ?? 9);
const BATCH = 10;
const TOPIC_MAX = 3;
const LONGEST_MAX_SHARE = 0.3;
const STATE = join(CACHE, process.env.GEN_STATE_DIR ?? 'state');
mkdirSync(STATE, { recursive: true });

/** İçerik yönergeleri (istek metnindeki karışımlar). */
export const GUIDE: Record<string, string> = {
  sinema: 'Türk ve dünya sineması yarı yarıya. Yönetmenler, oyuncular, karakterler, ödüller (kalıcı olanlar), ünlü replikler, film müzikleri. Tek yönetmenden ya da tek film serisinden en fazla 3 soru.',
  diziler: 'Türk ve yabancı diziler yarı yarıya; farklı dönemler (Yeşilçam sonrası TRT dizileri, 2000\'ler, yabancı klasikler, animasyon diziler). Karakterler, mekânlar, oyuncular.',
  'turk-muzigi': 'Türk pop, rock, arabesk, Türk halk müziği, Türk sanat müziği, rap; farklı dönemler. Sanatçılar, şarkılar, albümler, lakaplar, gruplar.',
  'yabanci-muzik': 'Dünya pop, rock, caz, hip-hop, elektronik; farklı on yıllar ve ülkeler. Sanatçılar, gruplar, albümler, şarkılar. (Klasik müzik Sanat alt kategorisinde.)',
  'video-oyunlari': 'Klasik ve modern oyunlar, seriler, karakterler, stüdyolar, konsollar; birkaç Türk yapımı oyun. Satış rakamı gibi değişebilecek bilgi yok.',
  futbol: 'Türk futbolu ve dünya futbolu yarı yarıya. Kalıcı olgular: tarihî maçlar, kuruluş yılları, stadyumlar, lakaplar, Dünya Kupası/Avrupa kupası tarihleri, efsane oyuncular. "En çok gol atan" gibi değişebilecek sıralamalar yok.',
  basketbol: 'NBA, Türk basketbolu (milli takım, Basketbol Süper Ligi kulüpleri) ve EuroLeague üçte bir oranında. Kurallar, tarihî olaylar, efsane oyuncular, kulüpler.',
  'diger-sporlar': 'Tenis, voleybol, güreş, atletizm, yüzme, Formula 1, olimpiyatlar, kış sporları, dövüş sporları; Türk ve dünya sporu karışık. Kurallar ve kalıcı tarihî olgular.',
  turkiye: 'Türkiye coğrafyası: iller, ilçeler, dağlar, göller, nehirler, bölgeler, ovalar, tarihî ve turistik yerler, il plakaları, yöresel özellikler.',
  'dunya-cografyasi': 'Kıtalar, okyanuslar, denizler, nehirler, dağlar, çöller, adalar, boğazlar, ünlü yapılar, ülke dilleri ve para birimleri. Başkent ve bayrak sorusu YOK (onlar ayrı alt kategoride). Nüfus/alan sıralaması yok.',
  'turk-tarihi': 'Orta Asya Türk devletleri, Selçuklu, Osmanlı, Kurtuluş Savaşı ve Cumhuriyet; savaşlar, antlaşmalar, padişahlar, devlet adamları, inkılaplar.',
  'dunya-tarihi': 'Antik çağdan 20. yüzyıl sonuna: uygarlıklar, imparatorluklar, savaşlar, devrimler, kâşifler, önemli belgeler ve olaylar.',
  uzay: 'Gezegenler, uydular, yıldızlar, galaksiler, uzay görevleri, astronotlar, teleskoplar, astronomi kavramları. "Bilinen en büyük" gibi değişebilecek bilgi yok.',
  'insan-vucudu': 'Organlar, kemikler, kaslar, kan ve dolaşım, sinir sistemi, duyular, hücre, vitaminler, tıp tarihi.',
  hayvanlar: 'Memeliler, kuşlar, sürüngenler, deniz canlıları, böcekler; davranışlar, yaşam alanları, yavru adları, sınıflandırma. Kesin ve tartışmasız bilgiler.',
  teknoloji: 'Bilgisayar ve internet tarihi, icatlar ve mucitleri, şirketlerin kuruluşu ve kurucuları, programlama dilleri, kısaltmalar (HTML, USB…), telefon ve oyun konsolu tarihi. Şirket değeri, CEO, "en popüler" gibi değişebilecek bilgi yok.',
  'genel-bilim': 'Fizik, kimya, matematik, yer bilimleri; elementler, birimler, yasalar, bilim insanları ve keşifleri.',
  edebiyat: 'Türk ve dünya edebiyatı yarı yarıya: romanlar, şiirler, yazarlar, şairler, karakterler, edebî akımlar, ünlü dizeler.',
  sanat: 'Resim, heykel, mimari, klasik müzik, opera, bale, fotoğraf; Türk ve dünya sanatçıları, eserler, akımlar, müzeler.',
  mitoloji: 'Yunan, Roma, İskandinav, Mısır ve Türk mitolojisi: tanrılar, kahramanlar, yaratıklar, destanlar. Kaynaklar arasında değişmeyen, yaygın kabul gören bilgiler.',
  yemek: 'Türk mutfağı (yöresel yemekler, tatlılar, malzemeler) ve dünya mutfakları (ülke yemekleri, peynirler, baharatlar, pişirme terimleri). Kökeni tartışmalı yemeklerin kökenini sorma.',
  'emoji-tahmin': 'Tanınmış film, dizi ya da şarkı; 2–5 emoji. Bir soruda şıkların hepsi aynı türden (hepsi film ya da hepsi şarkı). Türk ve yabancı eserler karışık. Emojiler eseri gerçekten çağrıştırsın.',
  'nostalji-2000': "2000'lerin Türkiye'si: TV dizileri ve programları, yarışmalar, reklamlar ve reklam karakterleri, internet kültürü (MSN, forumlar, ilk sosyal ağlar, oyunlar), müzik ve şarkılar; birkaç dünya örneği.",
  yilbasi: 'Dünya yılbaşı gelenekleri, Noel ve Noel Baba tarihi (Myra\'lı Aziz Nikolaos dahil), yılbaşı filmleri ve şarkıları, takvim ve kutlama kültürü.',
};

const DIFF_TEXT =
  'Zorluk ölçütü (kitle): "20-30 yaş arası, üniversite mezunu ortalama bir Türk genci bu soruyu bilme oranı yüzde kaç?" kolay (easy) ≥ %60; orta (medium) %30–60; zor (hard) %10–30 = grubun birkaç kişisinin bileceği, "bilinmesi imkânsız" DEĞİL. %10\'un altı (çok obskür) yazma. Her soru adil ve tek cevaplı olsun.';

const RULES = `Kurallar:
1. Dil Türkçe, yazım ve noktalama doğru; özel isimler Türkçe yaygın yazımıyla (Jüpiter, Satürn, Mısır, Shakespeare).
2. Soru en fazla 90 karakter, her şık en fazla 28 karakter.
3. Zamana bağlı bilgi YOK: "şu anki", "en son", "güncel", "hâlâ", rekorlar, nüfus, sıralamalar, aktif kariyerler, değişebilecek her şey.
4. Tartışmalı ya da tanıma göre değişen cevap YOK; tek doğru cevap, emin olmadığın soruyu yazma.
5. Şıklar aynı türden ve inandırıcı (soru bir şehir soruyorsa 4 şık da şehir); şaka şık yok; "hepsi/hiçbiri" yok.
6. Doğru cevap en uzun şık olmasın; şık uzunlukları dengeli. Doğru cevabın yeri (answerIndex) sorudan soruya değişsin.
7. "explanation": tek cümle, en fazla 80 karakter, cevabı tekrarlamakla kalmayıp küçük bir ek bilgi versin.
8. "source": cevabı doğrulayan Wikipedia makalesi, tercihen tr.wikipedia.org (yoksa en.wikipedia.org), tam URL. Doğru şıkkın metni o sayfanın metninde AYNEN geçmeli; Türkçe cevaplar için tr.wikipedia seç.
9. "evidence": kaynak sayfada aynen geçen, cevabı kanıtlayan kısa ifade (2–6 kelime).
10. "topic": sorunun odaklandığı kişi/eser/seri/olay/yer (çeşitlilik denetimi için, kısa).
11. Mevcut sorularla aynı ya da çok benzer soru yazma; aynı bilgiyi başka biçimde de sorma.
12. Doğru/Yanlış (tf) sorularında "options" tam olarak ["Doğru","Yanlış"], ifade kesin doğru ya da kesin yanlış; "evidence" zorunlu.`;

interface SubState {
  sub: string;
  generator: Model;
  verifier: Model;
  rounds: number;
  generated: number;
  rejected: number;
  flagged: number;
  accepted: (Draft & { verdict?: Verdict })[];
  surplus: (Draft & { verdict?: Verdict })[];
  done: boolean;
  added?: number;
}

const statePath = (sub: string) => join(STATE, `${sub}.json`);
const loadState = (sub: string): SubState | null => (existsSync(statePath(sub)) ? JSON.parse(readFileSync(statePath(sub), 'utf8')) : null);
const saveState = (s: SubState) => writeFileSync(statePath(s.sub), JSON.stringify(s, null, 2));

function deficits(existing: Question[], st: SubState): Record<Difficulty, number> {
  const have = countBy([...existing, ...st.accepted]);
  // HARD_ONLY=n: yalnızca zor soru sayısını n'ye tamamla (denetim sonrası tamamlama)
  // MIN_TARGETS='{"turk-tarihi":{"hard":6,"medium":10}}': yalnızca belirtilen zorlukları en az bu sayıya tamamla
  const mins = process.env.MIN_TARGETS ? (JSON.parse(process.env.MIN_TARGETS) as Record<string, Partial<Record<Difficulty, number>>>)[st.sub] : undefined;
  if (mins) return { easy: Math.max(0, (mins.easy ?? 0) - have.easy), medium: Math.max(0, (mins.medium ?? 0) - have.medium), hard: Math.max(0, (mins.hard ?? 0) - have.hard) };
  const hardOnly = Number(process.env.HARD_ONLY ?? 0);
  if (hardOnly > 0) return { easy: 0, medium: 0, hard: Math.max(0, hardOnly - have.hard) };
  const t = targetFor(st.sub);
  return { easy: Math.max(0, t.easy - have.easy), medium: Math.max(0, t.medium - have.medium), hard: Math.max(0, t.hard - have.hard) };
}

/** Bu batch'te kaç soru, hangi zorlukta istenecek (flag payı için %35 fazlası, en fazla 10). */
export function planBatch(def: Record<Difficulty, number>): Record<Difficulty, number> {
  const need = def.easy + def.medium + def.hard;
  if (!need) return { easy: 0, medium: 0, hard: 0 };
  const ask = Math.min(BATCH, need + Math.max(2, Math.ceil(need * 0.35)));
  const plan = { easy: 0, medium: 0, hard: 0 };
  let left = ask;
  for (const d of DIFFICULTIES) {
    plan[d] = Math.min(left, Math.round((def[d] / need) * ask));
    left -= plan[d];
  }
  // Yuvarlama artığı en büyük açığa
  const top = [...DIFFICULTIES].sort((a, b) => def[b] - def[a])[0]!;
  plan[top] += left;
  return plan;
}

/** Bu alt kategoride "zor" etiketiyle yazılıp denetçinin "kolay" bulduğu (elenen) sorular. */
function tooEasyExamples(sub: string): string[] {
  const f = join(CACHE, '..', '..', 'data', 'review', 'flagged.json');
  if (!existsSync(f)) return [];
  const all: FlagRecord[] = JSON.parse(readFileSync(f, 'utf8'));
  return all
    .filter((r) => r.subcategory === sub && r.question.difficulty === 'hard' && r.verdict?.estimatedDifficulty === 'easy')
    .slice(-12)
    .map((r) => `${r.question.question}${r.question.emoji ? ` ${r.question.emoji}` : ''} → ${r.correctAnswer}`);
}

function genPrompt(st: SubState, plan: Record<Difficulty, number>, existing: Question[], topics: Map<string, number>): string {
  const defs = categoryDefs();
  const def = defs.find((d) => d.id === st.sub)!;
  const parent = defs.find((d) => d.id === def.parent)!;
  const n = plan.easy + plan.medium + plan.hard;
  const emoji = st.sub === 'emoji-tahmin';
  const typeRule = emoji
    ? 'Hepsi "type":"emoji". "question" kısa ve türü belirtsin (ör. "Bu emojiler hangi filmi anlatıyor?"), "emoji" alanında 2–5 emoji, "kind" alanı film|dizi|şarkı. Şıklar o türden 4 eser adı.'
    : `Çoğunlukla "type":"mcq" (4 şık). Bu batch'te en fazla ${n >= 6 ? 2 : 1} tane "type":"tf" (Doğru/Yanlış) olabilir.`;
  const fullTopics = [...topics].filter(([, c]) => c >= TOPIC_MAX).map(([t]) => t);
  const list = [...existing, ...st.accepted].map((q) => `- ${q.question}${q.emoji ? ` ${q.emoji}` : ''} → ${q.options[q.answerIndex]}`);
  const example = emoji
    ? '{"type":"emoji","question":"Bu emojiler hangi filmi anlatıyor?","emoji":"🚢🧊💔","kind":"film","options":["Titanik","Avatar","Yukarı Bak","Arabalar"],"answerIndex":0,"difficulty":"easy","explanation":"…","source":"https://tr.wikipedia.org/wiki/…","evidence":"…","topic":"…"}'
    : '{"type":"mcq","question":"…","options":["…","…","…","…"],"answerIndex":2,"difficulty":"medium","explanation":"…","source":"https://tr.wikipedia.org/wiki/…","evidence":"…","topic":"…"}';
  const tooEasy = plan.hard > 0 ? tooEasyExamples(st.sub) : [];
  const calib = tooEasy.length
    ? `\nZOR SORU KALİBRASYONU: Aşağıdakiler "zor" diye yazıldı ama bağımsız denetçi KOLAY buldu ve elendi. Zor sorular bunlardan belirgin biçimde daha az bilinen bilgileri sormalı (yine tek cevaplı, adil ve kaynakta doğrulanabilir; şıklar da birbirine yakın ve inandırıcı olsun):\n${tooEasy.map((x) => `- ${x}`).join('\n')}\n`
    : '';
  return `Görev: "${parent.name} › ${def.name}" alt kategorisi için ${n} yeni bilgi yarışması sorusu yaz.${calib}
İçerik: ${GUIDE[st.sub] ?? def.name}
Bu batch'in zorluk dağılımı: kolay ${plan.easy}, orta ${plan.medium}, zor ${plan.hard}.
${DIFF_TEXT}
Tip: ${typeRule}
${RULES}
13. Aynı "topic"ten bu alt kategoride en fazla ${TOPIC_MAX} soru olabilir.${fullTopics.length ? ` Şu konular dolu, KULLANMA: ${fullTopics.join(', ')}.` : ''}

Bu alt kategoride zaten olan sorular (tekrar etme):
${list.length ? list.join('\n') : '(henüz yok)'}

Çıktı: yalnızca ${n} öğeli bir JSON dizisi. Öğe biçimi:
${example}`;
}

async function runSub(sub: string, generator: Model, dedupe: Dedupe, dry: boolean): Promise<SubState> {
  const verifier: Model = generator === 'codex' ? 'opus' : 'codex';
  const existing = readSub(sub);
  let st = loadState(sub) ?? { sub, generator, verifier, rounds: 0, generated: 0, rejected: 0, flagged: 0, accepted: [], surplus: [], done: false };
  if (st.done) return st;
  for (const q of st.accepted) dedupe.add(q);
  const topics = new Map<string, number>();
  for (const q of st.accepted) if (q.topic) topics.set(normalize(q.topic), (topics.get(normalize(q.topic)) ?? 0) + 1);
  const t = targetFor(sub);
  const total = t.easy + t.medium + t.hard;

  while (st.rounds < MAX_ROUNDS) {
    const def = deficits(existing, st);
    if (def.easy + def.medium + def.hard === 0) break;
    st.rounds++;
    const plan = planBatch(def);
    let drafts: Draft[] = [];
    try {
      drafts = extractJson<Draft[]>(await llm(generator, genPrompt(st, plan, existing, topics), { effort: 'medium' }));
      if (!Array.isArray(drafts)) throw new Error('dizi değil');
    } catch (e) {
      log(`${sub}: tur ${st.rounds} üretim hatası: ${(e as Error).message}`);
      saveState(st);
      continue;
    }
    st.generated += drafts.length;
    // Ön denetim, tekrar, konu sınırı
    const cands: Draft[] = [];
    for (const raw of drafts) {
      const d: Draft = { ...raw, type: sub === 'emoji-tahmin' ? 'emoji' : raw.type === 'tf' ? 'tf' : 'mcq' };
      if (d.type === 'mcq') delete d.emoji;
      const errs = precheck(d, { requireSource: true });
      const dup = errs.length ? null : dedupe.find(d);
      const topicKey = d.topic ? normalize(d.topic) : '';
      const topicFull = topicKey && (topics.get(topicKey) ?? 0) + cands.filter((c) => c.topic && normalize(c.topic) === topicKey).length >= TOPIC_MAX;
      if (errs.length || dup || topicFull) {
        st.rejected++;
        log(`${sub}: ön denetim reddi (${[...errs, dup, topicFull ? 'konu dolu' : ''].filter(Boolean).join(', ')})`);
        continue;
      }
      cands.push(d);
    }
    if (!cands.length) {
      saveState(st);
      continue;
    }
    // Kör doğrulama + kaynak kontrolü
    let verdicts: (Verdict | undefined)[] = [];
    try {
      verdicts = await blindVerify(verifier, cands);
    } catch (e) {
      log(`${sub}: doğrulama hatası: ${(e as Error).message}`);
      saveState(st);
      continue;
    }
    const flags: FlagRecord[] = [];
    for (const [i, d] of cands.entries()) {
      const needle = d.type === 'tf' ? (d.evidence ?? '') : d.options[d.answerIndex]!;
      const src = await checkSource(d.source, needle);
      const dec = decide(d, verdicts[i], src);
      if (!dec.ok) {
        flags.push({ subcategory: sub, generator, verifier, reasons: dec.reasons, question: d, correctAnswer: d.options[d.answerIndex]!, verdict: verdicts[i], source: src });
        continue;
      }
      if (dedupe.find(d)) continue;
      const q = { ...d, difficulty: dec.difficulty, verdict: verdicts[i] };
      const cur = deficits(existing, st);
      const longestNow = [...existing, ...st.accepted].filter(longestIsCorrect).length;
      if (cur[q.difficulty] <= 0 || (longestIsCorrect(q) && longestNow + 1 > Math.floor(total * LONGEST_MAX_SHARE))) {
        st.surplus.push(q);
        continue;
      }
      st.accepted.push(q);
      dedupe.add(q);
      if (q.topic) topics.set(normalize(q.topic), (topics.get(normalize(q.topic)) ?? 0) + 1);
    }
    st.flagged += flags.length;
    if (!dry) appendFlagged(flags);
    log(`${sub}: tur ${st.rounds} · üretilen ${drafts.length}, kabul toplam ${st.accepted.length}, flag ${flags.length} · açık ${JSON.stringify(deficits(existing, st))}`);
    saveState(st);
  }

  // Tur sınırına gelindiyse, eksik zorluğu fazlalıktan (başka zorluk) tamamla: toplam sayı tutsun
  const missing = Object.values(deficits(existing, st)).reduce((a, b) => a + b, 0);
  // NO_FILL=1: eksik zorluk başka zorlukla doldurulmaz (hedefli tamamlama turları)
  if (missing > 0 && !process.env.NO_FILL) {
    for (const q of st.surplus.splice(0, missing)) {
      if (dedupe.find(q)) continue;
      st.accepted.push(q);
      dedupe.add(q);
    }
  }
  if (!dry) {
    const ids = nextIds(sub, existing, st.accepted.length);
    const clean: Question[] = st.accepted.map(({ evidence, topic, kind, verdict, ...q }, i) => {
      void evidence, topic, kind, verdict;
      const out: Question = { id: ids[i]!, category: sub, type: q.type, question: q.question.trim(), options: q.options.map((o) => o.trim()), answerIndex: q.answerIndex, difficulty: q.difficulty };
      if (q.type === 'emoji' && q.emoji) out.emoji = q.emoji.replace(/\s+/g, '');
      if (q.explanation) out.explanation = q.explanation.trim();
      if (q.source) out.source = q.source;
      return out;
    });
    writeSub(sub, [...existing, ...clean]);
  }
  st.added = st.accepted.length;
  st.done = true;
  saveState(st);
  return st;
}

export async function runLlm(only: string[] = [], dry = false) {
  const skip = new Set(['baskentler', 'bayraklar']);
  const subs = realSubs()
    .map((d) => d.id)
    .filter((id) => !skip.has(id) && (!only.length || only.includes(id)));
  const dedupe = new Dedupe(allQuestions());
  const results: SubState[] = [];
  let pending: SubState[] = [];
  const concurrency = Number(process.env.SUB_CONCURRENCY ?? 4);
  let next = 0;
  const all = realSubs()
    .map((d) => d.id)
    .filter((id) => !skip.has(id));
  const flush = async (force = false) => {
    if (!pending.length || (!force && pending.length < 3)) return;
    const done = results.length;
    const parts = pending.map((s) => `${s.sub} +${s.added} (üretilen ${s.generated}, flag ${s.flagged})`);
    pending = [];
    await notify(`[quizmas Faz B] ${done}/${subs.length} · ${parts.join(' · ')}`);
  };
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < subs.length) {
        const sub = subs[next++]!;
        // Üretici dönüşümlü: alt kategori sırasına göre Codex / Opus
        const generator: Model = all.indexOf(sub) % 2 === 0 ? 'codex' : 'opus';
        try {
          const st = await runSub(sub, generator, dedupe, dry);
          results.push(st);
          pending.push(st);
          log(`✓ ${sub}: +${st.added} (üretilen ${st.generated}, ön denetim reddi ${st.rejected}, flag ${st.flagged}) · ${JSON.stringify(usage)}`);
          await flush();
        } catch (e) {
          log(`✗ ${sub}: ${(e as Error).message}`);
        }
      }
    }),
  );
  await flush(true);
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const r = await runLlm(
    args.filter((a) => !a.startsWith('--')),
    args.includes('--dry'),
  );
  log(`bitti: ${r.length} alt kategori · kullanım ${JSON.stringify(usage)}`);
}
