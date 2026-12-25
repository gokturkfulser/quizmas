import { describe, expect, it } from 'vitest';
import { ANNOUNCER, NOT_FOR_LEADER, QUIPS, QuipDeck, fillName, headlineText, phoneStandingKind } from '../shared/quips.js';
import { PRIORITY, chooseEvent, findEvents, headlineFor, numberComment, type PlayerSnap, type QuestionSnap } from '../server/game/announcer.js';
import { deskClass, deskState, REVEAL_TIMING } from '../client/lib/reveal.js';
import { seeded } from './helpers.js';

// ------------------------------------------------------------------ yardımcılar

/** Varsayılan: sakin bir soru (kimse yer değiştirmedi, seri yok). */
function P(id: string, o: Partial<PlayerSnap> = {}): PlayerSnap {
  return { id, nickname: id, score: 1000, prevScore: 1000, rank: 1, prevRank: 1, rank3Ago: null, last3Correct: false, streak: 0, correctNow: false, brokenStreak: 0, ...o };
}
/** Sıralı ve sakin bir oda: puanlar 400 arayla, sıralar sabit, yarısı bildi. */
function calm(n: number): PlayerSnap[] {
  return Array.from({ length: n }, (_, i) => P(`P${i + 1}`, { score: 5000 - i * 400, prevScore: 5000 - i * 400, rank: i + 1, prevRank: i + 1, correctNow: i % 2 === 0 }));
}
const Q = (o: Partial<QuestionSnap> = {}, players = 6): QuestionSnap => ({ kind: 'choice', index: 2, players, correctCount: 3, ...o });
const types = (ps: PlayerSnap[], q: QuestionSnap) => findEvents(ps, q, seeded(1)).map((e) => e.type);
const first = (ps: PlayerSnap[], q: QuestionSnap) => findEvents(ps, q, seeded(1))[0];

