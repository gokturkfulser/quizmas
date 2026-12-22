// Denetim raporu: data/review/audit-report.md + samples-v2.json (alt kategori başına 3 yeni rastgele örnek,
// önceki samples.json'dakiler hariç). Sayılar apply-audit + tamamlama sonrası bankadan okunur.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW, categoryDefs, countBy, readSub, realSubs, shuffled, usage } from './common.js';
import { ADIR } from './audit.js';

const apply = JSON.parse(readFileSync(join(ADIR, 'apply.json'), 'utf8')) as { summary: { sub: string; rescued: number; removed: number; web: number }[] };
const topup: Record<string, { added: number }> = existsSync(join(ADIR, 'topup.json')) ? JSON.parse(readFileSync(join(ADIR, 'topup.json'), 'utf8')) : {};
const oldSamples = existsSync(join(REVIEW, 'samples.json')) ? (JSON.parse(readFileSync(join(REVIEW, 'samples.json'), 'utf8')) as Record<string, { id: string }[]>) : {};
const oldIds = new Set(Object.values(oldSamples).flat().map((q) => q.id));
const defs = categoryDefs();
const name = (id: string) => defs.find((d) => d.id === id)?.name ?? id;
const removed = JSON.parse(readFileSync(join(REVIEW, 'removed.json'), 'utf8')) as { stage: string; reasons: string[] }[];

const rows: string[] = [];
const samples: Record<string, unknown[]> = {};
const tot = { rescued: 0, removed: 0, web: 0, final: 0, easy: 0, medium: 0, hard: 0, topup: 0 };
for (const d of realSubs()) {
  const list = readSub(d.id);
  const c = countBy(list);
  const s = apply.summary.find((x) => x.sub === d.id) ?? { rescued: 0, removed: 0, web: 0 };
  const add = topup[d.id]?.added ?? 0;
  rows.push(`| ${name(d.parent!)} | ${d.name} | ${s.rescued} | ${s.removed} | ${s.web || '–'} | ${add || '–'} | ${list.length} | ${c.easy} / ${c.medium} / ${c.hard} |`);
  Object.assign(tot, { rescued: tot.rescued + s.rescued, removed: tot.removed + s.removed, web: tot.web + s.web, final: tot.final + list.length, easy: tot.easy + c.easy, medium: tot.medium + c.medium, hard: tot.hard + c.hard, topup: tot.topup + add });
  samples[d.id] = shuffled(list.filter((q) => !oldIds.has(q.id))).slice(0, 3);
}
const stages: Record<string, number> = {};
for (const r of removed) stages[r.stage] = (stages[r.stage] ?? 0) + 1;
const reasons: Record<string, number> = {};
for (const r of removed) for (const x of r.reasons) {
  const k = x.replace(/\s*\(.*$/, '').replace(/:.*$/, '').trim();
  reasons[k] = (reasons[k] ?? 0) + 1;
}
const pct = (n: number) => `%${Math.round((n / tot.final) * 100)}`;
const md = `# Soru bankası denetimi (feat/question-audit)

Son banka: ${tot.final} soru · kolay ${tot.easy} (${pct(tot.easy)}) / orta ${tot.medium} (${pct(tot.medium)}) / zor ${tot.hard} (${pct(tot.hard)})
Kurtarılan: ${tot.rescued} · atılan: ${tot.removed} (flag'li olup kurtarılmayanlar dahil) · web ile teyit edilen: ${tot.web} · zor tamamlama turunda eklenen: ${tot.topup}
Zorluk: kitle bilme oranı (20–30 yaş, üniversite mezunu): ≥%60 kolay, %30–60 orta, %10–30 zor, <%10 atıldı.

| Üst | Alt kategori | Kurtarılan | Atılan | Web teyitli | Tamamlamada eklenen | Son sayı | Kolay / Orta / Zor |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}

## Atılma aşamaları
${Object.entries(stages).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

## En sık atılma nedenleri
${Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
`;
writeFileSync(join(REVIEW, 'audit-report.md'), md, 'utf8');
writeFileSync(join(REVIEW, 'samples-v2.json'), JSON.stringify(samples, null, 2) + '\n', 'utf8');
console.log(md.split('\n').slice(0, 6).join('\n'));
console.log(JSON.stringify({ tot, usage }));
