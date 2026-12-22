// Oyun mekaniği v2: zorluk çarpanı, +5 sn, preset dağılımı, zorluk eğrisi, altın soru,
// yeni soru tipleri (tf/flag/emoji) ve sızıntı, istatistik, test kategorisi.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIFFICULTY_MULTIPLIER, GOLDEN_MULTIPLIER, HARD_EXTRA_MS, type Difficulty } from '../shared/protocol.js';
import type { GameTimings } from '../server/config.js';
import { pickQuestions, presetTargets } from '../server/game/questionBank.js';
import { Room, RoomError } from '../server/game/room.js';
import { multiplierFor, questionPoints, speedPoints, streakBonus } from '../server/game/scoring.js';
import { JsonlStats, type StatEntry, type StatsSink } from '../server/game/stats.js';
import { FakeClock, RecordingSink, findKeyDeep, makeBank, seeded, type CatSpec } from './helpers.js';

// Zamanlı tek faz soru; diğer fazlar host "devam" (skip) ile ilerler. readScale yok → gerçek okuma kilidi.
const T: GameTimings = { answerGraceMs: 400 };

class MemStats implements StatsSink {
  rows: StatEntry[] = [];
  record(e: StatEntry) {
    this.rows.push(e);
  }
}

function setup(spec: Record<string, CatSpec>, settings: Parameters<Room['updateSettings']>[0] = {}, n = 2, stats: StatsSink = new MemStats(), seed = 5) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const room = new Room('1234', makeBank(spec), sink, clock, T, seeded(seed), stats);
  const players = Array.from({ length: n }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  room.updateSettings({ questionCount: 10, durationSec: 20, ...settings });
  return { clock, sink, room, players, stats };
}
type Ctx = ReturnType<typeof setup>;
const live = (ctx: Ctx) => (ctx.room as any).questions[(ctx.room as any).index];
const allLive = (ctx: Ctx): any[] => (ctx.room as any).questions;

/** Sıradaki soru fazına kadar ilerler (golden + countdown + okuma kilidi). */
function toQuestion(ctx: Ctx) {
  for (let i = 0; i < 5 && ctx.room.phase !== 'question'; i++) ctx.room.skip();
  expect(ctx.room.phase).toBe('question');
}
/** Mevcut soruyu herkes `delay` ms sonra doğru cevaplar, reveal'e geçer. */
function answerAll(ctx: Ctx, delay: number, correct = true) {
  ctx.clock.advance(delay);
  const q = live(ctx);
  const n = q.public.options.length;
  for (const p of ctx.players) ctx.room.answer(p.id, q.public.index, correct ? q.answerIndex : (q.answerIndex + 1) % n);
  expect(ctx.room.phase).toBe('reveal');
}

describe('puan çarpanı', () => {
  it('kolay ×1, orta ×1,5, zor ×2; hız formülü aynı, çarpan sonra uygulanır', () => {
    expect(DIFFICULTY_MULTIPLIER).toEqual({ easy: 1, medium: 1.5, hard: 2 });
    for (const [d, m] of [['easy', 1], ['medium', 1.5], ['hard', 2]] as [Difficulty, number][]) {
      expect(questionPoints(true, 0, 20_000, d, false)).toBe(1000 * m);
      expect(questionPoints(true, 20_000, 20_000, d, false)).toBe(650 * m);
      expect(questionPoints(true, 7_000, 20_000, d, false)).toBe(Math.round(speedPoints(true, 7_000, 20_000) * m));
      expect(questionPoints(false, 0, 20_000, d, false)).toBe(0);
    }
  });

  it('altın soru: zorluk çarpanı yerine sabit ×3 (orta da zor da ×3)', () => {
    expect(GOLDEN_MULTIPLIER).toBe(3);
    expect(multiplierFor('hard', true)).toBe(3);
    expect(multiplierFor('medium', true)).toBe(3);
    expect(questionPoints(true, 0, 25_000, 'hard', true)).toBe(3000);
    expect(questionPoints(true, 0, 20_000, 'medium', true)).toBe(3000);
    expect(questionPoints(true, 20_000, 20_000, 'medium', true)).toBe(1950);
  });

  it('oyunda: seri bonusu çarpandan bağımsız eklenir, LastResult çarpanı taşır', () => {
    const ctx = setup({ a: { hard: 12 } }, { golden: false, questionCount: 10 });
    ctx.room.start();
    for (let i = 0; i < 3; i++) {
      toQuestion(ctx);
      answerAll(ctx, 0);
      const last = ctx.room.playerView(ctx.players[0]!.id).me.last!;
      expect(last.points).toBe(2000);
      expect(last.multiplier).toBe(2);
      expect(last.bonus).toBe(streakBonus(i + 1)); // 3. doğruda +100 (×2 değil)
      expect(last.gained).toBe(2000 + streakBonus(i + 1));
      ctx.room.skip(); // → leaderboard
      ctx.room.skip(); // → sonraki
    }
  });
});

