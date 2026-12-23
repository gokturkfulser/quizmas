// feat/question-fixes raporu: boşaltılan source / silinen explanation / eklenen soru / zorluk dağılımı;
// samples-v3.json = bu dalda eklenen sorulardan 10 rastgele örnek.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Question } from '../../server/game/questionBank.js';
import { CACHE, REVIEW, ROOT, categoryDefs, countBy, readSub, realSubs, shuffled } from './common.js';

const base = process.argv[2] ?? 'main';
const apply = JSON.parse(readFileSync(join(CACHE, 'fixes', 'apply.json'), 'utf8')) as { sourceCleared: number; explanationDeleted: number; dropped: number };
const names = new Map(categoryDefs().map((c) => [c.id, c.name]));
const added: Question[] = [];
const rows: string[] = [];
const tot = { easy: 0, medium: 0, hard: 0, n: 0 };
for (const d of realSubs()) {
  let old = new Set<string>();
  try {
    old = new Set((JSON.parse(execSync(`git show ${base}:data/questions/${d.id}.json`, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })) as Question[]).map((q) => q.id));
  } catch {
    /* yeni dosya */
  }
  const list = readSub(d.id);
  const fresh = list.filter((q) => !old.has(q.id));
  added.push(...fresh);
  const c = countBy(list);
  Object.assign(tot, { easy: tot.easy + c.easy, medium: tot.medium + c.medium, hard: tot.hard + c.hard, n: tot.n + list.length });
  if (fresh.length) rows.push(`| ${names.get(d.id)} | ${fresh.length} (${fresh.map((q) => q.id).join(', ')}) | ${list.length} | ${c.easy} / ${c.medium} / ${c.hard} |`);
}
const pct = (x: number) => `%${Math.round((x / tot.n) * 100)}`;
const md = `# feat/question-fixes raporu

- Boşaltılan source: ${apply.sourceCleared}
- Silinen explanation: ${apply.explanationDeleted}
- Atılan soru: ${apply.dropped} (hayvanlar-130)
- Eklenen soru: ${added.length}
- Banka: ${tot.n} soru · kolay ${tot.easy} (${pct(tot.easy)}) / orta ${tot.medium} (${pct(tot.medium)}) / zor ${tot.hard} (${pct(tot.hard)})

| Alt kategori | Eklenen | Son sayı | Kolay / Orta / Zor |
|---|---|---|---|
${rows.join('\n')}
`;
writeFileSync(join(REVIEW, 'fixes-report.md'), md, 'utf8');
writeFileSync(join(REVIEW, 'samples-v3.json'), JSON.stringify(shuffled(added).slice(0, 10), null, 2) + '\n', 'utf8');
console.log(md);
