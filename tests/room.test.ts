import { beforeEach, describe, expect, it } from 'vitest';
import type { GameTimings } from '../server/config.js';
import { Room, RoomError } from '../server/game/room.js';
import { FakeClock, RecordingSink, findKeyDeep, makeBank, seeded } from './helpers.js';

// Zamanlı tek faz soru (süre + tolerans); diğer tüm fazlar host "devam" (skip) ile ilerler.
// readScale=0 → okuma kilidi fazı yok (legacy testler); gerçek kilit gameplayV2/scoringFix'te.
const T: GameTimings = { answerGraceMs: 400, readScale: 0 };
const DUR = 20_000;

function setup(n = 3) {
  const clock = new FakeClock();
  const sink = new RecordingSink();
  const room = new Room('1234', makeBank(), sink, clock, T, seeded(5));
  const players = Array.from({ length: n }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
  room.updateSettings({ questionCount: 10, durationSec: 20 });
  return { clock, sink, room, players };
}

/** Oyunu başlatır, countdown'ı elle geçer ve ilk sorunun açıldığı ana getirir. */
function toFirstQuestion(ctx: ReturnType<typeof setup>) {
  ctx.room.start();
  expect(ctx.room.phase).toBe('countdown');
  expect(ctx.clock.pending).toBe(0); // countdown zamanlayıcısız
  ctx.room.skip();
  expect(ctx.room.phase).toBe('question');
}

/** Mevcut fazdan sonraki sorunun sorusuna kadar elle ilerler (reveal/leaderboard/countdown). */
function nextQuestion(ctx: ReturnType<typeof setup>) {
  for (let i = 0; i < 4 && ctx.room.phase !== 'question'; i++) ctx.room.skip();
  expect(ctx.room.phase).toBe('question');
}

function correctChoice(ctx: ReturnType<typeof setup>): number {
  // Doğru cevabı yalnızca test, iç state'ten okur (istemciye gitmez).
  return (ctx.room as any).questions[(ctx.room as any).index].answerIndex;
}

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

describe('akış', () => {
  it('lobby → countdown → question → reveal → leaderboard → … → podium (elle ilerler)', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    for (let i = 0; i < 10; i++) {
      expect(ctx.room.phase).toBe('question');
      ctx.clock.advance(DUR + T.answerGraceMs);
      expect(ctx.room.phase).toBe('reveal');
      // Reveal artık elle: uzun bekleme kendiliğinden ilerletmez
      ctx.clock.advance(60_000);
      expect(ctx.room.phase).toBe('reveal');
      ctx.room.skip();
      if (i < 9) {
        expect(ctx.room.phase).toBe('leaderboard');
        ctx.clock.advance(60_000);
        expect(ctx.room.phase).toBe('leaderboard');
        ctx.room.skip();
        expect(ctx.room.phase).toBe('countdown');
        ctx.room.skip();
      }
    }
    expect(ctx.room.phase).toBe('podium');
    expect(ctx.clock.pending).toBe(0);
  });

  it('herkes cevaplayınca süre beklenmeden reveal olur', () => {
    const ctx = setup(3);
    toFirstQuestion(ctx);
    ctx.players.forEach((p) => ctx.room.answer(p.id, 0, 1));
    expect(ctx.room.phase).toBe('reveal');
    expect(ctx.clock.pending).toBe(0); // soru zamanlayıcısı temizlendi
  });

  it('bağlantısı kopan oyuncu beklenmez', () => {
    const ctx = setup(3);
    toFirstQuestion(ctx);
    ctx.room.answer(ctx.players[0]!.id, 0, 1);
    ctx.room.answer(ctx.players[1]!.id, 0, 1);
    expect(ctx.room.phase).toBe('question');
    ctx.room.setConnected(ctx.players[2]!.id, false);
    expect(ctx.room.phase).toBe('reveal');
  });

  it('aynı nickname (büyük/küçük harf ve boşluk farkı dahil) reddedilir', () => {
    const ctx = setup(1);
    expectError(() => ctx.room.join('  oyuncu1 '), 'nickname_taken');
    expectError(() => ctx.room.join(''), 'nickname_invalid');
    expectError(() => ctx.room.join('x'.repeat(17)), 'nickname_invalid');
  });

  it('tekrar oyna: aynı odada skorlar sıfırlanır, lobiye döner', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    ctx.room.answer(ctx.players[0]!.id, 0, correctChoice(ctx));
    ctx.room.end();
    expect(ctx.room.phase).toBe('podium');
    ctx.room.again();
    expect(ctx.room.phase).toBe('lobby');
    expect(ctx.room.roster().every((p) => p.score === 0)).toBe(true);
    expect(ctx.room.code).toBe('1234');
    ctx.room.start();
    expect(ctx.room.phase).toBe('countdown');
  });
});

