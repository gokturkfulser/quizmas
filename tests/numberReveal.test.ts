// Sayı tahmini açılışı: tahminler → sayaç → sonuç adımları, cevap sızıntısı, elle ilerleme, final eşitliği.
import { describe, expect, it } from 'vitest';
import { NUMBER_ANIM_MS, type RoundSetting } from '../shared/protocol.js';
import type { GameTimings } from '../server/config.js';
import { Room } from '../server/game/room.js';
import { step, FakeClock, RecordingSink, makeRoundsBank, seeded } from './helpers.js';

const T: GameTimings = { answerGraceMs: 400 };
const R = (kind: RoundSetting['kind'], count: number): RoundSetting => ({ kind, count, categories: [], preset: 'balanced', golden: false });
const ANSWER = 48151;

function setup(n = 4) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const bank = makeRoundsBank({ numbers: [{ answer: ANSWER, kind: 'quantity', unit: 'adet' }, { answer: 1923, kind: 'year' }] });
  const room = new Room('1234', bank, sink, clock, T, seeded(5));
  const players = Array.from({ length: n }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  room.updateSettings({ mode: 'rounds', rounds: [R('number', 3)] });
  room.start();
  for (let i = 0; i < 6 && room.phase !== 'question'; i++) step({ room, clock });
  const q = (room as any).questions[(room as any).index];
  return { clock, sink, room, players, q, answer: q.number.answer as number };
}

describe('sayı açılışı', () => {
  it('tahmin adımında doğru cevap, fark ve kazanan hiçbir istemciye gitmez; adımlar yalnız Devam ile ilerler', () => {
    const { room, players, q, answer, clock, sink } = setup(4);
    const [a, b, c] = players;
    const d = Math.max(30, Math.round(answer * 0.1));
    room.guess(a!.id, q.public.index, answer + 2 * d);
    room.guess(b!.id, q.public.index, answer - d);
    room.guess(c!.id, q.public.index, answer * 3);
    room.closeAnswers(room.hostView().stepId);
    const host = room.hostView() as any;
    expect(host.phase).toBe('reveal');
    expect(host.number.stage).toBe('guesses');
    expect(host.number.guesses.map((g: any) => g.value)).toEqual([answer - d, answer + 2 * d, answer * 3]);
    expect(host.number.missing).toEqual(['Oyuncu4']);
    // hiçbir alanda cevap ya da sonuç yok (host + her oyuncu, yayınlanan son durumlar dahil)
    const payloads = [host, ...players.map((p) => room.playerView(p.id)), sink.lastState('host')];
    for (const v of payloads) {
      const json = JSON.stringify(v);
      expect(json).not.toMatch(new RegExp(`\\b${answer}\\b`));
      expect(json).not.toMatch(/"(answer|diff|winner|exact|points)"/);
    }
    for (const p of players) expect(room.playerView(p.id).me.last).toBeNull();
    // kendiliğinden ilerlemez
    clock.advance(3_600_000);
    expect(room.phase).toBe('reveal');
    expect(clock.pending).toBe(0);
    // Devam → sayaç: cevap ve sonuç birlikte gelir
    room.advance(room.hostView().stepId);
    const count = room.hostView() as any;
    expect(count.number).toMatchObject({ stage: 'count', answer, elapsedMs: 0, exact: false });
    expect(count.number.guesses.find((g: any) => g.id === b!.id)).toMatchObject({ diff: d, winner: true });
    expect(room.playerView(b!.id).me.last).toMatchObject({ correct: true, number: { guess: answer - d, diff: d, winner: true } });
    clock.advance(2000);
    expect((room.hostView() as any).number.elapsedMs).toBe(2000);
    // animasyon sürerken Devam → sonuç; sonraki Devam → sıralama
    room.advance(room.hostView().stepId);
    expect((room.hostView() as any).number.stage).toBe('result');
    room.advance(room.hostView().stepId);
    expect(room.phase).toBe('leaderboard');
  });

  it('animasyon bittikten sonra Devam doğrudan sıralamaya geçer', () => {
    const { room, players, q, answer, clock } = setup(2);
    room.guess(players[0]!.id, q.public.index, answer);
    room.guess(players[1]!.id, q.public.index, answer + 100);
    room.advance(room.hostView().stepId);
    clock.advance(NUMBER_ANIM_MS + 1);
    room.advance(room.hostView().stepId);
    expect(room.phase).toBe('leaderboard');
  });

  it('hiç tahmin yoksa: kazanan yok, herkes "tahmin yok" listesinde', () => {
    const { room, players } = setup(3);
    room.closeAnswers(room.hostView().stepId);
    expect((room.hostView() as any).number).toMatchObject({ stage: 'guesses', guesses: [], missing: players.map((p) => p.nickname) });
    room.advance(room.hostView().stepId);
    expect((room.hostView() as any).number).toMatchObject({ stage: 'count', points: 0 });
    for (const p of players) expect(room.playerView(p.id).me.score).toBe(0);
  });

  it('kumanda sahibi de ilerletebilir; oyun tahmin adımında bitirilirse puan yine yazılır', () => {
    const { room, players, q, answer } = setup(3);
    room.assignRemote(players[2]!.id);
    room.guess(players[0]!.id, q.public.index, answer);
    room.closeAnswers(room.hostView().stepId);
    room.advance(room.hostView().stepId, players[2]!.id);
    expect((room.hostView() as any).number.stage).toBe('count');
    const s2 = setup(2);
    s2.room.guess(s2.players[0]!.id, s2.q.public.index, s2.answer);
    s2.room.closeAnswers(s2.room.hostView().stepId);
    s2.room.end();
    expect(s2.room.phase).toBe('podium');
    expect(s2.room.playerView(s2.players[0]!.id).me.score).toBeGreaterThan(0);
  });
});

describe('sıralama üstündeki cevap özeti', () => {
  it('yıl binlik ayırıcısız, miktar ayırıcılı', () => {
    for (const kind of ['year', 'quantity'] as const) {
      const clock = new FakeClock();
      const bank = makeRoundsBank({ numbers: [{ answer: kind === 'year' ? 1976 : 48151, kind, ...(kind === 'quantity' ? { unit: 'adet' } : {}) }] });
      const room = new Room('1234', bank, new RecordingSink(), clock, T, seeded(1));
      const p = room.join('A').player;
      room.updateSettings({ mode: 'rounds', rounds: [R('number', 3)] });
      room.start();
      for (let i = 0; i < 6 && room.phase !== 'question'; i++) step({ room, clock });
      const q = (room as any).questions[(room as any).index];
      room.guess(p.id, q.public.index, q.number.answer);
      for (let i = 0; i < 5 && room.phase !== 'leaderboard'; i++) step({ room, clock });
      const recap = (room.hostView() as any).recap.answer as string;
      expect(recap).toBe(kind === 'year' ? '1976' : '48.151 adet');
    }
  });
});
