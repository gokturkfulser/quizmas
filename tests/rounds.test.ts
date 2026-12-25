// Turlu oyun: tur geçişleri, sayı tahmini puanlaması, final (deneme sırası, harf açma, normalizasyon,
// override, beraberlik), yeni tiplerde cevap sızıntısı, migrate-rounds dry-run.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RoundSetting } from '../shared/protocol.js';
import type { GameTimings } from '../server/config.js';
import { findRoot } from '../server/config.js';
import { POINTS } from '../shared/points.js';
const NUMBER_EXACT_TOLERANCE = POINTS.number.closeTolerance;
import { attempterFor, finalPoints, hintCells, isExactGuess, isFinalCorrect, normalizeAnswer, pickerFor, revealOrder, scoreNumber } from '../server/game/final.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { Room, RoomError } from '../server/game/room.js';
import { defaultRounds, sanitizeRounds } from '../server/game/rounds.js';
import { migrateRounds } from '../scripts/migrate-rounds.js';
import { checkQuestionBank } from '../scripts/validate-questions.js';
import { step, FakeClock, RecordingSink, findKeyDeep, makeRoundsBank, seeded, type RoundsBankSpec } from './helpers.js';

const T: GameTimings = {
  answerGraceMs: 400,
};

const R = (kind: RoundSetting['kind'], count: number, categories: string[] = [], golden = false): RoundSetting => ({ kind, count, categories, preset: 'balanced', golden });

function setup(opts: { spec?: RoundsBankSpec; n?: number; rounds?: RoundSetting[]; seed?: number } = {}) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const bank = makeRoundsBank(opts.spec);
  const room = new Room('1234', bank, sink, clock, T, seeded(opts.seed ?? 3));
  const players = Array.from({ length: opts.n ?? 3 }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  if (opts.rounds) room.updateSettings({ mode: 'rounds', rounds: opts.rounds });
  return { clock, sink, room, players, bank };
}
type Ctx = ReturnType<typeof setup>;
const I = (ctx: Ctx) => ctx.room as any;
const live = (ctx: Ctx) => I(ctx).questions[I(ctx).index];
const fv = (ctx: Ctx) => ctx.sink.lastState('host').final;
const answerOf = (ctx: Ctx) => I(ctx).final.q.answer as string;

function expectError(fn: () => void, code: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(RoomError);
    expect((e as RoomError).code).toBe(code);
    return;
  }
  throw new Error(`hata bekleniyordu: ${code}`);
}

/** Bir sonraki soru fazına kadar "devam" (tur girişi, altın, geri sayım). */
function toQuestion(ctx: Ctx) {
  for (let i = 0; i < 6 && ctx.room.phase !== 'question'; i++) step(ctx);
  expect(ctx.room.phase).toBe('question');
}

/** Mevcut soruyu herkes cevaplar (şıklıda doğru, sayıda verilen tahminler). */
function answerAll(ctx: Ctx, guesses?: (number | null)[]) {
  const q = live(ctx);
  ctx.players.forEach((p, i) => {
    if (q.number) {
      if (q.public.tiebreak && !q.public.tiebreak.includes(p.id)) return;
      const g = guesses?.[i];
      if (g !== null && g !== undefined) ctx.room.guess(p.id, q.public.index, g);
    } else ctx.room.answer(p.id, q.public.index, q.answerIndex);
  });
  if (ctx.room.phase === 'question') step(ctx);
  expect(ctx.room.phase).toBe('reveal');
}

/** Final tahtasına kadar oyna; fazların sırasını kaydeder. */
function playToFinal(ctx: Ctx, phases: string[] = []) {
  for (let guard = 0; guard < 400 && !['final-board', 'podium'].includes(ctx.room.phase); guard++) {
    phases.push(ctx.room.phase);
    if (ctx.room.phase === 'question') answerAll(ctx, live(ctx).number ? [1, 2, 3, 4] : undefined);
    else step(ctx);
  }
  return phases;
}

// ====================================================================== turlar

