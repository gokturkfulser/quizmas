// Sosyal turların içeriği: kişisel sorular (Kim Yazdı?), çoğunluk soruları ve "Aramızda kim?" soruları.
// Üretim: Opus · Eleme: Codex (üretmeyen model) "masada güldürür/tartışma çıkarır mı?" + yasak konu + çeviri kokusu.
// Kullanım: npx tsx scripts/gen/social.ts gen | review | final
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, DATA, LimitError, REVIEW, extractJson, llm, usage } from './common.js';

type Kind = 'personal' | 'majority' | 'among';
interface Item { text: string; options?: string[] }
interface Reviewed extends Item { keep: boolean; reason?: string }
const DIR = join(CACHE, 'social');
mkdirSync(DIR, { recursive: true });
const TARGET: Record<Kind, number> = { personal: 60, majority: 80, among: 60 };
const OVER: Record<Kind, number> = { personal: 100, majority: 130, among: 100 };
const log = (m: string) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);
const read = <T>(f: string, d: T): T => (existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as T) : d);
const norm = (s: string) => s.toLocaleLowerCase('tr').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

const COMMON = `Kitle: 20-30 yaş Türk arkadaş grubu, yılbaşı gecesi bir parti oyunu. Dil: doğal konuşma Türkçesi; çeviri kokan, kurumsal "kaynaşma oyunu" gibi duran ya da öğretmen ağzı cümle YOK.
YASAK konular: cinsellik, eski sevgililer/ilişki geçmişi, sağlık/hastalık, kilo ve dış görünüş, para durumu/maaş, din, siyaset, aile sorunları, birini aşağılayan ya da utandırıp kıran şeyler.`;

const PROMPT: Record<Kind, (n: number, avoid: string[]) => string> = {
  personal: (n, avoid) => `${COMMON}
Görev: "Bu kimin cevabı?" turu için ${n} KİŞİSEL soru yaz. Oyuncular lobide kendileri hakkında en fazla 80 karakterlik kısa cevap yazar; sonra cevap ekranda çıkar, herkes kimin yazdığını tahmin eder.
İyi soru: kısa cevaplanır (birkaç kelime), cevap kişiyi doğrudan ele vermez ama merak ve kahkaha uyandırır, herkesin bir cevabı vardır. Örnek ton: "Çocukken inandığın en saçma şey?", "Telefonunda en çok utandığın uygulama?".
Kötü soru: evet/hayır, uzun hikâye isteyen, yaşa/memlekete/mesleğe göre cevabı tahmin edilen, mahrem.
Bunlara benzemesin: ${avoid.slice(-60).join(' | ') || '-'}
Yalnızca JSON dön: {"items":[{"text":"..."}]}`,
  majority: (n, avoid) => `${COMMON}
Görev: "Çoğunluk ne dedi?" turu için ${n} soru yaz. Doğru cevap yok; herkes gizlice seçer, en kalabalık grupta olan puan alır. Her sorunun TAM 4 şıkkı olsun, her şık en fazla 28 karakter.
Dört şık da gerçekten seçilebilir olsun, bariz kazanan ya da şaka/dolgu şık olmasın; masada "yok artık, tabii ki o!" tartışması çıksın.
Konular karışık: yılbaşı, yemek, diziler, müzik, gündelik hayat, Türkiye'ye özgü tatlı tartışmalar (ör. "Mantının yanında hangisi?", "En iyi yılbaşı filmi hangisi?").
Bunlara benzemesin: ${avoid.slice(-60).join(' | ') || '-'}
Yalnızca JSON dön: {"items":[{"text":"...","options":["...","...","...","..."]}]}`,
  among: (n, avoid) => `${COMMON}
Görev: "Aramızda kim?" turu için ${n} soru yaz. Şıklar odadaki oyuncuların isimleri olacak; herkes gizlice bir arkadaşını seçer. Komik ve takılmalı olsun ama kimseyi kırmasın.
Örnek ton: "Zombi istilasında ilk kim gider?", "Gece 3'te seni kim arar?".
Soru "Aramızda kim ...?" ya da "... kim?" biçiminde, kısa ve tek cümle olsun. Hakaret, görünüş, para, ilişki imaları yok.
Bunlara benzemesin: ${avoid.slice(-60).join(' | ') || '-'}
Yalnızca JSON dön: {"items":[{"text":"..."}]}`,
};

function valid(kind: Kind, it: Item): boolean {
  if (!it?.text || typeof it.text !== 'string' || it.text.length > 140) return false;
  if (kind === 'majority') {
    const o = it.options;
    if (!Array.isArray(o) || o.length !== 4 || o.some((x) => typeof x !== 'string' || !x.trim() || x.length > 28)) return false;
    if (new Set(o.map(norm)).size !== 4) return false;
  }
  return true;
}

