import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'data', 'social');
const load = (k: string) => JSON.parse(readFileSync(join(dir, `${k}.json`), 'utf8')) as { id: string; text: string; options?: string[] }[];
const norm = (s: string) => s.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

describe('sosyal tur içeriği', () => {
  const personal = load('personal');
  const majority = load('majority');
  const among = load('among');
  it('sayılar: 60 kişisel, 80 çoğunluk, 60 aramızda kim; id ve metin tekrarı yok', () => {
    expect([personal.length, majority.length, among.length]).toEqual([60, 80, 60]);
    for (const list of [personal, majority, among]) {
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
      expect(new Set(list.map((x) => norm(x.text))).size).toBe(list.length);
    }
  });
  it('atılan tekrarlar yok, elle düzeltilen metinler yerinde', () => {
    for (const id of ['majority-53', 'majority-54', 'majority-55', 'majority-34']) expect(majority.some((x) => x.id === id)).toBe(false);
    expect(personal.some((x) => x.id === 'personal-58')).toBe(false);
    expect(majority.find((x) => x.id === 'majority-14')?.text).toBe('Lahmacun nasıl yenir?');
    expect(among.find((x) => x.id === 'among-2')?.text).toBe("Gece 3'te kim arar?");
    expect(personal.find((x) => x.id === 'personal-14')?.text).toBe('İzlediğini itiraf etmeye utandığın dizi ya da program?');
  });
  it('"Aramızda kim" soru metninde geçmez (tur başlığında var)', () => {
    for (const x of [...among, ...majority]) expect(x.text, x.id).not.toMatch(/aramızda/i);
  });
  it('çoğunluk sorularında 4 farklı şık, en fazla 28 karakter', () => {
    for (const q of majority) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options!.map(norm)).size).toBe(4);
      for (const o of q.options!) expect(o.length).toBeLessThanOrEqual(28);
    }
  });
});
