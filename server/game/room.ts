// Oda state machine: transport'tan bağımsız, saat ve zamanlayıcı enjekte edilir (testler için).
// Tek tur (single, eski mod): lobby → (countdown → question → reveal → leaderboard)×N → podium → (again) lobby
// Turlu (rounds, varsayılan): lobby → [round → (countdown → … → leaderboard)×N]×tur → (final) → podium
//   Turun son sorusundan sonraki leaderboard "genel sıralama"dır (roundEnd); sonra sıradaki tur girişi.
//   Final: round → (final-board → (final-say → final-judge)×≤4 → final-reveal)×4 → (final-tie) → podium
// Altın soru açıksa son sorudan önce: leaderboard → golden (giriş ekranı) → countdown → question …

import { randomBytes, randomUUID } from 'node:crypto';
import {
  DIFFICULTY_MULTIPLIER,
  DURATIONS_SEC,
  FINAL_ATTEMPTS,
  FINAL_TURNS,
  HARD_EXTRA_MS,
  NICKNAME_MAX,
  PRESETS,
  QUESTION_COUNTS,
  ROUND_META,
  type Difficulty,
  type ErrorCode,
  type FinalView,
  type HostView,
  type LastResult,
  type Me,
  type NumberKind,
  type NumberReveal,
  type Phase,
  type PlayerPublic,
  type PlayerView,
  type QuestionPublic,
  type RankRow,
  type RoomView,
  type RoundSetting,
  type RoundTag,
  type Settings,
} from '../../shared/protocol.js';
import { GAME_TIMINGS, MAX_PLAYERS_PER_ROOM, NUMBER_DURATION_MS, type GameTimings } from '../config.js';
import { FINAL_MAX_TYPED, attempterFor, finalPoints, hintCells, isFinalCorrect, isValidGuess, pickerFor, revealOrder, scoreNumber, type NumberResult } from './final.js';
import { isTestCategory, numberPool, pickQuestions, playableSubs, shuffle, shuffleOptions, type Question, type QuestionBank, type Rng } from './questionBank.js';
import { defaultRounds, finalBoard, isNormal, lastNormalIndex, numberSubs, pickNumbers, roundAvailable, roundsAreTest, sanitizeRounds } from './rounds.js';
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
  /** Turlu oyunda plan içindeki tur (tek turda -1). */
  round: number;
  /** type=number: doğru cevap (yalnızca sunucuda). */
  number?: { answer: number; kind: NumberKind; unit?: string };
}

interface Answer {
  /** Şık indeksi; sayı tahmininde tahmin edilen sayı. */
  choice: number;
  elapsedMs: number;
}

interface PlannedRound {
  setting: RoundSetting;
  /** Bu turun soruları (this.questions içinde) — final turunda 0. */
  count: number;
}

interface FinalState {
  finalists: [string, string];
  names: Record<string, string>;
  board: { id: string; name: string; available: boolean }[];
  taken: Map<string, string>;
  turn: number;
  q: { id: string; category: string; categoryName: string; text: string; answer: string; aliases: string[]; difficulty: Difficulty; order: number[] } | null;
  attempt: number;
  tries: { by: string; typed: string | null; correct: boolean }[];
  typed: string | null;
  verdict: boolean | null;
  overridden: boolean;
  winner: string | null;
  gained: number;
  tie: boolean;
}

/** Varsayılan: turlu akış (Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final; oynanamayanlar atlanır). Tek tur ayarları: tüm gerçek alt kategoriler, Dengeli, altın soru açık. */
export const DEFAULT_SETTINGS = (bank: QuestionBank): Settings => ({
  mode: 'rounds',
  rounds: defaultRounds(bank, false),
  categories: playableSubs(bank)
    .filter((c) => !c.test && (c.round ?? 'classic') === 'classic')
    .map((c) => c.id),
  questionCount: 10,
  durationSec: 20,
  preset: 'balanced',
  golden: true,
});

