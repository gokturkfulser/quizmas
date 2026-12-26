// Final tahtası: 20 kategoriden her finalde 10'u (sunucuda bir kez, sıra sabit), son oyunda seçilenler gelmez,
// host'un görmediği sorusu kalmayan kategori son tercihtir, host'un kapattıkları gelmez, en az 4 açık kalır.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RoundSetting } from '../shared/protocol.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { Room, RoomError } from '../server/game/room.js';
import { FINAL_MIN_OPEN, finalCandidates, pickFinalBoard } from '../server/game/rounds.js';
import { finalPoints } from '../server/game/final.js';
import { FakeClock, RecordingSink, makeRoundsBank, seeded, step } from './helpers.js';

const R = (kind: RoundSetting['kind'], count: number, categories: string[] = []): RoundSetting => ({ kind, count, categories, preset: 'balanced', golden: false });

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

/** 20 final kategorili oda; host hafızası (son final) dışarıdan verilir. */
function setup(seed = 3, memory: { ids: string[] } = { ids: [] }, seen = new Map<string, string>(), diffs?: ('easy' | 'medium' | 'hard')[]) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const bank = makeRoundsBank({ finalCats: 20, ...(diffs ? { finals: diffs.map(() => ({ answer: 'Galata Kulesi' })) } : {}) });
  // her final kategorisinde k. sorunun zorluğu diffs[k]
  if (diffs) for (const [id, list] of bank.byCategory) if (id.startsWith('f')) list.forEach((q, k) => ((q as { difficulty: string }).difficulty = diffs[k]!));
  const room = new Room('1234', bank, sink, clock, { answerGraceMs: 400 }, seeded(seed), undefined, 'host-1', () => seen, {
    get: () => memory.ids,
    set: (ids: string[]) => (memory.ids = ids),
  });
  const players = Array.from({ length: 3 }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  room.updateSettings({ mode: 'rounds', rounds: [R('classic', 5, ['k1']), R('final', 4)] });
  return { clock, sink, room, players, bank, memory };
}
type Ctx = ReturnType<typeof setup>;
const I = (ctx: Ctx) => ctx.room as any;
const fv = (ctx: Ctx, to = 'host') => ctx.sink.lastState(to).final;

function toBoard(ctx: Ctx, scores = [5000, 3000, 1000]) {
  ctx.room.start();
  for (let g = 0; g < 200 && ctx.room.phase !== 'final-board'; g++) {
    if (ctx.room.phase === 'question') {
      const q = I(ctx).questions[I(ctx).index];
      ctx.players.forEach((p, i) => (q.number ? ctx.room.guess(p.id, q.public.index, i + 1) : ctx.room.answer(p.id, q.public.index, q.answerIndex)));
      if (ctx.room.phase === 'question') step(ctx);
    } else {
      if (ctx.room.phase === 'leaderboard' && ctx.sink.lastState('host').roundEnd) ctx.players.forEach((p, i) => (I(ctx).players.get(p.id).score = scores[i]!));
      step(ctx);
    }
  }
  expect(ctx.room.phase).toBe('final-board');
  return (fv(ctx).board as { id: string; taken: boolean }[]).map((c) => c.id);
}

function playFinal(ctx: Ctx): string[] {
  const picked: string[] = [];
  for (let t = 0; t < 4; t++) {
    const id = (fv(ctx).board as { id: string; taken: boolean }[]).find((c) => !c.taken)!.id;
    ctx.room.finalPick(fv(ctx).picker, id);
    picked.push(id);
    // aynı kategori aynı finalde ikinci kez seçilemez
    ctx.room.finalAnswer(fv(ctx).attempter, I(ctx).final.q.answer);
    step(ctx);
    step(ctx);
  }
  for (let g = 0; g < 10 && ctx.room.phase !== 'podium'; g++) step(ctx);
  return picked;
}

