// Oda state machine: transport'tan bağımsız, saat ve zamanlayıcı enjekte edilir (testler için).
// Fazlar: lobby → (countdown → question → reveal → leaderboard)×N → podium → (again) lobby
// Altın soru açıksa son sorudan önce: leaderboard → golden (giriş ekranı) → countdown → question …

import { randomBytes, randomUUID } from 'node:crypto';
import {
  DURATIONS_SEC,
  HARD_EXTRA_MS,
  NICKNAME_MAX,
  PRESETS,
  QUESTION_COUNTS,
  type Difficulty,
  type ErrorCode,
  type HostView,
  type LastResult,
  type Me,
  type Phase,
  type PlayerPublic,
  type PlayerView,
  type QuestionPublic,
  type RankRow,
  type RoomView,
  type Settings,
} from '../../shared/protocol.js';
import { GAME_TIMINGS, MAX_PLAYERS_PER_ROOM, type GameTimings } from '../config.js';
import { isTestCategory, pickQuestions, playableSubs, shuffleOptions, type QuestionBank, type Rng } from './questionBank.js';
import { assignRanks, compareStandings, multiplierFor, questionPoints, readMsFor, speedPoints, streakBonus } from './scoring.js';
import { nullStats, type StatsSink } from './stats.js';

export interface Clock {
  /** Monoton milisaniye (performance.now()). Duvar saati değil, istemci saati hiç değil. */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realClock: Clock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Room, mesajları bu arayüz üzerinden yollar; Socket.IO katmanı uygular. */
export interface RoomSink {
  toHost(event: 'state', payload: HostView): void;
  toHost(event: 'roster', payload: PlayerPublic[]): void;
  toHost(event: 'answered', payload: { count: number; total: number }): void;
  toPlayer(playerId: string, event: 'state', payload: PlayerView): void;
  toPlayers(event: 'roster', payload: PlayerPublic[]): void;
  toPlayers(event: 'answered', payload: { count: number; total: number }): void;
  toPlayer(playerId: string, event: 'kicked'): void;
}

export class RoomError extends Error {
  constructor(public code: ErrorCode) {
    super(code);
  }
}

interface Player {
  id: string;
  token: string;
  nickname: string;
  connected: boolean;
  score: number;
  streak: number;
  /** Beraberlik bozma: doğru cevap sayısı ve toplam cevap süresi (cevapsız = tam süre). */
  correct: number;
  timeMs: number;
  joinOrder: number;
  last: LastResult | null;
  prevRank: number | null;
  rank: number;
}

interface LiveQuestion {
  id: string;
  public: QuestionPublic;
  answerIndex: number;
  difficulty: Difficulty;
  /** Okuma kilidi (şıklar bu süre sonra açılır). */
  readMs: number;
  explanation?: string;
}

interface Answer {
  choice: number;
  elapsedMs: number;
}

/** Varsayılan: tüm seçilebilir gerçek alt kategoriler (test hariç), Dengeli, altın soru açık. */
export const DEFAULT_SETTINGS = (bank: QuestionBank): Settings => ({
  categories: playableSubs(bank)
    .filter((c) => !c.test)
    .map((c) => c.id),
  questionCount: 10,
  durationSec: 20,
  preset: 'balanced',
  golden: true,
});

export function normalizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const n = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (n.length < 1 || [...n].length > NICKNAME_MAX) return null;
  if (/[\u0000-\u001f<>]/.test(n)) return null;
  return n;
}

export class Room {
  readonly code: string;
  lastActivity: number;
  phase: Phase = 'lobby';
  settings: Settings;

  private players = new Map<string, Player>();
  private tokens = new Map<string, string>();
  private joinCounter = 0;
  private questions: LiveQuestion[] = [];
  private index = -1;
  private phaseEndsAt = 0;
  private questionStartedAt = 0;
  private answers = new Map<string, Answer>();
  private timer: unknown = null;
  private askedIds = new Set<string>();
  private disposed = false;
  /** Bu oyun test kategorisiyle mi oynanıyor (istatistik yazılmaz, askedIds'e eklenmez). */
  private testGame = false;

  constructor(
    code: string,
    private bank: QuestionBank,
    private sink: RoomSink,
    private clock: Clock = realClock,
    private timings: GameTimings = GAME_TIMINGS,
    private rng: Rng = Math.random,
    private stats: StatsSink = nullStats,
  ) {
    this.code = code;
    this.settings = DEFAULT_SETTINGS(bank);
    this.lastActivity = clock.now();
  }