describe('puanlama (süreyi yalnızca sunucu ölçer)', () => {
  it('hız puanı sunucunun soru yayın anından ölçülür', () => {
    const ctx = setup(3);
    toFirstQuestion(ctx);
    const c = correctChoice(ctx);
    const [a, b, d] = ctx.players;
    ctx.room.answer(a!.id, 0, c); // t=0 → 1000
    ctx.clock.advance(10_000);
    ctx.room.answer(b!.id, 0, c); // t=10 sn → 1000 × (1 − 0,35 × 0,5) = 825
    ctx.room.answer(d!.id, 0, (c + 1) % 4); // yanlış → 0
    const view = ctx.room.playerView(b!.id);
    expect(ctx.room.phase).toBe('reveal');
    expect(ctx.room.playerView(a!.id).me.last).toMatchObject({ correct: true, points: 1000, gained: 1000 });
    expect(view.me.last).toMatchObject({ correct: true, points: 825 });
    expect(ctx.room.playerView(d!.id).me.last).toMatchObject({ correct: false, points: 0, gained: 0 });
    expect(ctx.room.playerView(a!.id).me.rank).toBe(1);
  });

  it('seri bonusu: 3. doğruda +100, 4. doğruda +200', () => {
    const ctx = setup(1);
    toFirstQuestion(ctx);
    const p = ctx.players[0]!;
    const gains: number[] = [];
    for (let i = 0; i < 4; i++) {
      ctx.room.answer(p.id, i, correctChoice(ctx));
      gains.push(ctx.room.playerView(p.id).me.last!.bonus);
      if (i < 3) nextQuestion(ctx);
    }
    expect(gains).toEqual([0, 0, 100, 200]);
    expect(ctx.room.playerView(p.id).me.score).toBe(4 * 1000 + 300);
  });

  it('yanlış cevap seriyi sıfırlar', () => {
    const ctx = setup(1);
    toFirstQuestion(ctx);
    const p = ctx.players[0]!;
    ctx.room.answer(p.id, 0, correctChoice(ctx));
    nextQuestion(ctx);
    ctx.room.answer(p.id, 1, (correctChoice(ctx) + 1) % 4);
    expect(ctx.room.playerView(p.id).me.streak).toBe(0);
  });
});

describe('edge case: çift cevap', () => {
  it('aynı oyuncunun ikinci cevabı yok sayılır, ilk cevap ve puanı geçerlidir', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    const c = correctChoice(ctx);
    const p = ctx.players[0]!;
    ctx.room.answer(p.id, 0, (c + 1) % 4); // ilk: yanlış
    expectError(() => ctx.room.answer(p.id, 0, c), 'already_answered'); // ikinci: doğru ama yok sayılır
    expect(ctx.room.playerView(p.id).me.answered).toBe((c + 1) % 4);
    ctx.room.answer(ctx.players[1]!.id, 0, c);
    expect(ctx.room.playerView(p.id).me.last).toMatchObject({ correct: false, points: 0 });
  });
});

describe('edge case: geç gelen cevap ve tolerans penceresi', () => {
  it('süre bittikten sonra tolerans içinde gelen cevap kabul edilir, puan 650 ile sınırlıdır', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    ctx.clock.advance(DUR + 300); // süre bitti, 300 ms tolerans içinde
    expect(ctx.room.phase).toBe('question');
    ctx.room.answer(ctx.players[0]!.id, 0, correctChoice(ctx));
    ctx.clock.advance(100);
    expect(ctx.room.phase).toBe('reveal');
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last).toMatchObject({ correct: true, points: 650 });
  });

  it('tolerans dışındaki cevap reddedilir', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    ctx.clock.advance(DUR + T.answerGraceMs + 1);
    expect(ctx.room.phase).toBe('reveal');
    expectError(() => ctx.room.answer(ctx.players[0]!.id, 0, correctChoice(ctx)), 'too_late');
    expect(ctx.room.playerView(ctx.players[0]!.id).me.last).toMatchObject({ choice: null, points: 0 });
  });

  it('zamanlayıcı gecikse bile (event loop meşgul) tolerans dışı cevap süreye göre reddedilir', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    ctx.clock.t += DUR + T.answerGraceMs + 50; // zamanlayıcılar çalıştırılmadan saat ilerler
    expect(ctx.room.phase).toBe('question');
    expectError(() => ctx.room.answer(ctx.players[0]!.id, 0, correctChoice(ctx)), 'too_late');
  });

  it('önceki soruya ait gecikmiş cevap reddedilir', () => {
    const ctx = setup(1);
    toFirstQuestion(ctx);
    ctx.clock.advance(DUR + T.answerGraceMs);
    expect(ctx.room.phase).toBe('reveal');
    nextQuestion(ctx);
    expectError(() => ctx.room.answer(ctx.players[0]!.id, 0, 1), 'too_late');
  });

  it('geri sayım sırasında gelen cevap reddedilir', () => {
    const ctx = setup(1);
    ctx.room.start();
    expectError(() => ctx.room.answer(ctx.players[0]!.id, 0, 1), 'too_late');
  });
});

