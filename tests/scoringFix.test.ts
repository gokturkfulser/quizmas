// fix/scoring: okuma kilidi, yeni hız formülü, D/Y ×0,75, beraberlik bozma, puan dökümü alanları.
import { describe, expect, it } from 'vitest';
import type { GameTimings } from '../server/config.js';
import { Room, RoomError } from '../server/game/room.js';
import { readMsFor } from '../server/game/scoring.js';
import { FakeClock, RecordingSink, findKeyDeep, makeBank, seeded, type CatSpec } from './helpers.js';

// Zamanlı tek faz soru; diğer fazlar host "devam" (skip) ile ilerler. readScale yok → gerçek okuma kilidi.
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

describe('okuma kilidi', () => {
  it('countdown → reading (readMs) → question elle ilerler; readMs formülle hesaplanır', () => {
    const ctx = setup();
    ctx.room.start();
    expect(ctx.room.phase).toBe('countdown');
    expect(ctx.clock.pending).toBe(0);
    ctx.room.skip();
    expect(ctx.room.phase).toBe('reading');
    const q = live(ctx);
    expect(q.readMs).toBe(readMsFor('mcq', q.public.text));
    expect(q.readMs).toBe(1500 + 35 * [...q.public.text].length);
    expect(ctx.sink.lastState('host')).toMatchObject({ phase: 'reading', readMs: q.readMs });
    ctx.clock.advance(q.readMs - 1);
    expect(ctx.room.phase).toBe('reading');
    ctx.clock.advance(1);
    expect(ctx.room.phase).toBe('reading'); // okuma kilidi süreyle değil, host "devam" ile açılır
    expect(ctx.clock.pending).toBe(0);
    ctx.room.skip();
    expect(ctx.room.phase).toBe('question');
    expect(ctx.sink.lastState('host')).toMatchObject({ phase: 'question', remainingMs: q.public.durationMs });
  });

  it('kilit sırasında gelen cevap reddedilir (question_locked); cevap hakkı yanmaz', () => {
    const ctx = setup();
    ctx.room.start();
    ctx.room.skip();
    expect(ctx.room.phase).toBe('reading');
    const q = live(ctx);
    const [a, b] = ctx.players;
    expectCode(() => ctx.room.answer(a!.id, 0, q.answerIndex), 'question_locked');
    ctx.clock.advance(q.readMs - 10);
    expectCode(() => ctx.room.answer(b!.id, 0, q.answerIndex), 'question_locked');
    expect((ctx.room as any).answers.size).toBe(0);
    // Kilit açılınca aynı oyuncu cevap verebilir ve anında cevap tam puan alır
    ctx.room.skip();
    expect(ctx.room.phase).toBe('question');
    ctx.room.answer(a!.id, 0, q.answerIndex);
    ctx.room.answer(b!.id, 0, q.answerIndex);
    expect(ctx.room.playerView(a!.id).me.last).toMatchObject({ correct: true, speed: 1000, points: 1000 });
  });

  it('süre ölçümü şıkların açıldığı andan başlar (okuma sırasında bekleme puanı düşürmez)', () => {
    const ctx = setup();
    ctx.room.start();
    ctx.room.skip();
    const q = live(ctx);
    ctx.clock.advance(q.readMs); // okuma boyunca beklendi; okuma elle biter
    expect(ctx.room.phase).toBe('reading');
    ctx.clock.advance(30_000);
    expect(ctx.room.phase).toBe('reading');
    ctx.room.skip(); // şıklar açıldı, süre başladı
    expect(ctx.room.phase).toBe('question');
    // Süre çubuğu tam süreyle başlar
    const qState = ctx.sink.lastState('host');
    expect(qState.remainingMs).toBe(q.public.durationMs);
    ctx.clock.advance(10_000); // yarı süre
    for (const p of ctx.players) ctx.room.answer(p.id, 0, q.answerIndex);
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last).toMatchObject({ speed: 825, points: 825 });
  });

  it('kilit görünümü şık metinlerini ve doğru cevabı içermez; şık sayısı bellidir', () => {
    const ctx = setup({ a: { easy: 6, type: 'mcq' }, b: { easy: 6, type: 'tf' } });
    ctx.room.start();
    ctx.room.skip();
    const q = live(ctx);
    const states = ctx.sink.sent.filter((s) => s.event === 'state' && (s.payload as any).phase === 'reading');
    expect(states.length).toBeGreaterThan(0);
    for (const s of states) {
      const v = s.payload as any;
      expect(v.question.options).toEqual(q.public.options.map(() => ''));
      expect(v.question.text).toBe(q.public.text);
      expect(findKeyDeep(v, 'answerIndex')).toEqual([]);
      for (const opt of q.public.options) if (opt.length > 3) expect(JSON.stringify(v)).not.toContain(opt);
    }
  });

  it('bayrak ve emoji sorularında sabit 2000 ms; kilit yine elle açılır', () => {
    for (const type of ['flag', 'emoji'] as const) {
      const ctx = setup({ a: { easy: 12, type } });
      ctx.room.start();
      ctx.room.skip();
      expect(ctx.room.phase).toBe('reading');
      expect(live(ctx).readMs).toBe(2000);
      ctx.clock.advance(2000);
      expect(ctx.room.phase).toBe('reading');
      ctx.room.skip();
      expect(ctx.room.phase).toBe('question');
    }
  });

  it('host "devam" kilidi erken açar', () => {
    const ctx = setup();
    ctx.room.start();
    ctx.room.skip(); // countdown → reading
    expect(ctx.room.phase).toBe('reading');
    ctx.room.skip(); // reading → question
    expect(ctx.room.phase).toBe('question');
  });
});