describe('zor sorulara +5 sn', () => {
  it('durationMs zor soruda 5 sn uzun; kolayda değil', () => {
    const ctx = setup({ a: { easy: 6, hard: 6 } }, { golden: false });
    ctx.room.start();
    for (const q of allLive(ctx)) expect(q.public.durationMs).toBe(20_000 + (q.difficulty === 'hard' ? HARD_EXTRA_MS : 0));
  });

  it('zor soruda 22. saniyedeki cevap kabul edilir ve süre zor sorunun süresine göre puanlanır', () => {
    const ctx = setup({ a: { hard: 12 } }, { golden: false });
    ctx.room.start();
    toQuestion(ctx);
    ctx.clock.advance(22_000);
    const q = live(ctx);
    ctx.room.answer(ctx.players[0]!.id, q.public.index, q.answerIndex);
    expect(ctx.room.phase).toBe('question'); // süre 25 sn, hâlâ açık
    ctx.clock.advance(3_000 + T.answerGraceMs);
    expect(ctx.room.phase).toBe('reveal');
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last!.points).toBe(questionPoints(true, 22_000, 25_000, 'hard', false));
  });
});

describe('zorluk presetleri', () => {
  const rich = { a: { easy: 30, medium: 30, hard: 30 }, b: { easy: 30, medium: 30, hard: 30 }, c: { easy: 30, medium: 30, hard: 30 } };
  const count = (qs: { difficulty: Difficulty }[]) => ({
    easy: qs.filter((q) => q.difficulty === 'easy').length,
    medium: qs.filter((q) => q.difficulty === 'medium').length,
    hard: qs.filter((q) => q.difficulty === 'hard').length,
  });

  it('hedefler: Rahat %60/30/10, Dengeli %40/40/20, Zorlu %20/40/40', () => {
    expect(presetTargets('relaxed', 10)).toEqual({ easy: 6, medium: 3, hard: 1 });
    expect(presetTargets('balanced', 10)).toEqual({ easy: 4, medium: 4, hard: 2 });
    expect(presetTargets('hard', 10)).toEqual({ easy: 2, medium: 4, hard: 4 });
    expect(presetTargets('balanced', 15)).toEqual({ easy: 6, medium: 6, hard: 3 });
    for (const n of [10, 15, 20]) for (const p of ['relaxed', 'balanced', 'hard'] as const) {
      const t = presetTargets(p, n);
      expect(t.easy + t.medium + t.hard).toBe(n);
    }
  });

  it('yeterli havuzda dağılım tam tutar, alt kategoriler dengeli kalır', () => {
    const bank = makeBank(rich);
    for (const preset of ['relaxed', 'balanced', 'hard'] as const) {
      for (const n of [10, 15, 20]) {
        for (let s = 1; s <= 10; s++) {
          const { questions } = pickQuestions(bank, ['a', 'b', 'c'], n, new Set(), seeded(s), { preset });
          expect(count(questions)).toEqual(presetTargets(preset, n));
          const per = ['a', 'b', 'c'].map((c) => questions.filter((q) => q.category === c).length);
          expect(Math.max(...per) - Math.min(...per)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('zor soru yetmezse komşu (orta) zorluktan tamamlanır, oyun yine başlar', () => {
    const bank = makeBank({ a: { easy: 20, medium: 20, hard: 1 } });
    const { questions } = pickQuestions(bank, ['a'], 10, new Set(), seeded(3), { preset: 'hard' });
    expect(questions).toHaveLength(10);
    expect(count(questions)).toEqual({ easy: 2, medium: 7, hard: 1 });
  });

  it('yalnızca kolay soru varsa her preset kolaylarla doldurur', () => {
    const ctx = setup({ a: { easy: 20 } }, { preset: 'hard' });
    ctx.room.start();
    expect(allLive(ctx)).toHaveLength(10);
  });

  it('daha önce sorulanlar (usedQuestionIds) preset ile de tekrar etmez', () => {
    const bank = makeBank({ a: { easy: 10, medium: 10, hard: 10 } });
    const first = pickQuestions(bank, ['a'], 10, new Set(), seeded(1)).questions;
    const second = pickQuestions(bank, ['a'], 10, new Set(first.map((q) => q.id)), seeded(2)).questions;
    expect(second.filter((q) => first.some((f) => f.id === q.id))).toHaveLength(0);
  });
});

describe('zorluk eğrisi', () => {
  const R = { easy: 0, medium: 1, hard: 2 } as const;
  it('ilk üçte bir kolay, son üçte bir zor ağırlıklı; sınırda hafif karışım', () => {
    const bank = makeBank({ a: { easy: 30, medium: 30, hard: 30 }, b: { easy: 30, medium: 30, hard: 30 } });
    let mixed = 0;
    for (let s = 1; s <= 40; s++) {
      const qs = pickQuestions(bank, ['a', 'b'], 15, new Set(), seeded(s), { preset: 'balanced', golden: false }).questions;
      const third = Math.floor(qs.length / 3);
      const avg = (xs: typeof qs) => xs.reduce((t, q) => t + R[q.difficulty], 0) / xs.length;
      expect(qs.slice(0, third).some((q) => q.difficulty === 'hard')).toBe(false);
      expect(qs.slice(-third).some((q) => q.difficulty === 'easy')).toBe(false);
      expect(avg(qs.slice(0, third))).toBeLessThan(avg(qs.slice(-third)));
      // Tamamen sıralı değil: en az bir yerde zorluk düşüyor (hafif rastgelelik)
      if (qs.some((q, i) => i > 0 && R[q.difficulty] < R[qs[i - 1]!.difficulty])) mixed++;
    }
    expect(mixed).toBeGreaterThan(0);
  });

  it('art arda aynı alt kategori çoğunlukla gelmez', () => {
    const bank = makeBank({ a: { easy: 20, medium: 20, hard: 20 }, b: { easy: 20, medium: 20, hard: 20 }, c: { easy: 20, medium: 20, hard: 20 } });
    let repeats = 0;
    for (let s = 1; s <= 20; s++) {
      const qs = pickQuestions(bank, ['a', 'b', 'c'], 15, new Set(), seeded(s)).questions;
      repeats += qs.filter((q, i) => i > 0 && q.category === qs[i - 1]!.category).length;
    }
    expect(repeats / (20 * 14)).toBeLessThan(0.1);
  });
});

describe('altın soru', () => {
  it('son soru orta/zor, golden=true ve öncesinde giriş ekranı var', () => {
    const ctx = setup({ a: { easy: 10, medium: 10, hard: 10 } }, { golden: true, questionCount: 10 });
    ctx.room.start();
    const qs = allLive(ctx);
    expect(qs.at(-1).public.golden).toBe(true);
    expect(['medium', 'hard']).toContain(qs.at(-1).difficulty);
    expect(qs.slice(0, -1).every((q: any) => !q.public.golden)).toBe(true);
    // Son soruya kadar ilerle
    for (let i = 0; i < 9; i++) {
      toQuestion(ctx);
      ctx.room.skip(); // reveal
      ctx.room.skip(); // leaderboard
      ctx.room.skip(); // sonraki
    }
    expect(ctx.room.phase).toBe('golden');
    expect(ctx.sink.lastState('host')).toMatchObject({ phase: 'golden', index: 9, total: 10 });
    // Altın giriş ekranı, geri sayım ve okuma kilidi elle ilerler
    ctx.clock.advance(60_000);
    expect(ctx.room.phase).toBe('golden');
    ctx.room.skip();
    expect(ctx.room.phase).toBe('countdown');
    expect(ctx.sink.lastState('host').golden).toBe(true);
    ctx.clock.advance(60_000);
    expect(ctx.room.phase).toBe('countdown');
    ctx.room.skip();
    expect(ctx.room.phase).toBe('reading');
    ctx.clock.advance(60_000);
    expect(ctx.room.phase).toBe('reading');
    ctx.room.skip();
    expect(ctx.room.phase).toBe('question');
    answerAll(ctx, 0);
    const last = ctx.room.playerView(ctx.players[0]!.id).me.last!;
    expect(last.golden).toBe(true);
    expect(last.multiplier).toBe(3);
    expect(last.points).toBe(3000); // anında doğru × sabit 3 (zorluktan bağımsız)
  });

  it('seçilenlerde orta/zor yoksa havuzdan bir orta/zor soru alınır', () => {
    const bank = makeBank({ a: { easy: 30, hard: 1 } });
    const r = pickQuestions(bank, ['a'], 10, new Set(), seeded(4), { preset: 'relaxed', golden: true });
    expect(r.golden).toBe(true);
    expect(r.questions.at(-1)!.difficulty).toBe('hard');
  });

  it('kapalıyken ya da hiç orta/zor soru yoksa altın soru olmaz, oyun normal akar', () => {
    for (const [spec, golden] of [[{ a: { easy: 5, hard: 10 } }, false], [{ a: { easy: 20 } }, true]] as const) {
      const ctx = setup(spec, { golden, questionCount: 10 });
      ctx.room.start();
      expect(allLive(ctx).some((q: any) => q.public.golden)).toBe(false);
    }
  });
});

describe('yeni soru tipleri: payload ve sızıntı', () => {
  for (const type of ['tf', 'flag', 'emoji', 'mcq'] as const) {
    it(`${type}: soru/geri sayım/altın giriş payload'larında answerIndex ve explanation yok; reveal'de var`, () => {
      const ctx = setup({ a: { easy: 6, medium: 6, hard: 6, type, explanation: true } }, { golden: true, questionCount: 10 });
      ctx.room.start();
      for (let i = 0; i < 10; i++) {
        ctx.sink.clear();
        toQuestion(ctx);
        for (const s of ctx.sink.sent.filter((x) => x.event === 'state')) {
          expect(findKeyDeep(s.payload, 'answerIndex'), `${type} ${(s.payload as any).phase}`).toEqual([]);
          expect(findKeyDeep(s.payload, 'explanation')).toEqual([]);
        }
        const q = ctx.sink.lastState(`p:${ctx.players[0]!.id}`).question;
        expect(q.type).toBe(type);
        expect(q.options).toHaveLength(type === 'tf' ? 2 : 4);
        if (type === 'tf') expect(q.options).toEqual(['Doğru', 'Yanlış']); // D/Y karıştırılmaz
        if (type === 'flag') expect(q.flag).toBe('tr');
        if (type === 'emoji') expect(q.emoji).toBe('🎄🎁');
        if (type !== 'flag') expect(q.flag).toBeUndefined();
        ctx.room.skip();
        const reveal = ctx.sink.lastState('host');
        expect(reveal.phase).toBe('reveal');
        expect(reveal.answerIndex).toBe(live(ctx).answerIndex);
        expect(reveal.counts).toHaveLength(type === 'tf' ? 2 : 4);
        expect(reveal.explanation).toMatch(/açıklama/);
        if (i < 9) {
          ctx.room.skip();
          ctx.room.skip();
        }
      }
    });
  }

  it('tf sorusunda 2 ve üstü şık indeksi reddedilir', () => {
    const ctx = setup({ a: { easy: 12, type: 'tf' } }, { golden: false });
    ctx.room.start();
    toQuestion(ctx);
    expect(() => ctx.room.answer(ctx.players[0]!.id, 0, 2)).toThrow(RoomError);
    ctx.room.answer(ctx.players[0]!.id, 0, 1);
  });

  it('bayrak sorusundan önceki geri sayım bayrağı önden yükletir (cevap bilgisi olmadan)', () => {
    const ctx = setup({ a: { easy: 12, type: 'flag' } }, { golden: false });
    ctx.room.start();
    const cd = ctx.sink.lastState(`p:${ctx.players[0]!.id}`);
    expect(cd.phase).toBe('countdown');
    expect(cd.preload).toEqual({ flag: 'tr' });
    expect(findKeyDeep(cd, 'answerIndex')).toEqual([]);
  });
});

describe('istatistik', () => {
  it('her gösterilen soru için bir satır: questionId, shown, correct, avgMs, ts', () => {
    const ctx = setup({ a: { easy: 12 } }, { golden: false, questionCount: 10 }, 3);
    ctx.room.start();
    toQuestion(ctx);
    ctx.clock.advance(2000);
    const q = live(ctx);
    ctx.room.answer(ctx.players[0]!.id, 0, q.answerIndex);
    ctx.clock.advance(2000);
    ctx.room.answer(ctx.players[1]!.id, 0, (q.answerIndex + 1) % 4);
    ctx.room.skip(); // 3. oyuncu cevapsız
    const rows = (ctx.stats as MemStats).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ questionId: q.id, shown: 3, correct: 1, avgMs: 3000 });
    expect(Date.parse(rows[0]!.ts)).not.toBeNaN();
    // Oyunu bitir: soru ortasında bitirilen soru da gösterilmiştir → satır; hiç gösterilmeyenler yazılmaz
    ctx.room.skip();
    ctx.room.skip();
    toQuestion(ctx);
    ctx.room.end();
    expect(rows).toHaveLength(2);
  });

  it('istatistik yazımı hata fırlatsa da oyun sonuna kadar devam eder', () => {
    const boom: StatsSink = {
      record: () => {
        throw new Error('disk dolu');
      },
    };
    const ctx = setup({ a: { easy: 12 } }, { golden: false, questionCount: 10 }, 2, boom);
    ctx.room.start();
    for (let i = 0; i < 10; i++) {
      toQuestion(ctx);
      answerAll(ctx, 1000);
      ctx.room.skip();
      if (i < 9) ctx.room.skip();
    }
    expect(ctx.room.phase).toBe('podium');
    expect(ctx.room.playerView(ctx.players[0]!.id).me.score).toBeGreaterThan(0);
  });

  it('JsonlStats: yazılamayan yolda hata yalnızca loglanır, fırlatılmaz', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'quizmas-stats-'));
    const blocker = join(dir, 'dosya');
    writeFileSync(blocker, 'x'); // dizin yerine dosya: altına yazılamaz
    const logs: string[] = [];
    const s = new JsonlStats(join(blocker, 'alt', 'stats.jsonl'), (m) => logs.push(m));
    expect(() => s.record({ questionId: 'q', shown: 1, correct: 1, avgMs: 10, ts: new Date().toISOString() })).not.toThrow();
    await s.flush();
    expect(logs.length).toBe(1);
    expect(logs[0]).toMatch(/istatistik yazılamadı/);
  });

  it('JsonlStats: satırlar sırayla eklenir, klasör yoksa oluşturulur', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'quizmas-stats-')), 'yeni', 'stats.jsonl');
    const s = new JsonlStats(file);
    for (let i = 0; i < 5; i++) s.record({ questionId: `q${i}`, shown: 4, correct: i % 4, avgMs: 1000 + i, ts: new Date().toISOString() });
    await s.flush();
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.map((l) => l.questionId)).toEqual(['q0', 'q1', 'q2', 'q3', 'q4']);
  });
});