  // ---------------------------------------------------------------- oyuncular

  join(rawNickname: unknown): { player: Player; view: PlayerView } {
    this.touch();
    const nickname = normalizeNickname(rawNickname);
    if (!nickname) throw new RoomError('nickname_invalid');
    const key = nickname.toLocaleLowerCase('tr');
    for (const p of this.players.values()) {
      if (p.nickname.toLocaleLowerCase('tr') === key) throw new RoomError('nickname_taken');
    }
    if (this.players.size >= MAX_PLAYERS_PER_ROOM) throw new RoomError('room_full');
    const player: Player = {
      id: randomUUID(),
      token: randomBytes(24).toString('base64url'),
      nickname,
      connected: true,
      score: 0,
      streak: 0,
      correct: 0,
      timeMs: 0,
      joinOrder: this.joinCounter++,
      last: null,
      prevRank: null,
      rank: this.players.size + 1,
    };
    this.players.set(player.id, player);
    this.tokens.set(player.token, player.id);
    this.recomputeRanks(false);
    this.emitRoster();
    return { player, view: this.playerView(player.id, true) };
  }

  resume(token: unknown): { player: Player; view: PlayerView } {
    this.touch();
    const id = typeof token === 'string' ? this.tokens.get(token) : undefined;
    const player = id ? this.players.get(id) : undefined;
    if (!player) throw new RoomError('invalid_token');
    player.connected = true;
    this.emitRoster();
    return { player, view: this.playerView(player.id, true) };
  }

  setConnected(playerId: string, connected: boolean): void {
    const p = this.players.get(playerId);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    this.emitRoster();
    if (!connected && this.phase === 'question') this.maybeEndEarly();
  }

  leave(playerId: string): void {
    this.removePlayer(playerId);
  }

  kick(playerId: string): void {
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('bad_request');
    this.sink.toPlayer(playerId, 'kicked');
    this.removePlayer(playerId);
  }

  private removePlayer(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    this.players.delete(playerId);
    this.tokens.delete(p.token);
    this.answers.delete(playerId);
    this.recomputeRanks(false);
    this.emitRoster();
    if (this.phase === 'question') {
      this.emitAnswered();
      this.maybeEndEarly();
    }
  }

  hasPlayer(id: string): boolean {
    return this.players.has(id);
  }

  get playerCount(): number {
    return this.players.size;
  }

  // ---------------------------------------------------------------- ayarlar

  updateSettings(patch: Partial<Settings>): Settings {
    this.touch();
    if (this.phase !== 'lobby' && this.phase !== 'podium') throw new RoomError('wrong_phase');
    const next: Settings = { ...this.settings };
    if (patch.categories !== undefined) {
      if (!Array.isArray(patch.categories)) throw new RoomError('bad_request');
      // Yalnızca seçilebilir alt kategoriler ("yakında" olanlar ve üst kategori id'leri yok sayılır)
      const known = new Set(playableSubs(this.bank).map((c) => c.id));
      const cats = [...new Set(patch.categories.filter((c) => typeof c === 'string' && known.has(c)))];
      const tests = cats.filter((c) => isTestCategory(this.bank, c));
      if (tests.length && tests.length !== cats.length) throw new RoomError('test_exclusive');
      next.categories = cats;
    }
    if (patch.preset !== undefined) {
      if (!PRESETS.includes(patch.preset)) throw new RoomError('bad_request');
      next.preset = patch.preset;
    }
    if (patch.golden !== undefined) {
      if (typeof patch.golden !== 'boolean') throw new RoomError('bad_request');
      next.golden = patch.golden;
    }
    if (patch.questionCount !== undefined) {
      if (!QUESTION_COUNTS.includes(patch.questionCount)) throw new RoomError('bad_request');
      next.questionCount = patch.questionCount;
    }
    if (patch.durationSec !== undefined) {
      if (!DURATIONS_SEC.includes(patch.durationSec)) throw new RoomError('bad_request');
      next.durationSec = patch.durationSec;
    }
    this.settings = next;
    if (this.phase === 'lobby') this.broadcast();
    return next;
  }

  // ---------------------------------------------------------------- oyun akışı

