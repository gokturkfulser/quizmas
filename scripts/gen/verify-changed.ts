// Kullanıcı düzeltmesiyle cevabı değişen soruları doğrular: kaynak sayfa + web'de kör çözüm (Codex, web). İçerik yazdırmaz.
// Uyuşmazsa soru bankadan çıkar, removed.json'a eklenir. Kullanım: npx tsx scripts/gen/verify-changed.ts id1 id2 …
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QDIR, REVIEW, categoryDefs, extractJson, fetchPage, llm, readSub, rootMatch, shuffled, writeSub } from './common.js';
import { normalize } from '../validate-questions.js';
import { normalizeAnswer } from '../../server/game/final.js';

const ids = process.argv.slice(2);
const out: Record<string, string> = {};
for (const id of ids) {
  const sub = categoryDefs().find((d) => readSub(d.id).some((q) => q.id === id))?.id;
  if (!sub) {
    out[id] = 'bulunamadı';
    continue;
  }
  const q = readSub(sub).find((x) => x.id === id)! as any;
  const answer: string = q.options ? q.options[q.answerIndex] : String(q.answer);
  // 1) kaynak sayfa
  let source = false;
  if (q.source) {
    const p = await fetchPage(q.source);
    source = p.status === 200 && rootMatch(p.text, answer);
  }
  // 2) web'de kör çözüm (cevap anahtarı yok)
  const opts = q.options ? shuffled(q.options as string[]) : [];
  const prompt = `Bu bilgi yarışması sorusunu webde araştırarak cevapla. ${opts.length ? 'Şıklardan birini BİREBİR yaz.' : ''}
Soru: ${q.question}${opts.length ? `\nŞıklar: ${opts.map((o) => JSON.stringify(o)).join(' | ')}` : ''}
Çıktı: {"answer":"…","confidence":1-5,"multipleDefensible":false,"url":"kaynak"}`;
  let web = false;
  let conf = 0;
  let multi = true;
  try {
    const v = extractJson<any>(await llm('codex', prompt, { web: true, effort: 'medium' }));
    // final: oyunun normalizasyonu ve kabul edilen yazımlar
    const keys = q.options ? [normalize(answer)] : [answer, ...((q.aliases ?? []) as string[])].map((a) => normalizeAnswer(a));
    web = keys.includes(q.options ? normalize(String(v.answer ?? '')) : normalizeAnswer(String(v.answer ?? '')));
    conf = Number(v.confidence);
    multi = v.multipleDefensible === true;
  } catch {
    /* doğrulanamadı */
  }
  const ok = web && conf >= 4 && !multi;
  out[id] = ok ? (source ? 'doğrulandı (web + kaynak)' : 'doğrulandı (web)') : 'doğrulanmadı';
  if (!ok) {
    writeSub(sub, readSub(sub).filter((x) => x.id !== id));
    const rf = join(REVIEW, 'removed.json');
    const removed = JSON.parse(readFileSync(rf, 'utf8'));
    removed.push({ id, stage: 'kullanici-duzeltme', subcategory: sub, reasons: ['düzeltilen cevap doğrulanamadı'], question: q.question, answer });
    writeFileSync(rf, JSON.stringify(removed, null, 2) + '\n');
  }
}
void QDIR;
console.log(JSON.stringify(out));
