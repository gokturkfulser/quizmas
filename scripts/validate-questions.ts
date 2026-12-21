// Soru bankasını doğrular ve kategori/zorluk/doğru-şık dağılımını raporlar.
// Kullanım: npm run validate:questions
import { join } from 'node:path';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';

const bank = loadQuestionBank(join(findRoot(), 'data')); // hatalıysa ayrıntılı listeyle fırlatır
const seen = new Map<string, string>();
const dupes: string[] = [];
let total = 0;
for (const c of bank.categories) {
  const qs = bank.byCategory.get(c.id)!;
  total += qs.length;
  const diff = { easy: 0, medium: 0, hard: 0 };
  const pos = [0, 0, 0, 0];
  for (const q of qs) {
    diff[q.difficulty]++;
    pos[q.answerIndex]!++;
    const key = q.question.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (seen.has(key)) dupes.push(`${q.id} ≈ ${seen.get(key)}`);
    else seen.set(key, q.id);
  }
  console.log(
    `${c.name.padEnd(18)} ${String(qs.length).padStart(3)} soru · kolay ${diff.easy} / orta ${diff.medium} / zor ${diff.hard} · doğru şık A-B-C-D ${pos.join('-')}`,
  );
}
console.log(`Toplam ${total} soru`);
if (dupes.length) {
  console.error(`Tekrarlanan sorular:\n- ${dupes.join('\n- ')}`);
  process.exit(1);
}