describe('spiker olayları (sunucu verisinden)', () => {
  it('sakin soruda olay yok → başlık "Sıralama"', () => {
    expect(types(calm(6), Q())).toEqual([]);
  });

  it('a) tek kişi bildi (en az 4 oyuncu); 3 oyuncuda yok', () => {
    const ps = calm(6).map((p) => ({ ...p, correctNow: p.id === 'P4' }));
    expect(first(ps, Q({ correctCount: 1 }))).toMatchObject({ type: 'oneRight', name: 'P4', n: 5 });
    const three = calm(3).map((p) => ({ ...p, correctNow: p.id === 'P2' }));
    expect(types(three, Q({ correctCount: 1, players: 3 }))).not.toContain('oneRight');
  });

  it('b) geri dönüş: son 3 soruyu bildi, 3 soru önce alt yarıdaydı, en az 2 sıra yükseldi', () => {
    const ps = calm(8);
    ps[2] = { ...ps[2]!, last3Correct: true, rank3Ago: 7 };
    expect(first(ps, Q())).toMatchObject({ type: 'comeback', name: 'P3' });
    // üst yarıdaydı → yok
    const up = calm(8);
    up[2] = { ...up[2]!, last3Correct: true, rank3Ago: 4 };
    expect(types(up, Q())).not.toContain('comeback');
    // yalnız 1 sıra → yok
    const one = calm(8);
    one[4] = { ...one[4]!, last3Correct: true, rank3Ago: 6 };
    expect(types(one, Q())).not.toContain('comeback');
  });

  it('c) yeni tek lider', () => {
    const ps = calm(6);
    ps[0] = { ...ps[0]!, prevRank: 2 };
    ps[1] = { ...ps[1]!, prevRank: 1 };
    expect(first(ps, Q())).toMatchObject({ type: 'newLeader', name: 'P1' });
  });

  it('d) 4+ seri (bu soruyu da bildi); 3 seri yok', () => {
    const ps = calm(6);
    ps[3] = { ...ps[3]!, streak: 5, correctNow: true };
    expect(first(ps, Q())).toMatchObject({ type: 'streak', name: 'P4', n: 5 });
    const s3 = calm(6);
    s3[3] = { ...s3[3]!, streak: 3, correctNow: true };
    expect(types(s3, Q())).not.toContain('streak');
  });

  it('e) 4+ seri bozuldu', () => {
    const ps = calm(6);
    ps[1] = { ...ps[1]!, brokenStreak: 6 };
    expect(first(ps, Q())).toMatchObject({ type: 'streakBroken', name: 'P2', n: 6 });
  });

  it('f) 4+ sıra düştü · g) 3+ sıra yükseldi; aynı türde birden çok kişide etkisi en büyük olan', () => {
    const ps = calm(10);
    ps[7] = { ...ps[7]!, prevRank: 3 }; // 5 sıra düştü
    ps[8] = { ...ps[8]!, prevRank: 4 }; // 5 sıra düştü (eşit → rastgele biri)
    ps[9] = { ...ps[9]!, prevRank: 8 }; // 2 düştü → yok
    ps[2] = { ...ps[2]!, prevRank: 9 }; // 6 sıra yükseldi
    ps[3] = { ...ps[3]!, prevRank: 7 }; // 3 sıra yükseldi
    const ev = findEvents(ps, Q(), seeded(3));
    const drop = ev.find((e) => e.type === 'drop')!;
    expect(['P8', 'P9']).toContain(drop.name);
    expect(drop.n).toBe(5);
    expect(ev.find((e) => e.type === 'rise')).toMatchObject({ name: 'P3', n: 6 });
  });

  it('h) kimse bilemedi · i) herkes bildi (yalnız şıklı soruda)', () => {
    expect(types(calm(5).map((p) => ({ ...p, correctNow: false })), Q({ correctCount: 0 }, 5))).toContain('noneRight');
    expect(types(calm(5).map((p) => ({ ...p, correctNow: true })), Q({ correctCount: 5 }, 5))).toContain('allRight');
    expect(types(calm(5), Q({ kind: 'social', correctCount: 0 }, 5))).not.toContain('noneRight');
  });

  it('j) ilk iki arasında 1–150 puan · k) lider 1000+ önde', () => {
    const close = calm(4);
    close[1] = { ...close[1]!, score: 4900 };
    expect(first(close, Q())).toMatchObject({ type: 'closeTop', name: 'P1', n: 100 });
    const far = calm(4);
    far[0] = { ...far[0]!, score: 9000 };
    expect(first(far, Q())).toMatchObject({ type: 'runaway', name: 'P1', n: 9000 - 4600 });
  });

  it('l) zirvede eşitlik (ilk soru hariç)', () => {
    const ps = calm(5);
    ps[1] = { ...ps[1]!, rank: 1, score: 5000 };
    ps[2] = { ...ps[2]!, rank: 1, score: 5000 };
    expect(first(ps, Q())).toMatchObject({ type: 'topTie', n: 3 });
    expect(types(ps, Q({ index: 0 }))).not.toContain('topTie');
  });

  it('m) 4. sorudan sonra ilk puan', () => {
    const ps = calm(6);
    ps[5] = { ...ps[5]!, prevScore: 0, score: 300 };
    expect(types(ps, Q({ index: 5 }))).toContain('firstPoints');
    expect(types(ps, Q({ index: 3 }))).not.toContain('firstPoints');
  });

  it('öncelik a → m sırasıyla', () => {
    const ps = calm(8).map((p) => ({ ...p, correctNow: p.id === 'P1' }));
    ps[0] = { ...ps[0]!, prevRank: 2, streak: 4 };
    ps[1] = { ...ps[1]!, prevRank: 1 };
    const ev = findEvents(ps, Q({ correctCount: 1 }, 8), seeded(1)).map((e) => e.type);
    expect(ev.slice(0, 3)).toEqual(['oneRight', 'newLeader', 'streak']);
    expect(PRIORITY).toHaveLength(13);
  });
});