  start(): void {
    this.touch();
    if (this.phase !== 'lobby') throw new RoomError('wrong_phase');
    if (!this.settings.categories.length) throw new RoomError('no_categories');
    if (!this.players.size) throw new RoomError('no_players');
    this.testGame = this.settings.categories.every((c) => isTestCategory(this.bank, c));
    const { questions: picked, golden } = pickQuestions(this.bank, this.settings.categories, this.settings.questionCount, this.askedIds, this.rng, {
      preset: this.settings.preset,
      golden: this.settings.golden,
    });
    if (!picked.length) throw new RoomError('no_categories');
    const names = new Map(this.bank.categories.map((c) => [c.id, c.name]));
    const baseMs = this.settings.durationSec * 1000;
    // Şıklar her soru için sunucuda bir kez karıştırılır: bu oyunda tüm oyuncular aynı sırayı görür.
    this.questions = picked.map((q, i) => {
      const { options, answerIndex } = shuffleOptions(q, this.rng);
      // Test oyunları "daha önce soruldu" hafızasını etkilemez
      if (!this.testGame) this.askedIds.add(q.id);
      const pub: QuestionPublic = {
        index: i,
        total: picked.length,
        category: q.category,
        categoryName: names.get(q.category) ?? q.category,
        type: q.type,
        difficulty: q.difficulty,
        golden: golden && i === picked.length - 1,
        text: q.question,
        options,
        durationMs: baseMs + (q.difficulty === 'hard' ? HARD_EXTRA_MS : 0),
        ...(q.type === 'flag' && q.flag ? { flag: q.flag } : {}),
        ...(q.type === 'emoji' && q.emoji ? { emoji: q.emoji } : {}),
      };
      return {
        id: q.id,
        answerIndex,
        difficulty: q.difficulty,
        readMs: Math.round(readMsFor(q.type, q.question) * (this.timings.readScale ?? 1)),
        public: pub,
        ...(q.explanation ? { explanation: q.explanation } : {}),
      };
    });
    for (const p of this.players.values()) this.resetScore(p);
    this.recomputeRanks(false);
    this.index = -1;
    this.nextQuestion();
  }

  private resetScore(p: Player): void {
    p.score = 0;
    p.streak = 0;
    p.correct = 0;
    p.timeMs = 0;
    p.last = null;
    p.prevRank = null;
  }

  /** Host "devam": mevcut fazı erken bitirir. */
  skip(): void {
    this.touch();
    switch (this.phase) {
      case 'golden':
        return this.beginCountdown();
      case 'countdown':
        return this.beginReading();
      case 'reading':
        return this.beginQuestion();
      case 'question':
        return this.endQuestion();
      case 'reveal':
        return this.afterReveal();
      case 'leaderboard':
        return this.nextQuestion();
      default:
        throw new RoomError('wrong_phase');
    }
  }

  end(): void {
    this.touch();
    if (this.phase === 'lobby' || this.phase === 'podium') throw new RoomError('wrong_phase');
    if (this.phase === 'question') this.scoreQuestion();
    this.toPodium();
  }

  /** Aynı odada yeni oyun: skorlar sıfırlanır, bağlı olmayan oyuncular düşer, ayarlar korunur. */
  again(): void {
    this.touch();
    if (this.phase !== 'podium') throw new RoomError('wrong_phase');
    for (const p of [...this.players.values()]) if (!p.connected) this.removePlayer(p.id);
    for (const p of this.players.values()) this.resetScore(p);
    this.recomputeRanks(false);
    this.questions = [];
    this.index = -1;
    this.setPhase('lobby', 0);
  }

  answer(playerId: string, index: unknown, choice: unknown): void {
    const now = this.clock.now();
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('invalid_token');
    const optCount = this.questions[this.index]?.public.options.length ?? 0;
    if (!Number.isInteger(choice) || (choice as number) < 0 || (choice as number) >= Math.max(optCount, 1))
      throw new RoomError('bad_request');
    if (!Number.isInteger(index)) throw new RoomError('bad_request');
    // Okuma kilidi: şıklar açılmadan gelen cevap reddedilir (puan almaz, cevap hakkını da yakmaz)
    if (this.phase === 'reading' && index === this.index) throw new RoomError('question_locked');
    if (this.answers.has(playerId) && index === this.index) throw new RoomError('already_answered');
    if (this.phase !== 'question' || index !== this.index) {
      throw new RoomError(index === this.index || (index as number) < this.index ? 'too_late' : 'wrong_phase');
    }
    const elapsed = now - this.questionStartedAt;
    const durationMs = this.questions[this.index]!.public.durationMs;
    if (elapsed > durationMs + this.timings.answerGraceMs) throw new RoomError('too_late');
    // Puan hesabında süre toplam süreyi aşamaz (tolerans penceresi yalnızca kabul içindir).
    this.answers.set(playerId, { choice: choice as number, elapsedMs: Math.min(elapsed, durationMs) });
    this.emitAnswered();
    this.maybeEndEarly();
  }