describe('test kategorisi', () => {
  const spec = { gercek: { easy: 10, medium: 10, hard: 10 }, deneme: { easy: 8, medium: 8, hard: 8, test: true } } as const;

  it('gerçek kategorilerle birlikte seçilemez (iki yönde de)', () => {
    const ctx = setup(spec, { categories: ['gercek'] });
    expect(() => ctx.room.updateSettings({ categories: ['gercek', 'deneme'] })).toThrow(RoomError);
    ctx.room.updateSettings({ categories: ['deneme'] });
    expect(ctx.room.settings.categories).toEqual(['deneme']);
    expect(() => ctx.room.updateSettings({ categories: ['deneme', 'gercek'] })).toThrow(RoomError);
  });

  it('varsayılan ayarlarda test kategorisi seçili değildir', () => {
    const ctx = setup(spec);
    expect(ctx.room.settings.categories).toEqual(['gercek']);
  });

  it("test oyunu stats'a yazılmaz ve usedQuestionIds'i değiştirmez", () => {
    const ctx = setup(spec, { categories: ['deneme'], golden: false });
    ctx.room.start();
    for (let i = 0; i < 10; i++) {
      toQuestion(ctx);
      answerAll(ctx, 500);
      ctx.room.skip();
      if (i < 9) ctx.room.skip();
    }
    expect((ctx.stats as MemStats).rows).toHaveLength(0);
    expect((ctx.room as any).askedIds.size).toBe(0);
    // Ardından gerçek oyun: yazılır ve hatırlanır
    ctx.room.again();
    ctx.room.updateSettings({ categories: ['gercek'] });
    ctx.room.start();
    toQuestion(ctx);
    ctx.room.skip();
    expect((ctx.stats as MemStats).rows).toHaveLength(1);
    expect((ctx.room as any).askedIds.size).toBe(10);
  });
});
