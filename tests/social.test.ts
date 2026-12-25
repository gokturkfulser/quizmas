// Sosyal turlar: Kim Yazdı? (cevap toplama, oynanış, puan, gizlilik) ve Çoğunluk Kazanır (puan, eşitlik, isim şıkları).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROUND_COUNTS, type RoundSetting } from '../shared/protocol.js';
import { POINTS } from '../shared/points.js';
import type { GameTimings } from '../server/config.js';
import { Room, RoomError } from '../server/game/room.js';
import { defaultRounds } from '../server/game/rounds.js';
import { amongChoiceSets, cleanAnswer, namesOwner, normalizeAnswer, pickWhoseItems, roundStatus, scoreMajority, scoreWhose, whoseChoices, type SocialContent } from '../server/game/social.js';
import { FakeClock, RecordingSink, findKeyDeep, makeRoundsBank, seeded, step } from './helpers.js';

const T: GameTimings = { answerGraceMs: 400 };
const R = (kind: RoundSetting['kind'], count: number, durationSec?: RoundSetting['durationSec']): RoundSetting => ({ kind, count, categories: [], preset: 'balanced', golden: false, ...(durationSec !== undefined ? { durationSec } : {}) });

const CONTENT: SocialContent = {
  personal: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, text: `Kişisel ${i}?` })),
  majority: Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, text: `Çoğunluk ${i}?`, options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`] })),
  among: Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, text: `Aramızda kim ${i}?` })),
};

const ENV = ['ROUND_WHOSE', 'ROUND_MAJORITY', 'TEST_MODE'] as const;
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  process.env.ROUND_WHOSE = 'on';
  process.env.ROUND_MAJORITY = 'on';
  delete process.env.TEST_MODE;
});
afterEach(() => {
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k];
  else process.env[k] = saved[k];
});

function setup(opts: { n?: number; rounds?: RoundSetting[]; seed?: number; names?: string[] } = {}) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const bank = makeRoundsBank();
  bank.social = CONTENT;
  const recorded: unknown[] = [];
  const room = new Room('1234', bank, sink, clock, T, seeded(opts.seed ?? 7), { record: (r: unknown) => recorded.push(r) } as never);
  const names = opts.names ?? Array.from({ length: opts.n ?? 4 }, (_, i) => `Oyuncu${i + 1}`);
  const players = names.map((n) => room.join(n).player);
  if (opts.rounds) room.updateSettings({ mode: 'rounds', rounds: opts.rounds });
  return { clock, sink, room, players, bank, recorded };
}
type Ctx = ReturnType<typeof setup>;
const I = (ctx: Ctx) => ctx.room as any;
const live = (ctx: Ctx) => I(ctx).questions[I(ctx).index];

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

function toQuestion(ctx: Ctx) {
  for (let i = 0; i < 8 && ctx.room.phase !== 'question'; i++) step(ctx);
  expect(ctx.room.phase).toBe('question');
}

/** Herkes kendi adını içermeyen, birbirinden farklı bir cevap yazar. */
function writeAll(ctx: Ctx, perPlayer = 1) {
  ctx.players.forEach((p, i) => {
    for (let s = 0; s < perPlayer; s++) ctx.room.whoseAnswer(p.id, s, `cevap ${'xyzqwv'[s]} numara ${i * 10 + s} gizli`);
  });
}

const ROUND_KIND = ['whose', 'majority', 'number'];
const ownerOf = (ctx: Ctx) => live(ctx).social.ownerId as string;
const optionOf = (ctx: Ctx, id: string) => live(ctx).public.social.choices.findIndex((c: { id: string }) => c.id === id) as number;

describe('env: ROUND_WHOSE / ROUND_MAJORITY', () => {
  it('varsayılan soon; on/off; TEST_MODE soon turları açar, off kapalı kalır', () => {
    expect(roundStatus('whose', {})).toBe('soon');
    expect(roundStatus('whose', { ROUND_WHOSE: 'ON' })).toBe('on');
    expect(roundStatus('majority', { ROUND_MAJORITY: 'off' })).toBe('off');
    expect(roundStatus('majority', { ROUND_MAJORITY: 'saçma' })).toBe('soon');
    expect(roundStatus('whose', { TEST_MODE: 'true' })).toBe('on');
    expect(roundStatus('whose', { TEST_MODE: 'true', ROUND_WHOSE: 'off' })).toBe('off');
  });

  it('soon modunda tur seçilemez; lobi durumu "soon" gösterir', () => {
    process.env.ROUND_WHOSE = 'soon';
    const ctx = setup();
    expectError(() => ctx.room.updateSettings({ mode: 'rounds', rounds: [R('whose', 5)] }), 'round_soon');
    const v = ctx.room.hostView() as any;
    expect(v.social.status).toEqual({ whose: 'soon', majority: 'on' });
    process.env.ROUND_MAJORITY = 'off';
    expectError(() => ctx.room.updateSettings({ mode: 'rounds', rounds: [R('majority', 5)] }), 'round_soon');
  });

  it('içerik yoksa tur eklenemez; varsayılan akışa eklenmez', () => {
    const ctx = setup();
    ctx.bank.social = { personal: [], majority: [], among: [] };
    expectError(() => ctx.room.updateSettings({ mode: 'rounds', rounds: [R('whose', 5)] }), 'round_unavailable');
    expect(defaultRounds(ctx.bank).map((r) => r.kind)).not.toContain('whose');
    expect(defaultRounds(ctx.bank).map((r) => r.kind)).not.toContain('majority');
    expect(ROUND_COUNTS.whose.length).toBeGreaterThan(0);
  });

  it('en az 4 oyuncu: azsa başlamaz, lobide eşik görünür', () => {
    const ctx = setup({ n: 3, rounds: [R('majority', 5)] });
    expect(ctx.sink.lastState('host').social.minPlayers).toBe(4);
    expectError(() => ctx.room.start(), 'not_enough_players');
    ctx.room.join('Dördüncü');
    ctx.room.start();
    expect(ctx.room.phase).toBe('round');
  });
});

describe('Kim Yazdı?: cevap toplama', () => {
  it('herkese aynı 3 soru; 80 karakter sınırı; boş = sil; değiştir bir kez', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    const mine = (i: number) => ctx.sink.lastState(`p:${ctx.players[i]!.id}`).me.whose;
    expect(mine(0).prompts.map((p: { text: string }) => p.text)).toEqual(mine(1).prompts.map((p: { text: string }) => p.text));
    expect(mine(0).prompts).toHaveLength(3);
    const id = ctx.players[0]!.id;
    expectError(() => ctx.room.whoseAnswer(id, 0, 'x'.repeat(81)), 'bad_request');
    expectError(() => ctx.room.whoseAnswer(id, 3, 'a'), 'bad_request');
    ctx.room.whoseAnswer(id, 0, 'x'.repeat(80));
    ctx.room.whoseAnswer(id, 1, '  ');
    expect(mine(0).prompts[0].answer).toHaveLength(80);
    expect(mine(0).prompts[1].answer).toBeNull();
    ctx.room.whoseAnswer(id, 0, '');
    expect(mine(0).prompts[0].answer).toBeNull();
    const before = mine(0).prompts[2].text;
    ctx.room.whoseAnswer(id, 2, 'bir şey');
    const text = ctx.room.whoseSwap(id, 2);
    expect(text).not.toBe(before);
    expect(mine(0).prompts[2]).toMatchObject({ text, answer: null, swapped: true });
    expectError(() => ctx.room.whoseSwap(id, 2), 'bad_request');
    // diğer oyuncunun soruları değişmedi
    expect(mine(1).prompts[2].text).toBe(before);
  });

  it('host yalnızca "kaç kişi yazdı" görür, cevaplar hiçbir zaman host\'a ya da başka oyuncuya gitmez', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    ctx.room.whoseAnswer(ctx.players[0]!.id, 0, 'GIZLI-CEVAP-1');
    ctx.room.whoseAnswer(ctx.players[1]!.id, 1, 'GIZLI-CEVAP-2');
    expect(ctx.sink.lastState('host').social.whose).toEqual({ written: 2, of: 4 });
    const leaked = ctx.sink.sent.filter((m) => m.to !== `p:${ctx.players[0]!.id}` && JSON.stringify(m.payload ?? '').includes('GIZLI-CEVAP-1'));
    expect(leaked).toEqual([]);
  });

  it('oyun başladıktan sonra tur gelene kadar cevap eklenir/değişir, sonra kilitlenir', () => {
    const ctx = setup({ rounds: [R('majority', 5), R('whose', 5)] });
    ctx.room.start();
    toQuestion(ctx);
    writeAll(ctx);
    ctx.room.whoseAnswer(ctx.players[0]!.id, 0, 'sonradan değişti tamamen');
    expect(ctx.sink.lastState(`p:${ctx.players[0]!.id}`).me.whose.open).toBe(true);
    for (let i = 0; i < 40 && ctx.room.hostView().phase !== 'round'; i++) step(ctx);
    for (let i = 0; i < 40 && !(ctx.room.hostView().phase === 'round' && (ctx.room.hostView() as any).round.kind === 'whose'); i++) step(ctx);
    expect((ctx.room.hostView() as any).round.kind).toBe('whose');
    expectError(() => ctx.room.whoseAnswer(ctx.players[0]!.id, 0, 'geç kaldım'), 'wrong_phase');
    expect(ctx.room.playerView(ctx.players[0]!.id).me.whose).toBeUndefined();
    toQuestion(ctx);
    const texts = I(ctx).questions.filter((q: any) => q.social?.kind === 'whose').map((q: any) => q.social.text);
    expect(texts).toContain('sonradan değişti tamamen');
  });
});

describe('Kim Yazdı?: oynanış ve puan', () => {
  it('sahibinin kimliği reveal\'den önce hiçbir istemciye gitmez (sahibi hariç)', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    const owner = ownerOf(ctx);
    const msgs = ctx.sink.sent.filter((m) => m.event === 'state' && ['countdown', 'question', 'round'].includes((m.payload as any)?.phase));
    expect(msgs.length).toBeGreaterThan(0);
    const questions = new Set<string>();
    for (const m of msgs) {
      const p = m.payload as any;
      expect(findKeyDeep(p, 'ownerId')).toEqual([]);
      expect(findKeyDeep(p, 'answerIndex')).toEqual([]);
      if (m.to !== `p:${owner}`) expect(p.me?.mine).toBeUndefined();
      if (p.phase === 'question') questions.add(JSON.stringify(p.question));
    }
    // Soru herkese birebir aynı gider: sahibini ayırt eden alan yok
    expect(questions.size).toBe(1);
    expect(ctx.sink.lastState(`p:${owner}`).me.mine).toBe(true);
  });

  it('doğru tahmin 300; sahibinin seçimi sayılmaz; seri değişmez', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    const owner = ownerOf(ctx);
    const right = optionOf(ctx, owner);
    const others = ctx.players.filter((p) => p.id !== owner);
    const streaks = ctx.players.map((p) => I(ctx).players.get(p.id).streak);
    // sahibi kendi adını seçemez; başkasını seçer, seçimi sayılmaz
    ctx.room.answer(owner, live(ctx).public.index, optionOf(ctx, others[1]!.id));
    ctx.room.answer(others[0]!.id, live(ctx).public.index, right);
    ctx.room.answer(others[1]!.id, live(ctx).public.index, optionOf(ctx, others[0]!.id));
    ctx.room.answer(others[2]!.id, live(ctx).public.index, right);
    expect(ctx.room.phase).toBe('reveal');
    const score = (id: string) => I(ctx).players.get(id).score;
    expect(score(others[0]!.id)).toBe(POINTS.whose.correct);
    expect(score(others[2]!.id)).toBe(300);
    expect(score(others[1]!.id)).toBe(0);
    expect(score(owner)).toBe(0);
    expect(ctx.players.map((p) => I(ctx).players.get(p.id).streak)).toEqual(streaks);
    const rv = ctx.sink.lastState('host');
    expect(rv.social.ownerId).toBe(owner);
    expect(rv.social.picks.map((p: { id: string }) => p.id).sort()).toEqual(others.map((p) => p.id).sort());
    expect(rv.counts.reduce((a: number, b: number) => a + b, 0)).toBe(3);
    expect(rv.answerIndex).toBe(right);
  });

  it('kimse bilemezse sahibi 300 gizem bonusu alır', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    const owner = ownerOf(ctx);
    const right = optionOf(ctx, owner);
    // herkes yanlış (ve kendi adı olmayan) birini seçer
    const n = live(ctx).public.options.length;
    for (const p of ctx.players) {
      let c = (right + 1) % n;
      while (c === optionOf(ctx, p.id) || c === right) c = (c + 1) % n;
      ctx.room.answer(p.id, live(ctx).public.index, c);
    }
    expect(I(ctx).players.get(owner).score).toBe(POINTS.whose.mystery);
    expect(ctx.sink.lastState('host').social.mystery).toBe(true);
    expect(ctx.sink.lastState(`p:${owner}`).me.last.social).toMatchObject({ mine: true, mystery: true });
  });

  it('"Bu cevabı geç": kimse puan almaz, sahibi açıklanmaz; kumanda yalnızca atanmış oyuncuda', () => {
    const ctx = setup({ rounds: [R('whose', 5)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    const owner = ownerOf(ctx);
    ctx.room.answer(ctx.players.find((p) => p.id !== owner)!.id, live(ctx).public.index, optionOf(ctx, owner));
    const stepId = ctx.room.hostView().stepId;
    expectError(() => ctx.room.skipItem(stepId, ctx.players[0]!.id), 'unauthorized');
    ctx.room.assignRemote(ctx.players[0]!.id);
    ctx.room.skipItem(ctx.room.hostView().stepId, ctx.players[0]!.id);
    const rv = ctx.sink.lastState('host');
    expect(rv.phase).toBe('reveal');
    expect(rv.social).toMatchObject({ skipped: true, ownerId: null, ownerNickname: null });
    expect(rv.answerIndex).toBe(-1);
    expect(JSON.stringify(rv)).not.toContain(owner);
    for (const p of ctx.players) expect(I(ctx).players.get(p.id).score).toBe(0);
    step(ctx);
    expect(ctx.sink.lastState('host').recap.answer).toBe('Geçildi');
  });

  it('adaylar odadaki herkes (yazmayan ve bağlantısı kopan dahil), Türkçe alfabetik; kendi adı seçilemez', () => {
    for (const n of [4, 6, 15, 20]) {
      const names = Array.from({ length: n }, (_, k) => ['Ümit', 'Çağla', 'İrem', 'Ozan', 'Şule', 'Ilgaz', 'Öykü', 'Ceren', 'Zeki', 'Gökhan', 'Uğur', 'Sena', 'Ahmet', 'Ğ test', 'Deniz', 'Ece', 'Hakan', 'Kaan', 'Leyla', 'Nur'][k]!);
      const ctx = setup({ names, rounds: [R('whose', 5)] });
      // yalnız ilk 3 kişi yazar; biri kopar
      ctx.players.slice(0, 3).forEach((p, i) => ctx.room.whoseAnswer(p.id, 0, `cevap numara ${i} gizli`));
      ctx.room.start();
      ctx.room.setConnected(ctx.players[n - 1]!.id, false);
      toQuestion(ctx);
      const choices = live(ctx).public.social.choices as { id: string; nickname: string }[];
      expect(choices).toHaveLength(n);
      expect(choices.map((c) => c.nickname)).toEqual([...names].sort((a, b) => a.localeCompare(b, 'tr', { sensitivity: 'base' }) || a.localeCompare(b, 'tr')));
      expect(live(ctx).public.options).toEqual(choices.map((c) => c.nickname));
      const voter = ctx.players.find((p) => p.id !== ownerOf(ctx))!;
      expectError(() => ctx.room.answer(voter.id, live(ctx).public.index, optionOf(ctx, voter.id)), 'bad_request');
    }
  });

  it('herkesten önce 1 cevap; kimse 1\'den fazla kez çok çıkmaz; arka arkaya aynı kişi yok', () => {
    const entries = Array.from({ length: 15 }, (_, i) => ({ ownerId: `o${i}`, nickname: `Kişi${i}`, answers: [0, 1, 2].map((s) => ({ prompt: `s${s}`, text: `benzersiz ${i}-${s}` })) }));
    for (let seed = 1; seed < 30; seed++) {
      const items = pickWhoseItems(entries, 20, seeded(seed));
      expect(items).toHaveLength(20);
      const counts = new Map<string, number>();
      items.forEach((it) => counts.set(it.ownerId, (counts.get(it.ownerId) ?? 0) + 1));
      expect(counts.size).toBe(15);
      expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
      items.slice(1).forEach((it, k) => expect(it.ownerId).not.toBe(items[k]!.ownerId));
    }
  });

  it('boş, normalize edilince aynı ve yazanın adını içeren cevaplar kullanılmaz', () => {
    const entries = [
      { ownerId: 'a', nickname: 'Elif', answers: [{ prompt: 'p', text: 'Pizza!' }, { prompt: 'q', text: "Elif'in kedisi" }, { prompt: 'r', text: '   ' }] },
      { ownerId: 'b', nickname: 'Can', answers: [{ prompt: 'p', text: 'pizza' }, { prompt: 'q', text: 'Kanepe' }] },
      { ownerId: 'c', nickname: 'Ali', answers: [{ prompt: 'p', text: 'Alışveriş' }, { prompt: 'q', text: 'ali usta' }] },
    ];
    const items = pickWhoseItems(entries, 10, seeded(3));
    const texts = items.map((i) => i.text).sort();
    expect(texts).toEqual(['Alışveriş', 'Kanepe']);
    expect(normalizeAnswer('  PİZZA!! ')).toBe(normalizeAnswer('pizza'));
    expect(namesOwner('Elifin telefonu', 'Elif')).toBe(true);
    expect(namesOwner('kalite', 'Ali')).toBe(false);
    expect(cleanAnswer('a\u0001b')).toBeUndefined();
  });

  it('Kim Yazdı? istenenden az cevap çıkarsa sonraki turlar atlanmaz, tur etiketleri doğru kalır', () => {
    const ctx = setup({ rounds: [R('whose', 8), R('majority', 5), R('number', 3)] });
    // yalnız 2 cevap → 8 yuvadan 6'sı düşer
    ctx.room.whoseAnswer(ctx.players[0]!.id, 0, 'birinci gizli cevap metni');
    ctx.room.whoseAnswer(ctx.players[1]!.id, 0, 'ikinci gizli cevap metni');
    ctx.room.start();
    const kinds: string[] = [];
    const played: string[] = [];
    for (let i = 0; i < 300 && ctx.room.phase !== 'podium'; i++) {
      const v = ctx.room.hostView() as any;
      if (v.phase === 'round') kinds.push(v.round.kind);
      if (v.phase === 'question') {
        played.push(`${ROUND_KIND[v.question.round?.no - 1] ?? '?'}:${v.question.type}`);
        if (v.question.type === 'number') for (const p of ctx.players) ctx.room.guess(p.id, v.question.index, 10);
      }
      step(ctx);
    }
    expect(kinds).toEqual(['whose', 'majority', 'number']);
    expect(played.filter((x) => x.endsWith(':whose'))).toHaveLength(2);
    expect(played.filter((x) => x.endsWith(':majority'))).toHaveLength(5);
    expect(played.filter((x) => x.endsWith(':number'))).toHaveLength(3);
    // her soru kendi turunun etiketiyle
    for (const x of played) expect(x.split(':')[0]).toBe(x.split(':')[1]);
  });

  it('kimse yazmadıysa tur atlanır', () => {
    const ctx = setup({ rounds: [R('whose', 5), R('majority', 5)] });
    ctx.room.start();
    expect((ctx.room.hostView() as any).round.kind).toBe('majority');
  });

  it('tur sırasında çıkan oyuncunun cevabı atlanır, kopan oyuncu oyunu kilitlemez', () => {
    const ctx = setup({ n: 5, rounds: [R('whose', 5)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    const items = I(ctx).questions.filter((q: any) => q.social?.kind === 'whose');
    expect(items).toHaveLength(5);
    const firstOwner = ownerOf(ctx);
    const leaver = items[2].social.ownerId as string;
    const sleeper = ctx.players.find((p) => p.id !== leaver && p.id !== firstOwner)!;
    ctx.room.leave(leaver);
    ctx.room.setConnected(sleeper.id, false);
    for (const p of ctx.players) if (p.id !== leaver && p.id !== sleeper.id) ctx.room.answer(p.id, live(ctx).public.index, 0);
    expect(ctx.room.phase).toBe('reveal');
    const asked: string[] = [];
    for (let i = 0; i < 40 && ctx.room.phase !== 'podium'; i++) {
      if (ctx.room.phase === 'question') asked.push(ownerOf(ctx));
      step(ctx);
    }
    expect(ctx.room.phase).toBe('podium');
    expect(asked).not.toContain(leaver);
    expect(asked).toHaveLength(3);
  });

  it('cevaplar yalnız bellekte: istatistik/geçmiş yazılmaz, oda kapanınca ve yeni oyunda silinir', () => {
    const shown: string[] = [];
    const ctx = setup({ rounds: [R('whose', 5)] });
    (ctx.sink as any).shown = (id: string) => shown.push(id);
    writeAll(ctx);
    ctx.room.start();
    for (let i = 0; i < 60 && ctx.room.phase !== 'podium'; i++) step(ctx);
    expect(ctx.room.phase).toBe('podium');
    expect(ctx.recorded).toEqual([]);
    expect(shown).toEqual([]);
    ctx.room.again();
    expect([...I(ctx).whose.values()].every((e: any) => e.answers.every((a: unknown) => a === null))).toBe(true);
    writeAll(ctx);
    expect(I(ctx).whose.size).toBe(4);
    ctx.room.dispose();
    expect(I(ctx).whose.size).toBe(0);
    expect(I(ctx).whosePrompts).toEqual([]);
  });

  it('süre seçenekleri: ∞ (0) turda süresiz', () => {
    const ctx = setup({ rounds: [R('whose', 5, 0)] });
    writeAll(ctx);
    ctx.room.start();
    toQuestion(ctx);
    expect(live(ctx).public.durationMs).toBe(0);
    expect(live(ctx).public.golden).toBe(false);
  });
});

describe('Çoğunluk Kazanır', () => {
  it('puan: tek zirve 300, zirvede eşitlik 150, herkes farklıysa 0', () => {
    expect(scoreMajority(new Map([['a', 0], ['b', 0], ['c', 1], ['d', 2]]))).toEqual({ winners: [0], points: 300 });
    expect(scoreMajority(new Map([['a', 0], ['b', 0], ['c', 1], ['d', 1]]))).toEqual({ winners: [0, 1], points: 150 });
    expect(scoreMajority(new Map([['a', 0], ['b', 1], ['c', 2], ['d', 3]]))).toEqual({ winners: [], points: 0 });
    expect(scoreMajority(new Map())).toEqual({ winners: [], points: 0 });
    expect(scoreWhose(new Map([['o', 1]]), 'o', 1)).toEqual({ correct: [], mystery: false });
  });

  it('oyunda: kazanan grup puan alır, isimler şıkların altında, seri değişmez', () => {
    const ctx = setup({ rounds: [R('majority', 5)] });
    ctx.room.start();
    toQuestion(ctx);
    const i = live(ctx).public.index;
    const [a, b, c, d] = ctx.players;
    ctx.room.answer(a!.id, i, 1);
    ctx.room.answer(b!.id, i, 1);
    ctx.room.answer(c!.id, i, 2);
    ctx.room.answer(d!.id, i, 2);
    const rv = ctx.sink.lastState('host');
    expect(rv.social.winners).toEqual([1, 2]);
    expect(rv.social.groups[1].map((p: { id: string }) => p.id).sort()).toEqual([a!.id, b!.id].sort());
    expect(rv.answerIndex).toBe(-1);
    for (const p of ctx.players) expect(I(ctx).players.get(p.id).score).toBe(150);
    expect(ctx.sink.lastState(`p:${a!.id}`).me.last.social).toMatchObject({ kind: 'majority', tie: true });
  });

  it('genel ve "Aramızda kim?" karışık; kişi sorusunda adaylar herkes, alfabetik; kendini seçebilir', () => {
    const ctx = setup({ n: 15, rounds: [R('majority', 15)] });
    ctx.room.start();
    toQuestion(ctx);
    const qs = I(ctx).questions.filter((q: any) => q.social?.kind === 'majority');
    expect(qs).toHaveLength(15);
    const among = qs.filter((q: any) => q.social.among);
    expect(among.length).toBeGreaterThan(0);
    expect(among.length).toBeLessThan(15);
    for (const q of among) expect(q.public.options).toHaveLength(15);
    const names = ctx.players.map((p) => p.nickname);
    for (const q of among) expect(q.public.options).toEqual([...names].sort((a, b) => a.localeCompare(b, 'tr', { sensitivity: 'base' }) || a.localeCompare(b, 'tr')));
    // genel çoğunluk soruları değişmedi (4 şık)
    for (const q of qs.filter((q: any) => !q.social.among)) expect(q.public.options.length).toBeLessThanOrEqual(4);
    const sets = amongChoiceSets(Array.from({ length: 15 }, (_, k) => ({ id: `p${k}`, nickname: `Oyuncu ${k}` })), 3, seeded(5));
    expect(sets.every((x) => x.length === 15)).toBe(true);
    expect(whoseChoices(Array.from({ length: 4 }, (_, k) => ({ id: `p${k}`, nickname: `N${k}` })), 'p1', seeded(1))).toHaveLength(4);
  });

  it('çıkmış soru takibi: aynı odada yeni oyunda aynı çoğunluk soruları tekrar gelmez', () => {
    const ctx = setup({ rounds: [R('majority', 8)] });
    ctx.room.start();
    for (let i = 0; i < 80 && ctx.room.phase !== 'podium'; i++) step(ctx);
    const first = new Set(I(ctx).questions.map((q: any) => q.id));
    ctx.room.again();
    ctx.room.start();
    toQuestion(ctx);
    const second = I(ctx).questions.map((q: any) => q.id);
    expect(second.filter((id: string) => first.has(id))).toEqual([]);
  });

  it('TEST_MODE\'da gerçek içerik yoksa test içeriği kullanılır', () => {
    process.env.TEST_MODE = 'true';
    delete process.env.ROUND_MAJORITY;
    const ctx = setup();
    ctx.bank.social = { personal: [], majority: [], among: [] };
    ctx.room.updateSettings({ mode: 'rounds', rounds: [R('majority', 5)] });
    ctx.room.start();
    toQuestion(ctx);
    expect(live(ctx).public.text).toMatch(/^Test /);
  });
});

describe('sosyal tur sonucu', () => {
  for (const kind of ['whose', 'majority'] as const) {
    it(`${kind}: sonuç kendiliğinden geçmez, host ya da kumanda "Devam" ile geçer`, () => {
      const ctx = setup({ rounds: [R(kind, 5)] });
      if (kind === 'whose') writeAll(ctx);
      ctx.room.start();
      toQuestion(ctx);
      ctx.room.closeAnswers(ctx.room.hostView().stepId);
      expect(ctx.room.phase).toBe('reveal');
      ctx.clock.advance(10 * 60_000);
      expect(ctx.room.phase).toBe('reveal');
      const remote = ctx.players[0]!.id;
      ctx.room.assignRemote(remote);
      // kumandadaki "Devam" için oyuncu görünümünde de sosyal sonuç işareti var
      expect((ctx.room.playerView(remote) as any).social ?? (ctx.room.playerView(remote) as any).question?.social).toBeTruthy();
      ctx.room.advance(ctx.room.hostView().stepId, remote);
      expect(ctx.room.phase).not.toBe('reveal');
    });
  }
});