  private nextQuestion(): void {
    this.index++;
    if (this.index >= this.questions.length) return this.toPodium();
    this.answers.clear();
    // Altın soru: önce kısa giriş ekranı, sonra her zamanki geri sayım
    if (this.questions[this.index]!.public.golden) return this.setPhase('golden', this.timings.goldenIntroMs, () => this.beginCountdown());
    this.beginCountdown();
  }

  private beginCountdown(): void {
    this.setPhase('countdown', this.timings.countdownMs, () => this.beginReading());
  }

  /** Okuma kilidi: soru şıksız görünür; readMs sonra şıklar açılır ve süre o an başlar. */
  private beginReading(): void {
    this.answers.clear();
    const readMs = this.questions[this.index]!.readMs;
    if (readMs <= 0) return this.beginQuestion();
    this.setPhase('reading', readMs, () => this.beginQuestion());
  }

  private beginQuestion(): void {
    this.answers.clear();
    const durationMs = this.questions[this.index]!.public.durationMs;
    // Süre ölçümü şıkların açıldığı andan başlar (okuma kilidi dahil değil)
    this.questionStartedAt = this.clock.now();
    // Soru, süre + tolerans boyunca açık kalır; ekrandaki süre çubuğu durationMs'e göre biter.
    this.setPhase('question', durationMs, () => this.endQuestion(), durationMs + this.timings.answerGraceMs);
  }

  private maybeEndEarly(): void {
    if (this.phase !== 'question') return;
    const connected = [...this.players.values()].filter((p) => p.connected);
    if (connected.length && connected.every((p) => this.answers.has(p.id))) this.endQuestion();
  }

  private endQuestion(): void {
    if (this.phase !== 'question') return;
    this.scoreQuestion();
    this.setPhase('reveal', this.timings.revealMs, () => this.afterReveal());
  }

