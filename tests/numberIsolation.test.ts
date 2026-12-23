import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRoot } from '../server/config.js';
import { loadQuestionBank, numberPool, pickQuestions } from '../server/game/questionBank.js';
import { numberSubs } from '../server/game/rounds.js';
import { seeded } from './helpers.js';

// Sayı soruları klasik kategori dosyalarında (futbol, sinema…) duruyor. Klasik/Eğlence turunda asla seçilmemeli,
// lobideki kategori sayılarına girmemeli; Sayı tahmini turu yalnızca bu tipi kullanmalı.
describe('number tipi turlar arasında ayrık (gerçek banka)', () => {
  const bank = loadQuestionBank(join(findRoot(), 'data'));
  const subs = bank.categories.filter((c) => c.parent);

  it('kategori listeleri ve lobi sayıları number içermez', () => {
    let nums = 0;
    for (const c of subs) {
      const list = bank.byCategory.get(c.id) ?? [];
      expect(list.some((q) => q.type === 'number'), c.id).toBe(false);
      expect(c.count, c.id).toBe(list.length);
      nums += c.numberCount ?? 0;
    }
    expect(nums).toBeGreaterThanOrEqual(45);
    // Üst kategori sayısı da yalnız normal sorulardan oluşur
    for (const p of bank.categories.filter((c) => !c.parent)) {
      const own = subs.filter((s) => s.parent === p.id).reduce((s, c) => s + c.count, 0);
      expect(p.count, p.id).toBe(own);
    }
  });

  it('Klasik ve Eğlence turu seçimi hiçbir zaman number döndürmez', () => {
    const normal = subs.filter((c) => c.round !== 'final' && c.playable).map((c) => c.id);
    for (let s = 1; s <= 40; s++) {
      const qs = pickQuestions(bank, normal, 20, new Set(), seeded(s)).questions;
      expect(qs.length).toBe(20);
      expect(qs.some((q) => q.type === 'number' || q.type === 'final')).toBe(false);
    }
  });

  it('Sayı tahmini havuzu yalnızca number tipindedir ve bankadaki tüm sayı sorularını kapsar', () => {
    const pool = numberPool(bank, numberSubs(bank, false));
    expect(pool.length).toBeGreaterThanOrEqual(45);
    expect(pool.every((q) => q.type === 'number')).toBe(true);
    const total = subs.reduce((s, c) => s + (c.numberCount ?? 0), 0);
    expect(pool.length).toBe(total);
  });
});
