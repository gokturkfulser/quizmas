import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Dedupe, bannedTopics } from '../scripts/gen/common.js';

const root = join(import.meta.dirname, '..');
const bank = readdirSync(join(root, 'data/questions')).flatMap((f) => JSON.parse(readFileSync(join(root, 'data/questions', f), 'utf8')) as { id: string; type?: string; options?: string[]; answerIndex?: number; answer?: string }[]);

describe('atılan sorular ve yasaklı konular', () => {
  const banned = bannedTopics();
  it('liste dolu ve atılan id\'ler bankada yok', () => {
    expect(banned.length).toBeGreaterThanOrEqual(9);
    const ids = new Set(bank.map((q) => q.id));
    for (const b of banned) expect(ids.has(b.id), b.id).toBe(false);
  });
  it('üretim aynı cevabı ya da konuyu yeniden kabul etmez', () => {
    const d = new Dedupe([]);
    for (const b of banned) {
      expect(d.find({ question: 'Yeni bir soru metni burada', options: [b.answer, 'x', 'y', 'z'], answerIndex: 0 }), b.id).toBe('atılmış konu');
      expect(d.find({ question: `${b.answer} hakkında hangisi doğrudur`, options: ['a', 'b', 'c', 'd'], answerIndex: 0 }), b.id).toBe('atılmış konu');
    }
    expect(d.find({ question: 'Tamamen alakasız yepyeni bir soru', options: ['Ankara', 'İzmir', 'Bursa', 'Adana'], answerIndex: 0 })).toBeNull();
  });
  it('soyadı sorusunda şıklar yalnız soyadı', () => {
    const q = bank.find((x) => x.id === 'diziler-130')!;
    for (const o of q.options!) expect(o.trim().split(/\s+/).length).toBe(1);
  });
});
