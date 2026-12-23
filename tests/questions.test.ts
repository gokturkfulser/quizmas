import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIN_PLAYABLE } from '../shared/protocol.js';
import { checkQuestionBank } from '../scripts/validate-questions.js';

/** Geçici data/ klasörü: tek üst kategori 'ust' altında verilen alt kategoriler; flags klasöründe yalnızca tr.svg var. */
function fixture(questions: Record<string, unknown[]>, extraDefs: object[] = []): { dir: string; flagDir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'quizmas-q-'));
  mkdirSync(join(dir, 'questions'));
  const flagDir = join(dir, 'flags');
  mkdirSync(flagDir);
  writeFileSync(join(flagDir, 'tr.svg'), '<svg/>');
  const defs = [{ id: 'ust', name: 'Üst', icon: 'star', parent: null }, ...Object.keys(questions).map((id) => ({ id, name: id, icon: 'star', parent: 'ust' })), ...extraDefs];
  writeFileSync(join(dir, 'categories.json'), JSON.stringify(defs));
  for (const [id, list] of Object.entries(questions)) writeFileSync(join(dir, 'questions', `${id}.json`), JSON.stringify(list));
  return { dir, flagDir };
}
const q = (id: string, category: string, question: string, options = ['Bir', 'İki', 'Üç', 'Dört'], extra: object = {}) => ({
  id,
  category,
  type: 'mcq',
  question,
  options,
  answerIndex: 0,
  difficulty: 'easy',
  ...extra,
});
const check = (questions: Record<string, unknown[]>, extraDefs: object[] = []) => {
  const f = fixture(questions, extraDefs);
  return checkQuestionBank(f.dir, { flagDir: f.flagDir });
};

describe('validate-questions kuralları yakalar', () => {
  const r = check({
    a: [
      q('a-1', 'a', "Türkiye'nin başkenti neresidir?"),
      q('a-1', 'a', "Mısır'ın başkenti neresidir?"), // id tekrarı
      q('a-3', 'b', "Fransa'nın başkenti neresidir?"), // yanlış kategori
      q('a-4', 'a', 'Şıkları tekrarlı soru hangisidir?', ['Bir', 'bir', 'Üç', 'Dört']),
      q('a-5', 'a', 'Uzun şıklı soru hangisidir?', ['Bu şık yirmi sekiz karakterden çok daha uzun', 'İki', 'Üç', 'Dört']),
      q('a-6', 'a', 'Şu anki dünya şampiyonu kimdir?'),
      q('a-7', 'a', 'Hangisi doğrudur?', ['Hepsi', 'İki', 'Üç', 'Dört']),
      q('a-8', 'a', 'x'.repeat(95) + '?'),
      q('a-9', 'a', 'Cevap indeksi hatalı soru hangisidir?', undefined, { answerIndex: 4 }),
      q('a-10', 'a', 'Bilinmeyen tipte soru hangisidir?', undefined, { type: 'video' }),
      q('a-11', 'a', 'Açıklaması çok uzun olan soru hangisi?', undefined, { explanation: 'y'.repeat(120) }),
    ],
    b: [q('b-1', 'b', 'TÜRKİYE’NİN başkenti neresidir?')], // kategoriler arası tekrar (normalize)
    tf: [
      q('tf-1', 'tf', 'Dört şıklı doğru yanlış sorusu olur mu?', undefined, { type: 'tf' }),
      q('tf-2', 'tf', 'Şıkları yanlış yazılmış D/Y sorusu mu?', ['Evet', 'Hayır'], { type: 'tf' }),
      q('tf-3', 'tf', 'Cevap indeksi iki olan D/Y sorusu mu?', ['Doğru', 'Yanlış'], { type: 'tf', answerIndex: 2 }),
    ],
    flag: [
      q('fl-1', 'flag', 'Bu bayrak hangi ülkenin? (kod yok)', ['Japonya', 'Çin', 'Kore', 'Vietnam'], { type: 'flag' }),
      q('fl-2', 'flag', 'Bu bayrak hangi ülkenin? (büyük harf)', ['Japonya', 'Çin', 'Kore', 'Vietnam'], { type: 'flag', flag: 'JP' }),
      q('fl-3', 'flag', 'Bu bayrak hangi ülkenin? (dosya yok)', ['Japonya', 'Çin', 'Kore', 'Vietnam'], { type: 'flag', flag: 'zz' }),
      q('fl-4', 'flag', 'Bu bayrak hangi ülkenin? (geçerli)', ['Türkiye', 'Tunus', 'Çin', 'Vietnam'], { type: 'flag', flag: 'tr' }),
      q('fl-5', 'flag', 'Bayrak alanı olan düz soru hangisidir?', undefined, { flag: 'tr' }),
    ],
    emoji: [
      q('em-1', 'emoji', 'Emoji alanı boş olan soru hangisidir?', ['Bir', 'İki', 'Üç', 'Dört'], { type: 'emoji', emoji: ' ' }),
      q('em-2', 'emoji', 'Emoji alanında harf olan soru hangisi?', ['Bir', 'İki', 'Üç', 'Dört'], { type: 'emoji', emoji: 'abc' }),
      q('em-3', 'emoji', 'Hangi film bu emojilerle anlatılıyor?', ['Titanik', 'Avatar', 'Up', 'Cars'], { type: 'emoji', emoji: '🚢🧊💔' }),
    ],
  });
  const has = (s: string) => expect(r.errors.some((e) => e.includes(s)), s).toBe(true);
  const hasAt = (id: string, s: string) => expect(r.errors.some((e) => e.includes(id) && e.includes(s)), `${id}: ${s}`).toBe(true);
  it.each([['id tekrarı'], ['category "b" ≠ "a"'], ['şıklar benzersiz değil'], ['karakter (> 28)'], ['karakter (> 90)'], ['zamana bağlı'], ['answerIndex 0–3'], ['birebir aynı soru'], ['type mcq|tf|flag|emoji']])('%s', (s) => has(s));

  it('explanation tek satır ve kısa olmalı', () => hasAt('a/a-11', 'explanation'));
  it('tf: 2 şık, şıklar Doğru/Yanlış, answerIndex 0–1', () => {
    hasAt('tf/tf-1', '2 şık olmalı');
    hasAt('tf/tf-2', '["Doğru", "Yanlış"]');
    hasAt('tf/tf-3', 'answerIndex 0–1');
  });
  it('flag: geçerli ISO kodu ve SVG dosyası', () => {
    hasAt('flag/fl-1', 'ISO 3166-1');
    hasAt('flag/fl-2', 'ISO 3166-1');
    hasAt('flag/fl-3', 'SVG yok');
    expect(r.errors.some((e) => e.includes('flag/fl-4'))).toBe(false);
    hasAt('flag/fl-5', 'yalnızca type=flag');
  });
  it('emoji: boş olmayan, gerçekten emoji içeren alan', () => {
    hasAt('emoji/em-1', 'emoji alanı boş');
    hasAt('emoji/em-2', 'emoji yok');
    expect(r.errors.some((e) => e.includes('emoji/em-3'))).toBe(false);
  });
  it('az sorulu alt kategori "yakında" olur (hata değil)', () => {
    const a = r.categories.find((c) => c.id === 'a')!;
    expect(a.playable).toBe(false);
    expect(r.errors.some((e) => e.includes('(< '))).toBe(false);
  });
  it('üst kategorisi olmayan alt kategori yakalanır', () => {
    const r2 = check({ x: [] }, [{ id: 'y', name: 'y', icon: 'star', parent: 'yok' }]);
    expect(r2.errors.some((e) => e.includes('üst kategori "yok" yok'))).toBe(true);
  });
});