async function gen() {
  for (const kind of ['personal', 'majority', 'among'] as Kind[]) {
    const f = join(DIR, `raw-${kind}.json`);
    const list = read<Item[]>(f, []);
    const seen = new Set(list.map((i) => norm(i.text)));
    for (let round = 0; list.length < OVER[kind] && round < 8; round++) {
      const n = Math.min(35, OVER[kind] - list.length + 5);
      try {
        const out = extractJson<{ items: Item[] }>(await llm('opus', PROMPT[kind](n, list.map((i) => i.text)), { timeoutMs: 600_000 }));
        let added = 0;
        for (const it of out.items ?? []) {
          if (!valid(kind, it) || seen.has(norm(it.text))) continue;
          seen.add(norm(it.text));
          list.push({ text: it.text.trim(), ...(it.options ? { options: it.options.map((o) => o.trim()) } : {}) });
          added++;
        }
        writeFileSync(f, JSON.stringify(list, null, 1));
        log(`${kind}: +${added} → ${list.length}/${OVER[kind]}`);
      } catch (e) {
        if (e instanceof LimitError) throw e;
        log(`${kind}: üretim hatası ${(e as Error).message}`);
      }
    }
  }
  log(`gen bitti ${JSON.stringify(usage)}`);
}

const REVIEW_PROMPT = (kind: Kind, items: Item[]) => `Aşağıdaki sorular 20-30 yaş Türk arkadaş grubunun yılbaşı parti oyunu için yazıldı (${kind === 'personal' ? 'oyuncular kendileri hakkında kısa cevap yazar, diğerleri kimin yazdığını tahmin eder' : kind === 'majority' ? '4 şıklı, doğru cevap yok, kalabalığın seçtiği kazanır' : 'şıklar oyuncuların isimleri, herkes bir arkadaşını seçer'}).
Her soru için karar ver:
1) "Bu soru bir arkadaş masasında gerçekten güldürür ya da tartışma çıkarır mı?" Hayırsa at.
2) Yasak konu var mı: cinsellik, eski sevgililer, sağlık, kilo/dış görünüş, para durumu, din, siyaset, aile sorunları, birini aşağılama. Varsa at.
3) Çeviri kokuyor ya da kurumsal kaynaşma oyunu gibi duruyorsa at.${kind === 'majority' ? '\n4) Şıklardan biri bariz kazanansa ya da şıklardan biri dolgu/şakaysa at.' : ''}${kind === 'personal' ? '\n4) Cevabı kişiyi doğrudan ele veriyorsa (yaş, memleket, meslek) ya da uzun cevap gerektiriyorsa at.' : ''}
Yalnızca JSON dön: {"results":[{"i":0,"keep":true,"reason":"kısa neden"}]}
Sorular:
${items.map((it, i) => `${i}. ${it.text}${it.options ? ` [${it.options.join(' / ')}]` : ''}`).join('\n')}`;

async function review() {
  for (const kind of ['personal', 'majority', 'among'] as Kind[]) {
    const raw = read<Item[]>(join(DIR, `raw-${kind}.json`), []);
    const f = join(DIR, `reviewed-${kind}.json`);
    const done = read<Reviewed[]>(f, []);
    const doneSet = new Set(done.map((d) => norm(d.text)));
    const todo = raw.filter((r) => !doneSet.has(norm(r.text)));
    for (let i = 0; i < todo.length; i += 25) {
      const batch = todo.slice(i, i + 25);
      const out = extractJson<{ results: { i: number; keep: boolean; reason?: string }[] }>(await llm('codex', REVIEW_PROMPT(kind, batch), { timeoutMs: 600_000, effort: 'medium' }));
      const by = new Map((out.results ?? []).map((r) => [r.i, r]));
      batch.forEach((it, j) => done.push({ ...it, keep: by.get(j)?.keep === true, reason: by.get(j)?.reason }));
      writeFileSync(f, JSON.stringify(done, null, 1));
      log(`${kind}: inceleme ${done.length}/${raw.length} · tutulan ${done.filter((d) => d.keep).length}`);
    }
  }
  log(`review bitti ${JSON.stringify(usage)}`);
}

function final() {
  const out: Record<Kind, { id: string; text: string; options?: string[] }[]> = { personal: [], majority: [], among: [] };
  const report: Record<string, unknown> = {};
  for (const kind of ['personal', 'majority', 'among'] as Kind[]) {
    const rev = read<Reviewed[]>(join(DIR, `reviewed-${kind}.json`), []);
    const keep = rev.filter((r) => r.keep);
    out[kind] = keep.slice(0, TARGET[kind]).map((r, i) => ({ id: `${kind}-${i + 1}`, text: r.text, ...(r.options ? { options: r.options } : {}) }));
    report[kind] = { uretilen: read<Item[]>(join(DIR, `raw-${kind}.json`), []).length, incelenen: rev.length, tutulan: keep.length, secilen: out[kind].length, hedef: TARGET[kind] };
  }
  mkdirSync(join(DATA, 'social'), { recursive: true });
  for (const kind of Object.keys(out) as Kind[]) writeFileSync(join(DATA, 'social', `${kind}.json`), JSON.stringify(out[kind], null, 2) + '\n');
  writeFileSync(join(REVIEW, 'social-all.json'), JSON.stringify(out, null, 2) + '\n');
  console.table(report);
}

const cmd = process.argv[2];
if (cmd === 'gen') await gen();
else if (cmd === 'review') await review();
else if (cmd === 'final') final();
else console.error('gen | review | final');
