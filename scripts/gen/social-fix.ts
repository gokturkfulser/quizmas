// Sosyal içerik düzeltmesi (25.12 kullanıcı isteği). Kullanım: npx tsx scripts/gen/social-fix.ts
// - majority-53/54/55/34 atılır; yemek soruları en fazla 20 (en sıradanları atılır); boşluk kontrollü yedeklerden ve
//   gerekirse yeni üretimden (arkadaş grubu, telefon, trafik, tatil, okul, iş, gündelik tartışma) doldurulur; toplam 80.
// - majority-14, among-2, personal-14 metinleri elle; personal-58 atılır, yerine yedek.
// - "Aramızda kim" ifadesi soru metinlerinden çıkar (tur başlığında var).
// Üretim Opus, eleme Codex (üretmeyen model). Soru metinleri log'a yazılmaz, yalnız sayılar.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, DATA, REVIEW, extractJson, llm, usage } from './common.js';

type Item = { id: string; text: string; options?: string[] };
type Cand = { text: string; options?: string[]; keep?: boolean };
const SD = join(DATA, 'social');
const read = <T>(f: string): T => JSON.parse(readFileSync(f, 'utf8')) as T;
const log = (m: string) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);
const norm = (s: string) => s.toLocaleLowerCase('tr').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
const words = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
const similar = (a: string, b: string) => {
  const A = words(a), B = words(b);
  let i = 0;
  for (const w of A) if (B.has(w)) i++;
  return i / (A.size + B.size - i || 1) >= 0.5;
};

const personal = read<Item[]>(join(SD, 'personal.json'));
const majority = read<Item[]>(join(SD, 'majority.json'));
const among = read<Item[]>(join(SD, 'among.json'));
const cache = join(CACHE, 'social');
const spares = (kind: string, used: Item[]) =>
  read<Cand[]>(join(cache, `reviewed-${kind}.json`)).filter((r) => r.keep && !used.some((u) => norm(u.text) === norm(r.text) || similar(u.text, r.text)));
const nextId = (kind: string, list: Item[]) => {
  let n = Math.max(...list.map((x) => Number(x.id.split('-')[1]) || 0)) + 1;
  return () => `${kind}-${n++}`;
};
const byId = (list: Item[], id: string) => list.find((x) => x.id === id)!;

// 1) elle metinler
byId(majority, 'majority-14').text = 'Lahmacun nasıl yenir?';
byId(among, 'among-2').text = "Gece 3'te kim arar?";
byId(personal, 'personal-14').text = 'İzlediğini itiraf etmeye utandığın dizi ya da program?';

// 2) personal-58 → yedek
{
  const i = personal.findIndex((x) => x.id === 'personal-58');
  const sp = spares('personal', personal)[0];
  if (i >= 0 && sp) personal[i] = { id: nextId('personal', personal)(), text: sp.text };
  else if (i >= 0) throw new Error('kişisel yedek yok');
}

// 3) çoğunluk: tekrarlar + yemek sınırı
const THEMES = 'arkadaş grubu, telefon ve mesajlaşma, trafik ve ulaşım, tatil, okul, iş hayatı, gündelik tartışmalar';
let mj = majority.filter((x) => !['majority-53', 'majority-54', 'majority-55', 'majority-34'].includes(x.id));
const pool = spares('majority', mj);
const classifyPrompt = `Aşağıda bir parti oyununun "çoğunluk ne dedi?" soruları var (4 şıklı, doğru cevap yok).
Her soru için: food = soru yemek/içecek/mutfak hakkında mı (true/false); ordinary = yemek sorusuysa ne kadar sıradan/klişe (1 çok özgün ve tartışmalı, 5 çok sıradan); theme = yemek değilse şu temalardan biri mi: ${THEMES} (değilse "diğer").
Yalnızca JSON dön: {"r":[{"i":0,"food":true,"ordinary":3,"theme":"diğer"}]}
${[...mj, ...pool].map((x, i) => `${i}. ${x.text} [${x.options?.join(' / ')}]`).join('\n')}`;
const cls = extractJson<{ r: { i: number; food: boolean; ordinary?: number; theme?: string }[] }>(await llm('opus', classifyPrompt, { timeoutMs: 600_000 })).r;
const info = new Map(cls.map((c) => [c.i, c]));
const all = [...mj, ...pool];
const isFood = (x: Cand) => !!info.get(all.indexOf(x as Item))?.food;
const ord = (x: Cand) => info.get(all.indexOf(x as Item))?.ordinary ?? 3;
const foods = mj.filter(isFood).sort((a, b) => ord(a) - ord(b));
const dropFood = new Set(foods.slice(20).map((x) => x.id));
log(`çoğunluk: ${majority.length - mj.length} tekrar atıldı · yemek ${foods.length} → ${Math.min(20, foods.length)}`);
mj = mj.filter((x) => !dropFood.has(x.id));
const themed = pool.filter((x) => !isFood(x) && (info.get(all.indexOf(x as Item))?.theme ?? 'diğer') !== 'diğer');
const mid = nextId('majority', majority);
for (const sp of themed) {
  if (mj.length >= 80) break;
  if (mj.some((u) => similar(u.text, sp.text))) continue;
  mj.push({ id: mid(), text: sp.text, options: sp.options });
}
log(`çoğunluk: yedekten ${themed.length} uygun, şu an ${mj.length}/80`);

