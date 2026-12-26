// Tek sorunun kabul edilen yazımlarını oyunun normalizasyonuyla tekilleştirir (içerik yazdırmaz).
import { readFileSync, writeFileSync } from 'node:fs';
import { normalizeAnswer } from '../../server/game/final.js';
const [file, id] = process.argv.slice(2);
const qs = JSON.parse(readFileSync(file!, 'utf8'));
const q = qs.find((x: any) => x.id === id);
const seen = new Set([normalizeAnswer(q.answer)]);
const before = (q.aliases ?? []).length;
const dropped: number[] = [];
q.aliases = (q.aliases ?? []).filter((a: string, i: number) => {
  const n = normalizeAnswer(a);
  if (seen.has(n)) return dropped.push(i), false;
  seen.add(n);
  return true;
});
if (!q.aliases.length) delete q.aliases;
writeFileSync(file!, JSON.stringify(qs, null, 2) + '\n');
console.log(JSON.stringify({ id, once: before, sonra: q.aliases?.length ?? 0, atilanSira: dropped }));