describe('leak: doğru cevap reveal öncesi istemciye gitmez', () => {
  it('countdown ve soru fazında hiçbir payload answerIndex veya cevap içermez', () => {
    const ctx = setup(3);
    ctx.sink.clear();
    toFirstQuestion(ctx);
    ctx.room.answer(ctx.players[0]!.id, 0, 2);
    // Yeniden bağlanma görünümü (full) de dahil
    ctx.room.resume((ctx.players[1] as any).token);
    const pre = [...ctx.sink.sent, { to: 'full', event: 'state', payload: ctx.room.playerView(ctx.players[1]!.id, true) }];
    expect(pre.length).toBeGreaterThan(3);
    for (const s of pre) {
      for (const key of ['answerIndex', 'correct', 'answer', 'counts', 'last']) {
        const hits = findKeyDeep(s.payload, key).filter((h) => !(key === 'last' && /\.me\.last$/.test(h)));
        expect(hits, `${s.to}/${s.event} → ${key}`).toEqual([]);
      }
      const me = (s.payload as any)?.me;
      if (me) expect(me.last).toBeNull();
    }
  });

  it('doğru cevap ilk kez reveal olayında gönderilir', () => {
    const ctx = setup(2);
    toFirstQuestion(ctx);
    ctx.sink.clear();
    ctx.clock.advance(DUR + T.answerGraceMs);
    const reveal = ctx.sink.lastState('host');
    expect(reveal.phase).toBe('reveal');
    expect(reveal.answerIndex).toBe(correctChoice(ctx));
    expect(reveal.question).toBeUndefined(); // soru metni tekrar gönderilmez
  });

  it('şık sırası karıştırılır ve o soru için tüm oyunculara aynıdır', () => {
    const ctx = setup(4);
    ctx.sink.clear();
    toFirstQuestion(ctx);
    const states = ctx.sink.sent.filter((s) => s.event === 'state' && (s.payload as any).phase === 'question');
    expect(states).toHaveLength(5); // host + 4 oyuncu
    const opts = states.map((s) => JSON.stringify((s.payload as any).question.options));
    expect(new Set(opts).size).toBe(1);
    // Karıştırma: bankadaki sıra ile karıştırılmış sıradaki doğru cevap metni aynı, indeks karıştırılmış sıraya göre
    const live = (ctx.room as any).questions[0];
    const orig = makeBank().byId.get(live.id)!;
    expect(live.public.options[live.answerIndex]).toBe(orig.options[orig.answerIndex]);
  });

  it('birçok oyunda doğru cevabın yeri dört şıkka da dağılır (bankadaki konumdan bağımsız)', () => {
    const positions = new Set<number>();
    for (let s = 0; s < 20; s++) {
      const clock = new FakeClock();
      const room = new Room('1', makeBank({ a: 12 }), new RecordingSink(), clock, T, seeded(s));
      room.join('A');
      room.start();
      for (const q of (room as any).questions) positions.add(q.answerIndex);
    }
    expect(positions).toEqual(new Set([0, 1, 2, 3]));
  });
});