describe('soru bankası kalitesi (scripts/validate-questions.ts)', () => {
  const r = checkQuestionBank();

  it('hiç hata yok: şık sayısı/tipi, answerIndex, benzersiz id, kategori, uzunluk, tekrar, zorluk payı, bayrak dosyası', () => {
    expect(r.errors).toEqual([]);
  });

  it('kategori ağacı: 7 klasik + 5 Eğlence Turu + Final üst kategorisi + test, tüm alt kategoriler bir üst kategoriye bağlı', () => {
    const parents = r.categories.filter((c) => !c.parent);
    expect(parents.filter((p) => !p.test).map((p) => p.id)).toEqual([
      'eglence', 'spor', 'cografya', 'tarih', 'bilim', 'kultur', 'ozel',
      'fun-muzik', 'fun-dizi-sinema', 'fun-unluler', 'fun-internet', 'fun-nostalji', 'final',
    ]);
    expect(parents.filter((p) => p.test).map((p) => p.id)).toEqual(['test', 'test-eglence-turu', 'test-final']);
    for (const c of r.categories.filter((x) => x.parent)) expect(parents.some((p) => p.id === c.parent)).toBe(true);
  });

  it(`gerçek bankada ${MIN_PLAYABLE}+ sorulu alt kategoriler seçilebilir, diğerleri "yakında" (final: 1+ soru)`, () => {
    const finalParents = new Set(r.categories.filter((x) => !x.parent && x.id.startsWith('final')).map((x) => x.id));
    for (const c of r.categories.filter((x) => x.parent && !x.test)) expect(c.playable, c.name).toBe(finalParents.has(c.parent!) ? c.count > 0 : c.count >= MIN_PLAYABLE);
  });

  it('test bankası: 10 mcq, 5 tf, 5 flag, 5 emoji, 6 number; eğlence: image, lyric; final: 10 kategori × 2', () => {
    const t = r.categories.find((c) => c.id === 'test-sorulari')!;
    expect(t.types).toMatchObject({ mcq: 10, tf: 5, flag: 5, emoji: 5, number: 6, image: 0, lyric: 0, final: 0 });
    expect(t.easy && t.medium && t.hard).toBeTruthy();
    const e = r.categories.find((c) => c.id === 'test-eglence')!;
    expect(e.types).toMatchObject({ mcq: 4, emoji: 2, image: 3, lyric: 3 });
    const finals = r.categories.filter((c) => c.parent === 'test-final');
    expect(finals).toHaveLength(10);
    for (const f of finals) expect(f.types.final, f.id).toBe(2);
  });
});