describe('D/Y ×0,75 ve puan dökümü alanları', () => {
  it('orta D/Y anında doğru = 1000 × 1,5 × 0,75 = 1125; LastResult dökümü taşır', () => {
    const ctx = setup({ a: { medium: 12, type: 'tf' } });
    ctx.room.start();
    ctx.room.skip();
    ctx.room.skip();
    const q = live(ctx);
    for (const p of ctx.players) ctx.room.answer(p.id, 0, q.answerIndex);
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last).toMatchObject({
      correct: true,
      speed: 1000,
      points: 1125,
      multiplier: 1.125,
      difficulty: 'medium',
      tf: true,
      golden: false,
      bonus: 0,
    });
  });
});

describe('beraberlik: doğru sayısı, sonra toplam cevap süresi', () => {
  it('eşit puanda daha çok doğru yapan önde; sıralamada ve podyumda', () => {
    // A: 2 kolay doğru (1000 + 1000), B: 1 zor... bank tek zorlukta; puanı elle eşitleyip kuralı oyun içinde sınayalım
    const ctx = setup({ a: { easy: 12 } }, 3, { questionCount: 10 });
    ctx.room.start();
    const ps = (ctx.room as any).players as Map<string, any>;
    const [a, b, c] = ctx.players.map((p) => ps.get(p.id));
    Object.assign(a, { score: 5000, correct: 5, timeMs: 60_000 });
    Object.assign(b, { score: 5000, correct: 6, timeMs: 90_000 });
    Object.assign(c, { score: 5000, correct: 6, timeMs: 70_000 });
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

  it('oyun içinde: aynı puan ve doğru sayısında daha hızlı toplam süre önde', () => {
    const ctx = setup({ a: { easy: 12 } }, 2, { questionCount: 10 });
    ctx.room.start();
    const [p1, p2] = ctx.players;
    // Soru 1: p1 hızlı doğru, p2 yanlış; soru 2: p2 hızlı doğru, p1 yanlış (puanlar eşit: 1000 / 1000)
    for (let i = 0; i < 2; i++) {
      while (ctx.room.phase !== 'question') ctx.room.skip();
      const q = live(ctx);
      const right = i === 0 ? p1! : p2!;
      const wrong = i === 0 ? p2! : p1!;
      ctx.room.answer(right.id, i, q.answerIndex);
      // Yanlış cevabı veren soru 1'de geç (5 sn), soru 2'de hızlı (0 sn): p2'nin toplam süresi daha uzun
      if (i === 0) ctx.clock.advance(5000);
      ctx.room.answer(wrong.id, i, (q.answerIndex + 1) % 4);
      ctx.room.skip(); // leaderboard
    }
    const top = (ctx.sink.lastState('host') as any).top;
    expect(top.map((r: any) => [r.nickname, r.score, r.correct])).toEqual([
      ['Oyuncu1', 1000, 1],
      ['Oyuncu2', 1000, 1],
    ]);
    expect(top[0].timeMs).toBeLessThan(top[1].timeMs);
    expect(top.map((r: any) => r.rank)).toEqual([1, 2]);
  });
});