  private scoreQuestion(): void {
    const q = this.questions[this.index];
    if (!q) return;
    const durationMs = q.public.durationMs;
    const golden = q.public.golden;
    const type = q.public.type;
    const multiplier = multiplierFor(q.difficulty, golden, type);
    let correctCount = 0;
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const correct = !!a && a.choice === q.answerIndex;
      if (correct) correctCount++;
      const speed = a ? speedPoints(correct, a.elapsedMs, durationMs) : 0;
      const points = a ? questionPoints(correct, a.elapsedMs, durationMs, q.difficulty, golden, type) : 0;
      p.streak = correct ? p.streak + 1 : 0;
      const bonus = correct ? streakBonus(p.streak) : 0;
      p.score += points + bonus;
      if (correct) p.correct++;
      p.timeMs += a ? a.elapsedMs : durationMs;
      p.last = { choice: a?.choice ?? null, correct, speed, points, bonus, gained: points + bonus, multiplier, difficulty: q.difficulty, tf: type === 'tf', golden };
    }
    this.recomputeRanks(true);
    this.recordStats(q.id, correctCount);
  }

  /** İstatistik satırı. Test oyunları yazılmaz; yazma hatası oyunu asla durdurmaz. */
  private recordStats(questionId: string, correct: number): void {
    if (this.testGame) return;
    try {
      const times = [...this.answers.values()].map((a) => a.elapsedMs);
      this.stats.record({
        questionId,
        shown: this.players.size,
        correct,
        avgMs: times.length ? Math.round(times.reduce((s, t) => s + t, 0) / times.length) : null,
        ts: new Date().toISOString(),
      });
    } catch (e) {
      console.warn('[quizmas] istatistik kaydı atlandı:', (e as Error).message);
    }
  }

  private afterReveal(): void {
    if (this.index >= this.questions.length - 1) return this.toPodium();
    this.setPhase('leaderboard', this.timings.leaderboardMs, () => this.nextQuestion());
  }

  private toPodium(): void {
    this.setPhase('podium', 0);
  }

  private setPhase(phase: Phase, visibleMs: number, then?: () => void, timerMs = visibleMs): void {
    if (this.disposed) return;
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.phase = phase;
    this.phaseEndsAt = this.clock.now() + visibleMs;
    if (then) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        then();
      }, timerMs);
    }
    this.broadcast();
  }

  // ---------------------------------------------------------------- görünümler

  private ranked(): Player[] {
    return [...this.players.values()].sort((a, b) => compareStandings(a, b) || a.joinOrder - b.joinOrder);
  }

  private recomputeRanks(savePrev: boolean): void {
    const list = this.ranked();
    const ranks = assignRanks(list);
    list.forEach((p, i) => {
      if (savePrev) p.prevRank = p.rank;
      p.rank = ranks[i]!;
    });
  }

  private row(p: Player): RankRow {
    return {
      id: p.id,
      nickname: p.nickname,
      score: p.score,
      correct: p.correct,
      timeMs: Math.round(p.timeMs),
      rank: p.rank,
      prevRank: p.prevRank,
      gained: p.last?.gained ?? 0,
      streak: p.streak,
    };
  }

  roster(): PlayerPublic[] {
    return [...this.players.values()]
      .sort((a, b) => a.joinOrder - b.joinOrder)
      .map((p) => ({ id: p.id, nickname: p.nickname, connected: p.connected, score: p.score }));
  }

  private remaining(): number {
    return Math.max(0, Math.round(this.phaseEndsAt - this.clock.now()));
  }

  /**
   * Faz görünümü. `full=true` yeniden bağlanma içindir: reveal fazında soru metni de eklenir.
   * Soru fazında answerIndex ASLA eklenmez; doğru cevap yalnızca reveal'de gider.
   */
  view(full = false): RoomView {
    const base = { code: this.code, players: this.players.size };
    const q = this.questions[this.index];
    switch (this.phase) {
      case 'lobby':
        return { ...base, phase: 'lobby', settings: this.settings, roster: this.roster() };
      case 'golden':
        return { ...base, phase: 'golden', index: this.index, total: this.questions.length, remainingMs: this.remaining() };
      case 'countdown':
        return {
          ...base,
          phase: 'countdown',
          index: this.index,
          total: this.questions.length,
          categoryName: q?.public.categoryName ?? '',
          golden: !!q?.public.golden,
          remainingMs: this.remaining(),
          ...(q?.public.flag ? { preload: { flag: q.public.flag } } : {}),
        };
      case 'reading':
        // Şıklar boş dizge: yalnızca sayıları (telefonda soluk butonlar için) belli, metinleri gitmez
        return {
          ...base,
          phase: 'reading',
          question: { ...q!.public, options: q!.public.options.map(() => '') },
          remainingMs: this.remaining(),
          readMs: q!.readMs,
        };
      case 'question':
        return {
          ...base,
          phase: 'question',
          question: { ...q!.public, options: [...q!.public.options] },
          remainingMs: this.remaining(),
          answered: this.answers.size,
        };
      case 'reveal': {
        const counts = new Array<number>(q!.public.options.length).fill(0);
        for (const a of this.answers.values()) counts[a.choice]!++;
        return {
          ...base,
          phase: 'reveal',
          index: this.index,
          total: this.questions.length,
          answerIndex: q!.answerIndex,
          counts,
          ...(q!.explanation ? { explanation: q!.explanation } : {}),
          remainingMs: this.remaining(),
          ...(full ? { question: q!.public } : {}),
        };
      }
      case 'leaderboard':
        return {
          ...base,
          phase: 'leaderboard',
          index: this.index,
          total: this.questions.length,
          top: this.ranked().slice(0, 5).map((p) => this.row(p)),
          remainingMs: this.remaining(),
        };
      case 'podium':
        return { ...base, phase: 'podium', ranking: this.ranked().map((p) => this.row(p)), total: this.questions.length };
    }
  }

  hostView(full = true): HostView {
    return this.view(full);
  }

  playerView(playerId: string, full = false): PlayerView {
    const p = this.players.get(playerId);
    if (!p) throw new RoomError('invalid_token');
    const me: Me = {
      id: p.id,
      nickname: p.nickname,
      score: p.score,
      rank: p.rank,
      streak: p.streak,
      answered: this.phase === 'question' ? (this.answers.get(p.id)?.choice ?? null) : null,
      last: this.phase === 'reveal' || this.phase === 'leaderboard' ? p.last : null,
    };
    return { ...this.view(full), me };
  }

  private broadcast(): void {
    this.sink.toHost('state', this.hostView(false));
    for (const p of this.players.values()) this.sink.toPlayer(p.id, 'state', this.playerView(p.id, false));
  }

  private emitRoster(): void {
    const roster = this.roster();
    this.sink.toHost('roster', roster);
    this.sink.toPlayers('roster', roster);
  }

  private emitAnswered(): void {
    const payload = { count: this.answers.size, total: this.players.size };
    this.sink.toHost('answered', payload);
    this.sink.toPlayers('answered', payload);
  }

  touch(): void {
    this.lastActivity = this.clock.now();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