describe('edge case: reconnect', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup(3);
  });

  it('lobide token ile aynı oyuncu olarak döner, isim kopyalanmaz', () => {
    const p = ctx.players[0]!;
    ctx.room.setConnected(p.id, false);
    expect(ctx.room.roster().find((r) => r.id === p.id)!.connected).toBe(false);
    const again = ctx.room.resume((p as any).token);
    expect(again.player.id).toBe(p.id);
    expect(ctx.room.roster()).toHaveLength(3);
    expect(ctx.room.roster().find((r) => r.id === p.id)!.connected).toBe(true);
  });

  it('oyun ortasında döner; puan, seri ve verdiği cevap korunur', () => {
    toFirstQuestion(ctx);
    const p = ctx.players[0]!;
    for (let i = 0; i < 3; i++) {
      ctx.room.answer(p.id, i, correctChoice(ctx));
      ctx.room.skip(); // diğer oyuncuları beklemeden soruyu bitir → reveal
      expect(ctx.room.phase).toBe('reveal');
      nextQuestion(ctx);
    }
    const before = ctx.room.playerView(p.id).me;
    expect(before.streak).toBe(3);
    expect(before.score).toBe(3000 + 100);
    ctx.room.answer(p.id, 3, 0);
    ctx.room.setConnected(p.id, false);
    const back = ctx.room.resume((p as any).token);
    expect(back.player.id).toBe(p.id);
    expect(back.view.phase).toBe('question');
    expect(back.view.me).toMatchObject({ score: before.score, streak: 3, answered: 0 });
    expect((back.view as any).question.text).toBeTruthy();
  });

  it('geçersiz token reddedilir', () => {
    expectError(() => ctx.room.resume('yok'), 'invalid_token');
  });
});

describe('zamanlayıcı yok: uzun bekleme regresyonu (fake clock)', () => {
  const WAIT = 3 * 60 * 60 * 1000; // 3 saat

  it('soru dışındaki fazlarda zamanlayıcı kurulmaz; saat ilerlese de faz değişmez', () => {
    const clock = new FakeClock();
    const sink = new RecordingSink();
    const room = new Room('1234', makeBank(), sink, clock, { answerGraceMs: 400 }, seeded(5)); // readScale=1 (okuma kilidi var)
    const players = Array.from({ length: 2 }, (_, i) => room.join(`Oyuncu${i + 1}`).player);
    room.updateSettings({ questionCount: 10, durationSec: 20 });
    room.start();
    expect(room.phase).toBe('countdown');
    expect(clock.pending).toBe(0);
    clock.advance(WAIT);
    expect(room.phase).toBe('countdown');
    room.skip();
    expect(room.phase).toBe('reading'); // okuma kilidi de elle açılır
    expect(clock.pending).toBe(0);
    clock.advance(WAIT);
    expect(room.phase).toBe('reading');
    room.skip();
    expect(room.phase).toBe('question');
    expect(clock.pending).toBe(1); // yalnızca soru zamanlayıcısı
    // Soru hâlâ süre + toleransla otomatik biter
    clock.advance(DUR + 400);
    expect(room.phase).toBe('reveal');
    expect(clock.pending).toBe(0);
    clock.advance(WAIT);
    expect(room.phase).toBe('reveal');
    room.skip();
    expect(room.phase).toBe('leaderboard');
    expect(clock.pending).toBe(0);
    clock.advance(WAIT);
    expect(room.phase).toBe('leaderboard');
    room.skip();
    expect(room.phase).toBe('countdown');
    // Herkes cevaplayınca erken reveal da hâlâ çalışır
    room.skip(); // reading
    room.skip(); // question
    const q = (room as any).questions[(room as any).index];
    room.answer(players[0]!.id, q.public.index, q.answerIndex);
    room.answer(players[1]!.id, q.public.index, q.answerIndex);
    expect(room.phase).toBe('reveal');
    expect(clock.pending).toBe(0);
  });

  it('uzun beklemelerden sonra host devam ile legacy oyun sonuna kadar ilerler (podyum öncesi son reveal)', () => {
    const ctx = setup(2);
    ctx.room.start();
    const seen: string[] = [];
    for (let g = 0; g < 200 && ctx.room.phase !== 'podium'; g++) {
      const phase = ctx.room.phase;
      seen.push(phase);
      if (phase === 'question') {
        ctx.clock.advance(DUR + T.answerGraceMs);
      } else {
        expect(ctx.clock.pending, `${phase} fazında bekleyen zamanlayıcı`).toBe(0);
        ctx.clock.advance(3_600_000);
        expect(ctx.room.phase, `${phase} fazı uzun beklemede değişmemeli`).toBe(phase);
        ctx.room.skip();
      }
    }
    expect(ctx.room.phase).toBe('podium');
    expect(seen.at(-1)).toBe('reveal'); // podyumdan önceki faz: son sorunun reveal'i
    expect(seen.filter((p) => p === 'leaderboard')).toHaveLength(9);
    expect(ctx.clock.pending).toBe(0);
  });
});
