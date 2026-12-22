// Tarih grubunda kolay payını %50'ye indirmek için en bilinen (knowPct en yüksek) kolay soruları trimmed.json'a taşır.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVIEW, readSub, writeSub } from './common.js';
import { ADIR } from './audit.js';

const audit = JSON.parse(readFileSync(join(ADIR, 'audit.json'), 'utf8')) as Record<string, { knowPct: number }>;
const trimmed = JSON.parse(readFileSync(join(REVIEW, 'trimmed.json'), 'utf8'));
const plan: Record<string, number> = { 'turk-tarihi': 6, 'dunya-tarihi': 6 };
for (const [sub, n] of Object.entries(plan)) {
  const list = readSub(sub);
  const out = list
    .filter((q) => q.difficulty === 'easy' && audit[q.id])
    .sort((a, b) => audit[b.id]!.knowPct - audit[a.id]!.knowPct)
    .slice(0, n);
  const ids = new Set(out.map((q) => q.id));
  writeSub(sub, list.filter((q) => !ids.has(q.id)));
  trimmed.push(...out);
  console.log(sub, '−', out.length, out.map((q) => `${q.id}:%${audit[q.id]!.knowPct}`).join(' '));
}
writeFileSync(join(REVIEW, 'trimmed.json'), JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