describe('final tahtası: 20 kategoriden 10', () => {
  it('her finalde açık kategorilerden 10 farklı kategori; tohumlar farklı tahta ve sıra üretir', () => {
    const boards = new Set<string>();
    for (let s = 1; s <= 12; s++) {
      const ctx = setup(s);
      const ids = toBoard(ctx);
      expect(ids).toHaveLength(10);
      expect(new Set(ids).size).toBe(10);
      for (const id of ids) expect(ctx.bank.categories.find((c) => c.id === id)?.round).toBe('final');
      boards.add(ids.join(','));
    }
    expect(boards.size).toBeGreaterThan(8);
  });

  it('TV, telefon ve kumanda aynı 10\'u aynı sırayla görür; yenileme (yeniden bağlanma) değiştirmez', () => {
    const ctx = setup(7);
    const ids = toBoard(ctx);
    const boardOf = (st: any) => (st.final.board as { id: string }[]).map((c) => c.id);
    const ofView = (to: string) => boardOf(ctx.sink.lastState(to));
    // telefonlar (yayın) ve host/kumanda aynı tahtayı alır
    for (const p of ctx.players) expect(ofView(`p:${p.id}`)).toEqual(ids);
    // telefon yenilenir: aynı oyuncu jetonla döner, kendisine dönen durumda tahta aynı
    for (const p of ctx.players) expect(boardOf(ctx.room.resume(p.token).view)).toEqual(ids);
    // host ekranı yeniden durum ister: tahta aynı
    ctx.sink.clear?.();
    I(ctx).broadcast?.();
    expect(ofView('host')).toEqual(ids);
    // bir kategori seçildikten sonra da sıra ve küme aynı kalır
    ctx.room.finalPick(fv(ctx).picker, ids[3]!);
    ctx.room.finalAnswer(fv(ctx).attempter, I(ctx).final.q.answer);
    step(ctx);
    step(ctx);
    expect(ofView('host')).toEqual(ids);
    expect(fv(ctx).board.find((c: { id: string }) => c.id === ids[3]).taken).toBe(true);
    // seçilen kategori aynı finalde tekrar seçilemez
    expectError(() => ctx.room.finalPick(fv(ctx).picker, ids[3]!), 'bad_request');
  });

  it('aynı host\'un son oyununda finalistlerin seçtiği kategoriler sonraki oyunun tahtasına girmez', () => {
    const memory = { ids: [] as string[] };
    for (let game = 0; game < 4; game++) {
      const ctx = setup(20 + game, memory);
      const before = [...memory.ids];
      const ids = toBoard(ctx);
      for (const id of before) expect(ids).not.toContain(id);
      const picked = playFinal(ctx);
      expect(ctx.room.phase).toBe('podium');
      expect([...memory.ids].sort()).toEqual([...picked].sort());
    }
  });

  it('aynı odada "tekrar oyna": hafıza yoksa da son finalde seçilenler gelmez', () => {
    const ctx = setup(5);
    // host hafızası olmayan oda
    I(ctx).finalMemory = undefined;
    toBoard(ctx);
    const picked = playFinal(ctx);
    ctx.room.again();
    const ids = toBoard(ctx);
    for (const id of picked) expect(ids).not.toContain(id);
  });

  it('host\'un görmediği sorusu kalmayan kategori, başka kategori varken seçilmez', () => {
    const bank = makeRoundsBank({ finalCats: 20 });
    const finals = finalCandidates(bank, false);
    // 9 kategorinin bütün soruları görülmüş: kalan 11'den 10'u gelir
    const seen = new Map<string, string>();
    for (const c of finals.slice(0, 9)) for (const q of bank.byCategory.get(c.id) ?? []) seen.set(q.id, '2026-12-01');
    for (let s = 1; s <= 30; s++) {
      const board = pickFinalBoard(bank, false, { seen, rng: seeded(s) }).map((c) => c.id);
      expect(board).toHaveLength(10);
      for (const c of finals.slice(0, 9)) expect(board).not.toContain(c.id);
    }
    // 15 kategori görülmüş: 5 taze + 5 görülmüş (10 dolsun)
    for (const c of finals.slice(0, 15)) for (const q of bank.byCategory.get(c.id) ?? []) seen.set(q.id, '2026-12-01');
    const board = pickFinalBoard(bank, false, { seen, rng: seeded(9) }).map((c) => c.id);
    expect(board).toHaveLength(10);
    for (const c of finals.slice(15)) expect(board).toContain(c.id);
  });

  it('host\'un kapattığı kategoriler gelmez; 10\'dan az açıksa hepsi gelir; en az 4 açık kalır', () => {
    const ctx = setup(11);
    const all = finalCandidates(ctx.bank, false).map((c) => c.id);
    expect(all).toHaveLength(20);
    // 7 kategori kapalı → 13 açık, tahtada 10, kapalılar yok
    ctx.room.updateSettings({ finalOff: all.slice(0, 7) });
    expect(ctx.room.settings.finalOff).toEqual(all.slice(0, 7));
    let ids = toBoard(ctx);
    for (const id of all.slice(0, 7)) expect(ids).not.toContain(id);
    // 14 kapalı → 6 açık: tahtada 6'sı da
    const ctx2 = setup(12);
    ctx2.room.updateSettings({ finalOff: all.slice(0, 14) });
    ids = toBoard(ctx2);
    expect([...ids].sort()).toEqual(all.slice(14).sort());
    // 16 kapalı → 4 açık: izinli; 17 kapalı → 3 açık: reddedilir, ayar değişmez
    const ctx3 = setup(13);
    ctx3.room.updateSettings({ finalOff: all.slice(0, 20 - FINAL_MIN_OPEN) });
    expectError(() => ctx3.room.updateSettings({ finalOff: all.slice(0, 21 - FINAL_MIN_OPEN) }), 'final_min');
    expect(ctx3.room.settings.finalOff).toHaveLength(20 - FINAL_MIN_OPEN);
    expect(toBoard(ctx3)).toHaveLength(FINAL_MIN_OPEN);
    // bilinmeyen id'ler yok sayılır, yanlış tip reddedilir
    const ctx4 = setup(14);
    ctx4.room.updateSettings({ finalOff: ['yok-boyle', all[0]!] });
    expect(ctx4.room.settings.finalOff).toEqual([all[0]]);
    expectError(() => ctx4.room.updateSettings({ finalOff: 'x' as never }), 'bad_request');
  });

  it('gerçek banka: 20 final kategorisi, oynanabilir olanlardan her tahtada 10', () => {
    const bank = loadQuestionBank(join(findRoot(), 'data'));
    const cands = finalCandidates(bank, false);
    expect(cands.length).toBeGreaterThanOrEqual(10);
    for (let s = 1; s <= 50; s++) {
      const board = pickFinalBoard(bank, false, { rng: seeded(s) });
      expect(board).toHaveLength(10);
      expect(new Set(board.map((c) => c.id)).size).toBe(10);
    }
  });
});