// 4) gerekirse yeni üretim + Codex eleme
const COMMON = `Kitle: 20-30 yaş Türk arkadaş grubu, yılbaşı gecesi bir parti oyunu. Dil: doğal konuşma Türkçesi; çeviri kokan ya da kurumsal cümle YOK.
YASAK konular: cinsellik, eski sevgililer, sağlık, kilo ve dış görünüş, para durumu/maaş, din, siyaset, aile sorunları, birini aşağılayan şeyler.`;
for (let round = 0; mj.length < 80 && round < 4; round++) {
  const need = 80 - mj.length;
  const genPrompt = `${COMMON}
Görev: "Çoğunluk ne dedi?" turu için ${need + 8} soru yaz. Doğru cevap yok; herkes gizlice seçer, en kalabalık grupta olan puan alır. Her sorunun TAM 4 şıkkı olsun, her şık en fazla 28 karakter, dört şık da gerçekten seçilebilir olsun.
Konular YALNIZCA şunlar, dengeli dağıt: ${THEMES}. Yemek sorusu YAZMA. Örnek ton: "Grup sohbetinde en sinir bozucu hareket?", "Uçakta cam kenarı mı koridor mu?".
Bunlara benzemesin: ${mj.map((x) => x.text).join(' | ')}
Yalnızca JSON dön: {"items":[{"text":"...","options":["...","...","...","..."]}]}`;
  const gen = extractJson<{ items: Cand[] }>(await llm('opus', genPrompt, { timeoutMs: 600_000 })).items.filter(
    (it) => it?.text && it.text.length <= 140 && Array.isArray(it.options) && it.options.length === 4 && it.options.every((o) => typeof o === 'string' && o.trim() && o.length <= 28) && new Set(it.options.map(norm)).size === 4 && !mj.some((u) => similar(u.text, it.text)),
  );
  const revPrompt = `Aşağıdaki sorular 20-30 yaş Türk arkadaş grubunun yılbaşı parti oyunu için yazıldı (4 şıklı, doğru cevap yok, kalabalığın seçtiği kazanır).
Her soru için karar ver:
1) "Bu soru bir arkadaş masasında gerçekten güldürür ya da tartışma çıkarır mı?" Hayırsa at.
2) Yasak konu var mı: cinsellik, eski sevgililer, sağlık, kilo/dış görünüş, para durumu, din, siyaset, aile sorunları, birini aşağılama. Varsa at.
3) Çeviri kokuyor ya da kurumsal kaynaşma oyunu gibi duruyorsa at.
4) Şıklardan biri bariz kazanansa ya da dolgu/şakaysa at.
Yalnızca JSON dön: {"results":[{"i":0,"keep":true,"reason":"kısa neden"}]}
Sorular:
${gen.map((it, i) => `${i}. ${it.text} [${it.options!.join(' / ')}]`).join('\n')}`;
  const rev = extractJson<{ results: { i: number; keep: boolean }[] }>(await llm('codex', revPrompt, { timeoutMs: 600_000, effort: 'medium' })).results;
  const ok = new Set(rev.filter((r) => r.keep).map((r) => r.i));
  let added = 0;
  gen.forEach((it, i) => {
    if (!ok.has(i) || mj.length >= 80 || mj.some((u) => similar(u.text, it.text))) return;
    mj.push({ id: mid(), text: it.text.trim(), options: it.options!.map((o) => o.trim()) });
    added++;
  });
  log(`çoğunluk: yeni üretim ${gen.length}, Codex tuttu ${ok.size}, eklenen ${added} → ${mj.length}/80`);
}
if (mj.length !== 80) throw new Error(`çoğunluk ${mj.length}`);

// 5) "Aramızda kim" ifadesini çıkar (Opus yeniden yazar, kural tabanlı kontrol)
const targets = [...among, ...mj].filter((x) => /aramızda/i.test(x.text));
if (targets.length) {
  const rw = extractJson<{ r: { i: number; text: string }[] }>(
    await llm(
      'opus',
      `Aşağıdaki parti oyunu sorularında "Aramızda kim" / "aramızda" ifadesi var; tur başlığında zaten yazdığı için soru metninden çıkar. Cümle doğal, kısa ve aynı anlamda kalsın, soru işaretiyle bitsin (ör. "Aramızda kim sokaktaki her köpeğe selam verir?" → "Sokaktaki her köpeğe kim selam verir?").
Yalnızca JSON dön: {"r":[{"i":0,"text":"..."}]}
${targets.map((x, i) => `${i}. ${x.text}`).join('\n')}`,
      { timeoutMs: 600_000 },
    ),
  ).r;
  let n = 0;
  for (const r of rw) {
    const t = targets[r.i];
    if (!t || !r.text || /aramızda/i.test(r.text) || r.text.length > 140) continue;
    t.text = r.text.trim();
    n++;
  }
  log(`"aramızda" çıkarıldı: ${n}/${targets.length}`);
}

for (const [k, list] of [['personal', personal], ['majority', mj], ['among', among]] as const) writeFileSync(join(SD, `${k}.json`), JSON.stringify(list, null, 2) + '\n');
writeFileSync(join(REVIEW, 'social-all.json'), JSON.stringify({ personal, majority: mj, among }, null, 2) + '\n');
log(`bitti: kişisel ${personal.length}, çoğunluk ${mj.length} (yemek ${mj.filter((x) => foods.some((f) => f.id === x.id)).length}), aramızda ${among.length} · ${JSON.stringify(usage)}`);
if (existsSync(join(CACHE, 'social'))) void 0;
