import { describe, expect, it } from 'vitest';
import { Room } from '../server/game/room.js';
import { pickQuestions } from '../server/game/questionBank.js';
import { compareStandings, questionPoints } from '../server/game/scoring.js';
import { FakeClock, makeBank, makeRoundsBank, RecordingSink, seeded } from './helpers.js';

const next = (room: Room, remote?: string) => room.advance(room.hostView().stepId, remote);
const current = (room: Room) => {
  const view = room.hostView();
  if (view.phase !== 'question') throw new Error('Soru açık değil');
  return view.question;
};
const setup = (durationSec: 15 | 0 = 15) => {
  const clock = new FakeClock();
  const bank = makeBank({ a: 12 });
  const room = new Room('1234', bank, new RecordingSink(), clock);
  room.updateSettings({ categories: ['a'], durationSec, golden: false });
  const a = room.join('Ali').player.id;
  const b = room.join('Bora').player.id;
  room.start();
  return { room, clock, a, b, bank };
};

describe('Host geri bildirimleri', () => {
  it('geri sayım ve reveal otomatik, sıralama tek kumanda onayı bekler', () => {
    const { room, clock, a, b } = setup();
    room.assignRemote(a);
    expect(room.phase).toBe('countdown');
    clock.advance(3_000);
    const q = current(room);
    expect(q.options.every(Boolean)).toBe(true);
    room.answer(a, q.index, 0);
    room.answer(b, q.index, 1);
    expect(room.phase).toBe('reveal');
    clock.advance(4_999);
    expect(room.phase).toBe('reveal');
    clock.advance(1);
    expect(room.hostView()).toMatchObject({ phase: 'leaderboard', recap: { text: q.text, answer: expect.any(String) } });
    clock.advance(120_000);
    expect(room.phase).toBe('leaderboard');
    next(room, a);
    clock.advance(3_000);
    expect(current(room).index).toBe(q.index + 1);
  });

  it('süresiz soru sayaca bağlı değildir; çevrimdışı oyuncu oyunu bekletmez', () => {
    const { room, clock, a, b } = setup(0);
    clock.advance(3_000);
    const q = current(room);
    expect(q.durationMs).toBe(0);
    clock.advance(120_000);
    room.answer(a, q.index, 0);
    expect(room.phase).toBe('question');
    room.setConnected(b, false);
    expect(room.phase).toBe('reveal');
  });

  it('süresiz soruda host cevapları kapatabilir', () => {
    const { room, clock } = setup(0);
    clock.advance(3_000);
    room.closeAnswers(room.hostView().stepId);
    expect(room.phase).toBe('reveal');
  });

  it('puan süreye bakmaz; eşitlikte doğru, sonra zor doğru belirler', () => {
    expect(questionPoints(true, 'hard', false)).toBe(2000);
    const a = { score: 3000, correct: 2, hardCorrect: 1, timeMs: 999 };
    expect(compareStandings(a, { ...a, correct: 1, hardCorrect: 2 })).toBeLessThan(0);
    expect(compareStandings(a, { ...a, hardCorrect: 0 })).toBeLessThan(0);
    const b = { ...a, timeMs: 1 };
    expect(compareStandings(a, b)).toBe(0);
  });

  it('Orta + Zor kolay soru seçmez ve havuz kadar döndürür', () => {
    const bank = makeBank({ a: { easy: 20, medium: 3, hard: 2 } });
    const { questions } = pickQuestions(bank, ['a'], 10, new Set(), seeded(), { preset: 'medium-hard' });
    expect(questions.map((q) => q.difficulty).sort()).toEqual(['hard', 'hard', 'medium', 'medium', 'medium']);
  });

  it('final çizgisindeki ortak sıra bir sayı sorusuyla çözülür; puan eklenmez', () => {
    const bank = makeRoundsBank({ numbers: [{ answer: 1923, kind: 'year' }] });
    const clock = new FakeClock();
    const room = new Room('1234', bank, new RecordingSink(), clock);
    room.updateSettings({ rounds: [
      { kind: 'classic', count: 5, categories: ['k1'], preset: 'balanced', golden: false },
      { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
    ] });
    const ids = ['Ali', 'Bora', 'Cem'].map((name) => room.join(name).player.id);
    room.start();
    next(room);
    for (let i = 0; i < 5; i++) {
      clock.advance(3_000);
      const q = current(room);
      const source = [...bank.byId.values()].find((item) => item.question === q.text)!;
      const wrong = q.options.findIndex((option) => option !== source.options[source.answerIndex]);
      ids.forEach((id) => room.answer(id, q.index, wrong));
      clock.advance(5_000);
      expect(room.hostView()).toMatchObject({ phase: 'leaderboard', top: ids.map(() => expect.objectContaining({ rank: 1 })) });
      next(room);
    }
    clock.advance(3_000);
    const tie = current(room);
    expect(tie.type).toBe('number');
    ids.forEach((id, i) => room.guess(id, tie.index, [1800, 1923, 1930][i]!));
    clock.advance(5_000);
    // sayı açılışı kendiliğinden ilerlemez: tahminler → sayaç → (animasyon sürerken) sonuç → sıralama
    expect(room.hostView()).toMatchObject({ phase: 'reveal', number: { stage: 'guesses' } });
    next(room);
    next(room);
    next(room);
    expect(room.hostView().phase).toBe('leaderboard');
    next(room);
    expect(room.hostView()).toMatchObject({ phase: 'round', round: { kind: 'final', finalists: [{ id: ids[1], score: 0, nickname: 'Bora' }, { id: ids[2], score: 0, nickname: 'Cem' }] } });
  });
});
