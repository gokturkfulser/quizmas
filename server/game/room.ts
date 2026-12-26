// Oda state machine: transport'tan bağımsız, saat ve zamanlayıcı enjekte edilir (testler için).
// Tek tur (single, eski mod): lobby → (countdown → question → reveal → leaderboard)×N → podium → (again) lobby
// Turlu (rounds, varsayılan): lobby → [round → (countdown → … → leaderboard)×N]×tur → (final) → podium
//   Turun son sorusundan sonraki leaderboard "genel sıralama"dır (roundEnd); sonra sıradaki tur girişi.
//   Final: round → (final-board → (final-say → final-judge)×≤4 → final-reveal)×4 → (final-tie) → podium
// Altın soru açıksa son sorudan önce: leaderboard → golden (giriş ekranı) → countdown → question …
// Sosyal turlar (whose / majority) aynı soru akışını kullanır; soruları tur girişinde oluşturulur (oyuncu cevapları ve isimleri o an alınır).
//   Kim Yazdı? cevapları yalnızca bellekte (this.whose) durur: log, istatistik ve geçmiş dosyasına yazılmaz; oda kapanınca silinir.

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
  SOCIAL_MIN_PLAYERS,
  WHOSE_PROMPTS,
  isSocialKind,
  type Difficulty,
  type ErrorCode,
  type FinalView,
  type HostView,
  type LastResult,
  type Me,
  type NumberKind,
  type NumberReveal,
  type NumberStage,
  NUMBER_ANIM_MS,
  type Phase,
  type PlayerPublic,
  type PlayerView,
  type QuestionPublic,
  type RankRow,
  type RoomView,
  type RoundSetting,
  type RoundTag,
  type Settings,
  type SocialKind,
  type SocialLobby,
  type SocialReveal,
  type WhoseMe,
} from '../../shared/protocol.js';
import { GAME_TIMINGS, MAX_PLAYERS_PER_ROOM, type GameTimings } from '../config.js';
import { FINAL_MAX_TYPED, attempterFor, finalPoints, hintCells, isFinalCorrect, isValidGuess, pickerFor, revealOrder, scoreNumber, type NumberResult } from './final.js';
import { isTestCategory, numberPool, pickQuestions, playableSubs, shuffle, shuffleOptions, type Question, type QuestionBank, type Rng } from './questionBank.js';
import { FINAL_MIN_OPEN, capYears, defaultRounds, enforceExclusive, finalCandidates, isNormal, pickFinalBoard, lastNormalIndex, numberSubs, pickNumbers, roundAvailable, roundsAreTest, sanitizeRounds } from './rounds.js';
import { POINTS } from '../../shared/points.js';
import { QUIPS, QuipDeck, fillName, type Headline, type TvQuipKind } from '../../shared/quips.js';
import { chooseEvent, findEvents, headlineFor, numberComment, type AnnounceEvent } from './announcer.js';
import { assignRanks, compareStandings, multiplierFor, questionPoints, streakBonus } from './scoring.js';
import { nullStats, type StatsSink } from './stats.js';
import { EMPTY_SOCIAL, TEST_SOCIAL, amongChoiceSets, cleanAnswer, contentReady, majorityMix, pickFresh, pickWhoseItems, roundStatus, scoreMajority, scoreWhose, testModeOn, whoseChoices, type SocialContent } from './social.js';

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
  toHost(event: 'answered', payload: { count: number; total: number; ids?: string[] }): void;
  toPlayer(playerId: string, event: 'state', payload: PlayerView): void;
  toPlayers(event: 'roster', payload: PlayerPublic[]): void;
  toPlayers(event: 'answered', payload: { count: number; total: number }): void;
  toPlayer(playerId: string, event: 'kicked'): void;
  shown?(questionId: string): void;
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
  /** Beraberlik bozma: doğru cevap sayısı ve zor doğru sayısı. */
  correct: number;
  hardCorrect: number;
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
  explanation?: string;
  /** Turlu oyunda plan içindeki tur (tek turda -1). */
  round: number;
  /** type=number: doğru cevap (yalnızca sunucuda). */
  number?: { answer: number; kind: NumberKind; unit?: string };
  /** Sosyal tur sorusu (sahip kimliği yalnızca sunucuda; reveal'e kadar istemciye gitmez). */
  social?:
    | { kind: 'whose'; ownerId: string; ownerNickname: string; text: string; skipped?: boolean; mystery?: boolean }
    | { kind: 'majority'; among: boolean; winners?: number[]; points?: number };
  /** Sosyal tur yer tutucusu: soru tur girişinde oluşturulur. */
  placeholder?: SocialKind;
  /** Oynanmayacak (cevap yetmedi ya da cevabın sahibi odadan çıktı). */
  dropped?: boolean;
}

interface WhoseEntry {
  /** Bu oyuncunun 3 kişisel sorusu (içerik id'leri; "değiştir" ile değişebilir). */
  prompts: string[];
  answers: (string | null)[];
  swapped: boolean[];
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
  historyMode: 'unseen',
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
  /** Sayı açılışının adımı (yalnız sayı sorusunun reveal fazında). */
  private numberStage: NumberStage | null = null;
  /** Eğlenceli yazılar: oyun boyunca tekrarsız seçim; adım başına tek yazı (önbellek). */
  private quipDeck: QuipDeck | null = null;
  private quipCache: { step: number; text: string | null } | null = null;
  /** Spiker: oyuncu başına soru geçmişi (bildi mi, soru sonrası sıra), son duyuru ve bu sorunun başlığı. */
  private annHist = new Map<string, { correct: boolean; rank: number }[]>();
  private lastAnn: { type: AnnounceEvent['type']; id?: string } | null = null;
  private headline: Headline | null = null;
  private numberNote: Headline | null = null;
  private numberCountAt = 0;
  private final: FinalState | null = null;
  private finalTie = false;
  /** Host hafızası yoksa (test / host'suz oda): son finalde seçilen kategoriler bu odada tutulur. */
  private lastFinalLocal: string[] = [];
  private finalistTiebreakDone = false;
  /** Kim Yazdı?: herkese aynı gelen 3 kişisel soru (id). */
  private whosePrompts: string[] = [];
  /** Kim Yazdı? cevapları — YALNIZCA bellekte. */
  private whose = new Map<string, WhoseEntry>();
  /** Kim Yazdı? turu başladı: cevaplar kilitlendi. */
  private whoseLocked = false;

