import { describe, expect, it } from 'vitest';
import { choiceFromKey, isTyping } from '../client/lib/keys.js';
import { POINTS, finalValue, questionValue, streakValue } from '../shared/points.js';
import { scoreNumber } from '../server/game/final.js';
import { scoreMajority } from '../server/game/social.js';

const key = (k: string, code = '') => ({ key: k, code }) as KeyboardEvent;

describe('klavye kısayolları', () => {
  it('şıklar: A/B/C/D ve 1/2/3/4; şık sayısı dışındaki tuş yok sayılır', () => {
    expect(['a', 'b', 'c', 'd'].map((k) => choiceFromKey(key(k), 4))).toEqual([0, 1, 2, 3]);
    expect(['A', 'B', 'C', 'D'].map((k) => choiceFromKey(key(k), 4))).toEqual([0, 1, 2, 3]);
    expect(['1', '2', '3', '4'].map((k) => choiceFromKey(key(k), 4))).toEqual([0, 1, 2, 3]);
    expect(choiceFromKey(key('5'), 4)).toBeNull();
    expect(choiceFromKey(key('e'), 4)).toBeNull();
    expect(choiceFromKey(key('x'), 4)).toBeNull();
    // çoğunluk: 6 isim
    expect(choiceFromKey(key('6'), 6)).toBe(5);
    expect(choiceFromKey(key('f'), 6)).toBe(5);
    // Shift'li rakam (Türkçe klavyede "!" gibi) fiziksel tuştan
    expect(choiceFromKey(key('!', 'Digit1'), 4)).toBe(0);
  });
  it('yazı alanındayken kısayol çalışmaz', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTyping({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isTyping({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });
});

describe('puan tablosu (shared/points.ts)', () => {
  it('istenen değerler', () => {
    expect([questionValue('easy', false), questionValue('medium', false), questionValue('hard', false)]).toEqual([300, 450, 600]);
    expect([questionValue('easy', false, 'tf'), questionValue('medium', false, 'tf'), questionValue('hard', false, 'tf')]).toEqual([200, 300, 400]);
    expect(questionValue('easy', true)).toBe(900);
    expect([3, 4, 5, 9].map(streakValue)).toEqual([50, 100, 150, 150]);
    expect([0, 1, 2, 3].map(finalValue)).toEqual([1000, 900, 800, 700]);
    expect(POINTS.whose).toEqual({ correct: 300, mystery: 300 });
    expect(POINTS.majority).toEqual({ top: 300, tie: 150 });
  });
  it('sayı: en yakın 500, kıl payı 750, tam isabet 1000; eşitlikte herkes tam puan; yılda kıl payı yok', () => {
    const g = (id: string, value: number) => ({ id, value });
    expect(scoreNumber([g('a', 120), g('b', 80)], 100, 'quantity')).toMatchObject({ winners: ['a', 'b'], points: 500, exact: false });
    expect(scoreNumber([g('a', 1005)], 1000, 'quantity')).toMatchObject({ winners: ['a'], points: 750, exact: true, bullseye: false });
    expect(scoreNumber([g('a', 1000), g('b', 1000)], 1000, 'quantity')).toMatchObject({ winners: ['a', 'b'], points: 1000, bullseye: true });
    expect(scoreNumber([g('a', 1999)], 2000, 'year')).toMatchObject({ points: 500, exact: false });
    expect(scoreNumber([g('a', 2000)], 2000, 'year')).toMatchObject({ points: 1000, bullseye: true });
  });
  it('çoğunluk 300, zirvede eşitlik 150', () => {
    expect(scoreMajority(new Map([['a', 0], ['b', 0], ['c', 1]])).points).toBe(300);
    expect(scoreMajority(new Map([['a', 0], ['b', 0], ['c', 1], ['d', 1]])).points).toBe(150);
  });
});

describe('soru üstündeki puan etiketi gerçek puanla aynı', async () => {
  const { pointsLabel, POINTS, finalValue, questionValue } = await import('../shared/points.js');
  it('sayı 500-1.000; Kim Yazdı? 300; Çoğunluk 150-300; D/Y ve şıklı zorluğa göre; altın 900', () => {
    expect(pointsLabel({ difficulty: 'easy', type: 'number' })).toBe('500-1.000');
    expect(pointsLabel({ difficulty: 'hard', type: 'number' })).toBe('500-1.000');
    expect(pointsLabel({ difficulty: 'easy', type: 'mcq', social: { kind: 'whose' } })).toBe(String(POINTS.whose.correct));
    expect(pointsLabel({ difficulty: 'easy', type: 'mcq', social: { kind: 'majority' } })).toBe(`${POINTS.majority.tie}-${POINTS.majority.top}`);
    expect(pointsLabel({ difficulty: 'medium', type: 'tf' })).toBe(String(questionValue('medium', false, 'tf')));
    expect(pointsLabel({ difficulty: 'hard', type: 'mcq' })).toBe('600');
    expect(pointsLabel({ difficulty: 'easy', type: 'mcq', golden: true })).toBe('900');
    expect([0, 1, 2, 3].map(finalValue)).toEqual([1000, 900, 800, 700]);
  });
});
