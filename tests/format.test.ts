import { describe, expect, it } from 'vitest';
import { formatScore } from '../client/lib/format.js';

describe('formatScore', () => {
  it('toplamlar ve delta tek biçimde (tr-TR)', () => {
    expect(formatScore(2826)).toBe('2.826');
    expect(formatScore(1008, { sign: true })).toBe('+1.008');
    expect(formatScore(1000, { sign: true })).toBe('+1.000');
    expect(formatScore(950, { sign: true })).toBe('+950');
    expect(formatScore(0, { sign: true })).toBe('0');
    expect(formatScore(12345.4)).toBe('12.345');
  });
});