/** Tek tur ayar alanları: bunlardan biri mode olmadan gelirse eski (single) moda geçilir. */
const SINGLE_KEYS = ['categories', 'questionCount', 'preset', 'golden'] as const;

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
  /** Mevcut fazın devamı (zamanlayıcı ya da host "devam"). */
  private then: (() => void) | null = null;
  private askedIds = new Set<string>();
  private disposed = false;
  /** Bu oyun test kategorisiyle mi oynanıyor (istatistik yazılmaz, askedIds'e eklenmez). */
  private testGame = false;
  /** Turlu oyunda tur planı (tek turda boş). */
  private plan: PlannedRound[] = [];
  private roundIdx = -1;
  private numberResult: NumberResult | null = null;
  private final: FinalState | null = null;
  private finalTie = false;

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
    if (this.final && this.phase.startsWith('final')) this.broadcast(); // finalist bağlantı durumu tahtada görünür
    return { player, view: this.playerView(player.id, true) };
  }

  setConnected(playerId: string, connected: boolean): void {
    const p = this.players.get(playerId);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    this.emitRoster();
    if (!connected && this.phase === 'question') this.maybeEndEarly();
    if (this.final && this.phase.startsWith('final')) this.broadcast();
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
    const removedRemote = this.remoteId === playerId;
    if (removedRemote) this.remoteId = null;
    this.players.delete(playerId);
    this.tokens.delete(p.token);
    this.answers.delete(playerId);
    this.recomputeRanks(false);
    this.emitRoster();
    if (this.phase === 'question') {
      this.emitAnswered();
      this.maybeEndEarly();
    }
    if (removedRemote) this.broadcast();
  }

  private remoteId: string | null = null;
  private stepId = 0;

  assignRemote(playerId: unknown): void {
    if (playerId !== null && (typeof playerId !== 'string' || !this.players.has(playerId))) throw new RoomError('bad_request');
    this.touch();
    this.remoteId = playerId;
    this.broadcast();
  }

  advance(stepId: unknown, playerId?: string): void {
    this.checkRemote(playerId);
    if (this.isCurrentStep(stepId)) this.skip();
  }

  overrideAt(stepId: unknown, accept: unknown, playerId?: string): void {
    this.checkRemote(playerId);
    if (playerId !== undefined && this.final?.finalists.includes(playerId)) throw new RoomError('unauthorized');
    if (this.isCurrentStep(stepId)) this.finalOverride(accept);
  }

  private checkRemote(playerId?: string): void {
    if (playerId !== undefined && this.remoteId !== playerId) throw new RoomError('unauthorized');
  }

  private isCurrentStep(stepId: unknown): boolean {
    if (typeof stepId !== 'number' || !Number.isSafeInteger(stepId) || stepId < 0 || stepId > this.stepId) throw new RoomError('bad_request');
    return stepId === this.stepId;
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
    if (patch.mode !== undefined) {
      if (patch.mode !== 'single' && patch.mode !== 'rounds') throw new RoomError('bad_request');
      next.mode = patch.mode;
    } else if (SINGLE_KEYS.some((k) => patch[k] !== undefined)) {
      // Eski istemci/akış: tek tur ayarı gönderildi → tek turluk oyun
      next.mode = 'single';
    }
    if (patch.rounds !== undefined) {
      const r = sanitizeRounds(this.bank, patch.rounds);
      if (typeof r === 'string') throw new RoomError(r);
      next.rounds = r;
    }
    if (patch.categories !== undefined) {
      if (!Array.isArray(patch.categories)) throw new RoomError('bad_request');
      // Yalnızca seçilebilir alt kategoriler ("yakında" olanlar ve üst kategori id'leri yok sayılır)
      // Final kategorileri tek turda sorulamaz (şıksız final soruları)
      const known = new Set(playableSubs(this.bank).filter((c) => c.round !== 'final').map((c) => c.id));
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
    if (!this.players.size) throw new RoomError('no_players');
    if (this.settings.mode === 'rounds') return this.startRounds();
    if (!this.settings.categories.length) throw new RoomError('no_categories');
    this.testGame = this.settings.categories.every((c) => isTestCategory(this.bank, c));
    const { questions: picked, golden } = pickQuestions(this.bank, this.settings.categories, this.settings.questionCount, this.askedIds, this.rng, {
      preset: this.settings.preset,
      golden: this.settings.golden,
    });
    if (!picked.length) throw new RoomError('no_categories');
    this.plan = [];
    this.questions = picked.map((q, i) => this.live(q, i, picked.length, golden && i === picked.length - 1, -1));
    this.beginGame();
    this.nextQuestion();
  }

  /** Turlu oyun: tüm turların soruları baştan seçilir (aynı oyunda tekrar yok), sonra ilk tur girişi. */
  private startRounds(): void {
    const rounds = this.settings.rounds;
    if (!rounds.length) throw new RoomError('no_categories');
    const test = roundsAreTest(this.bank, rounds);
    const lastNormal = lastNormalIndex(rounds);
    const avoid = new Set(this.askedIds);
    const perRound: Question[][] = [];
    const goldenRound: boolean[] = [];
    for (const [r, setting] of rounds.entries()) {
      let qs: Question[] = [];
      let golden = false;
      if (isNormal(setting.kind)) {
        if (!setting.categories.length) throw new RoomError('no_categories');
        const picked = pickQuestions(this.bank, setting.categories, setting.count, avoid, this.rng, { preset: setting.preset, golden: r === lastNormal && setting.golden });
        qs = picked.questions;
        golden = picked.golden;
      } else if (setting.kind === 'number') {
        qs = pickNumbers(numberPool(this.bank, numberSubs(this.bank, test)), setting.count, avoid, this.rng);
      } else if (!roundAvailable(this.bank, 'final', test)) throw new RoomError('round_unavailable');
      if (setting.kind !== 'final' && !qs.length) throw new RoomError('round_unavailable');
      qs.forEach((q) => avoid.add(q.id));
      perRound.push(qs);
      goldenRound.push(golden);
    }
    this.testGame = test;
    this.plan = rounds.map((setting, r) => ({ setting, count: perRound[r]!.length }));
    const total = perRound.reduce((s, l) => s + l.length, 0);
    this.questions = [];
    perRound.forEach((qs, r) => qs.forEach((q, k) => this.questions.push(this.live(q, this.questions.length, total, goldenRound[r]! && k === qs.length - 1, r, k, qs.length))));
    this.beginGame();
    this.roundIdx = -1;
    this.nextRound();
  }

  /** Sunucuda tutulan soru: şıklar bir kez karıştırılır, tüm oyuncular aynı sırayı görür. */
  private live(q: Question, i: number, total: number, golden: boolean, round: number, inRound = i, roundSize = total): LiveQuestion {
    const names = new Map(this.bank.categories.map((c) => [c.id, c.name]));
    const isNumber = q.type === 'number';
    const { options, answerIndex } = isNumber ? { options: [], answerIndex: -1 } : shuffleOptions(q, this.rng);
    // Test oyunları "daha önce soruldu" hafızasını etkilemez
    if (!this.testGame) this.askedIds.add(q.id);
    const baseMs = isNumber ? NUMBER_DURATION_MS : this.settings.durationSec * 1000;
    const pub: QuestionPublic = {
      index: i,
      total,
      category: q.category,
      categoryName: names.get(q.category) ?? q.category,
      type: q.type,
      difficulty: q.difficulty,
      golden,
      text: q.question,
      options,
      durationMs: baseMs + (q.difficulty === 'hard' ? HARD_EXTRA_MS : 0),
      ...(q.type === 'flag' && q.flag ? { flag: q.flag } : {}),
      ...(q.type === 'emoji' && q.emoji ? { emoji: q.emoji } : {}),
      ...(q.type === 'image' && q.imageUrl ? { image: q.imageUrl, ...(q.imageFocus ? { imageFocus: q.imageFocus } : {}) } : {}),
      ...(q.type === 'lyric' && q.lyric ? { lyric: q.lyric } : {}),
      ...(isNumber ? { kind: q.kind!, ...(q.unit ? { unit: q.unit } : {}) } : {}),
    };
    if (round >= 0) pub.round = this.roundTag(round, inRound, roundSize);
    return {
      id: q.id,
      answerIndex,
      difficulty: q.difficulty,
      readMs: Math.round(readMsFor(q.type, q.question, q.lyric ?? '') * (this.timings.readScale ?? 1)),
      public: pub,
      round,
      ...(q.explanation ? { explanation: q.explanation } : {}),
      ...(isNumber ? { number: { answer: q.answer as number, kind: q.kind!, ...(q.unit ? { unit: q.unit } : {}) } } : {}),
    };
  }

  /** qOf: turun gerçekten seçilen soru sayısı (havuz yetmediyse istenenden az olabilir). */
  private roundTag(r: number, qNo: number, qOf: number): RoundTag {
    const s = this.settings.rounds[r]!;
    return { no: r + 1, of: this.settings.rounds.length, kind: s.kind, name: ROUND_META[s.kind].name, qNo: qNo + 1, qOf };
  }

  private beginGame(): void {
    for (const p of this.players.values()) this.resetScore(p);
    this.recomputeRanks(false);
    this.index = -1;
    this.final = null;
    this.finalTie = false;
    this.numberResult = null;
  }

  private resetScore(p: Player): void {
    p.score = 0;
    p.streak = 0;
    p.correct = 0;
    p.timeMs = 0;
    p.last = null;
    p.prevRank = null;
  }

  /** Host "devam": mevcut fazı erken bitirir. Kategori seçimi ve yazma beklemesi atlanamaz. */
  skip(): void {
    this.touch();
    if (this.phase === 'question') return this.endQuestion();
    const fn = this.then;
    if (!fn) throw new RoomError('wrong_phase');
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.then = null;
    fn();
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
    this.plan = [];
    this.roundIdx = -1;
    this.final = null;
    this.finalTie = false;
    this.index = -1;
    this.setPhase('lobby', 0);
  }

  /** Ortak kabul kontrolleri (şık ve sayı tahmini). */
  private acceptCheck(playerId: string, index: unknown): number {
    const now = this.clock.now();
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
    return Math.min(elapsed, durationMs);
  }

  answer(playerId: string, index: unknown, choice: unknown): void {
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('invalid_token');
    const q = this.questions[this.index];
    if (q?.number && index === this.index) throw new RoomError('bad_request');
    const optCount = q?.public.options.length ?? 0;
    if (!Number.isInteger(choice) || (choice as number) < 0 || (choice as number) >= Math.max(optCount, 1)) throw new RoomError('bad_request');
    const elapsedMs = this.acceptCheck(playerId, index);
    this.answers.set(playerId, { choice: choice as number, elapsedMs });
    this.emitAnswered();
    this.maybeEndEarly();
  }

  /** Sayı tahmini: tek onaylı tahmin. Herkes onaylayınca reveal (cevaplar aynı anda açılır). */
  guess(playerId: string, index: unknown, value: unknown): void {
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('invalid_token');
    const q = this.questions[this.index];
    if (index === this.index && q && !q.number) throw new RoomError('bad_request');
    if (!isValidGuess(value)) throw new RoomError('bad_request');
    const elapsedMs = this.acceptCheck(playerId, index);
    this.answers.set(playerId, { choice: value, elapsedMs });
    this.emitAnswered();
    this.maybeEndEarly();
  }

  private nextQuestion(): void {
    this.index++;
    if (this.index >= this.questions.length) return this.plan.length ? this.nextRound() : this.toPodium();
    this.answers.clear();
    // Altın soru: önce kısa giriş ekranı (host "devam" ile geçilir), sonra her zamanki geri sayım
    if (this.questions[this.index]!.public.golden) return this.setPhase('golden', 0, () => this.beginCountdown());
    this.beginCountdown();
  }

  private beginCountdown(): void {
    this.setPhase('countdown', 0, () => this.beginReading());
  }

  /** Okuma kilidi: soru şıksız görünür; host "devam" edince şıklar açılır ve süre o an başlar. */
  private beginReading(): void {
    this.answers.clear();
    const readMs = this.questions[this.index]!.readMs;
    // readScale=0 (test/simülasyon): okuma fazı atlanır, doğrudan soruya geçilir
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
    this.setPhase('reveal', 0, () => this.afterReveal());
  }

  private scoreQuestion(): void {
    const q = this.questions[this.index];
    if (!q) return;
    if (q.number) return this.scoreNumberQuestion(q);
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

  /** Sayı tahmini: kazanan hepsini alır; seri ne bozulur ne artar, hız puanı yok. */
  private scoreNumberQuestion(q: LiveQuestion): void {
    const { answer, kind } = q.number!;
    const guesses = [...this.answers].filter(([id]) => this.players.has(id)).map(([id, a]) => ({ id, value: a.choice }));
    const res = scoreNumber(guesses, answer, kind, q.difficulty);
    this.numberResult = res;
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const winner = res.winners.includes(p.id);
      const points = winner ? res.points : 0;
      p.score += points;
      if (winner) p.correct++;
      p.last = {
        choice: null,
        correct: winner,
        speed: 0,
        points,
        bonus: 0,
        gained: points,
        multiplier: (winner && res.exact ? 2 : 1) * DIFFICULTY_MULTIPLIER[q.difficulty],
        difficulty: q.difficulty,
        tf: false,
        golden: false,
        number: { guess: a?.choice ?? null, diff: a ? Math.abs(a.choice - answer) : null, winner, exact: winner && res.exact, winnerDiff: res.winnerDiff },
      };
    }
    this.recomputeRanks(true);
    this.recordStats(q.id, res.winners.length);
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
    if (!this.plan.length) {
      if (this.index >= this.questions.length - 1) return this.toPodium();
      return this.setPhase('leaderboard', 0, () => this.nextQuestion());
    }
    if (!this.isLastInRound()) return this.setPhase('leaderboard', 0, () => this.nextQuestion());
    // Turun sonu: genel sıralama, ardından sıradaki tur (son turdan sonra podyum)
    if (this.roundIdx >= this.plan.length - 1) return this.toPodium();
    this.setPhase('leaderboard', 0, () => this.nextRound());
  }

  private isLastInRound(): boolean {
    const cur = this.questions[this.index];
    const nxt = this.questions[this.index + 1];
    return !!cur && (!nxt || nxt.round !== cur.round);
  }

  private nextRound(): void {
    this.roundIdx++;
    const r = this.plan[this.roundIdx];
    if (!r) return this.toPodium();
    if (r.setting.kind === 'final' && !this.setupFinal()) return this.toPodium();
    this.setPhase('round', 0, () => (r.setting.kind === 'final' ? this.beginFinalBoard() : this.nextQuestion()));
  }

  // ---------------------------------------------------------------- final

  /** İlk iki kişi finale kalır (sıralama kuralı beraberliği bozar); en az iki oyuncu ve dört kategori gerekir. */
  private setupFinal(): boolean {
    const ranked = this.ranked();
    if (ranked.length < 2) return false;
    const board = finalBoard(this.bank, this.testGame).map((c) => ({ id: c.id, name: c.name, available: c.count > 0 }));
    if (board.filter((c) => c.available).length < FINAL_TURNS) return false;
    const [a, b] = [ranked[0]!, ranked[1]!];
    this.final = {
      finalists: [a.id, b.id],
      names: { [a.id]: a.nickname, [b.id]: b.nickname },
      board,
      taken: new Map(),
      turn: 0,
      q: null,
      attempt: 0,
      tries: [],
      typed: null,
      verdict: null,
      overridden: false,
      winner: null,
      gained: 0,
      tie: false,
    };
    return true;
  }

  private beginFinalBoard(): void {
    const f = this.final!;
    if (f.turn >= FINAL_TURNS) return this.finishFinal();
    f.q = null;
    f.attempt = 0;
    f.tries = [];
    f.typed = null;
    f.verdict = null;
    f.winner = null;
    f.gained = 0;
    this.setPhase('final-board', 0);
  }

  private picker(): string {
    return pickerFor(this.final!.turn, this.final!.finalists);
  }

  private attempter(): string {
    const f = this.final!;
    const picker = this.picker();
    return attempterFor(f.attempt, picker, f.finalists.find((id) => id !== picker)!);
  }

  /** Kategori seçimi: sırası gelen finalist (ya da host onun yerine). Kategoriden rastgele bir soru gelir. */
  finalPick(by: string | 'host', category: unknown): void {
    this.touch();
    const f = this.final;
    if (this.phase !== 'final-board' || !f) throw new RoomError('wrong_phase');
    if (by !== 'host' && by !== this.picker()) throw new RoomError('not_your_turn');
    const cell = f.board.find((c) => c.id === category);
    if (!cell || !cell.available || f.taken.has(cell.id)) throw new RoomError('bad_request');
    const list = this.bank.byCategory.get(cell.id) ?? [];
    const fresh = list.filter((q) => !this.askedIds.has(q.id));
    const q = shuffle(fresh.length ? fresh : list, this.rng)[0]!;
    if (!this.testGame) this.askedIds.add(q.id);
    f.taken.set(cell.id, this.picker());
    f.q = { id: q.id, category: cell.id, categoryName: cell.name, text: q.question, answer: q.answer as string, aliases: q.aliases ?? [], difficulty: q.difficulty, order: revealOrder(q.answer as string, this.rng) };
    f.attempt = 0;
    f.tries = [];
    this.beginSay();
  }

  private beginSay(): void {
    const f = this.final!;
    f.typed = null;
    f.verdict = null;
    f.overridden = false;
    this.setPhase('final-say', 0);
  }

  /** Sırası gelen finalist söylediğini yazar; otomatik kontrol, host override edebilir. Süre yok. */
  finalAnswer(playerId: string, text: unknown): void {
    this.touch();
    const f = this.final;
    if (this.phase !== 'final-say' || !f?.q) throw new RoomError('wrong_phase');
    if (playerId !== this.attempter()) throw new RoomError('not_your_turn');
    if (typeof text !== 'string') throw new RoomError('bad_request');
    const typed = text.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!typed || [...typed].length > FINAL_MAX_TYPED) throw new RoomError('bad_request');
    f.typed = typed;
    f.verdict = isFinalCorrect(typed, f.q.answer, f.q.aliases);
    f.overridden = false;
    this.judge();
  }

  /** Host kararı: final-say'de (yazmadan, sözlü cevaba) ya da final-judge'da otomatik kararı değiştirir. */
  finalOverride(accept: unknown): void {
    this.touch();
    const f = this.final;
    if (typeof accept !== 'boolean') throw new RoomError('bad_request');
    if (!f?.q || (this.phase !== 'final-say' && this.phase !== 'final-judge')) throw new RoomError('wrong_phase');
    f.verdict = accept;
    f.overridden = true;
    this.judge();
  }

  private judge(): void {
    this.setPhase('final-judge', 0, () => this.resolveAttempt());
  }

  private resolveAttempt(): void {
    const f = this.final!;
    const by = this.attempter();
    f.tries.push({ by, typed: f.typed, correct: !!f.verdict });
    if (f.verdict) {
      const points = finalPoints(f.attempt);
      const p = this.players.get(by);
      if (p) {
        p.score += points;
        p.correct++;
        p.last = { choice: null, correct: true, speed: 0, points, bonus: 0, gained: points, multiplier: 1, difficulty: f.q!.difficulty, tf: false, golden: false };
      }
      f.winner = by;
      f.gained = points;
      this.recomputeRanks(true);
      return this.finalReveal();
    }
    if (f.attempt < FINAL_ATTEMPTS - 1) {
      f.attempt++;
      return this.beginSay();
    }
    f.winner = null;
    f.gained = 0;
    this.finalReveal();
  }

  private finalReveal(): void {
    this.setPhase('final-reveal', 0, () => {
      this.final!.turn++;
      this.beginFinalBoard();
    });
  }

  private finishFinal(): void {
    const f = this.final!;
    const [a, b] = f.finalists.map((id) => this.players.get(id)?.score ?? -1);
    f.tie = a === b && a! >= 0;
    this.finalTie = f.tie;
    if (f.tie) return this.setPhase('final-tie', 0, () => this.toPodium());
    this.toPodium();
  }

  private toPodium(): void {
    this.setPhase('podium', 0);
  }

  /**
   * Faz değişimi. `then` yalnızca elle ilerlemede (skip) çağrılan devamdır;
   * yalnızca `timerMs` verilirse ek otomatik ilerleme zamanlayıcısı kurulur (soru fazı).
   */
  private setPhase(phase: Phase, visibleMs: number, then?: () => void, timerMs?: number): void {
    if (this.disposed) return;
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.then = then ?? null;
    this.phase = phase;
    this.stepId++;
    this.phaseEndsAt = this.clock.now() + visibleMs;
    if (then && timerMs !== undefined) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        this.then = null;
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

  /** Podyum sıralaması; final berabere bittiyse iki finalist de 1. */
  private podiumRows(): RankRow[] {
    const rows = this.ranked().map((p) => this.row(p));
    if (!this.finalTie || !this.final) return rows;
    const ids = new Set(this.final.finalists);
    const top = rows.filter((r) => ids.has(r.id)).map((r) => ({ ...r, rank: 1 }));
    return [...top, ...rows.filter((r) => !ids.has(r.id))];
  }

  roster(): PlayerPublic[] {
    return [...this.players.values()]
      .sort((a, b) => a.joinOrder - b.joinOrder)
      .map((p) => ({ id: p.id, nickname: p.nickname, connected: p.connected, score: p.score }));
  }

  private remaining(): number {
    return Math.max(0, Math.round(this.phaseEndsAt - this.clock.now()));
  }

  private numberReveal(q: LiveQuestion): NumberReveal {
    const { answer, kind, unit } = q.number!;
    const res = this.numberResult;
    const guesses = [...this.answers]
      .filter(([id]) => this.players.has(id))
      .map(([id, a]) => ({ id, nickname: this.players.get(id)!.nickname, value: a.choice, diff: Math.abs(a.choice - answer), winner: !!res?.winners.includes(id) }))
      .sort((a, b) => a.value - b.value);
    return { answer, kind, ...(unit ? { unit } : {}), exact: !!res?.exact, points: res?.points ?? 0, guesses };
  }

  private finalView(): FinalView {
    const f = this.final!;
    const picker = this.picker();
    const reveal = this.phase === 'final-reveal';
    const judged = this.phase === 'final-judge' || reveal;
    return {
      finalists: f.finalists.map((id) => {
        const p = this.players.get(id);
        return { id, nickname: p?.nickname ?? f.names[id]!, score: p?.score ?? 0, connected: !!p?.connected };
      }),
      board: f.board.map((c) => ({ id: c.id, name: c.name, taken: f.taken.has(c.id), available: c.available, ...(f.taken.has(c.id) ? { by: f.taken.get(c.id)! } : {}) })),
      turn: Math.min(f.turn, FINAL_TURNS - 1),
      turns: FINAL_TURNS,
      picker,
      attempt: f.attempt,
      attempter: this.attempter(),
      points: finalPoints(f.attempt),
      tries: f.tries,
      ...(f.q ? { question: { category: f.q.category, categoryName: f.q.categoryName, text: f.q.text, difficulty: f.q.difficulty } } : {}),
      // Cevap yalnızca final-reveal'de gider; ipucu kutuları 2. denemeden itibaren
      ...(f.q ? { hint: hintCells(f.q.answer, f.q.order, f.attempt, reveal) } : {}),
      ...(judged ? { typed: f.typed ?? undefined, verdict: !!f.verdict, overridden: f.overridden } : {}),
      ...(reveal && f.q ? { answer: f.q.answer, winner: f.winner, gained: f.gained } : {}),
      ...(this.phase === 'final-tie' ? { tie: true } : {}),
    };
  }

  /**
   * Faz görünümü. `full=true` yeniden bağlanma içindir: reveal fazında soru metni de eklenir.
   * Soru fazında answerIndex ASLA eklenmez; doğru cevap yalnızca reveal'de gider.
   */
  view(full = false): RoomView {
    const owner = this.remoteId && this.players.get(this.remoteId);
    const base = { code: this.code, players: this.players.size, stepId: this.stepId, remote: owner ? { id: owner.id, nickname: owner.nickname } : null };
    const q = this.questions[this.index];
    const round = q?.public.round ? { round: q.public.round } : {};
    switch (this.phase) {
      case 'lobby':
        return { ...base, phase: 'lobby', settings: this.settings, roster: this.roster() };
      case 'round': {
        const s = this.plan[this.roundIdx]!.setting;
        const f = this.final;
        return {
          ...base,
          phase: 'round',
          round: {
            no: this.roundIdx + 1,
            of: this.plan.length,
            kind: s.kind,
            name: ROUND_META[s.kind].name,
            rule: ROUND_META[s.kind].rule,
            count: s.kind === 'final' ? FINAL_TURNS : this.plan[this.roundIdx]!.count,
            ...(s.kind === 'final' && f ? { finalists: f.finalists.map((id) => ({ id, nickname: this.players.get(id)?.nickname ?? f.names[id]!, score: this.players.get(id)?.score ?? 0 })) } : {}),
          },
          remainingMs: this.remaining(),
        };
      }
      case 'golden':
        return { ...base, phase: 'golden', index: this.index, total: this.questions.length, remainingMs: this.remaining(), ...round };
      case 'countdown': {
        const preload = q?.public.flag ? { flag: q.public.flag } : q?.public.image ? { image: q.public.image } : null;
        return {
          ...base,
          phase: 'countdown',
          index: this.index,
          total: this.questions.length,
          categoryName: q?.public.categoryName ?? '',
          golden: !!q?.public.golden,
          remainingMs: this.remaining(),
          ...round,
          ...(preload ? { preload } : {}),
        };
      }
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
        if (!q!.number) for (const a of this.answers.values()) counts[a.choice]!++;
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
          ...round,
          ...(q!.number ? { number: this.numberReveal(q!) } : {}),
        };
      }
      case 'leaderboard': {
        const roundEnd = this.plan.length > 0 && this.isLastInRound();
        const nextFinal = roundEnd && this.plan[this.roundIdx + 1]?.setting.kind === 'final';
        return {
          ...base,
          phase: 'leaderboard',
          index: this.index,
          total: this.questions.length,
          top: this.ranked().slice(0, 5).map((p) => this.row(p)),
          remainingMs: this.remaining(),
          ...round,
          ...(roundEnd ? { roundEnd: true } : {}),
          ...(nextFinal && this.players.size >= 2 ? { finalists: this.ranked().slice(0, 2).map((p) => p.id) } : {}),
        };
      }
      case 'final-board':
      case 'final-say':
      case 'final-judge':
      case 'final-reveal':
      case 'final-tie':
        return { ...base, phase: this.phase, final: this.finalView(), remainingMs: this.remaining() };
      case 'podium':
        return { ...base, phase: 'podium', ranking: this.podiumRows(), total: this.questions.length, ...(this.finalTie ? { finalTie: true } : {}) };
    }
  }

  hostView(full = true): HostView {
    return this.view(full);
  }

  playerView(playerId: string, full = false): PlayerView {
    const p = this.players.get(playerId);
    if (!p) throw new RoomError('invalid_token');
    const isNumber = !!this.questions[this.index]?.number;
    const mine = this.phase === 'question' ? this.answers.get(p.id) : undefined;
    const me: Me = {
      id: p.id,
      nickname: p.nickname,
      score: p.score,
      rank: p.rank,
      streak: p.streak,
      answered: !isNumber ? (mine?.choice ?? null) : null,
      ...(isNumber && this.phase === 'question' ? { guess: mine?.choice ?? null } : {}),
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
