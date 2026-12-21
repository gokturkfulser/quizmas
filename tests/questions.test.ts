import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkQuestionBank } from '../scripts/validate-questions.js';

/** Geçici bir data/ klasörü kurar. */
function fixture(questions: Record<string, unknown[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'quizmas-q-'));
  mkdirSync(join(dir, 'questions'));
  writeFileSync(join(dir, 'categories.json'), JSON.stringify(Object.keys(questions).map((id) => ({ id, name: id, icon: 'star' }))));
  for (const [id, list] of Object.entries(questions)) writeFileSync(join(dir, 'questions', `${id}.json`), JSON.stringify(list));
  return dir;
}
const q = (id: string, category: string, question: string, options = ['Bir', 'İki', 'Üç', 'Dört'], extra: object = {}) => ({
  id,
  category,
  question,
  options,
  answerIndex: 0,
  difficulty: 'easy',
  ...extra,
});

describe('validate-questions kuralları yakalar', () => {
  const r = checkQuestionBank(
    fixture({
      a: [
        q('a-1', 'a', 'Türkiye\'nin başkenti neresidir?'),
        q('a-1', 'a', 'Mısır\'ın başkenti neresidir?'), // id tekrarı
        q('a-3', 'b', 'Fransa\'nın başkenti neresidir?'), // yanlış kategori
        q('a-4', 'a', 'Şıkları tekrarlı soru hangisidir?', ['Bir', 'bir', 'Üç', 'Dört']),
        q('a-5', 'a', 'Uzun şıklı soru hangisidir?', ['Bu şık yirmi sekiz karakterden çok daha uzun', 'İki', 'Üç', 'Dört']),
        q('a-6', 'a', 'Şu anki dünya şampiyonu kimdir?'),
        q('a-7', 'a', 'Hangisi doğrudur?', ['Hepsi', 'İki', 'Üç', 'Dört']),
        q('a-8', 'a', 'x'.repeat(95) + '?'),
        q('a-9', 'a', 'Cevap indeksi hatalı soru hangisidir?', undefined, { answerIndex: 4 }),
      ],
      b: [q('b-1', 'b', 'TÜRKİYE’NİN başkenti neresidir?')], // kategoriler arası tekrar (normalize)
    }),
  );
  const has = (s: string) => expect(r.errors.some((e) => e.includes(s)), s).toBe(true);
  it.each([
    ['id tekrarı'],
    ['category "b" ≠ "a"'],
    ['şıklar benzersiz değil'],
    ['karakter (> 28)'],
    ['karakter (> 90)'],
    ['zamana bağlı'],
    ['answerIndex 0–3'],
    ['birebir aynı soru'],
    ['soru (< 40)'],
  ])('%s', (s) => has(s));
});

describe('soru bankası kalitesi (scripts/validate-questions.ts)', () => {
  const r = checkQuestionBank();

  it('hiç hata yok: 4 benzersiz şık, answerIndex, benzersiz id, kategori, uzunluk, tekrar, zorluk payı', () => {
    expect(r.errors).toEqual([]);
  });

  it('her kategoride en az 40 soru', () => {
    expect(r.categories.length).toBeGreaterThanOrEqual(6);
    for (const c of r.categories) expect(c.count, c.name).toBeGreaterThanOrEqual(40);
  });

  it('doğru cevabın dosyadaki yeri dört şıkka dağılmış', () => {
    for (const c of r.categories) expect(Math.min(...c.positions), c.name).toBeGreaterThan(0);
  });
});