describe('final soru zorluğu', () => {
  /** Finali oynar; her turda seçilen sorunun zorluğunu ve kazanılan puanı döndürür. */
  function playDiffs(ctx: Ctx) {
    const out: { difficulty: string; gained: number }[] = [];
    for (let t = 0; t < 4; t++) {
      const id = (fv(ctx).board as { id: string; taken: boolean }[]).find((c) => !c.taken)!.id;
      const picker = fv(ctx).picker;
      ctx.room.finalPick(picker, id);
      const who = fv(ctx).attempter;
      const before = I(ctx).players.get(who).score;
      out.push({ difficulty: I(ctx).final.q.difficulty, gained: 0 });
      ctx.room.finalAnswer(who, I(ctx).final.q.answer);
      step(ctx);
      out[t]!.gained = I(ctx).players.get(who).score - before;
      step(ctx);
    }
    return out;
  }

  it('1. ve 2. soru orta ya da zor, 3. ve 4. soru zor; puanlar aynı (ilk denemede tam puan)', () => {
    for (let s = 1; s <= 25; s++) {
      const ctx = setup(100 + s, { ids: [] }, new Map(), ['easy', 'medium', 'medium', 'hard', 'hard', 'easy']);
      toBoard(ctx);
      const d = playDiffs(ctx);
      expect(['medium', 'hard']).toContain(d[0]!.difficulty);
      expect(['medium', 'hard']).toContain(d[1]!.difficulty);
      expect(d[2]!.difficulty).toBe('hard');
      expect(d[3]!.difficulty).toBe('hard');
      for (const x of d) expect(x.gained).toBe(finalPoints(0));
    }
  });

  it('görülmemiş zor soru kalmadıysa 3. ve 4. soruda orta gelir; görülmüş zor soru tekrar gelmez', () => {
    const diffs = ['medium', 'hard', 'easy'] as const;
    const seen = new Map<string, string>();
    for (let c = 0; c < 20; c++) seen.set(`f${c}-1`, '2026-12-20'); // her kategorinin zor sorusu görülmüş
    for (let s = 1; s <= 15; s++) {
      const ctx = setup(200 + s, { ids: [] }, seen, [...diffs]);
      toBoard(ctx);
      const d = playDiffs(ctx);
      expect(d[2]!.difficulty).toBe('medium');
      expect(d[3]!.difficulty).toBe('medium');
    }
  });

  it('finalist eşitliği hâlâ sayı sorusuyla çözülür; finalde eşitlik BERABERE ile biter (değişmedi)', () => {
    // 2. ve 3. eşit: final öncesi sayı eleme sorusu gelir
    const ctx = setup(7, { ids: [] }, new Map(), ['medium', 'hard', 'hard', 'hard']);
    ctx.room.start();
    let tiebreak: any = null;
    for (let g = 0; g < 200 && ctx.room.phase !== 'final-board'; g++) {
      const q = I(ctx).questions[I(ctx).index];
      if (ctx.room.phase === 'question') {
        if (q.public.tiebreak) tiebreak = q;
        ctx.players.forEach((p, i) => { try { q.number ? ctx.room.guess(p.id, q.public.index, i + 1) : ctx.room.answer(p.id, q.public.index, q.answerIndex); } catch {} });
        if (ctx.room.phase === 'question') step(ctx);
      } else {
        if (ctx.room.phase === 'leaderboard' && ctx.sink.lastState('host').roundEnd && !tiebreak) ctx.players.forEach((p, i) => (I(ctx).players.get(p.id).score = [5000, 3000, 3000][i]!));
        step(ctx);
      }
    }
    expect(tiebreak?.number).toBeTruthy();
    expect(tiebreak.public.tiebreak).toHaveLength(2);
    // finalde eşit bitirenler: BERABERE ekranı
    const ctx2 = setup(8, { ids: [] }, new Map(), ['medium', 'hard', 'hard', 'hard']);
    toBoard(ctx2, [3000, 3000, 1000]);
    for (let t = 0; t < 4; t++) {
      ctx2.room.finalPick(fv(ctx2).picker, (fv(ctx2).board as { id: string; taken: boolean }[]).find((c) => !c.taken)!.id);
      ctx2.room.finalAnswer(fv(ctx2).attempter, I(ctx2).final.q.answer);
      step(ctx2);
      step(ctx2);
    }
    expect(ctx2.room.phase).toBe('final-tie');
  });

});