describe('tur yapısı', () => {
  it('varsayılan akış: Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final; altın soru yalnızca son normal turda', () => {
    const bank = makeRoundsBank();
    const r = defaultRounds(bank);
    expect(r.map((x) => [x.kind, x.count])).toEqual([['classic', 10], ['fun', 10], ['number', 5], ['final', 4]]);
    expect(r.map((x) => x.golden)).toEqual([false, true, false, false]);
    expect(r[0]!.categories).toEqual(['k1', 'k2']);
    expect(r[1]!.categories).toEqual(['e1']);
    // Room varsayılanı turlu moddur
    const ctx = setup();
    expect(ctx.room.settings.mode).toBe('rounds');
    expect(ctx.room.settings.rounds.map((x) => x.kind)).toEqual(['classic', 'fun', 'number', 'final']);
  });

  it('tur geçişleri: giriş ekranı → sorular → tur sonu genel sıralama → sonraki tur … → final tahtası', () => {
    const ctx = setup({ rounds: [R('classic', 5, ['k1', 'k2'], true), R('fun', 5, ['e1'], true), R('number', 3), R('final', 4)] });
    ctx.room.start();
    expect(ctx.room.phase).toBe('round');
    const v = ctx.sink.lastState('host');
    expect(v.round).toMatchObject({ no: 1, of: 4, kind: 'classic', name: 'Klasik', count: 5 });
    expect(v.round.rule).toBeTruthy();
    // giriş ekranı elle biter; uzun beklemede kendiliğinden geçmez
    ctx.clock.advance(3_600_000);
    expect(ctx.room.phase).toBe('round');
    expect(ctx.clock.pending).toBe(0);
    step(ctx);
    expect(ctx.room.phase).toBe('countdown');
    expect(ctx.sink.lastState('host').round).toMatchObject({ no: 1, qNo: 1, qOf: 5 });

    const seen: { phase: string; round?: any; roundEnd?: boolean }[] = [];
    const scores: number[] = [];
    for (let g = 0; g < 400 && ctx.room.phase !== 'final-board'; g++) {
      const hv = ctx.sink.lastState('host');
      seen.push({ phase: ctx.room.phase, round: hv.round, roundEnd: hv.roundEnd });
      if (ctx.room.phase === 'question') answerAll(ctx, live(ctx).number ? [1, 2, 3] : undefined);
      else if (ctx.room.phase === 'reveal') {
        scores.push(ctx.room.playerView(ctx.players[0]!.id).me.score);
        step(ctx);
      } else step(ctx);
    }
    expect(ctx.room.phase).toBe('final-board');
    // Tur girişleri sırayla
    expect(seen.filter((s) => s.phase === 'round').map((s) => [s.round.no, s.round.kind])).toEqual([
      [2, 'fun'],
      [3, 'number'],
      [4, 'final'],
    ]);
    // Her turun sonunda bir genel sıralama (roundEnd), tur içi sıralamalar roundEnd değil
    const lbs = seen.filter((s) => s.phase === 'leaderboard');
    expect(lbs.filter((s) => s.roundEnd)).toHaveLength(3);
    expect(lbs.filter((s) => !s.roundEnd && s.round)).toHaveLength(4 + 4 + 2);
    // Puanlar turlar boyunca birikir (hiç düşmez)
    expect(scores.every((s, i) => i === 0 || s >= scores[i - 1]!)).toBe(true);
    // Altın soru yalnızca son normal turun (Eğlenceli) son sorusunda
    const qs: any[] = I(ctx).questions;
    expect(qs.filter((q) => q.public.golden).map((q) => [q.round, q.public.round.qNo])).toEqual([[1, 5]]);
    expect(qs.filter((q) => q.round === 2).every((q) => q.public.type === 'number')).toBe(true);
    // Sayı turunda havuz 3 soru: qOf gerçekten seçilen sayı
    expect(qs.find((q) => q.round === 2).public.round.qOf).toBe(3);
  });

  it('4 tur kesintisiz: finalistler finale sayı turu sonundaki toplamla girer, seyircilerin puanı korunur', () => {
    const ctx = setup({ n: 5, rounds: [R('classic', 5, ['k1', 'k2'], false), R('fun', 5, ['e1'], true), R('number', 3), R('final', 4)] });
    ctx.room.start();
    const ids = ctx.players.map((p) => p.id);
    const score = (id: string) => ctx.room.playerView(id).me.score;
    let afterNumber: Record<string, number> | null = null;
    let lastRoundEnd: any = null;
    for (let g = 0; g < 600 && ctx.room.phase !== 'final-board'; g++) {
      const ph = ctx.room.phase;
      if (ph === 'question') {
        const q = live(ctx);
        // Oyuncular farklı oynar: kimi doğru, kimi yanlış, kimi cevapsız; sayıda farklı uzaklıklar
        ctx.players.forEach((p, i) => {
          if ((q.public.index + i) % 4 === 3) return;
          if (q.number) ctx.room.guess(p.id, q.public.index, Math.round(q.number.answer * (1 + i * 0.07)));
          else ctx.room.answer(p.id, q.public.index, (q.public.index + i) % 3 === 0 ? (q.answerIndex + 1) % q.public.options.length : q.answerIndex);
        });
        if (ctx.room.phase === 'question') step(ctx);
        continue;
      }
      if (ph === 'leaderboard' && ctx.sink.lastState('host').roundEnd) {
        lastRoundEnd = ctx.sink.lastState('host');
        if (lastRoundEnd.round.kind === 'number') afterNumber = Object.fromEntries(ids.map((id) => [id, score(id)]));
      }
      step(ctx);
    }
    expect(ctx.room.phase).toBe('final-board');
    expect(afterNumber).not.toBeNull();
    // Tur sonu sıralamasındaki puanlar = oyuncuların gerçek toplamı
    for (const r of lastRoundEnd.top) expect(r.score).toBe(afterNumber![r.id]);
    expect(Object.values(afterNumber!).some((v) => v > 0)).toBe(true);
    const f = fv(ctx);
    const finalists: string[] = f.finalists.map((x: any) => x.id);
    const ranked = [...ids].sort((a, b) => afterNumber![b]! - afterNumber![a]!);
    expect(new Set(finalists)).toEqual(new Set(ranked.slice(0, 2)));
    // Final başında: tahta, host ve finalist/seyirci telefonları sayı turu sonundaki toplamı gösterir
    for (const x of f.finalists) expect(x.score).toBe(afterNumber![x.id]);
    for (const id of ids) {
      expect(score(id)).toBe(afterNumber![id]);
      expect(ctx.sink.lastState(`p:${id}`).me.score).toBe(afterNumber![id]);
      expect(ctx.sink.lastState(`p:${id}`).final.finalists.map((x: any) => x.score)).toEqual(f.finalists.map((x: any) => x.score));
    }
    // Final: 1. turu seçen bilir (+1000), 2. tur kimse bilemez, 3. turda rakip 2. denemede bilir (+900), 4. tur kimse
    const gains: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
    for (let t = 0; t < 4; t++) {
      ctx.room.finalPick(fv(ctx).picker, fv(ctx).board.find((c: any) => !c.taken).id);
      for (let a = 0; a < 4 && ctx.room.phase === 'final-say'; a++) {
        const by = fv(ctx).attempter;
        const right = (t === 0 && a === 0) || (t === 2 && a === 1);
        ctx.room.finalAnswer(by, right ? answerOf(ctx) : 'yanlış');
        if (right) gains[by]! += finalPoints(a);
        step(ctx);
      }
      // seyirci telefonları finalde kendi gerçek toplamını görür
      for (const id of ids.filter((id) => !finalists.includes(id))) expect(ctx.sink.lastState(`p:${id}`).me.score).toBe(afterNumber![id]);
      step(ctx);
    }
    // Podyumdan önceki faz: son turun final-reveal'i; eşitlikte arada final-tie
    const beforePodium = ctx.room.phase === 'final-tie' ? 'final-tie' : 'final-reveal';
    if (ctx.room.phase === 'final-tie') step(ctx);
    expect(['final-reveal', 'final-tie']).toContain(beforePodium);
    expect(ctx.room.phase).toBe('podium');
    const pod = ctx.sink.lastState('host').ranking;
    for (const id of ids) {
      expect(pod.find((r: any) => r.id === id).score).toBe(afterNumber![id]! + gains[id]!);
      expect(ctx.sink.lastState(`p:${id}`).me.score).toBe(afterNumber![id]! + gains[id]!);
    }
    expect(Object.values(gains).reduce((a, b) => a + b, 0)).toBe(1900);
  });

  it('finalden önceki genel sıralama finalistleri bildirir', () => {
    const ctx = setup({ n: 2, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    let lb: any;
    for (let g = 0; g < 100 && ctx.room.phase !== 'final-board'; g++) {
      if (ctx.room.phase === 'leaderboard' && ctx.sink.lastState('host').roundEnd) lb = ctx.sink.lastState('host');
      if (ctx.room.phase === 'question') answerAll(ctx);
      else step(ctx);
    }
    expect(lb.finalists).toHaveLength(2);
    expect(lb.finalists).toEqual(lb.top.slice(0, 2).map((r: any) => r.id));
  });

  it('son tur normal turdaysa son sıralamadan sonra podyum', () => {
    const ctx = setup({ rounds: [R('number', 3), R('classic', 5, ['k1'], true)] });
    ctx.room.start();
    const phases = playToFinal(ctx);
    expect(ctx.room.phase).toBe('podium');
    expect(phases.at(-1)).toBe('leaderboard');
    expect(I(ctx).questions.at(-1).public.golden).toBe(true);
  });

  it('tek turluk eski mod: tur girişi yok, doğrudan geri sayım', () => {
    const ctx = setup();
    ctx.room.updateSettings({ mode: 'single', categories: ['k1', 'k2'], questionCount: 10 });
    ctx.room.start();
    expect(ctx.room.phase).toBe('countdown');
    expect(ctx.sink.lastState('host').round).toBeUndefined();
    expect(I(ctx).questions.every((q: any) => q.public.type !== 'number')).toBe(true);
  });

  it('tek tur ayarı mode olmadan gelirse eski moda geçer (eski istemciler)', () => {
    const ctx = setup();
    ctx.room.updateSettings({ questionCount: 15 });
    expect(ctx.room.settings.mode).toBe('single');
    ctx.room.updateSettings({ mode: 'rounds' });
    expect(ctx.room.settings.mode).toBe('rounds');
  });

  it('tur ayarı doğrulaması: final en sonda, geçerli soru sayısı, havuz dışı kategori yok sayılır', () => {
    const bank = makeRoundsBank();
    expect(sanitizeRounds(bank, [R('final', 4), R('classic', 10, ['k1'])])).toBe('bad_request');
    expect(sanitizeRounds(bank, [R('classic', 7, ['k1'])])).toBe('bad_request');
    expect(sanitizeRounds(bank, [])).toBe('bad_request');
    expect(sanitizeRounds(bank, new Array(7).fill(R('classic', 10, ['k1'])))).toBe('bad_request');
    const ok = sanitizeRounds(bank, [R('classic', 10, ['k1', 'e1', 'f0']), R('fun', 5, ['e1', 'k2'])]);
    expect(ok).toEqual([R('classic', 10, ['k1']), R('fun', 5, ['e1'])]);
  });

  it('turun havuzu yoksa başlatılamaz (round_unavailable)', () => {
    const ctx = setup({ spec: { numbers: [] }, rounds: [R('classic', 5, ['k1']), R('number', 5)] });
    expectError(() => ctx.room.start(), 'round_unavailable');
    const ctx2 = setup({ spec: { finalCats: 3 }, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    expectError(() => ctx2.room.start(), 'round_unavailable');
  });

  it('host "devam" kategori seçimi ve yazma beklemesinde geçersiz', () => {
    const ctx = setup({ rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    playToFinal(ctx);
    expectError(() => step(ctx), 'wrong_phase');
  });
});

// ====================================================================== sayı tahmini

describe('sayı tahmini puanlaması (kazanan hepsini alır)', () => {
  const g = (id: string, value: number) => ({ id, value });

  it('tam isabet 1000 (zorluk çarpanı yok); tam isabet varken kimse başka puan almaz', () => {
    const r = scoreNumber([g('a', 1923), g('b', 1924), g('c', 1950)], 1923, 'year', 'easy');
    expect(r).toMatchObject({ winners: ['a'], exact: true, bullseye: true, points: 1000 });
    const r2 = scoreNumber([g('a', 1923), g('b', 1923), g('c', 1922)], 1923, 'year', 'hard');
    expect(r2).toMatchObject({ winners: ['a', 'b'], exact: true, bullseye: true, points: 1000 });
  });

  it('tam isabet yoksa en yakın kazanır; eşitlikte hepsi alır', () => {
    expect(scoreNumber([g('a', 900), g('b', 1150), g('c', 2000)], 1000, 'quantity', 'easy')).toMatchObject({ winners: ['a'], exact: false, points: 500, winnerDiff: 100 });
    expect(scoreNumber([g('a', 900), g('b', 1100), g('c', 2000)], 1000, 'quantity', 'hard')).toMatchObject({ winners: ['a', 'b'], exact: false, points: 500 });
    // yıl: bir yıl fark tam isabet değildir, yılda kıl payı yok
    expect(scoreNumber([g('a', 1924)], 1923, 'year', 'easy')).toMatchObject({ winners: ['a'], exact: false, points: 500 });
  });

  it('quantity: doğru cevabın ±%1\'i tam isabet (NUMBER_EXACT_TOLERANCE)', () => {
    expect(NUMBER_EXACT_TOLERANCE).toBe(0.01);
    expect(isExactGuess(1010, 1000, 'quantity')).toBe(true);
    expect(isExactGuess(990, 1000, 'quantity')).toBe(true);
    expect(isExactGuess(1011, 1000, 'quantity')).toBe(false);
    expect(isExactGuess(989, 1000, 'quantity')).toBe(false);
    expect(isExactGuess(0, 0, 'quantity')).toBe(true);
    // year'da tolerans yok
    expect(isExactGuess(1924, 1923, 'year')).toBe(false);
    // kıl payı: en yakın %1 içinde ama tam değil → 750; tam isabet varsa yalnız o kazanır (1000)
    expect(scoreNumber([g('a', 8800), g('b', 8850), g('c', 8700)], 8848, 'quantity', 'easy')).toMatchObject({ winners: ['b'], exact: true, bullseye: false, points: 750 });
    expect(scoreNumber([g('a', 8800), g('b', 8848), g('c', 8700)], 8848, 'quantity', 'easy')).toMatchObject({ winners: ['b'], exact: true, bullseye: true, points: 1000 });
    // eşit uzaklıkta iki kıl payı: ikisi de tam 750
    expect(scoreNumber([g('a', 8840), g('b', 8856)], 8848, 'quantity', 'easy')).toMatchObject({ winners: ['a', 'b'], points: 750 });
  });

  it('cevap vermeyen yarışa katılmaz; kimse cevaplamazsa kazanan yok', () => {
    expect(scoreNumber([], 10, 'quantity', 'easy')).toMatchObject({ winners: [], points: 0 });
  });

  function numberRoom(n = 3) {
    const ctx = setup({ n, spec: { numbers: [{ answer: 48151, kind: 'quantity', unit: 'adet' }, { answer: 1923, kind: 'year' }] }, rounds: [R('number', 3)] });
    ctx.room.start();
    toQuestion(ctx);
    return ctx;
  }

  it('oyunda: seri ne bozulur ne artar, hız puanı yok; cevap vermeyen 0 alır', () => {
    const ctx = numberRoom(3);
    const [a, b, c] = ctx.players;
    I(ctx).players.get(a!.id).streak = 4;
    I(ctx).players.get(c!.id).streak = 2;
    const q = live(ctx);
    const ans = q.number.answer;
    ctx.room.guess(a!.id, q.public.index, ans + 3);
    ctx.clock.advance(5000);
    ctx.room.guess(b!.id, q.public.index, ans + 3); // aynı fark, geç cevap: yine eşit puan (hız yok)
    step(ctx); // c cevap vermedi
    expect(ctx.room.playerView(a!.id).me.last).toBeNull(); // tahmin adımında sonuç yok
    step(ctx); // sayaç adımı: puanlanır
    const lastA = ctx.room.playerView(a!.id).me.last!;
    const lastB = ctx.room.playerView(b!.id).me.last!;
    const lastC = ctx.room.playerView(c!.id).me.last!;
    const close = q.number.kind === 'year' ? false : true; // 48151 + 3 → %1 içinde (kıl payı)
    expect(lastA.points).toBe(close ? 750 : 500);
    expect(lastB.points).toBe(lastA.points);
    expect(lastC.points).toBe(0);
    expect(lastC.number).toMatchObject({ guess: null, winner: false });
    expect(I(ctx).players.get(a!.id).streak).toBe(4);
    expect(I(ctx).players.get(c!.id).streak).toBe(2);
    const v = ctx.sink.lastState('host');
    expect(v.number.guesses.map((x: any) => x.value)).toEqual([ans + 3, ans + 3]);
    expect(v.number.guesses.every((x: any) => x.winner)).toBe(true);
  });

  it('tahminler aynı anda açılır: herkes onaylayınca reveal, soru fazında kimsenin tahmini gitmez', () => {
    const ctx = numberRoom(2);
    const q = live(ctx);
    ctx.sink.clear();
    ctx.room.guess(ctx.players[0]!.id, q.public.index, 777);
    expect(ctx.room.phase).toBe('question');
    for (const s of ctx.sink.sent) expect(JSON.stringify(s.payload ?? '')).not.toContain('777');
    ctx.room.guess(ctx.players[1]!.id, q.public.index, 778);
    expect(ctx.room.phase).toBe('reveal');
  });

  it('geçersiz tahmin ve şıklı cevap reddedilir; tek tahmin hakkı', () => {
    const ctx = numberRoom(2);
    const q = live(ctx);
    const id = ctx.players[0]!.id;
    expectError(() => ctx.room.answer(id, q.public.index, 0), 'bad_request');
    expectError(() => ctx.room.guess(id, q.public.index, -5), 'bad_request');
    expectError(() => ctx.room.guess(id, q.public.index, 1.5), 'bad_request');
    expectError(() => ctx.room.guess(id, q.public.index, '12' as any), 'bad_request');
    ctx.room.guess(id, q.public.index, 12);
    expectError(() => ctx.room.guess(id, q.public.index, 13), 'already_answered');
  });

  it('süresiz sayı turunda tahminler bağlı oyuncularla tamamlanır', () => {
    const ctx = setup({ rounds: [{ ...R('number', 3), durationSec: 0 }] });
    ctx.room.start();
    toQuestion(ctx);
    const q = live(ctx);
    expect(q.public.durationMs).toBe(0);
    ctx.clock.advance(60_000);
    ctx.room.setConnected(ctx.players[2]!.id, false);
    ctx.room.guess(ctx.players[0]!.id, q.public.index, 5);
    ctx.room.guess(ctx.players[1]!.id, q.public.index, 15);
    expect(ctx.room.phase).toBe('reveal');
  });
});

// ====================================================================== final

describe('final', () => {
  it('deneme sırası: seçen, rakip, seçen, rakip; kategori seçimi lider başlar ve sırayla', () => {
    expect([0, 1, 2, 3].map((a) => attempterFor(a, 'P', 'R'))).toEqual(['P', 'R', 'P', 'R']);
    expect([0, 1, 2, 3].map((t) => pickerFor(t, ['L', 'S']))).toEqual(['L', 'S', 'L', 'S']);
    expect([0, 1, 2, 3].map((a) => finalPoints(a))).toEqual([1000, 900, 800, 700]);
  });

  it('harf açma: ilk harf her zaman en son açılır; boşluk/noktalama kutu değildir', () => {
    for (let s = 0; s < 200; s++) {
      const order = revealOrder('Galata Kulesi', seeded(s));
      expect(order).toHaveLength(12);
      expect(order.at(-1)).toBe(0);
      expect(order).not.toContain(6); // boşluk
    }
    expect(revealOrder('Ab', seeded(1))).toEqual([1, 0]);
    const order = revealOrder('Coca-Cola', seeded(4));
    expect(order).not.toContain(4); // tire
    // 1. deneme: hiç ipucu yok (uzunluk bile gitmez) · 2.: kutular · 3.: +1 harf · 4.: +1 harf daha
    expect(hintCells('Galata Kulesi', revealOrder('Galata Kulesi', seeded(2)), 0)).toBeUndefined();
    const ord = revealOrder('Galata Kulesi', seeded(2));
    const h1 = hintCells('Galata Kulesi', ord, 1)!;
    expect(h1.map((c) => (c.box ? (c.ch ?? '_') : c.ch)).join('')).toBe('______ ______');
    const h2 = hintCells('Galata Kulesi', ord, 2)!;
    const h3 = hintCells('Galata Kulesi', ord, 3)!;
    expect(h2.filter((c) => c.box && c.ch).length).toBe(1);
    expect(h3.filter((c) => c.box && c.ch).length).toBe(2);
    expect(h3[0]!.ch).toBeNull();
  });

  it('cevap normalizasyonu: büyük/küçük harf, TR/EN karakter, baş/son boşluk ve noktalama yok sayılır; yazım hatası yanlış', () => {
    expect(normalizeAnswer('  Galata Kulesi. ')).toBe('galata kulesi');
    expect(normalizeAnswer('ÇALIKUŞU')).toBe('calikusu');
    expect(normalizeAnswer('İstanbul')).toBe('istanbul');
    expect(normalizeAnswer('ığüşöç ĞÜŞÖÇİ')).toBe('igusoc gusoci');
    const ok = (t: string, a: string, al: string[] = []) => isFinalCorrect(t, a, al);
    expect(ok('galata kulesi', 'Galata Kulesi')).toBe(true);
    expect(ok('GALATA KULESİ', 'Galata Kulesi')).toBe(true);
    expect(ok('Galata Kulesı', 'Galata Kulesi')).toBe(true);
    expect(ok('galata  kulesi!', 'Galata Kulesi')).toBe(true);
    expect(ok('calikusu', 'Çalıkuşu')).toBe(true);
    expect(ok('Pele', 'Pelé')).toBe(true);
    expect(ok('cocacola', 'Coca-Cola')).toBe(true);
    // tolerans yok
    expect(ok('Galata Kulsi', 'Galata Kulesi')).toBe(false);
    expect(ok('GalataKulesi', 'Galata Kulesi')).toBe(false);
    expect(ok('Galata', 'Galata Kulesi')).toBe(false);
    expect(ok('coca cola', 'Coca-Cola')).toBe(false);
    expect(ok('', 'Galata Kulesi')).toBe(false);
    // aliases
    expect(ok('coca cola', 'Coca-Cola', ['Coca Cola'])).toBe(true);
    expect(ok('eiffel kulesi', 'Eyfel Kulesi', ['Eiffel Kulesi'])).toBe(true);
  });

  /** Final tahtasına kadar gelir; finalistler: lider (L) ve ikinci (S). */
  function toFinal(opts: { n?: number; spec?: RoundsBankSpec; scores?: number[] } = {}) {
    const ctx = setup({ n: opts.n ?? 3, spec: opts.spec, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    // Klasik turu herkes aynı puanla bitirir; ardından puanlar elle ayarlanır (finalist sırası belli olsun)
    for (let g = 0; g < 100 && !(ctx.room.phase === 'leaderboard' && ctx.sink.lastState('host').roundEnd); g++) {
      if (ctx.room.phase === 'question') answerAll(ctx);
      else step(ctx);
    }
    const scores = opts.scores ?? [5000, 3000, 1000];
    ctx.players.forEach((p, i) => (I(ctx).players.get(p.id).score = scores[i] ?? 0));
    step(ctx); // → final girişi
    expect(ctx.room.phase).toBe('round');
    expect(ctx.sink.lastState('host').round.finalists.map((f: any) => f.id)).toEqual([ctx.players[0]!.id, ctx.players[1]!.id]);
    step(ctx);
    expect(ctx.room.phase).toBe('final-board');
    const [L, S, X] = ctx.players;
    return { ctx, L: L!, S: S!, X };
  }

  it('lider ilk kategoriyi seçer; sırası olmayan seçemez; seçilen kategori tahtadan düşer', () => {
    const { ctx, L, S, X } = toFinal();
    expect(fv(ctx).picker).toBe(L.id);
    expect(fv(ctx).board).toHaveLength(10);
    expectError(() => ctx.room.finalPick(S.id, 'f0'), 'not_your_turn');
    expectError(() => ctx.room.finalPick(X!.id, 'f0'), 'not_your_turn');
    ctx.room.finalPick(L.id, 'f3');
    expect(ctx.room.phase).toBe('final-say');
    expect(fv(ctx).board.find((c: any) => c.id === 'f3')).toMatchObject({ taken: true, by: L.id });
    expect(fv(ctx).attempter).toBe(L.id);
  });

  it('dört deneme sırası ve puanı: 3. denemede doğru = 800, sonra sıradaki seçici ikinci finalist', () => {
    const { ctx, L, S } = toFinal();
    ctx.room.finalPick(L.id, 'f0');
    const order: string[] = [];
    // 1) seçen yanlış
    order.push(fv(ctx).attempter);
    expectError(() => ctx.room.finalAnswer(S.id, 'x'), 'not_your_turn');
    ctx.room.finalAnswer(L.id, 'yanlış');
    expect(ctx.room.phase).toBe('final-judge');
    expect(fv(ctx).verdict).toBe(false);
    step(ctx);
    // 2) rakip yanlış
    order.push(fv(ctx).attempter);
    expect(fv(ctx).points).toBe(900);
    ctx.room.finalAnswer(S.id, 'yine yanlış');
    step(ctx);
    // 3) seçen doğru
    order.push(fv(ctx).attempter);
    const before = I(ctx).players.get(L.id).score;
    ctx.room.finalAnswer(L.id, `  ${answerOf(ctx).toUpperCase()} `);
    expect(fv(ctx).verdict).toBe(true);
    step(ctx);
    expect(ctx.room.phase).toBe('final-reveal');
    expect(fv(ctx)).toMatchObject({ winner: L.id, gained: 800, answer: answerOf(ctx) });
    expect(I(ctx).players.get(L.id).score).toBe(before + 800);
    expect(order).toEqual([L.id, S.id, L.id]);
    step(ctx);
    expect(ctx.room.phase).toBe('final-board');
    expect(fv(ctx).picker).toBe(S.id);
  });

  it('kimse bilemezse cevap gösterilir, puan yok; 4. deneme rakibindir', () => {
    const { ctx, L, S } = toFinal();
    ctx.room.finalPick(L.id, 'f0');
    const by: string[] = [];
    for (let a = 0; a < 4; a++) {
      by.push(fv(ctx).attempter);
      ctx.room.finalAnswer(fv(ctx).attempter, 'bilmiyorum');
      expect(ctx.room.phase).toBe('final-judge');
      step(ctx);
    }
    expect(by).toEqual([L.id, S.id, L.id, S.id]);
    expect(ctx.room.phase).toBe('final-reveal');
    expect(fv(ctx)).toMatchObject({ winner: null, gained: 0, answer: answerOf(ctx) });
    expect(fv(ctx).tries).toHaveLength(4);
  });

  it('override: host yanlışı kabul eder, doğruyu reddeder; yazmadan (sözlü) kabul de olur', () => {
    const { ctx, L, S } = toFinal();
    ctx.room.finalPick(L.id, 'f0');
    // yazım hatası → otomatik yanlış → host kabul eder → 1000
    ctx.room.finalAnswer(L.id, 'Galata Kulsi');
    expect(fv(ctx)).toMatchObject({ verdict: false, overridden: false });
    ctx.room.finalOverride(true);
    expect(fv(ctx)).toMatchObject({ verdict: true, overridden: true, typed: 'Galata Kulsi' });
    step(ctx);
    expect(fv(ctx)).toMatchObject({ winner: L.id, gained: 1000 });
    step(ctx);
    // 2. tur: S seçer; doğru yazar ama host reddeder → sıra L'ye geçer
    ctx.room.finalPick(S.id, 'f1');
    ctx.room.finalAnswer(S.id, answerOf(ctx));
    expect(fv(ctx).verdict).toBe(true);
    ctx.room.finalOverride(false);
    step(ctx);
    expect(ctx.room.phase).toBe('final-say');
    expect(fv(ctx).attempter).toBe(L.id);
    // yazmadan, söylediği cevabı host kabul eder (telefon kapalı vb.)
    ctx.room.finalOverride(true);
    expect(ctx.room.phase).toBe('final-judge');
    expect(fv(ctx).typed).toBeUndefined();
    step(ctx);
    expect(fv(ctx)).toMatchObject({ winner: L.id, gained: 900 });
    expectError(() => ctx.room.finalOverride('evet' as any), 'bad_request');
    step(ctx);
    expectError(() => ctx.room.finalOverride(true), 'wrong_phase');
  });

  it('host paneli için: cevap gelmeden typed yok (Kabul/Reddet iki adımlı), telefon cevabından sonra var; elle karar kayda typed\'sız geçer', () => {
    const { ctx, L, S } = toFinal();
    ctx.room.finalPick(L.id, 'f0');
    expect(ctx.room.phase).toBe('final-say');
    expect(fv(ctx).typed).toBeUndefined();
    // telefonu kapanan finalist: host elle reddeder → sıra rakibe, deneme kaydında yazı yok
    ctx.room.finalOverride(false);
    expect(fv(ctx)).toMatchObject({ verdict: false, overridden: true });
    expect(fv(ctx).typed).toBeUndefined();
    step(ctx);
    expect(fv(ctx).attempter).toBe(S.id);
    expect(fv(ctx).tries).toEqual([{ by: L.id, typed: null, correct: false }]);
    // rakip telefondan yazar: typed gelir, tek dokunuşla override edilebilir
    ctx.room.finalAnswer(S.id, 'yanlis');
    expect(ctx.room.phase).toBe('final-judge');
    expect(fv(ctx)).toMatchObject({ typed: 'yanlis', verdict: false, overridden: false });
  });

  it('4 tur sonunda eşitlik: BERABERE ekranı, ardından iki finalist de 1. (podyum)', () => {
    const { ctx, L, S } = toFinal({ scores: [3000, 3000, 1000] });
    for (let t = 0; t < 4; t++) {
      ctx.room.finalPick(fv(ctx).picker, fv(ctx).board.find((c: any) => !c.taken).id);
      // her turda seçen ilk denemede bilir: iki kişi de 2 × 1000
      ctx.room.finalAnswer(fv(ctx).attempter, answerOf(ctx));
      step(ctx);
      step(ctx);
    }
    expect(ctx.room.phase).toBe('final-tie');
    expect(fv(ctx).tie).toBe(true);
    ctx.clock.advance(3_600_000);
    expect(ctx.room.phase).toBe('final-tie'); // beraberlik ekranı da elle geçer
    expect(ctx.clock.pending).toBe(0);
    step(ctx);
    expect(ctx.room.phase).toBe('podium');
    const v = ctx.sink.lastState('host');
    expect(v.finalTie).toBe(true);
    expect(v.ranking.slice(0, 2).map((r: any) => [r.id, r.rank, r.score])).toEqual([
      [L.id, 1, 5000],
      [S.id, 1, 5000],
    ]);
    expect(v.ranking[2].rank).toBe(3);
  });

  it('eşitlik yoksa final doğrudan podyuma gider (podyumdan önceki faz final-reveal)', () => {
    const { ctx, L } = toFinal();
    for (let t = 0; t < 4; t++) {
      ctx.room.finalPick(fv(ctx).picker, fv(ctx).board.find((c: any) => !c.taken).id);
      ctx.room.finalAnswer(fv(ctx).attempter, answerOf(ctx));
      step(ctx); // final-judge → final-reveal
      expect(ctx.room.phase).toBe('final-reveal');
      step(ctx); // final-reveal → sonraki tahta; son turda podyum
    }
    expect(ctx.room.phase).toBe('podium');
    expect(ctx.sink.lastState('host').ranking[0].id).toBe(L.id);
    expect(ctx.sink.lastState('host').finalTie).toBeUndefined();
  });

  it('podyum: kaybeden finalist, puanı ona eşit (ve sıralama kuralında önde) başka oyuncu olsa da 2. olur; telefon sırası da aynı', () => {
    const { ctx, L, S, X } = toFinal({ scores: [5000, 3000, 2000] });
    for (let t = 0; t < 4; t++) {
      ctx.room.finalPick(fv(ctx).picker, fv(ctx).board.find((c: any) => !c.taken).id);
      ctx.room.finalAnswer(fv(ctx).attempter, answerOf(ctx));
      step(ctx); // final-judge → final-reveal
      if (t === 3) {
        // podyumdan önce: finalist dışı oyuncu kaybeden finalistle eşit puana gelir, doğru sayısında önde
        const s = I(ctx).players.get(S.id);
        Object.assign(I(ctx).players.get(X!.id), { score: s.score, correct: s.correct + 20, hardCorrect: s.hardCorrect + 5 });
      }
      step(ctx);
    }
    expect(ctx.room.phase).toBe('podium');
    const v = ctx.sink.lastState('host');
    const [w, l] = [L, S].sort((a, b) => I(ctx).players.get(b.id).score - I(ctx).players.get(a.id).score);
    expect(v.ranking.slice(0, 3).map((r: any) => [r.id, r.rank])).toEqual([
      [w!.id, 1],
      [l!.id, 2],
      [X!.id, 3],
    ]);
    // telefon ve sıralama aynı sırayı görür
    expect(I(ctx).players.get(l!.id).rank).toBe(2);
    expect(I(ctx).players.get(X!.id).rank).toBe(3);
  });

  it('2. sırada eşitlik: sıralama kuralı (doğru sayısı, sonra zor doğru) bozar', () => {
    const ctx = setup({ n: 3, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    for (let g = 0; g < 100 && !(ctx.room.phase === 'leaderboard' && ctx.sink.lastState('host').roundEnd); g++) {
      if (ctx.room.phase === 'question') answerAll(ctx);
      else step(ctx);
    }
    const [A, B, C] = ctx.players.map((p) => I(ctx).players.get(p.id));
    Object.assign(A, { score: 9000, correct: 5, hardCorrect: 1 });
    Object.assign(B, { score: 4000, correct: 3, hardCorrect: 1 });
    Object.assign(C, { score: 4000, correct: 3, hardCorrect: 2 }); // B ile eşit puan, daha çok zor doğru
    step(ctx);
    expect(ctx.sink.lastState('host').round.finalists.map((f: any) => f.id)).toEqual([A.id, C.id]);
  });

  it('tek oyuncuyla final oynanmaz: podyuma geçilir', () => {
    const ctx = setup({ n: 1, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    playToFinal(ctx);
    expect(ctx.room.phase).toBe('podium');
  });

  it('host finalist yerine kategori seçebilir; alınmış kategori ikinci kez seçilemez', () => {
    const { ctx } = toFinal();
    ctx.room.finalPick('host', 'f2');
    ctx.room.finalOverride(true);
    step(ctx);
    step(ctx);
    expectError(() => ctx.room.finalPick('host', 'f2'), 'bad_request');
    expectError(() => ctx.room.finalPick('host', 'yok'), 'bad_request');
  });
});

// ====================================================================== sızıntı

describe('cevap sızıntısı yok (image, lyric, number, final)', () => {
  it('image ve lyric: reveal öncesi answerIndex yok, görsel adresi dosya adını içermez', () => {
    const ctx = setup({ rounds: [R('fun', 10, ['e1'])] });
    ctx.room.start();
    const seenTypes = new Set<string>();
    for (let g = 0; g < 200 && ctx.room.phase !== 'podium'; g++) {
      const phase = ctx.room.phase;
      if (phase === 'question' || phase === 'countdown') {
        for (const s of ctx.sink.sent.filter((x) => x.event === 'state')) {
          const p = s.payload as any;
          if (!['question', 'countdown'].includes(p.phase)) continue;
          expect(findKeyDeep(p, 'answerIndex')).toEqual([]);
          expect(JSON.stringify(p)).not.toContain('gizli-cevap-adi');
          if (p.phase === 'question') expect(p.question.options.every(Boolean)).toBe(true);
          if (p.question) seenTypes.add(p.question.type);
        }
      }
      ctx.sink.clear();
      if (phase === 'question') answerAll(ctx);
      else step(ctx);
    }
    expect(seenTypes).toEqual(new Set(['image', 'lyric', 'mcq']));
    // image/lyric alanları gerçekten gidiyor
    const q = I(ctx).questions.find((x: any) => x.public.type === 'image').public;
    expect(q.image).toBe('/images/0123456789abcdef.webp');
    expect(q.imageFocus).toBe('50% 20%');
    expect(I(ctx).questions.find((x: any) => x.public.type === 'lyric').public.lyric).toContain('\n');
  });

  it('geri sayım fotoğrafı önden yükletir (preload.image)', () => {
    const ctx = setup({ rounds: [R('fun', 10, ['e1'])] });
    ctx.room.start();
    let preload = false;
    for (let g = 0; g < 200 && ctx.room.phase !== 'podium'; g++) {
      if (ctx.room.phase === 'countdown' && live(ctx).public.type === 'image') preload ||= ctx.sink.lastState('host').preload?.image === live(ctx).public.image;
      if (ctx.room.phase === 'question') answerAll(ctx);
      else step(ctx);
    }
    expect(preload).toBe(true);
  });

  it('number: reveal öncesi hiçbir payload doğru cevabı ya da başkalarının tahminini taşımaz', () => {
    const ctx = setup({ spec: { numbers: [{ answer: 48151, kind: 'quantity' }, { answer: 31337, kind: 'quantity' }, { answer: 27182, kind: 'quantity' }] }, rounds: [R('number', 3)] });
    ctx.room.start();
    for (let g = 0; g < 100 && ctx.room.phase !== 'podium'; g++) {
      const phase = ctx.room.phase;
      for (const s of ctx.sink.sent) {
        const p = s.payload as any;
        if (!p || s.event !== 'state' || p.phase === 'reveal' || p.phase === 'leaderboard' || p.phase === 'podium') continue;
        const json = JSON.stringify(p);
        for (const a of ['48151', '31337', '27182', '99999']) expect(json, `${p.phase}`).not.toContain(a);
        expect(findKeyDeep(p, 'number')).toEqual([]);
        expect(findKeyDeep(p, 'answer')).toEqual([]);
      }
      ctx.sink.clear();
      if (phase === 'question') {
        ctx.room.guess(ctx.players[0]!.id, live(ctx).public.index, 99999);
        step(ctx);
      } else step(ctx);
    }
  });

  it('final: cevap yalnızca final-reveal\'de; 1. denemede uzunluk bile gitmez; açılan harf sayısı kurala uygun', () => {
    const ctx = setup({ spec: { finals: [{ answer: 'Galata Kulesi', aliases: ['Galata'] }] }, rounds: [R('classic', 5, ['k1']), R('final', 4)] });
    ctx.room.start();
    playToFinal(ctx);
    ctx.sink.clear();
    const check = () => {
      for (const s of ctx.sink.sent) {
        const p = s.payload as any;
        if (!p || s.event !== 'state' || !p.final) continue;
        const json = JSON.stringify(p);
        if (p.phase === 'final-reveal') {
          expect(p.final.answer).toBe('Galata Kulesi');
          continue;
        }
        expect(findKeyDeep(p, 'answer')).toEqual([]);
        expect(findKeyDeep(p, 'aliases')).toEqual([]);
        expect(json).not.toContain('Kulesi');
        expect(json).not.toContain('Galata');
        const att = p.final.attempt;
        if (p.final.question && att === 0) expect(p.final.hint).toBeUndefined();
        if (p.final.hint) expect(p.final.hint.filter((c: any) => c.box && c.ch).length).toBe(Math.max(0, att - 1));
      }
      ctx.sink.clear();
    };
    const f = () => (ctx.room.hostView() as any).final;
    ctx.room.finalPick(f().picker, 'f0');
    check();
    for (let a = 0; a < 4; a++) {
      ctx.room.finalAnswer(f().attempter, 'yanlış');
      check();
      step(ctx);
      check();
    }
    expect(ctx.room.phase).toBe('final-reveal');
  });
});

// ====================================================================== yükleyici ve doğrulama

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'quizmas-r-'));
  mkdirSync(join(dir, 'questions'));
  mkdirSync(join(dir, 'images', 'x'), { recursive: true });
  writeFileSync(join(dir, 'images', 'x', 'kardan-adam.png'), Buffer.from([1, 2, 3, 4]));
  return dir;
}
const base = (id: string, category: string, extra: object) => ({ id, category, question: `${id} için bir soru metni?`, difficulty: 'easy', ...extra });
// Şıklar soru metniyle kelime paylaşmasın: main'deki cevap sızıntısı kontrolü ("bir" ↔ "Bir") yanlış alarm vermesin
const opts = { options: ['Birinci', 'İkinci', 'Üçüncü', 'Dördüncü'], answerIndex: 0 };

describe('yeni tipler: yükleyici ve validate-questions', () => {
  it('image adresi içerik hash\'i (dosya adı yok); eksik görsel yükleyici hatası', () => {
    const dir = fixture();
    writeFileSync(join(dir, 'categories.json'), JSON.stringify([{ id: 'u', name: 'U', icon: 'star', parent: null }, { id: 'a', name: 'A', icon: 'star', parent: 'u' }]));
    writeFileSync(join(dir, 'questions', 'a.json'), JSON.stringify([base('i1', 'a', { type: 'image', image: 'x/kardan-adam.png', ...opts })]));
    const bank = loadQuestionBank(dir);
    const url = bank.byId.get('i1')!.imageUrl!;
    expect(url).toMatch(/^\/images\/[0-9a-f]{16}\.webp$/);
    expect(url).not.toContain('kardan');
    writeFileSync(join(dir, 'questions', 'a.json'), JSON.stringify([base('i1', 'a', { type: 'image', image: 'x/yok.png', ...opts })]));
    expect(() => loadQuestionBank(dir)).toThrow(/görsel yok/);
    writeFileSync(join(dir, 'questions', 'a.json'), JSON.stringify([base('i1', 'a', { type: 'image', image: '../../etc/passwd.png', ...opts })]));
    expect(() => loadQuestionBank(dir)).toThrow(/görsel yok/);
  });

  it('validate: görsel dosyası, number answer sayı, lyric uzunluk, final havuzu ve aliases', () => {
    const dir = fixture();
    writeFileSync(
      join(dir, 'categories.json'),
      JSON.stringify([
        { id: 'u', name: 'U', icon: 'star', parent: null },
        { id: 'a', name: 'A', icon: 'star', parent: 'u' },
        { id: 'fin', name: 'F', icon: 'crown', parent: null, round: 'final' },
        { id: 'f1', name: 'F1', icon: 'crown', parent: 'fin' },
      ]),
    );
    writeFileSync(
      join(dir, 'questions', 'a.json'),
      JSON.stringify([
        base('ok-img', 'a', { type: 'image', image: 'x/kardan-adam.png', imageFocus: '50% 20%', ...opts }),
        base('no-img', 'a', { type: 'image', image: 'x/yok.png', ...opts }),
        base('bad-focus', 'a', { type: 'image', image: 'x/kardan-adam.png', imageFocus: 'sol üst', ...opts }),
        base('ok-lyr', 'a', { type: 'lyric', lyric: 'Bir satır\nİki satır', ...opts }),
        base('long-lyr', 'a', { type: 'lyric', lyric: 'a\nb\nc', ...opts }),
        base('wide-lyr', 'a', { type: 'lyric', lyric: 'x'.repeat(61), ...opts }),
        base('ok-num', 'a', { type: 'number', answer: 1923, kind: 'year' }),
        base('str-num', 'a', { type: 'number', answer: '1923', kind: 'year' }),
        base('kind-num', 'a', { type: 'number', answer: 5, kind: 'adet' }),
        base('frac-year', 'a', { type: 'number', answer: 1923.5, kind: 'year' }),
        base('opt-num', 'a', { type: 'number', answer: 5, kind: 'quantity', ...opts }),
        base('fin-here', 'a', { type: 'final', answer: 'Ankara' }),
        base('lyric-on-mcq', 'a', { type: 'mcq', lyric: 'söz', ...opts }),
      ]),
    );
    writeFileSync(
      join(dir, 'questions', 'f1.json'),
      JSON.stringify([
        base('ok-fin', 'f1', { type: 'final', answer: 'Coca-Cola', aliases: ['Coca Cola'] }),
        base('dup-alias', 'f1', { type: 'final', answer: 'Pelé', aliases: ['Pele'] }),
        base('mcq-in-final', 'f1', { type: 'mcq', ...opts }),
        base('num-answer-fin', 'f1', { type: 'final', answer: 5 }),
      ]),
    );
    const r = checkQuestionBank(dir, { flagDir: dir });
    const at = (id: string, s: string) => expect(r.errors.some((e) => e.includes(`/${id}:`) && e.includes(s)), `${id}: ${s}\n${r.errors.join('\n')}`).toBe(true);
    const clean = (id: string) => expect(r.errors.filter((e) => e.includes(`/${id}:`)), id).toEqual([]);
    ['ok-img', 'ok-lyr', 'ok-num', 'ok-fin'].forEach(clean);
    at('no-img', 'görsel dosyası yok');
    at('bad-focus', 'imageFocus');
    at('long-lyr', '3 satır');
    at('wide-lyr', '61 karakter');
    at('str-num', 'answer sayı olmalı');
    at('kind-num', 'kind year|quantity');
    at('frac-year', 'yıl tam sayı');
    at('opt-num', 'options/answerIndex olmaz');
    at('fin-here', 'yalnızca final kategorilerinde');
    at('lyric-on-mcq', 'yalnızca type=lyric');
    at('dup-alias', 'aliases tekrarlı');
    at('mcq-in-final', 'final kategorisinde yalnızca type=final');
    at('num-answer-fin', 'final answer metin');
  });

  it('gerçek test bankası TEST_MODE ile yüklenir; final/number/image/lyric soruları doğru havuzda', () => {
    const bank = loadQuestionBank(join(findRoot(), 'data'), { testMode: true });
    expect(defaultRounds(bank, true).map((r) => [r.kind, r.categories])).toEqual([
      ['classic', ['test-sorulari']],
      ['fun', ['test-eglence']],
      ['number', []],
      ['final', []],
    ]);
    const img = [...bank.byId.values()].filter((q) => q.type === 'image');
    expect(img.length).toBeGreaterThanOrEqual(3);
    for (const q of img) expect(q.imageUrl).toMatch(/^\/images\/[0-9a-f]{16}\.webp$/);
  });
});

// ====================================================================== migrate-rounds

describe('scripts/migrate-rounds.ts', () => {
  function migFixture() {
    const dir = mkdtempSync(join(tmpdir(), 'quizmas-m-'));
    mkdirSync(join(dir, 'questions'));
    const defs = [
      { id: 'ozel', name: 'Özel', icon: 'star', parent: null },
      { id: 'emoji-tahmin', name: 'Emojiyle tahmin', icon: 'star', parent: 'ozel' },
      { id: 'nostalji-2000', name: "2000'ler nostaljisi", icon: 'star', parent: 'ozel' },
      { id: 'yilbasi', name: 'Yılbaşı özel', icon: 'gift', parent: 'ozel' },
      { id: 'fun-dizi-sinema', name: 'Dizi & sinema', icon: 'tv', parent: null, round: 'fun' },
      { id: 'dizi-karakteri', name: 'Dizi karakteri bilmece', icon: 'tv', parent: 'fun-dizi-sinema' },
      { id: 'fun-nostalji', name: 'Nostalji', icon: 'clock', parent: null, round: 'fun' },
      { id: 'reklamlar-markalar', name: 'Reklamlar & markalar', icon: 'clock', parent: 'fun-nostalji' },
    ];
    writeFileSync(join(dir, 'categories.json'), JSON.stringify(defs, null, 2) + '\n');
    const qs = (cat: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${cat}-${i}`, category: cat, type: 'mcq', question: `${cat} ${i}?`, options: ['a', 'b', 'c', 'd'], answerIndex: 0, difficulty: 'easy' }));
    writeFileSync(join(dir, 'questions', 'emoji-tahmin.json'), JSON.stringify(qs('emoji-tahmin', 3)));
    writeFileSync(join(dir, 'questions', 'nostalji-2000.json'), JSON.stringify(qs('nostalji-2000', 2)));
    writeFileSync(join(dir, 'questions', 'yilbasi.json'), JSON.stringify(qs('yilbasi', 2)));
    return dir;
  }
  const snapshot = (dir: string) => {
    const files = ['categories.json', 'questions/emoji-tahmin.json', 'questions/nostalji-2000.json', 'questions/emoji-film-dizi.json', 'questions/2000ler-cocuklugu.json', 'questions/yilbasi.json'];
    return Object.fromEntries(files.map((f) => [f, existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null]));
  };

  it('dry-run hiçbir dosyaya dokunmaz ama yapılacakları listeler', () => {
    const dir = migFixture();
    const before = snapshot(dir);
    const r = migrateRounds(dir, { dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(r.moved).toBe(5);
    expect(r.actions.join('\n')).toMatch(/emoji-tahmin\.json → emoji-film-dizi\.json: 3 soru/);
    expect(r.actions.join('\n')).toMatch(/nostalji-2000\.json → 2000ler-cocuklugu\.json: 2 soru/);
    expect(snapshot(dir)).toEqual(before);
  });

  it('uygular; ikinci çalıştırma (ve sonraki dry-run) hiçbir şey değiştirmez; id ve içerik korunur', () => {
    const dir = migFixture();
    const r1 = migrateRounds(dir);
    expect(r1.moved).toBe(5);
    const efd = JSON.parse(readFileSync(join(dir, 'questions', 'emoji-film-dizi.json'), 'utf8'));
    expect(efd.map((q: any) => q.id)).toEqual(['emoji-tahmin-0', 'emoji-tahmin-1', 'emoji-tahmin-2']);
    expect(efd.every((q: any) => q.category === 'emoji-film-dizi')).toBe(true);
    expect(existsSync(join(dir, 'questions', 'emoji-tahmin.json'))).toBe(false);
    const defs = JSON.parse(readFileSync(join(dir, 'categories.json'), 'utf8'));
    expect(defs.filter((d: any) => d.parent === 'ozel').map((d: any) => d.id)).toEqual(['yilbasi']);
    expect(defs.find((d: any) => d.id === 'emoji-film-dizi').parent).toBe('fun-dizi-sinema');
    expect(defs.find((d: any) => d.id === '2000ler-cocuklugu').parent).toBe('fun-nostalji');
    const after = snapshot(dir);
    expect(migrateRounds(dir, { dryRun: true })).toMatchObject({ changed: false, moved: 0 });
    expect(migrateRounds(dir)).toMatchObject({ changed: false, moved: 0 });
    expect(snapshot(dir)).toEqual(after);
  });

  it('gerçek data/ üzerinde dry-run: dosyalara yazmaz', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quizmas-real-'));
    cpSync(join(findRoot(), 'data', 'categories.json'), join(dir, 'categories.json'));
    cpSync(join(findRoot(), 'data', 'questions'), join(dir, 'questions'), { recursive: true });
    const before = snapshot(dir);
    migrateRounds(dir, { dryRun: true });
    expect(snapshot(dir)).toEqual(before);
  });
});