  constructor(
    code: string,
    private bank: QuestionBank,
    private sink: RoomSink,
    private clock: Clock = realClock,
    private timings: GameTimings = GAME_TIMINGS,
    private rng: Rng = Math.random,
    private stats: StatsSink = nullStats,
    readonly hostKey?: string,
    private history: () => ReadonlyMap<string, string> = () => new Map(),
    /** Host'un son oyununda finalistlerin seçtiği final kategorileri (kalıcı; yoksa oda içinde tutulur). */
    private finalMemory?: { get: () => readonly string[]; set: (ids: string[]) => void },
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
      hardCorrect: 0,
      joinOrder: this.joinCounter++,
      last: null,
      prevRank: null,
      rank: this.players.size + 1,
    };
    this.players.set(player.id, player);
    this.tokens.set(player.token, player.id);
    if (this.phase === 'question') this.emitAnswered();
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
    if (this.phase === 'question') this.emitAnswered();
    if (this.final && this.phase.startsWith('final')) this.broadcast(); // finalist bağlantı durumu tahtada görünür
    return { player, view: this.playerView(player.id, true) };
  }

  setConnected(playerId: string, connected: boolean): void {
    const p = this.players.get(playerId);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    this.emitRoster();
    if (this.phase === 'question') {
      this.emitAnswered();
      if (!connected) this.maybeEndEarly();
    }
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
    this.whose.delete(playerId);
    this.recomputeRanks(false);
    this.emitRoster();
    if (this.phase === 'lobby' && this.hasWhoseRound()) this.broadcast();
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
      this.checkSocialRounds(r, next);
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
    if (patch.historyMode !== undefined) {
      if (patch.historyMode !== 'unseen' && patch.historyMode !== 'all') throw new RoomError('bad_request');
      next.historyMode = patch.historyMode;
    }
    if (patch.finalOff !== undefined) {
      if (!Array.isArray(patch.finalOff) || patch.finalOff.some((x) => typeof x !== 'string')) throw new RoomError('bad_request');
      const known = new Set(finalCandidates(this.bank, false).map((c) => c.id));
      const off = [...new Set(patch.finalOff.filter((x) => known.has(x)))];
      if (finalCandidates(this.bank, false, new Set(off)).length < FINAL_MIN_OPEN) throw new RoomError('final_min');
      next.finalOff = off;
    }
    if (patch.recordGame !== undefined) {
      if (typeof patch.recordGame !== 'boolean') throw new RoomError('bad_request');
      next.recordGame = patch.recordGame;
    }
    this.settings = next;
    if (this.hasWhoseRound()) this.ensurePrompts();
    if (this.phase === 'lobby') this.broadcast();
    return next;
  }

  /** Sosyal tur ancak env "on" ise ve içeriği varsa eklenebilir. */
  private checkSocialRounds(rounds: readonly RoundSetting[], settings: Settings = this.settings): void {
    for (const r of rounds) {
      if (!isSocialKind(r.kind)) continue;
      if (roundStatus(r.kind) !== 'on') throw new RoomError('round_soon');
      if (!contentReady(this.socialContent(settings), r.kind)) throw new RoomError('round_unavailable');
    }
  }

  // ---------------------------------------------------------------- oyun akışı

  start(): void {
    this.touch();
    if (this.phase !== 'lobby') throw new RoomError('wrong_phase');
    this.quipDeck = new QuipDeck(this.rng);
    this.quipCache = null;
    this.annHist.clear();
    this.lastAnn = null;
    this.headline = null;
    this.numberNote = null;
    if (!this.players.size) throw new RoomError('no_players');
    if (this.settings.mode === 'rounds') return this.startRounds();
    if (!this.settings.categories.length) throw new RoomError('no_categories');
    this.testGame = this.settings.categories.every((c) => isTestCategory(this.bank, c));
    const first = pickQuestions(this.bank, this.settings.categories, this.settings.questionCount, this.askedIds, this.rng, {
      preset: this.settings.preset,
      golden: this.settings.golden,
      seen: this.seen(),
    });
    // aynı oyunda birlikte çıkmayacak gruplar
    const pickedQs = enforceExclusive(first.questions, (q) => this.bank.byCategory.get(q.category) ?? [], this.bank.exclusive, new Set(), new Set(), this.askedIds, this.rng, this.seen());
    const picked = pickedQs;
    const golden = first.golden && !!pickedQs.length && pickedQs.at(-1)!.difficulty !== 'easy';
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
    if (rounds.some((r) => isSocialKind(r.kind))) {
      this.checkSocialRounds(rounds);
      if (this.players.size < SOCIAL_MIN_PLAYERS) throw new RoomError('not_enough_players');
    }
    const test = roundsAreTest(this.bank, rounds);
    const lastNormal = lastNormalIndex(rounds);
    const avoid = new Set(this.askedIds);
    const seen = test ? undefined : this.seen();
    const perRound: Question[][] = [];
    const goldenRound: boolean[] = [];
    // aynı oyunda birlikte çıkmayacak gruplar: oyun boyunca kullanılan grup numaraları
    const usedGroups = new Set<number>();
    const takenIds = new Set<string>();
    for (const [r, setting] of rounds.entries()) {
      let qs: Question[] = [];
      let golden = false;
      if (isNormal(setting.kind)) {
        if (!setting.categories.length) throw new RoomError('no_categories');
        const picked = pickQuestions(this.bank, setting.categories, setting.count, avoid, this.rng, { preset: setting.preset, golden: r === lastNormal && setting.golden, seen });
        qs = enforceExclusive(picked.questions, (q) => this.bank.byCategory.get(q.category) ?? [], this.bank.exclusive, usedGroups, takenIds, avoid, this.rng, seen);
        golden = picked.golden && !!qs.length && qs.at(-1)!.difficulty !== 'easy';
      } else if (setting.kind === 'number') {
        const pool = numberPool(this.bank, numberSubs(this.bank, test));
        qs = capYears(pickNumbers(pool, setting.count, avoid, this.rng, seen), pool, avoid, this.rng, seen);
        qs = enforceExclusive(qs, () => pool.filter((x) => (x as { kind?: string }).kind !== 'year'), this.bank.exclusive, usedGroups, takenIds, avoid, this.rng, seen);
      } else if (isSocialKind(setting.kind)) {
        perRound.push([]);
        goldenRound.push(false);
        continue;
      } else if (!roundAvailable(this.bank, 'final', test)) throw new RoomError('round_unavailable');
      if (setting.kind !== 'final' && !qs.length) throw new RoomError('round_unavailable');
      qs.forEach((q) => (avoid.add(q.id), takenIds.add(q.id)));
      perRound.push(qs);
      goldenRound.push(golden);
    }
    this.testGame = test;
    const sizeOf = (r: number) => (isSocialKind(rounds[r]!.kind) ? rounds[r]!.count : perRound[r]!.length);
    this.plan = rounds.map((setting, r) => ({ setting, count: sizeOf(r) }));
    const total = rounds.reduce((s, _, r) => s + sizeOf(r), 0);
    this.questions = [];
    perRound.forEach((qs, r) => {
      const kind = rounds[r]!.kind;
      // Sosyal tur: yer tutucular (sorular tur girişinde oluşur)
      if (isSocialKind(kind)) for (let k = 0; k < rounds[r]!.count; k++) this.questions.push(this.placeholderQ(kind, this.questions.length, total, r));
      else qs.forEach((q, k) => this.questions.push(this.live(q, this.questions.length, total, goldenRound[r]! && k === qs.length - 1, r, k, qs.length)));
    });
    this.beginGame();
    this.roundIdx = -1;
    this.nextRound();
  }

  /** Sunucuda tutulan soru: şıklar bir kez karıştırılır, tüm oyuncular aynı sırayı görür. */
  private live(q: Question, i: number, total: number, golden: boolean, round: number, inRound = i, roundSize = total): LiveQuestion {
    const names = new Map(this.bank.categories.map((c) => [c.id, c.name]));
    const isNumber = q.type === 'number';
    const { options, answerIndex } = isNumber ? { options: [], answerIndex: -1 } : shuffleOptions(q, this.rng);
    const duration = (round < 0 ? undefined : this.settings.rounds[round]?.durationSec) ?? this.settings.durationSec;
    const baseMs = duration * 1000;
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
      durationMs: baseMs ? baseMs + (q.difficulty === 'hard' ? HARD_EXTRA_MS : 0) : 0,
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
      public: pub,
      round,
      ...(q.explanation ? { explanation: q.explanation } : {}),
      ...(isNumber ? { number: { answer: q.answer as number, kind: q.kind!, ...(q.unit ? { unit: q.unit } : {}) } } : {}),
    };
  }

  private placeholderQ(kind: SocialKind, i: number, total: number, round: number): LiveQuestion {
    return {
      id: `social-${round}-${i}`,
      answerIndex: -1,
      difficulty: 'easy',
      round,
      placeholder: kind,
      public: { index: i, total, category: 'social', categoryName: ROUND_META[kind].name, type: kind, difficulty: 'easy', golden: false, text: '', options: [], durationMs: 0 },
    };
  }

  /** Sosyal soru: hız puanı, zorluk çarpanı ve altın soru yok; süre turun süresi. */
  private socialQ(kind: SocialKind, id: string, i: number, r: number, k: number, n: number, text: string, options: string[], answerIndex: number, pubSocial: QuestionPublic['social'], social: LiveQuestion['social']): LiveQuestion {
    const duration = this.settings.rounds[r]?.durationSec ?? this.settings.durationSec;
    return {
      id,
      answerIndex,
      difficulty: 'easy',
      round: r,
      social,
      public: {
        index: i,
        total: this.questions.length,
        category: 'social',
        categoryName: ROUND_META[kind].name,
        type: kind,
        difficulty: 'easy',
        golden: false,
        text,
        options,
        durationMs: duration * 1000,
        social: pubSocial,
        round: this.roundTag(r, k, n),
      },
    };
  }

  /** Tur girişinde sosyal turun sorularını oluşturur; oynanabilir soru sayısını döndürür. */
  private materializeSocial(r: number): number {
    const slots = this.questions.map((q, i) => ({ q, i })).filter(({ q }) => q.round === r && q.placeholder);
    if (!slots.length) return this.questions.filter((q) => q.round === r && !q.dropped).length;
    const kind = slots[0]!.q.placeholder!;
    const players = [...this.players.values()].sort((a, b) => a.joinOrder - b.joinOrder).map((p) => ({ id: p.id, nickname: p.nickname }));
    const content = this.socialContent();
    const built: LiveQuestion[] = [];
    if (kind === 'whose') {
      this.whoseLocked = true;
      const entries = players.map((p) => {
        const e = this.whose.get(p.id);
        const answers = e ? e.answers.flatMap((a, slot) => (a ? [{ prompt: this.promptText(e.prompts[slot]!), text: a }] : [])) : [];
        return { ownerId: p.id, nickname: p.nickname, answers };
      });
      const items = pickWhoseItems(entries, slots.length, this.rng);
      items.forEach((it, k) => {
        const choices = whoseChoices(players, it.ownerId, this.rng);
        const owner = players.find((p) => p.id === it.ownerId)!;
        built.push(
          this.socialQ('whose', `whose-${r}-${k}`, slots[k]!.i, r, k, items.length, it.prompt, choices.map((c) => c.nickname), choices.findIndex((c) => c.id === it.ownerId), { kind: 'whose', answer: it.text, choices }, { kind: 'whose', ownerId: it.ownerId, ownerNickname: owner.nickname, text: it.text }),
        );
      });
    } else {
      const seen = this.testGame ? undefined : this.seen();
      const mix = majorityMix(content.majority.length, content.among.length, slots.length, this.rng);
      const general = pickFresh(content.majority, mix.filter((m) => m === 'g').length, this.askedIds, this.rng, seen);
      const among = pickFresh(content.among, mix.filter((m) => m === 'a').length, this.askedIds, this.rng, seen);
      const sets = amongChoiceSets(players, among.length, this.rng);
      let g = 0;
      let a = 0;
      mix.forEach((m, k) => {
        if (m === 'g') {
          const q = general[g++]!;
          const options = shuffle(q.options, this.rng);
          built.push(this.socialQ('majority', q.id, slots[k]!.i, r, k, mix.length, q.text, options, -1, { kind: 'majority', among: false }, { kind: 'majority', among: false }));
        } else {
          const q = among[a]!;
          const choices = sets[a++]!;
          built.push(this.socialQ('majority', q.id, slots[k]!.i, r, k, mix.length, q.text, choices.map((c) => c.nickname), -1, { kind: 'majority', among: true, choices }, { kind: 'majority', among: true }));
        }
      });
    }
    slots.forEach(({ i }, k) => {
      this.questions[i] = built[k] ?? { ...this.questions[i]!, placeholder: undefined, dropped: true };
    });
    this.plan[r]!.count = built.length;
    return built.length;
  }

  /** i'den sonraki oynanacak soru (yoksa questions.length). */
  private nextLive(i: number): number {
    let j = i + 1;
    while (j < this.questions.length && this.questions[j]!.dropped) j++;
    return j;
  }

  /** Cevabın sahibi odadan çıktıysa o cevap oynanmaz. */
  private shouldDrop(q: LiveQuestion | undefined): boolean {
    if (!q) return false;
    if (q.social?.kind === 'whose' && !this.players.has(q.social.ownerId)) q.dropped = true;
    return !!q.dropped;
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
    this.finalistTiebreakDone = false;
    this.numberResult = null;
  }

  private resetScore(p: Player): void {
    p.score = 0;
    p.streak = 0;
    p.correct = 0;
    p.hardCorrect = 0;
    p.last = null;
    p.prevRank = null;
  }

  /** Host "devam": mevcut fazı erken bitirir. Kategori seçimi ve yazma beklemesi atlanamaz. */
  skip(): void {
    this.touch();
    const numberReveal = this.phase === 'reveal' && (!!this.numberStage || !!this.questions[this.index]?.social);
    if (this.phase === 'question' || this.phase === 'countdown' || this.phase === 'golden' || (this.phase === 'reveal' && !numberReveal)) throw new RoomError('wrong_phase');
    const fn = this.then;
    if (!fn) throw new RoomError('wrong_phase');
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.then = null;
    fn();
  }

  closeAnswers(stepId: unknown): void {
    if (!this.isCurrentStep(stepId)) return;
    if (this.phase !== 'question') throw new RoomError('wrong_phase');
    this.endQuestion();
  }

  end(): void {
    this.touch();
    if (this.phase === 'lobby' || this.phase === 'podium') throw new RoomError('wrong_phase');
    if (this.phase === 'question') this.scoreQuestion();
    if (this.phase === 'reveal' && this.numberStage === 'guesses') this.scoreNumberQuestion(this.questions[this.index]!);
    this.numberStage = null;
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
    this.clearWhose();
    if (this.hasWhoseRound()) this.ensurePrompts();
    this.setPhase('lobby', 0);
  }

  /** Ortak kabul kontrolleri (şık ve sayı tahmini). */
  private acceptCheck(playerId: string, index: unknown): number {
    const now = this.clock.now();
    if (!Number.isInteger(index)) throw new RoomError('bad_request');
    if (this.answers.has(playerId) && index === this.index) throw new RoomError('already_answered');
    if (this.phase !== 'question' || index !== this.index) {
      throw new RoomError(index === this.index || (index as number) < this.index ? 'too_late' : 'wrong_phase');
    }
    const elapsed = now - this.questionStartedAt;
    const durationMs = this.questions[this.index]!.public.durationMs;
    if (durationMs && elapsed > durationMs + this.timings.answerGraceMs) throw new RoomError('too_late');
    return elapsed;
  }

  answer(playerId: string, index: unknown, choice: unknown): void {
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('invalid_token');
    const q = this.questions[this.index];
    if (q?.number && index === this.index) throw new RoomError('bad_request');
    const optCount = q?.public.options.length ?? 0;
    if (!Number.isInteger(choice) || (choice as number) < 0 || (choice as number) >= Math.max(optCount, 1)) throw new RoomError('bad_request');
    const elapsedMs = this.acceptCheck(playerId, index);
    // Kim Yazdı?: kimse kendi adını seçemez (telefonda "Sen" diye görünür)
    const sq = this.questions[this.index];
    if (sq?.social?.kind === 'whose' && sq.public.social?.kind === 'whose' && sq.public.social.choices[choice as number]?.id === playerId) throw new RoomError('bad_request');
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
    if (q?.public.tiebreak && !q.public.tiebreak.includes(playerId)) throw new RoomError('not_your_turn');
    if (!isValidGuess(value)) throw new RoomError('bad_request');
    const elapsedMs = this.acceptCheck(playerId, index);
    this.answers.set(playerId, { choice: value, elapsedMs });
    this.emitAnswered();
    this.maybeEndEarly();
  }

  private nextQuestion(): void {
    this.index++;
    // düşen soruları (sosyal turda içerik eksikliği, sahibi çıkan cevap) atla
    let skipped = false;
    while (this.index < this.questions.length && this.shouldDrop(this.questions[this.index])) {
      this.index++;
      skipped = true;
    }
    if (this.index >= this.questions.length) return this.plan.length ? this.nextRound() : this.toPodium();
    // Turun kalan soruları düştüyse sıradaki tura geç: indeks yeni turun ilk sorusunun hemen öncesine
    if (skipped && this.plan.length && this.questions[this.index]!.round > this.roundIdx) {
      this.index--;
      return this.nextRound();
    }
    this.answers.clear();
    if (this.questions[this.index]!.public.golden) {
      const ms = this.timings.goldenMs ?? GAME_TIMINGS.goldenMs;
      return this.setPhase('golden', ms, () => this.beginCountdown(), ms);
    }
    this.beginCountdown();
  }

  private beginCountdown(): void {
    const ms = this.timings.countdownMs ?? GAME_TIMINGS.countdownMs;
    this.setPhase('countdown', ms, () => this.beginQuestion(), ms);
  }

  private beginQuestion(): void {
    this.answers.clear();
    const q = this.questions[this.index]!;
    const { durationMs } = q.public;
    this.questionStartedAt = this.clock.now();
    this.setPhase('question', durationMs, () => this.endQuestion(), durationMs ? durationMs + this.timings.answerGraceMs : undefined);
    this.noteShown(q.id);
    if (q.public.tiebreak) this.maybeEndEarly();
  }

  private connectedAnswerers(): Player[] {
    const eligible = this.questions[this.index]?.public.tiebreak;
    return [...this.players.values()].filter((p) => p.connected && (!eligible || eligible.includes(p.id)));
  }

  private maybeEndEarly(): void {
    if (this.phase !== 'question') return;
    if (this.connectedAnswerers().every((p) => this.answers.has(p.id))) this.endQuestion();
  }

  private endQuestion(): void {
    if (this.phase !== 'question') return;
    const q = this.questions[this.index];
    if (q?.number) {
      // Sayı: önce yalnız tahminler; puan ve doğru cevap host "Devam" deyince (sayaç adımı)
      this.numberResult = null;
      this.numberStage = 'guesses';
      return this.setPhase('reveal', 0, () => this.numberStep());
    }
    this.scoreQuestion();
    // Sosyal tur sonucu kendiliğinden geçmez: host ya da kumanda "Devam"a basana kadar kalır
    if (q?.social) return this.setPhase('reveal', 0, () => this.afterReveal());
    const ms = this.timings.revealMs ?? GAME_TIMINGS.revealMs;
    this.setPhase('reveal', ms, () => this.afterReveal(), ms);
  }

  private scoreQuestion(): void {
    const q = this.questions[this.index];
    if (!q) return;
    if (q.social) return this.scoreSocial(q);
    if (q.number) return this.scoreNumberQuestion(q);
    const golden = q.public.golden;
    const type = q.public.type;
    const multiplier = multiplierFor(q.difficulty, golden, type);
    let correctCount = 0;
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const correct = !!a && a.choice === q.answerIndex;
      if (correct) correctCount++;
      const points = questionPoints(correct, q.difficulty, golden, type);
      const broken = !correct && p.streak >= 3 ? p.streak : 0;
      p.streak = correct ? p.streak + 1 : 0;
      const bonus = correct ? streakBonus(p.streak) : 0;
      p.score += points + bonus;
      if (correct) {
        p.correct++;
        if (q.difficulty === 'hard') p.hardCorrect++;
      }
      p.last = { choice: a?.choice ?? null, correct, points, bonus, gained: points + bonus, multiplier, difficulty: q.difficulty, tf: type === 'tf', golden, ...(broken ? { brokenStreak: broken } : {}) };
    }
    this.recomputeRanks(true);
    this.recordStats(q.id, correctCount);
    this.announce(q);
  }

  /** Sayı tahmini: kazanan hepsini alır; seri ne bozulur ne artar. */
  private scoreNumberQuestion(q: LiveQuestion): void {
    const { answer, kind } = q.number!;
    const guesses = [...this.answers].filter(([id]) => this.players.has(id)).map(([id, a]) => ({ id, value: a.choice }));
    const res = scoreNumber(guesses, answer, kind, q.difficulty);
    this.numberResult = q.public.tiebreak ? { ...res, points: 0 } : res;
    if (q.public.tiebreak) {
      this.numberResult = { ...res, exact: false, points: 0, winners: this.qualifyingTiebreak(q) };
      return;
    }
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const winner = res.winners.includes(p.id);
      const points = winner ? res.points : 0;
      p.score += points;
      if (winner) {
        p.correct++;
        if (q.difficulty === 'hard') p.hardCorrect++;
      }
      p.last = {
        choice: null,
        correct: winner,
        points,
        bonus: 0,
        gained: points,
        multiplier: points / 1000,
        difficulty: q.difficulty,
        tf: false,
        golden: false,
        number: { guess: a?.choice ?? null, diff: a ? Math.abs(a.choice - answer) : null, winner, exact: winner && res.exact, ...(winner && res.bullseye ? { bullseye: true } : {}), winnerDiff: res.winnerDiff },
      };
    }
    this.recomputeRanks(true);
    this.recordStats(q.id, res.winners.length);
    this.announce(q);
  }

  /** Sosyal tur puanı: hız, zorluk çarpanı ve seri yok (seri ne bozulur ne artar). İstatistik yazılmaz. */
  private scoreSocial(q: LiveQuestion): void {
    const s = q.social!;
    const guesses = new Map([...this.answers].filter(([id]) => this.players.has(id)).map(([id, a]) => [id, a.choice] as const));
    const last = (p: Player, correct: boolean, points: number, social: LastResult['social']): LastResult => ({
      choice: guesses.get(p.id) ?? null,
      correct,
      points,
      bonus: 0,
      gained: points,
      multiplier: 1,
      difficulty: 'easy',
      tf: false,
      golden: false,
      social,
    });
    if (s.kind === 'whose') {
      const res = s.skipped ? { correct: [] as string[], mystery: false } : scoreWhose(guesses, s.ownerId, q.answerIndex);
      s.mystery = res.mystery;
      for (const p of this.players.values()) {
        const mine = p.id === s.ownerId;
        const correct = res.correct.includes(p.id);
        const points = correct ? POINTS.whose.correct : mine && res.mystery ? POINTS.whose.mystery : 0;
        p.score += points;
        if (correct) p.correct++;
        p.last = last(p, correct, points, { kind: 'whose', ...(mine ? { mine: true } : {}), ...(res.mystery ? { mystery: true } : {}), ...(s.skipped ? { skipped: true } : {}) });
      }
    } else {
      const res = scoreMajority(guesses);
      s.winners = res.winners;
      s.points = res.points;
      for (const p of this.players.values()) {
        const c = guesses.get(p.id);
        const win = c !== undefined && res.winners.includes(c);
        const points = win ? res.points : 0;
        p.score += points;
        if (win) p.correct++;
        p.last = last(p, win, points, { kind: 'majority', ...(res.winners.length > 1 ? { tie: true } : {}) });
      }
    }
    this.recomputeRanks(true);
    this.announce(q);
  }

  /** "Bu cevabı geç" (host ya da kumanda): kimse puan almaz, cevabın sahibi açıklanmaz. */
  skipItem(stepId: unknown, playerId?: string): void {
    this.touch();
    this.checkRemote(playerId);
    if (!this.isCurrentStep(stepId)) return;
    const q = this.questions[this.index];
    if ((this.phase !== 'question' && this.phase !== 'countdown') || q?.social?.kind !== 'whose') throw new RoomError('wrong_phase');
    q.social.skipped = true;
    this.answers.clear();
    this.scoreQuestion();
    this.setPhase('reveal', 0, () => this.afterReveal());
  }

  // ---------------------------------------------------------------- Kim Yazdı? cevap toplama

  private hasWhoseRound(): boolean {
    return this.settings.mode === 'rounds' && this.settings.rounds.some((r) => r.kind === 'whose');
  }

  /** Cevaplar tur gelene kadar (lobide ve oyun sırasında) yazılıp değiştirilebilir. */
  private whoseOpen(): boolean {
    return this.hasWhoseRound() && !this.whoseLocked && this.phase !== 'podium';
  }

  /** İçerik: test oyunlarında test soruları; TEST_MODE'da gerçek içerik yoksa test soruları. */
  private socialContent(settings: Settings = this.settings): SocialContent {
    const real = this.bank.social ?? EMPTY_SOCIAL;
    if (this.testGame || roundsAreTest(this.bank, settings.rounds)) return TEST_SOCIAL;
    if (!testModeOn()) return real;
    return {
      personal: contentReady(real, 'whose') ? real.personal : TEST_SOCIAL.personal,
      ...(contentReady(real, 'majority') ? { majority: real.majority, among: real.among } : { majority: TEST_SOCIAL.majority, among: TEST_SOCIAL.among }),
    };
  }

  private promptText(id: string): string {
    return (this.socialContent().personal.find((p) => p.id === id) ?? TEST_SOCIAL.personal.find((p) => p.id === id) ?? this.bank.social?.personal.find((p) => p.id === id))?.text ?? '';
  }

  private ensurePrompts(): void {
    if (this.whosePrompts.length) return;
    this.whosePrompts = shuffle(this.socialContent().personal, this.rng).slice(0, WHOSE_PROMPTS).map((p) => p.id);
  }

  private whoseEntry(playerId: string): WhoseEntry {
    this.ensurePrompts();
    let e = this.whose.get(playerId);
    if (!e) {
      e = { prompts: [...this.whosePrompts], answers: this.whosePrompts.map(() => null), swapped: this.whosePrompts.map(() => false) };
      this.whose.set(playerId, e);
    }
    return e;
  }

  private whoseSlot(playerId: string, slot: unknown): WhoseEntry {
    this.touch();
    if (!this.players.has(playerId)) throw new RoomError('invalid_token');
    if (!this.whoseOpen()) throw new RoomError('wrong_phase');
    const e = this.whoseEntry(playerId);
    if (!Number.isInteger(slot) || (slot as number) < 0 || (slot as number) >= e.prompts.length) throw new RoomError('bad_request');
    return e;
  }

  /** Kişisel soruya cevap (boş = sil). Host'a yalnızca "kaç kişi yazdı" gider. */
  whoseAnswer(playerId: string, slot: unknown, text: unknown): void {
    const e = this.whoseSlot(playerId, slot);
    const t = cleanAnswer(text);
    if (t === undefined) throw new RoomError('bad_request');
    e.answers[slot as number] = t;
    this.whoseChanged(playerId);
  }

  /** Soruyu bir kez değiştir: o sorunun cevabı silinir. */
  whoseSwap(playerId: string, slot: unknown): string {
    const e = this.whoseSlot(playerId, slot);
    const i = slot as number;
    if (e.swapped[i]) throw new RoomError('bad_request');
    const pool = this.socialContent().personal.filter((p) => !e.prompts.includes(p.id) && !this.whosePrompts.includes(p.id));
    if (!pool.length) throw new RoomError('round_unavailable');
    const next = pool[Math.floor(this.rng() * pool.length)]!;
    e.prompts[i] = next.id;
    e.answers[i] = null;
    e.swapped[i] = true;
    this.whoseChanged(playerId);
    return next.text;
  }

  private whoseChanged(playerId: string): void {
    if (this.phase === 'lobby') this.broadcast();
    else this.sink.toPlayer(playerId, 'state', this.playerView(playerId, false));
  }

  private whoseMe(playerId: string): WhoseMe | undefined {
    if (!this.hasWhoseRound() || this.whoseLocked || this.phase === 'podium') return undefined;
    const e = this.whoseEntry(playerId);
    return { open: true, prompts: e.prompts.map((id, slot) => ({ slot, text: this.promptText(id), answer: e.answers[slot] ?? null, swapped: e.swapped[slot]! })) };
  }

  private clearWhose(): void {
    this.whose.clear();
    this.whosePrompts = [];
    this.whoseLocked = false;
  }

  private socialLobby(): SocialLobby {
    const content = this.socialContent();
    return {
      status: { whose: roundStatus('whose'), majority: roundStatus('majority') },
      ready: { whose: contentReady(content, 'whose'), majority: contentReady(content, 'majority') },
      minPlayers: SOCIAL_MIN_PLAYERS,
      ...(this.hasWhoseRound()
        ? { whose: { written: [...this.players.keys()].filter((id) => this.whose.get(id)?.answers.some((a) => a)).length, of: this.players.size } }
        : {}),
    };
  }

  private socialReveal(q: LiveQuestion): SocialReveal {
    const s = q.social!;
    const picks = [...this.answers]
      .filter(([id]) => this.players.has(id) && !(s.kind === 'whose' && id === s.ownerId))
      .map(([id, a]) => ({ id, nickname: this.players.get(id)!.nickname, choice: a.choice }));
    if (s.kind === 'whose') {
      return s.skipped
        ? { kind: 'whose', skipped: true, ownerId: null, ownerNickname: null, mystery: false, picks: [] }
        : { kind: 'whose', skipped: false, ownerId: s.ownerId, ownerNickname: s.ownerNickname, mystery: !!s.mystery, picks };
    }
    const groups = q.public.options.map((_, i) => picks.filter((p) => p.choice === i).map(({ id, nickname }) => ({ id, nickname })));
    return { kind: 'majority', groups, winners: s.winners ?? [], points: s.points ?? 0 };
  }

  /** İstatistik satırı. Test oyunları yazılmaz; yazma hatası oyunu asla durdurmaz. */
  private recordStats(questionId: string, correct: number): void {
    if (this.settings.recordGame === false || this.testGame || isTestCategory(this.bank, this.bank.byId.get(questionId)?.category ?? '')) return;
    try {
      const times = [...this.answers.values()].map((a) => a.elapsedMs);
      this.stats.record({
        questionId,
        shown: this.players.size,
        answered: times.length,
        correct,
        avgMs: times.length ? Math.round(times.reduce((s, t) => s + t, 0) / times.length) : null,
        ts: new Date().toISOString(),
      });
    } catch (e) {
      console.warn('[quizmas] istatistik kaydı atlandı:', (e as Error).message);
    }
  }

  /** Sayı açılışı: tahminler → sayaç (puanlanır) → [animasyon sürerken Devam: sonuç] → sıralama. */
  private numberStep(): void {
    const q = this.questions[this.index]!;
    if (this.numberStage === 'guesses') {
      this.scoreNumberQuestion(q);
      this.numberStage = 'count';
      this.numberCountAt = this.clock.now();
      return this.setPhase('reveal', 0, () => this.numberStep());
    }
    if (this.numberStage === 'count' && this.clock.now() - this.numberCountAt < NUMBER_ANIM_MS) {
      this.numberStage = 'result';
      return this.setPhase('reveal', 0, () => this.numberStep());
    }
    this.numberStage = null;
    this.afterReveal();
  }

  private afterReveal(): void {
    const q = this.questions[this.index]!;
    if (q.public.tiebreak) return this.setPhase('leaderboard', 0, () => this.openFinalRound());
    if (!this.plan.length || !this.isLastInRound()) return this.setPhase('leaderboard', 0, () => this.nextQuestion());
    this.setPhase('leaderboard', 0, () => this.nextRound());
  }

  private isLastInRound(): boolean {
    const cur = this.questions[this.index];
    const nxt = this.questions[this.nextLive(this.index)];
    return !!cur && (!nxt || nxt.round !== cur.round);
  }

  private nextRound(): void {
    this.roundIdx++;
    const r = this.plan[this.roundIdx];
    if (!r) return this.toPodium();
    if (r.setting.kind === 'final') {
      const tied = this.cutoffTie();
      if (tied.length && !this.finalistTiebreakDone && this.beginFinalistTiebreak(tied)) return;
      return this.openFinalRound();
    }
    if (isSocialKind(r.setting.kind) && this.materializeSocial(this.roundIdx) === 0) {
      // Bu tur için soru çıkmadı (ör. kimse cevap yazmadı): tur atlanır
      const last = this.questions.reduce((m, q, i) => (q.round === this.roundIdx ? i : m), this.index);
      this.index = last;
      return this.nextRound();
    }
    this.setPhase('round', 0, () => this.nextQuestion());
  }

  // ---------------------------------------------------------------- final

  /** Yalnızca ikinci sıra çizgisini kesen eşitlik eleme sorusu gerektirir. */
  private cutoffTie(): Player[] {
    const ranked = this.ranked();
    const cutoff = ranked[1];
    return cutoff && ranked[2] && compareStandings(cutoff, ranked[2]) === 0 ? ranked.filter((p) => compareStandings(p, cutoff) === 0) : [];
  }

  private beginFinalistTiebreak(tied: Player[]): boolean {
    const pool = numberPool(this.bank, numberSubs(this.bank, this.testGame));
    const alreadyPlanned = new Set([...this.askedIds, ...this.questions.map((q) => q.id)]);
    const unused = pool.filter((q) => !alreadyPlanned.has(q.id));
    const source = pickNumbers(unused.length ? unused : pool, 1, alreadyPlanned, this.rng, this.seen())[0];
    if (!source) return false;
    this.finalistTiebreakDone = true;
    const i = this.index + 1;
    const q = this.live(source, i, this.questions.length + 1, false, -1);
    q.public.tiebreak = tied.map((p) => p.id);
    if (q.public.durationMs) q.public.durationMs = 30_000;
    this.questions.splice(i, 0, q);
    this.nextQuestion();
    return true;
  }

  private qualifyingTiebreak(q: LiveQuestion): string[] {
    const tied = q.public.tiebreak!;
    const diff = (id: string) => this.answers.has(id) ? Math.abs(this.answers.get(id)!.choice - q.number!.answer) : Infinity;
    const ranked = this.ranked();
    const slots = 2 - ranked.findIndex((p) => tied.includes(p.id));
    return ranked.filter((p) => tied.includes(p.id)).sort((a, b) => diff(a.id) - diff(b.id) || a.joinOrder - b.joinOrder).slice(0, slots).map((p) => p.id);
  }

  private openFinalRound(): void {
    if (!this.setupFinal()) return this.toPodium();
    this.setPhase('round', 0, () => this.beginFinalBoard());
  }

  /** İlk iki kişi finale kalır; eleme sorusu yalnızca eşit grubun sırasını değiştirir. */
  private setupFinal(): boolean {
    const ranked = this.ranked();
    if (ranked.length < 2) return false;
    // 20 kategoriden 10'u sunucuda bir kez seçilir; final durumu (sıra dahil) odada saklanır, yenilemede değişmez
    const board = pickFinalBoard(this.bank, this.testGame, {
      off: new Set(this.settings.finalOff ?? []),
      lastPicked: new Set(this.testGame ? [] : (this.finalMemory?.get() ?? this.lastFinalLocal)),
      seen: this.testGame ? undefined : this.seen(),
      asked: this.askedIds,
      rng: this.rng,
    }).map((c) => ({ id: c.id, name: c.name, available: true }));
    if (board.filter((c) => c.available).length < FINAL_TURNS) return false;
    const q = this.questions[this.index];
    if (q?.public.tiebreak) {
      const order = this.qualifyingTiebreak(q);
      const priority = (id: string) => order.includes(id) ? order.indexOf(id) : Infinity;
      ranked.sort((a, b) => compareStandings(a, b) || priority(a.id) - priority(b.id) || a.joinOrder - b.joinOrder);
    }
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
    const seen = this.seen();
    // zorluk sırası: 1. ve 2. soru orta ya da zor, 3. ve 4. soru zor (görülmemiş zor kalmadıysa orta). Görülmemiş soru her zaman önce.
    const turn = f.taken.size;
    const diffRank = (d: string) => (turn < 2 ? (d === 'easy' ? 1 : 0) : d === 'hard' ? 0 : d === 'medium' ? 1 : 2);
    const q = shuffle(list, this.rng).sort(
      (a, b) =>
        Number(this.askedIds.has(a.id)) - Number(this.askedIds.has(b.id)) ||
        Number(!!seen?.has(a.id)) - Number(!!seen?.has(b.id)) ||
        diffRank(a.difficulty) - diffRank(b.difficulty) ||
        (seen?.get(a.id) ?? '').localeCompare(seen?.get(b.id) ?? ''),
    )[0]!;
    f.taken.set(cell.id, this.picker());
    f.q = { id: q.id, category: cell.id, categoryName: cell.name, text: q.question, answer: q.answer as string, aliases: q.aliases ?? [], difficulty: q.difficulty, order: revealOrder(q.answer as string, this.rng) };
    f.attempt = 0;
    f.tries = [];
    this.beginSay();
    this.noteShown(q.id);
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
        if (f.q!.difficulty === 'hard') p.hardCorrect++;
        p.last = { choice: null, correct: true, points, bonus: 0, gained: points, multiplier: 1, difficulty: f.q!.difficulty, tf: false, golden: false };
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
    // finalistlerin seçtiği kategoriler: aynı host'un sonraki oyununda tahtaya girmez
    if (!this.testGame) {
      const picked = [...f.taken.keys()];
      this.lastFinalLocal = picked;
      this.finalMemory?.set(picked);
    }
    const a = this.players.get(f.finalists[0]);
    const b = this.players.get(f.finalists[1]);
    f.tie = !!a && !!b && compareStandings(a, b) === 0;
    this.finalTie = f.tie;
    if (f.tie) return this.setPhase('final-tie', 0, () => this.toPodium());
    this.toPodium();
  }

  private toPodium(): void {
    this.applyPodiumRanks();
    this.setPhase('podium', 0);
  }

  /**
   * Faz değişimi. `then` devam adımıdır; `timerMs` varsa sunucu bu adımı otomatik çağırır.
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
      hardCorrect: p.hardCorrect,
      rank: p.rank,
      prevRank: p.prevRank,
      gained: p.last?.gained ?? 0,
      streak: p.streak,
      ...(p.connected ? {} : { connected: false }),
    };
  }

  /** Podyum sıralaması; final berabere bittiyse iki finalist de 1. */
  private podiumRows(): RankRow[] {
    return this.podiumOrder().map((p) => this.row(p));
  }

  /**
   * Podyum sırası: final oynandıysa iki finalist her zaman 1. ve 2. (berabereyse ikisi de 1.);
   * puanı finaliste eşit olan başka oyuncular 3.'den başlar.
   */
  private podiumOrder(): Player[] {
    const list = this.ranked();
    const f = this.final;
    if (!f || this.phase !== 'podium') return list;
    const fin = f.finalists.map((id) => this.players.get(id)).filter((p): p is Player => !!p);
    if (!fin.length) return list;
    fin.sort((a, b) => compareStandings(a, b) || a.joinOrder - b.joinOrder);
    const rest = list.filter((p) => !fin.includes(p));
    return [...fin, ...rest];
  }

  /** Podyuma geçerken sıraları podyum düzenine göre yazar (telefon ve sıralama aynı sırayı görür). */
  private applyPodiumRanks(): void {
    const f = this.final;
    if (!f) return;
    const fin = f.finalists.map((id) => this.players.get(id)).filter((p): p is Player => !!p);
    if (!fin.length) return;
    fin.sort((a, b) => compareStandings(a, b) || a.joinOrder - b.joinOrder);
    fin.forEach((p, i) => {
      p.prevRank = p.rank;
      p.rank = this.finalTie ? 1 : i + 1;
    });
    const rest = this.ranked().filter((p) => !fin.includes(p));
    const ranks = assignRanks(rest);
    rest.forEach((p, i) => {
      p.prevRank = p.rank;
      p.rank = ranks[i]! + fin.length;
    });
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
    const stage = this.numberStage ?? 'result';
    const open = stage !== 'guesses';
    const res = this.numberResult;
    const eligible = q.public.tiebreak ? new Set(q.public.tiebreak) : null;
    const guesses = [...this.answers]
      .filter(([id]) => this.players.has(id))
      .map(([id, a]) => ({ id, nickname: this.players.get(id)!.nickname, value: a.choice, ...(open ? { diff: Math.abs(a.choice - answer), winner: !!res?.winners.includes(id) } : {}) }))
      .sort((a, b) => a.value - b.value || a.nickname.localeCompare(b.nickname, 'tr'));
    const missing = this.ranked().filter((p) => !this.answers.has(p.id) && (!eligible || eligible.has(p.id))).map((p) => p.nickname);
    const base = { stage, kind, guesses, missing, ...(q.public.tiebreak ? { tiebreak: true } : {}), ...(unit ? { unit } : {}) };
    if (!open) return base;
    return { ...base, answer, exact: !!res?.exact, ...(res?.bullseye ? { bullseye: true } : {}), points: res?.points ?? 0, ...(this.numberNote ? { note: this.numberNote } : {}), ...(stage === 'count' ? { elapsedMs: Math.max(0, Math.round(this.clock.now() - this.numberCountAt)) } : {}) };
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
    const quip = this.quipNow();
    const base = { code: this.code, players: this.players.size, stepId: this.stepId, remote: owner ? { id: owner.id, nickname: owner.nickname } : null, ...(quip ? { quip } : {}) };
    const q = this.questions[this.index];
    const round = q?.public.round ? { round: q.public.round } : {};
    switch (this.phase) {
      case 'lobby':
        return { ...base, phase: 'lobby', settings: this.settings, roster: this.roster(), social: this.socialLobby() };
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
            title: ROUND_META[s.kind].title,
            tagline: ROUND_META[s.kind].tagline,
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
      case 'question':
        return {
          ...base,
          phase: 'question',
          question: { ...q!.public, options: [...q!.public.options] },
          remainingMs: this.remaining(),
          answered: this.connectedAnswerers().filter((p) => this.answers.has(p.id)).length,
          eligible: this.connectedAnswerers().length,
          ...(q!.number ? { guessed: this.connectedAnswerers().filter((p) => this.answers.has(p.id)).map((p) => p.id) } : {}),
        };
      case 'reveal': {
        const counts = new Array<number>(q!.public.options.length).fill(0);
        const owner = q!.social?.kind === 'whose' ? q!.social.ownerId : null;
        // Kim Yazdı?: sahibinin seçimi sonuçlara katılmaz
        if (!q!.number) for (const [id, a] of this.answers) if (id !== owner && this.players.has(id)) counts[a.choice]!++;
        return {
          ...base,
          phase: 'reveal',
          index: this.index,
          total: this.questions.length,
          answerIndex: q!.social?.kind === 'whose' && q!.social.skipped ? -1 : q!.answerIndex,
          counts,
          ...(q!.explanation ? { explanation: q!.explanation } : {}),
          remainingMs: this.remaining(),
          ...(full ? { question: q!.public } : {}),
          ...round,
          ...(q!.number ? { number: this.numberReveal(q!) } : {}),
          ...(q!.social ? { social: this.socialReveal(q!) } : {}),
        };
      }
      case 'leaderboard': {
        const roundEnd = !q?.public.tiebreak && this.plan.length > 0 && this.isLastInRound();
        const nextFinal = roundEnd && this.plan[this.roundIdx + 1]?.setting.kind === 'final';
        const tie = nextFinal && this.cutoffTie().length > 0 && numberPool(this.bank, numberSubs(this.bank, this.testGame)).length > 0;
        const { text, flag, image, emoji, lyric } = q!.public;
        const recap = { text, flag, image, emoji, lyric, answer: this.recapAnswer(q!) };
        const next = q!.public.tiebreak ? 'round' : tie ? 'tiebreak' : roundEnd && this.plan[this.roundIdx + 1] ? 'round' : this.nextLive(this.index) >= this.questions.length ? 'podium' : 'question';
        return {
          ...base,
          phase: 'leaderboard',
          index: this.index,
          total: this.questions.length,
          // bütün oyuncular (TV'de sütunlara bölünür, telefonda kaydırılır)
          top: this.ranked().map((p) => this.row(p)),
          recap,
          next,
          ...(this.headline ? { headline: this.headline } : {}),
          remainingMs: this.remaining(),
          ...round,
          ...(roundEnd ? { roundEnd: true } : {}),
          ...(nextFinal && !tie && !q!.public.tiebreak && this.players.size >= 2 ? { finalists: this.ranked().slice(0, 2).map((p) => p.id) } : {}),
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

  /** Soru puanlandıktan sonra: spiker başlığını ve (sayı sorusunda) yorumu sunucu verisinden hesaplar. */
  private announce(q: LiveQuestion): void {
    this.headline = null;
    this.numberNote = null;
    if (q.public.tiebreak || !this.quipDeck) return;
    const kind: 'choice' | 'number' | 'social' = q.social ? 'social' : q.number ? 'number' : 'choice';
    const snaps = [...this.players.values()].map((p) => {
      const h = this.annHist.get(p.id) ?? [];
      const correct = !!p.last?.correct;
      h.push({ correct, rank: p.rank });
      this.annHist.set(p.id, h);
      const L = h.length;
      return {
        id: p.id,
        nickname: p.nickname,
        score: p.score,
        prevScore: p.score - (p.last?.gained ?? 0),
        rank: p.rank,
        prevRank: p.prevRank,
        rank3Ago: L >= 4 ? h[L - 4]!.rank : null,
        last3Correct: L >= 3 && h.slice(-3).every((x) => x.correct),
        streak: p.streak,
        correctNow: kind === 'choice' ? correct : null,
        brokenStreak: p.last?.brokenStreak ?? 0,
      };
    });
    const correctCount = kind === 'choice' ? snaps.filter((x) => x.correctNow).length : 0;
    const ev = chooseEvent(findEvents(snaps, { kind, index: this.index, players: snaps.length, correctCount }, this.rng), this.lastAnn);
    if (ev) {
      this.headline = headlineFor(ev, this.quipDeck);
      this.lastAnn = { type: ev.type, ...(ev.id ? { id: ev.id } : {}) };
    }
    if (q.number && this.numberResult) {
      const r = this.numberResult;
      const win = r.winners.length === 1 ? this.players.get(r.winners[0]!)?.nickname : undefined;
      this.numberNote = numberComment({ ...r, bullseye: !!r.bullseye }, [...this.answers.values()].map((a) => a.choice), q.number.answer, q.number.kind, win, this.quipDeck);
    }
  }

  /** Bu adımın TV yazısı (yoksa undefined). Aynı adımda hep aynı yazı döner. */
  private quipNow(): string | undefined {
    if (!this.quipDeck) return undefined;
    if (this.quipCache?.step === this.stepId) return this.quipCache.text ?? undefined;
    // sayı sahnesinde yazı sonuç belli olunca (sayaç adımı) seçilir; tahmin adımında yok
    if (this.phase === 'reveal' && this.numberStage === 'guesses') return undefined;
    const pick = (kind: TvQuipKind, name?: string) => fillName(this.quipDeck!.pick(kind, QUIPS.tv[kind]), name);
    let text: string | null = null;
    if (this.phase === 'round' && this.plan[this.roundIdx]?.setting.kind === 'final') {
      text = pick('finalStart');
    } else if (this.phase === 'podium') {
      const champ = this.podiumRows()[0];
      if (champ) text = pick('champion', champ.nickname);
    }
    this.quipCache = { step: this.stepId, text };
    return text ?? undefined;
  }

  private recapAnswer(q: LiveQuestion): string {
    if (q.number) return `${q.number.kind === 'year' ? String(q.number.answer) : q.number.answer.toLocaleString('tr-TR')}${q.number.unit ? ` ${q.number.unit}` : ''}`;
    const s = q.social;
    if (s?.kind === 'whose') return s.skipped ? 'Geçildi' : `“${s.text}” · ${s.ownerNickname}`;
    if (s?.kind === 'majority') return s.winners?.length ? s.winners.map((i) => q.public.options[i]).join(' · ') : 'Çoğunluk çıkmadı';
    return q.public.options[q.answerIndex]!;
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
      prevRank: p.prevRank,
      answered: !isNumber ? (mine?.choice ?? null) : null,
      ...(isNumber && this.phase === 'question' ? { guess: mine?.choice ?? null } : {}),
      // Sayı açılışının tahmin adımında sonuç yok (puan henüz hesaplanmadı; önceki sorunun sonucu da gösterilmez)
      last: !this.questions[this.index]?.public.tiebreak && !(this.phase === 'reveal' && this.numberStage === 'guesses') && (this.phase === 'reveal' || this.phase === 'leaderboard') ? p.last : null,
    };
    const q = this.questions[this.index];
    // Cevabın sahibi yalnızca kendi telefonunda bilir
    if ((this.phase === 'countdown' || this.phase === 'question') && q?.social?.kind === 'whose' && q.social.ownerId === p.id) me.mine = true;
    const whose = this.whoseMe(p.id);
    if (whose) me.whose = whose;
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
    const connected = this.connectedAnswerers();
    const payload = { count: connected.filter((p) => this.answers.has(p.id)).length, total: connected.length };
    // Sayı: host kartlarında ampul yanar (yalnız kimin gönderdiği; değer gitmez)
    const q = this.questions[this.index];
    this.sink.toHost('answered', q?.number ? { ...payload, ids: connected.filter((p) => this.answers.has(p.id)).map((p) => p.id) } : payload);
    this.sink.toPlayers('answered', payload);
  }

  private seen(): ReadonlyMap<string, string> | undefined {
    return this.settings.historyMode !== 'all' ? this.history() : undefined;
  }

  private noteShown(id: string): void {
    if (this.testGame || id.startsWith('whose-') || id.startsWith('test-') || isTestCategory(this.bank, this.bank.byId.get(id)?.category ?? '')) return;
    this.askedIds.add(id);
    this.sink.shown?.(id);
  }

  visibleQuestionId(): string | undefined {
    const q = this.questions[this.index];
    if (q?.social || q?.placeholder) return undefined;
    return this.testGame ? undefined : this.phase.startsWith('final-') ? this.final?.q?.id : this.phase === 'question' || this.phase === 'reveal' || this.phase === 'leaderboard' ? q?.id : undefined;
  }

  touch(): void {
    this.lastActivity = this.clock.now();
  }

  dispose(): void {
    this.disposed = true;
    this.clearWhose();
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
  }
}