describe('spiker tekrar kuralı', () => {
  const ev = (type: any, id?: string) => ({ type, id, name: id, impact: 1 });
  it('aynı olay türü art arda gelmez: uygun başka olay varsa ona geçer', () => {
    expect(chooseEvent([ev('newLeader', 'A'), ev('rise', 'B')], { type: 'newLeader', id: 'C' })?.type).toBe('rise');
  });
  it('aynı kişi art arda gelmez', () => {
    expect(chooseEvent([ev('streak', 'A'), ev('closeTop', 'B')], { type: 'newLeader', id: 'A' })?.type).toBe('closeTop');
    // isimsiz olay kişiye takılmaz
    expect(chooseEvent([ev('streak', 'A'), ev('allRight')], { type: 'rise', id: 'A' })?.type).toBe('allRight');
  });
  it('başka uygun olay yoksa yine de söylenir', () => {
    expect(chooseEvent([ev('newLeader', 'A')], { type: 'newLeader', id: 'A' })?.type).toBe('newLeader');
    expect(chooseEvent([], null)).toBeNull();
  });
  it('bir laf, grubu bitmeden tekrar etmez; isim yalın, {n} sayı', () => {
    const deck = new QuipDeck(seeded(9));
    const seen = Array.from({ length: ANNOUNCER.newLeader.length }, () => headlineFor({ type: 'newLeader', id: 'x', name: 'Deniz', impact: 1 }, deck).tpl);
    expect(new Set(seen).size).toBe(ANNOUNCER.newLeader.length);
    expect(headlineText({ tpl: '{isim} tek soruda {n} sıra atladı.', name: 'Ece', n: 4 })).toBe('Ece tek soruda 4 sıra atladı.');
    expect(headlineText({ tpl: '{isim} farkı açtı: {n} puan.', name: 'Ali', n: 1250 })).toBe('Ali farkı açtı: 1.250 puan.');
    // ek yok: {isim} hemen ardından kesme işareti gelmez
    for (const t of [...Object.values(ANNOUNCER).flat(), ...Object.values(QUIPS.tv).flat()]) expect(t).not.toMatch(/\{isim\}['’]/);
  });
});

describe('laf ile sıra uyumu', () => {
  it('"Üst sıralar tedirgin, {isim} geliyor." birinciye hiç söylenmez; birinci olmayana söylenebilir', () => {
    expect(ANNOUNCER.comeback).toContain(NOT_FOR_LEADER[0]);
    const deck = new QuipDeck(seeded(21));
    const lead = Array.from({ length: 40 }, () => headlineFor({ type: 'comeback', id: 'a', name: 'A', rank: 1, impact: 3 }, deck).tpl);
    expect(lead).not.toContain(NOT_FOR_LEADER[0]);
    expect(new Set(lead).size).toBe(ANNOUNCER.comeback.length - 1);
    const other = Array.from({ length: ANNOUNCER.comeback.length }, () => headlineFor({ type: 'comeback', id: 'a', name: 'A', rank: 3, impact: 3 }, deck).tpl);
    expect(other).toContain(NOT_FOR_LEADER[0]);
  });
  it('olay üretiminde: geri dönüşle birinci olan kişiye o laf gelmez', () => {
    const ps = calm(8);
    ps[0] = { ...ps[0]!, last3Correct: true, rank3Ago: 7, prevRank: 2 };
    ps[1] = { ...ps[1]!, prevRank: 1 };
    const deck = new QuipDeck(seeded(3));
    for (let k = 0; k < 30; k++) {
      const e = findEvents(ps, Q(), seeded(k)).find((x) => x.type === 'comeback')!;
      expect(e.rank).toBe(1);
      expect(headlineFor(e, deck).tpl).not.toBe(NOT_FOR_LEADER[0]);
    }
  });
  it('"önde / zirvede / lider" lafları yalnız birinciye; "geliyor / düştü / siftah" lafları birinciye uygun değilse filtreli', () => {
    // önde olduğunu söyleyen türler yalnız sıra 1 ile üretilir (sonuncu önde gösterilmez)
    for (let k = 0; k < 20; k++) {
      const ps = calm(6).map((p, i) => ({ ...p, prevRank: i === 3 ? 1 : i === 0 ? 4 : p.prevRank }));
      ps[0] = { ...ps[0]!, score: ps[1]!.score + 100 + k * 100 };
      for (const e of findEvents(ps, Q(), seeded(k))) if (['newLeader', 'closeTop', 'runaway'].includes(e.type)) expect(e.rank).toBe(1);
    }
    // arkadan geldiğini söyleyen her laf NOT_FOR_LEADER'da
    const behind = Object.values(ANNOUNCER).flat().filter((t) => /geliyor|tedirgin/.test(t));
    expect(behind.every((t) => NOT_FOR_LEADER.includes(t))).toBe(true);
  });
});

describe('sayı turu yorumu', () => {
  const deck = () => new QuipDeck(seeded(2));
  const r = (o: object) => ({ bullseye: false, exact: false, winners: ['a'], winnerDiff: 10, ...o });
  it('tam isabet · kıl payı · 10 kat · %50 uzak · diğer: yok', () => {
    expect(ANNOUNCER.numberExact).toContain(numberComment(r({ bullseye: true, exact: true, winnerDiff: 0 }), [100], 100, 'quantity', 'A', deck())!.tpl);
    expect(ANNOUNCER.numberClose).toContain(numberComment(r({ exact: true, winnerDiff: 1 }), [101], 100, 'quantity', 'A', deck())!.tpl);
    expect(numberComment(r({ winnerDiff: 5 }), [105, 2000], 100, 'quantity', 'A', deck())!.tpl).toBe(ANNOUNCER.numberZeros[0]);
    expect(numberComment(r({ winnerDiff: 60 }), [160, 170], 100, 'quantity', 'A', deck())!.tpl).toBe(ANNOUNCER.numberFar[0]);
    expect(numberComment(r({ winnerDiff: 20 }), [120, 130], 100, 'quantity', 'A', deck())).toBeNull();
  });
  it('yıl sorusunda yalnız tam isabet', () => {
    expect(numberComment(r({ exact: true, winnerDiff: 1 }), [1975], 1976, 'year', 'A', deck())).toBeNull();
    expect(numberComment(r({ winnerDiff: 1500 }), [476, 20000], 1976, 'year', 'A', deck())).toBeNull();
    expect(numberComment(r({ bullseye: true, exact: true, winnerDiff: 0 }), [1976], 1976, 'year', 'A', deck())).not.toBeNull();
  });
});

describe('cevap açılışı: doğru şık stile yalnız ışık anında yansır', () => {
  it('karartmada dört şık birebir aynı (doğru şık fark etmez)', () => {
    const dark = [0, 1, 2, 3].map((i) => deskClass(deskState(i, 2, false)));
    expect(new Set(dark).size).toBe(1);
    expect(dark[0]).toBe('');
    // doğru şık hangisi olursa olsun karartmadaki çıktı aynı
    for (const ans of [0, 1, 2, 3]) expect([0, 1, 2, 3].map((i) => deskClass(deskState(i, ans, false)))).toEqual(dark);
  });
  it('ışık anında doğru şık win, diğerleri aynı lose', () => {
    expect([0, 1, 2, 3].map((i) => deskState(i, 1, true))).toEqual(['lose', 'win', 'lose', 'lose']);
  });
  it('zaman çizelgesi: ışık 0,3 sn, toplam ≤ 1,5 sn', () => {
    expect(REVEAL_TIMING.lightMs).toBe(300);
    expect(REVEAL_TIMING.countsMs + 3 * 40 + REVEAL_TIMING.barMs).toBeLessThanOrEqual(REVEAL_TIMING.doneMs);
    expect(REVEAL_TIMING.doneMs).toBeLessThanOrEqual(1500);
  });
});

describe('kalan yazılar', () => {
  it('deste: hepsi kullanılmadan tekrar yok', () => {
    const deck = new QuipDeck(seeded(4));
    const pool = QUIPS.home;
    expect(new Set(Array.from({ length: pool.length }, () => deck.pick('h', pool))).size).toBe(pool.length);
  });
  it('şampiyon yazısı yalın isim; cevap ekranı yazıları yok', () => {
    expect(fillName(QUIPS.tv.champion[0], 'Ayşe')).toBe('Ayşe bunu bir yıl anlatacak.');
    expect(Object.keys(QUIPS.phone).sort()).toEqual(['fell', 'last', 'rose']);
    expect(Object.keys(QUIPS.tv).sort()).toEqual(['champion', 'finalStart']);
  });
  it('telefon sıralaması: yükseldi / düştü / sonuncu', () => {
    expect(phoneStandingKind(2, 4, 6)).toBe('rose');
    expect(phoneStandingKind(4, 2, 6)).toBe('fell');
    expect(phoneStandingKind(6, 6, 6)).toBe('last');
    expect(phoneStandingKind(3, 3, 6)).toBeNull();
  });
});

// ------------------------------------------------------------------ odada uçtan uca
import type { GameTimings } from '../server/config.js';
import { Room } from '../server/game/room.js';
import { FakeClock, RecordingSink, makeBank, step } from './helpers.js';

describe('odada: sıralamada herkes ve spiker başlığı gerçek veriden', () => {
  function play(n: number) {
    const clock = new FakeClock();
    const sink = new RecordingSink();
    const room = new Room('5678', makeBank(), sink, clock, { answerGraceMs: 400 } as GameTimings, seeded(11));
    const players = Array.from({ length: n }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
    room.updateSettings({ questionCount: 10, durationSec: 20 });
    room.start();
    step({ room, clock });
    return { clock, sink, room, players };
  }
  it('20 oyuncu: soru sonrası sıralamada 20 satır; tek bilen varsa başlık o olay', () => {
    const ctx = play(20);
    const q = (ctx.room as any).questions[(ctx.room as any).index];
    ctx.players.forEach((p, i) => ctx.room.answer(p.id, (ctx.room as any).index, i === 7 ? q.answerIndex : (q.answerIndex + 1) % q.public.options.length));
    for (let g = 0; g < 4 && ctx.room.phase !== 'leaderboard'; g++) step(ctx);
    expect(ctx.room.phase).toBe('leaderboard');
    const v = ctx.sink.lastState('host');
    expect(v.top).toHaveLength(20);
    expect(v.headline).toMatchObject({ name: 'Oyuncu8' });
    expect(ANNOUNCER.oneRight).toContain(v.headline.tpl);
  });
  it('kimse cevap vermediyse: kimse bilemedi; ikinci soruda aynı tür yerine uygun başka olay (zirvede eşitlik)', () => {
    const ctx = play(5);
    for (let g = 0; g < 4 && ctx.room.phase !== 'leaderboard'; g++) step(ctx);
    const h1 = ctx.sink.lastState('host').headline;
    expect(ANNOUNCER.noneRight).toContain(h1.tpl);
    step(ctx);
    for (let g = 0; g < 6 && ctx.room.phase !== 'leaderboard'; g++) step(ctx);
    expect(ctx.room.phase).toBe('leaderboard');
    const h2 = ctx.sink.lastState('host').headline;
    expect(ANNOUNCER.noneRight).not.toContain(h2.tpl);
    expect(ANNOUNCER.topTie).toContain(h2.tpl);
    expect(h2.n).toBe(5);
  });
});
