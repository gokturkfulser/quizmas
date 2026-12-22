// Faz B raporu: alt kategori başına soru sayısı, zorluk dağılımı, üretim/flag sayıları ve oranı;
// data/review/report.md + data/review/samples.json (her alt kategoriden rastgele 3 soru, tercihen yeni üretilenlerden).
// Kullanım: npx tsx scripts/gen/report.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, REVIEW, categoryDefs, countBy, readSub, realSubs, shuffled, targetFor, type FlagRecord } from './common.js';

interface Row {
  sub: string;
  name: string;
  parent: string;
  total: number;
  easy: number;
  medium: number;
  hard: number;
  added: number;
  generated: number;
  flagged: number;
  rejected: number;
  generator: string;
  verifier: string;
}

const defs = categoryDefs();
const flagged: FlagRecord[] = existsSync(join(REVIEW, 'flagged.json')) ? JSON.parse(readFileSync(join(REVIEW, 'flagged.json'), 'utf8')) : [];
const wd = existsSync(join(CACHE, 'wikidata-result.json')) ? JSON.parse(readFileSync(join(CACHE, 'wikidata-result.json'), 'utf8')) : {};
const rows: Row[] = [];
const samples: Record<string, unknown[]> = {};
for (const d of realSubs()) {
  const list = readSub(d.id);
  const c = countBy(list);
  const st = (() => {
    const parts = ['state-r1', 'state'].map((dir) => join(CACHE, dir, `${d.id}.json`)).filter(existsSync).map((p) => JSON.parse(readFileSync(p, 'utf8')));
    if (!parts.length) return null;
    return { generator: parts[0].generator, verifier: parts[0].verifier, generated: parts.reduce((s, p) => s + p.generated, 0), rejected: parts.reduce((s, p) => s + p.rejected, 0) };
  })();
  const w = wd[d.id];
  const isNew = (id: string) => /-\d{3}$/.test(id) && id.startsWith(`${d.id}-`) && Number(id.slice(d.id.length + 1)) >= 101;
  rows.push({
    sub: d.id,
    name: d.name,
    parent: defs.find((p) => p.id === d.parent)!.name,
    total: list.length,
    ...c,
    added: list.filter((q) => isNew(q.id)).length,
    generated: st?.generated ?? w?.generated ?? 0,
    flagged: flagged.filter((f) => f.subcategory === d.id).length,
    rejected: st?.rejected ?? 0,
    generator: st?.generator ?? (w ? 'wikidata' : '—'),
    verifier: st?.verifier ?? (d.id === 'baskentler' ? 'opus' : d.id === 'bayraklar' ? 'codex' : '—'),
  });
  const fresh = list.filter((q) => isNew(q.id));
  samples[d.id] = shuffled(fresh.length >= 3 ? fresh : list).slice(0, 3);
}

const pct = (a: number, b: number) => (b ? `%${Math.round((a / b) * 100)}` : '—');
const tot = rows.reduce(
  (s, r) => ({ total: s.total + r.total, added: s.added + r.added, generated: s.generated + r.generated, flagged: s.flagged + r.flagged, rejected: s.rejected + r.rejected, easy: s.easy + r.easy, medium: s.medium + r.medium, hard: s.hard + r.hard }),
  { total: 0, added: 0, generated: 0, flagged: 0, rejected: 0, easy: 0, medium: 0, hard: 0 },
);
const lines = [
  '# Faz B: soru üretim raporu',
  '',
  `Toplam ${tot.total} soru (${tot.added} yeni) · kolay ${tot.easy} (${pct(tot.easy, tot.total)}) / orta ${tot.medium} (${pct(tot.medium, tot.total)}) / zor ${tot.hard} (${pct(tot.hard, tot.total)})`,
  `Doğrulamaya giden ${tot.generated - tot.rejected} sorudan ${tot.flagged} flag (${pct(tot.flagged, tot.generated - tot.rejected)}); ön denetimde (şema, uzunluk, tekrar, konu sınırı) elenen ${tot.rejected}.`,
  '',
  '| Üst | Alt kategori | Soru | Hedef | Kolay | Orta | Zor | Yeni | Üretilen | Ön denetim reddi | Flag | Flag oranı | Üretici → doğrulayıcı |',
  '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => {
    const t = targetFor(r.sub);
    const verified = r.generated - r.rejected;
    return `| ${r.parent} | ${r.name} | ${r.total} | ${t.easy + t.medium + t.hard} | ${r.easy} | ${r.medium} | ${r.hard} | ${r.added} | ${r.generated} | ${r.rejected} | ${r.flagged} | ${pct(r.flagged, verified)} | ${r.generator} → ${r.verifier} |`;
  }),
  '',
  '## Flag nedenleri',
  '',
  ...Object.entries(
    flagged.flatMap((f) => f.reasons.map((x) => x.replace(/confidence \d/, 'confidence ≤ 3').replace(/zorluk .*/, 'zorluk 2 seviye farklı').replace(/kaynak: .*/, (m) => m.replace(/HTTP \d+/, 'HTTP hata'))))
      .reduce((m: Record<string, number>, k) => ((m[k] = (m[k] ?? 0) + 1), m), {}),
  )
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `- ${k}: ${v}`),
];
writeFileSync(join(REVIEW, 'report.md'), lines.join('\n') + '\n', 'utf8');
writeFileSync(join(REVIEW, 'samples.json'), JSON.stringify(samples, null, 2) + '\n', 'utf8');
console.log(lines.slice(0, 4).join('\n'));
console.log(JSON.stringify(rows.map((r) => [r.sub, r.total, r.easy, r.medium, r.hard, r.generated, r.flagged])));
