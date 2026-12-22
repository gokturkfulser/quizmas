import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, pickQuestions, shuffleOptions, validateQuestion } from '../server/game/questionBank.js';
import { makeBank, seeded } from './helpers.js';

describe('pickQuestions', () => {
  it('seçilen kategorilerden eşit dağılımla ve tekrarsız çeker', () => {
    const bank = makeBank({ a: 20, b: 20, c: 20, d: 20 });
    for (let s = 1; s <= 30; s++) {
      const qs = pickQuestions(bank, ['a', 'b', 'c'], 10, new Set(), seeded(s)).questions;
      expect(qs).toHaveLength(10);
      expect(new Set(qs.map((q) => q.id)).size).toBe(10);
      const per = ['a', 'b', 'c'].map((c) => qs.filter((q) => q.category === c).length);
      expect(Math.max(...per) - Math.min(...per)).toBeLessThanOrEqual(1);
      expect(qs.some((q) => q.category === 'd')).toBe(false);
    }
  });

  it('art arda aynı kategori gelmez (mümkün olduğunda)', () => {
    const bank = makeBank({ a: 20, b: 20 });
    const qs = pickQuestions(bank, ['a', 'b'], 20, new Set(), seeded(7)).questions;
    for (let i = 1; i < qs.length; i++) expect(qs[i]!.category).not.toBe(qs[i - 1]!.category);
  });

  it('yetersiz kategori açığını diğerlerinden tamamlar', () => {
    const bank = makeBank({ a: 2, b: 20 });
    const qs = pickQuestions(bank, ['a', 'b'], 15, new Set(), seeded(3)).questions;
    expect(qs).toHaveLength(15);
    expect(qs.filter((q) => q.category === 'a')).toHaveLength(2);
  });

  it('odada daha önce sorulanları mümkünse tekrar etmez', () => {
    const bank = makeBank({ a: 20 });
    const first = pickQuestions(bank, ['a'], 10, new Set(), seeded(1)).questions;
    const second = pickQuestions(bank, ['a'], 10, new Set(first.map((q) => q.id)), seeded(2)).questions;
    expect(second.filter((q) => first.some((f) => f.id === q.id))).toHaveLength(0);
  });
});

describe('shuffleOptions', () => {
  it('doğru cevabın metni karışık sırada da doğru indekste kalır', () => {
    const bank = makeBank({ a: 8 });
    const rng = seeded(9);
    const positions = new Set<number>();
    for (const q of bank.byCategory.get('a')!) {
      for (let k = 0; k < 10; k++) {
        const s = shuffleOptions(q, rng);
        expect(s.options[s.answerIndex]).toBe(q.options[q.answerIndex]);
        expect([...s.options].sort()).toEqual([...q.options].sort());
        positions.add(s.answerIndex);
      }
    }
    expect(positions.size).toBe(4);
  });
});

describe('soru doğrulama', () => {
  it('hatalı soruları yakalar', () => {
    expect(validateQuestion({ id: 'x', category: 'a', question: 'Soru nedir?', options: ['1', '2', '3'], answerIndex: 0, difficulty: 'easy' }, 'a')).toContain(
      'options 4 elemanlı olmalı',
    );
    expect(validateQuestion({ id: 'x', category: 'a', question: 'Soru nedir?', options: ['1', '2', '3', '1'], answerIndex: 4, difficulty: 'x' }, 'a')).toEqual([
      'tekrarlı şık',
      'answerIndex 0–3 olmalı',
      'difficulty easy|medium|hard olmalı',
    ]);
  });

  it('gerçek soru bankası geçerli yüklenir (test kategorisi yalnızca TEST_MODE ile)', () => {
    const bank = loadQuestionBank(join(findRoot(), 'data'));
    expect(bank.categories.filter((c) => !c.parent).length).toBe(7);
    expect(bank.categories.some((c) => c.test)).toBe(false);
    expect(bank.byCategory.has('test-sorulari')).toBe(false);
    const subs = bank.categories.filter((c) => c.parent);
    for (const c of subs) expect(c.playable).toBe(c.count >= 15);
    // Faz B sonrası: 26 alt kategorinin hepsi seçilebilir ve hedefe yakın (~30; Emoji/Yılbaşı 25)
    expect(subs).toHaveLength(26);
    for (const c of subs) expect(c.count, c.id).toBeGreaterThanOrEqual(25);
    expect(subs.reduce((s, c) => s + c.count, 0)).toBeGreaterThanOrEqual(750);
    const withTest = loadQuestionBank(join(findRoot(), 'data'), { testMode: true });
    expect(withTest.categories.filter((c) => c.test).map((c) => c.id)).toEqual(['test', 'test-sorulari']);
    expect(withTest.byCategory.get('test-sorulari')).toHaveLength(25);
  });
});
