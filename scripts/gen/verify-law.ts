// Tek soru için "kural yürürlükteki mevzuatta hâlâ geçerli mi" denetimi (Codex, web). İçerik yazdırmaz.
// Emin değilse ya da geçerli değilse soruyu siler ve removed.json'a ekler. Kullanım: npx tsx scripts/gen/verify-law.ts <id>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW, categoryDefs, extractJson, fetchPage, llm, readSub, writeSub } from './common.js';

const id = process.argv[2]!;
const sub = categoryDefs().find((d) => readSub(d.id).some((q) => q.id === id))?.id;
if (!sub) throw new Error('soru yok');
const q = readSub(sub).find((x) => x.id === id)! as any;
const answer = q.options ? q.options[q.answerIndex] : String(q.answer);
const prompt = `Aşağıdaki sorunun dayandığı kural Türkiye'de YÜRÜRLÜKTEKİ mevzuatta (kanun/yönetmelik; tercihen mevzuat.gov.tr) bugün hâlâ geçerli mi ve cevap bu mevzuata göre doğru mu? Webde ara, mevzuatın güncel metnine bak; değişiklik/yürürlükten kaldırma var mı kontrol et.
Soru: ${q.question}
Verilen cevap: ${answer}${q.unit ? ` ${q.unit}` : ''}
Çıktı: {"inForce":true,"answerCorrect":true,"sure":true,"law":"kanun/yönetmelik adı ve madde","url":"https://…","quote":"mevzuattan cevabı içeren kısa alıntı"}`;
const v = extractJson<any>(await llm('codex', prompt, { web: true, effort: 'high', timeoutMs: 20 * 60_000 }));
let pageOk = false;
if (v.url) {
  const p = await fetchPage(String(v.url));
  pageOk = p.status === 200 && p.text.includes(String(q.answer ?? '').toString());
}
const ok = v.inForce === true && v.answerCorrect === true && v.sure === true;
if (!ok) {
  writeSub(sub, readSub(sub).filter((x) => x.id !== id));
  const rf = join(REVIEW, 'removed.json');
  const removed = JSON.parse(readFileSync(rf, 'utf8'));
  removed.push({ id, stage: 'mevzuat', subcategory: sub, reasons: ['yürürlükteki mevzuatta doğrulanamadı'], question: q.question, answer });
  writeFileSync(rf, JSON.stringify(removed, null, 2) + '\n');
}
console.log(JSON.stringify({ id, sonuc: ok ? 'doğrulandı' : 'silindi', yururlukte: v.inForce, emin: v.sure, sayfadaSayi: pageOk, mevzuatDomain: v.url ? new URL(String(v.url)).hostname : null }));
