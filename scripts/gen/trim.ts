// Tamamlama turundan sonra: hedefin üstüne çıkan alt kategorilerde, fazla olan zorluktan
// (yalnızca bu pipeline'ın eklediği <alt>-1xx soruları, en yenisinden başlayarak) çıkarır.
// Çıkarılanlar data/review/trimmed.json'a yazılır (silinmez, ileride kullanılabilir).
// Kullanım: npx tsx scripts/gen/trim.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIFFICULTIES } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { REVIEW, countBy, readSub, realSubs, targetFor, writeSub } from './common.js';

const out = join(REVIEW, 'trimmed.json');
const trimmed: Question[] = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : [];
for (const d of realSubs()) {
  const list = readSub(d.id);
  const t = targetFor(d.id);
  const total = t.easy + t.medium + t.hard;
  const isNew = (q: Question) => q.id.startsWith(`${d.id}-`) && Number(q.id.slice(d.id.length + 1)) >= 101;
  let removed = 0;
  while (list.length > total) {
    const c = countBy(list);
    const over = [...DIFFICULTIES].filter((x) => c[x] > t[x]).sort((a, b) => c[b] - t[b] - (c[a] - t[a]))[0];
    if (!over) break;
    const idx = list.map((q, i) => [q, i] as const).filter(([q]) => q.difficulty === over && isNew(q)).at(-1)?.[1];
    if (idx === undefined) break;
    trimmed.push(...list.splice(idx, 1));
    removed++;
  }
  if (removed) {
    writeSub(d.id, list);
    console.log(`${d.id}: −${removed} → ${list.length} ${JSON.stringify(countBy(list))}`);
  }
}
writeFileSync(out, JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
