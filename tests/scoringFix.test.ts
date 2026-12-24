// Soru mesajı, D/Y ×0,75, beraberlik ve puan dökümü.
import { describe, expect, it } from 'vitest';
import type { GameTimings } from '../server/config.js';
import { Room, RoomError } from '../server/game/room.js';
import { step, FakeClock, RecordingSink, findKeyDeep, makeBank, seeded, type CatSpec } from './helpers.js';

const T: GameTimings = { answerGraceMs: 400 };

function setup(spec: Record<string, CatSpec> = { a: { easy: 12 } }, n = 2, settings: Parameters<Room['updateSettings']>[0] = {}) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const room = new Room('1234', makeBank(spec), sink, clock, T, seeded(7));
  const players = Array.from({ length: n }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  room.updateSettings({ questionCount: 10, durationSec: 20, golden: false, ...settings });
  return { clock, sink, room, players };
}
type Ctx = ReturnType<typeof setup>;
const live = (ctx: Ctx): any => (ctx.room as any).questions[(ctx.room as any).index];
const expectCode = (fn: () => void, code: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(RoomError);
    expect((e as RoomError).code).toBe(code);
    return;
  }
  throw new Error(`beklenen hata: ${code}`);
};

describe('soru açılması', () => {
  it('geri sayım bitince metin ve seçenekler birlikte gelir; doğru şık gizli kalır', () => {
    const ctx = setup();
    ctx.room.start();
    expect(ctx.room.phase).toBe('countdown');
    expectCode(() => ctx.room.answer(ctx.players[0]!.id, 0, 0), 'too_late');
    expect(ctx.room.hostView()).not.toHaveProperty('question');
    ctx.clock.advance(3000);
    const q = live(ctx);
    const state = ctx.room.hostView();
    expect(state).toMatchObject({ phase: 'question', question: { text: q.public.text, options: q.public.options }, remainingMs: q.public.durationMs });
    expect(findKeyDeep(state, 'answerIndex')).toEqual([]);
  });
});

describe('D/Y ×0,75 ve puan dökümü alanları', () => {
  it('orta D/Y anında doğru = 1000 × 1,5 × 0,75 = 1125; LastResult dökümü taşır', () => {
    const ctx = setup({ a: { medium: 12, type: 'tf' } });
    ctx.room.start();
    ctx.clock.advance(3000);
    const q = live(ctx);
    for (const p of ctx.players) ctx.room.answer(p.id, 0, q.answerIndex);
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last).toMatchObject({
      correct: true,
      points: 1125,
      multiplier: 1.125,
      difficulty: 'medium',
      tf: true,
      golden: false,
      bonus: 0,
    });
  });
});

describe('beraberlik: doğru sayısı, sonra zor doğru sayısı', () => {
  it('eşit puanda daha çok doğru yapan önde; sıralamada ve podyumda', () => {
    // A: 2 kolay doğru (1000 + 1000), B: 1 zor... bank tek zorlukta; puanı elle eşitleyip kuralı oyun içinde sınayalım
    const ctx = setup({ a: { easy: 12 } }, 3, { questionCount: 10 });
    ctx.room.start();
    const ps = (ctx.room as any).players as Map<string, any>;
    const [a, b, c] = ctx.players.map((p) => ps.get(p.id));
    Object.assign(a, { score: 5000, correct: 5, hardCorrect: 2 });
    Object.assign(b, { score: 5000, correct: 6, hardCorrect: 1 });
    Object.assign(c, { score: 5000, correct: 6, hardCorrect: 2 });
    (ctx.room as any).recomputeRanks(false);
    ctx.room.end();
    const podium = ctx.sink.lastState('host') as any;
    expect(podium.phase).toBe('podium');
    expect(podium.ranking.map((r: any) => [r.nickname, r.rank])).toEqual([
      ['Oyuncu3', 1],
      ['Oyuncu2', 2],
      ['Oyuncu1', 3],
    ]);
  });

  it('oyun içinde: aynı puan ve doğru sayısında farklı cevap süreleri aynı sırayı alır', () => {
    const ctx = setup({ a: { easy: 12 } }, 2, { questionCount: 10 });
    ctx.room.start();
    const [p1, p2] = ctx.players;
    // Soru 1: p1 hızlı doğru, p2 yanlış; soru 2: p2 hızlı doğru, p1 yanlış (puanlar eşit: 1000 / 1000)
    for (let i = 0; i < 2; i++) {
      while (ctx.room.phase !== 'question') step(ctx);
      const q = live(ctx);
      const right = i === 0 ? p1! : p2!;
      const wrong = i === 0 ? p2! : p1!;
      ctx.room.answer(right.id, i, q.answerIndex);
      // Yanlış cevabı veren soru 1'de geç (5 sn), soru 2'de hızlı (0 sn): p2'nin toplam süresi daha uzun
      if (i === 0) ctx.clock.advance(5000);
      ctx.room.answer(wrong.id, i, (q.answerIndex + 1) % 4);
      step(ctx); // leaderboard
    }
    const top = (ctx.sink.lastState('host') as any).top;
    expect(top.map((r: any) => [r.nickname, r.score, r.correct])).toEqual([
      ['Oyuncu1', 1000, 1],
      ['Oyuncu2', 1000, 1],
    ]);
    expect(top.map((r: any) => r.rank)).toEqual([1, 1]);
  });
});
