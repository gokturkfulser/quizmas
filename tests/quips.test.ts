import { describe, expect, it } from 'vitest';
import { QUIPS, QuipDeck, fillName, numberQuipKind, phoneRevealKind, phoneStandingKind, revealQuipKind, standingsQuipKind } from '../shared/quips.js';

describe('eğlenceli yazılar', () => {
  it('aynı oyunda havuzun hepsi kullanılmadan tekrar yok', () => {
    const deck = new QuipDeck(() => 0.3);
    const pool = QUIPS.phone.right;
    const first = Array.from({ length: pool.length }, () => deck.pick('r', pool));
    expect(new Set(first).size).toBe(pool.length);
    // havuz bitince yeniden başlar
    expect(pool).toContain(deck.pick('r', pool));
    deck.reset();
    const again = Array.from({ length: pool.length }, () => deck.pick('r', pool));
    expect(new Set(again).size).toBe(pool.length);
  });
  it('{isim} yalın yerleşir, ek yok', () => {
    expect(fillName(QUIPS.tv.oneRight[0], 'Deniz')).toBe('Tek bilen: Deniz. Hesabını sorun.');
    expect(fillName(QUIPS.tv.champion[0], 'Ayşe')).toBe('Ayşe bunu bir yıl anlatacak.');
    for (const t of Object.values(QUIPS.tv).flat()) expect(t).not.toMatch(/\{isim\}['’]/);
  });
  it('soru sonucu türü', () => {
    expect(revealQuipKind({ answered: 4, players: 4, correct: ['a', 'b', 'c', 'd'], counts: [0, 4, 0, 0], answerIndex: 1 }).kind).toBe('allRight');
    expect(revealQuipKind({ answered: 4, players: 4, correct: [], counts: [1, 0, 3, 0], answerIndex: 1 }).kind).toBe('noneRight');
    expect(revealQuipKind({ answered: 4, players: 4, correct: ['Ece'], counts: [1, 1, 2, 0], answerIndex: 1 })).toEqual({ kind: 'oneRight', name: 'Ece' });
    expect(revealQuipKind({ answered: 6, players: 6, correct: ['a', 'b'], counts: [0, 2, 4, 0], answerIndex: 1 }).kind).toBe('sameWrong');
    expect(revealQuipKind({ answered: 6, players: 6, correct: ['a', 'b', 'c'], counts: [1, 3, 2, 0], answerIndex: 1 }).kind).toBe('other');
  });
  it('sıralama türü: eşitlik > yeni lider > 3+ yükselen > lider aynı', () => {
    const r = (nickname: string, rank: number, prevRank: number | null) => ({ nickname, rank, prevRank });
    expect(standingsQuipKind([r('A', 1, 2), r('B', 1, 1)])?.kind).toBe('topTie');
    expect(standingsQuipKind([r('A', 1, 2), r('B', 2, 1)])).toEqual({ kind: 'newLeader', name: 'A' });
    expect(standingsQuipKind([r('A', 1, 1), r('B', 2, 5), r('C', 3, 2)])).toEqual({ kind: 'riser', name: 'B' });
    expect(standingsQuipKind([r('A', 1, 1), r('B', 2, 2)])).toEqual({ kind: 'sameLeader', name: 'A' });
  });
  it('sayı: tam isabet ve sıfırlarla fazla oynayan', () => {
    expect(numberQuipKind(true, [100], 100)).toBe('numberExact');
    expect(numberQuipKind(false, [5, 1001], 100)).toBe('numberZeros');
    expect(numberQuipKind(false, [5, 1000], 100)).toBeNull();
  });
  it('telefon türleri', () => {
    expect(phoneRevealKind({ status: 'right', streak: 3 })).toBe('streak');
    expect(phoneRevealKind({ status: 'wrong', streak: 0, brokenStreak: 4 })).toBe('streakBroken');
    expect(phoneRevealKind({ status: 'none', streak: 0 })).toBe('none');
    expect(phoneStandingKind(5, 3, 5)).toBe('last');
    expect(phoneStandingKind(2, 4, 6)).toBe('rose');
    expect(phoneStandingKind(4, 2, 6)).toBe('fell');
    expect(phoneStandingKind(2, 2, 6)).toBeNull();
  });
});
