// İstemci ve sunucunun paylaştığı tipler ve sabitler.
// Payload'lar bilinçli olarak küçük tutulur: soru metni ve şıklar yalnızca
// soru fazı başladığında (ve yeniden bağlanmada) bir kez gönderilir.

/** En fazla şık sayısı (mcq/flag/emoji = 4, tf = 2). */
export const CHOICE_COUNT = 4;
export const TF_CHOICE_COUNT = 2;
/** Bir alt kategorinin lobide seçilebilmesi için gereken en az soru. Altındakiler "yakında". */
export const MIN_PLAYABLE = 15;
export const QUESTION_COUNTS = [10, 15, 20] as const;
export const DURATIONS_SEC = [15, 20, 30] as const;
export const NICKNAME_MAX = 16;
export const ROOM_CODE_LENGTH = 4;

export type QuestionCount = (typeof QUESTION_COUNTS)[number];
export type DurationSec = (typeof DURATIONS_SEC)[number];
export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
export type QuestionType = 'mcq' | 'tf' | 'flag' | 'emoji';
export const QUESTION_TYPES: readonly QuestionType[] = ['mcq', 'tf', 'flag', 'emoji'];

/** Puan çarpanı (hız puanından sonra uygulanır; seri bonusu çarpandan bağımsız). */
export const DIFFICULTY_MULTIPLIER: Record<Difficulty, number> = { easy: 1, medium: 1.5, hard: 2 };
/** Altın soru (son soru) çarpanı: zorluk çarpanının YERİNE sabit ×3 (orta da zor da ×3). */
export const GOLDEN_MULTIPLIER = 3;
/** Zor sorulara eklenen süre. */
export const HARD_EXTRA_MS = 5000;
/** Doğru/Yanlış soruları: zorluk (ya da altın) çarpanından sonra ×0,75 (yazı-tura şansı %50). */
export const TF_MULTIPLIER = 0.75;
/** Okuma kilidi: soru önce şıksız görünür; şıklar ve süre readMs sonra açılır. */
export const READ_MIN_MS = 1500;
export const READ_MAX_MS = 4000;
export const READ_PER_CHAR_MS = 35;
/** Bayrak ve emoji sorularında sabit okuma süresi. */
export const READ_VISUAL_MS = 2000;

export type Preset = 'relaxed' | 'balanced' | 'hard';
export const PRESETS: readonly Preset[] = ['relaxed', 'balanced', 'hard'];
/** Kolay / orta / zor payları. */
export const PRESET_SHARES: Record<Preset, Record<Difficulty, number>> = {
  relaxed: { easy: 0.6, medium: 0.3, hard: 0.1 },
  balanced: { easy: 0.4, medium: 0.4, hard: 0.2 },
  hard: { easy: 0.2, medium: 0.4, hard: 0.4 },
};

export type Phase = 'lobby' | 'golden' | 'countdown' | 'reading' | 'question' | 'reveal' | 'leaderboard' | 'podium';

export interface Settings {
  categories: string[];
  questionCount: QuestionCount;
  durationSec: DurationSec;
  preset: Preset;
  /** Son soru altın soru (sabit ×3) olsun mu. */
  golden: boolean;
}

export interface CategoryInfo {
  id: string;
  name: string;
  icon: string;
  /** Üst kategori id'si; üst kategorilerde null. */
  parent: string | null;
  /** Alt kategoride soru sayısı; üst kategoride alt kategorilerin toplamı. */
  count: number;
  /** Alt kategori seçilebilir mi (count ≥ MIN_PLAYABLE). Üst kategoride: en az bir alt kategori seçilebilir. */
  playable: boolean;
  /** Yalnızca TEST_MODE'da görünen test kategorisi (gerçek kategorilerle birlikte seçilemez). */
  test?: boolean;
}

export interface PlayerPublic {
  id: string;
  nickname: string;
  connected: boolean;
  score: number;
}

export interface QuestionPublic {
  index: number;
  total: number;
  category: string;
  categoryName: string;
  type: QuestionType;
  difficulty: Difficulty;
  /** Son soru, sabit ×3 puan. */
  golden: boolean;
  text: string;
  /** mcq/flag/emoji: 4 şık · tf: 2 şık (Doğru/Yanlış). */
  options: string[];
  /** Zor sorularda +5 sn dahil. */
  durationMs: number;
  /** type=flag: ISO 3166-1 alpha-2 (küçük harf). */
  flag?: string;
  /** type=emoji: gösterilecek emoji dizisi. */
  emoji?: string;
}

export interface RankRow {
  id: string;
  nickname: string;
  score: number;
  /** Beraberlik bozma: doğru cevap sayısı, sonra toplam cevap süresi (ms, az olan önde). */
  correct: number;
  timeMs: number;
  rank: number;
  prevRank: number | null;
  gained: number;
  streak: number;
}

export interface LastResult {
  choice: number | null;
  correct: boolean;
  /** Çarpansız hız puanı (650–1000; yanlış/cevapsız 0). */
  speed: number;
  points: number; // round(speed × multiplier)
  bonus: number; // seri bonusu (çarpandan bağımsız)
  gained: number; // points + bonus
  multiplier: number; // uygulanan toplam çarpan: (altın ? 3 : zorluk) × (D/Y ? 0,75 : 1)
  difficulty: Difficulty;
  /** Doğru/Yanlış sorusu (×0,75 uygulandı). */
  tf: boolean;
  golden: boolean;
}

export interface Me {
  id: string;
  nickname: string;
  score: number;
  rank: number;
  streak: number;
  /** Bu soru için gönderilmiş cevap (yeniden bağlanınca "cevabın alındı" ekranını göstermek için). */
  answered: number | null;
  last: LastResult | null;
}

interface Base {
  code: string;
  players: number;
}

export type RoomView =
  | (Base & { phase: 'lobby'; settings: Settings; roster: PlayerPublic[] })
  | (Base & { phase: 'golden'; index: number; total: number; remainingMs: number })
  | (Base & {
      phase: 'countdown';
      index: number;
      total: number;
      categoryName: string;
      golden: boolean;
      remainingMs: number;
      /** Sıradaki sorunun önden yüklenecek görseli (bayrak). Cevapla ilgisi yoktur. */
      preload?: { flag?: string };
    })
  | (Base & {
      phase: 'reading';
      /** Okuma kilidi: soru metni (ve bayrak/emoji) görünür; şıklar BOŞ dizgeler (yalnızca sayısı belli). */
      question: QuestionPublic;
      /** Şıkların açılmasına kalan süre. */
      remainingMs: number;
      readMs: number;
    })
  | (Base & { phase: 'question'; question: QuestionPublic; remainingMs: number; answered: number })
  | (Base & {
      phase: 'reveal';
      index: number;
      total: number;
      answerIndex: number;
      counts: number[];
      /** Doğru cevabın altında gösterilen tek satır (yalnızca reveal'de gider). */
      explanation?: string;
      remainingMs: number;
      question?: QuestionPublic;
    })
  | (Base & { phase: 'leaderboard'; index: number; total: number; top: RankRow[]; remainingMs: number })
  | (Base & { phase: 'podium'; ranking: RankRow[]; total: number });

/** Host'a giden görünüm. */
export type HostView = RoomView;

/** Bayrak SVG adresi (yalnızca kullanılan bayraklar build'e kopyalanır: vite.config.ts → flagsPlugin). */
export const flagUrl = (code: string) => `/flags/${code.toLowerCase()}.svg`;
/** Oyuncuya giden görünüm: aynı faz + kişisel bilgi. */
export type PlayerView = RoomView & { me: Me };

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: ErrorCode; message: string };

export type ErrorCode =
  | 'unauthorized'
  | 'room_not_found'
  | 'nickname_taken'
  | 'nickname_invalid'
  | 'invalid_token'
  | 'bad_request'
  | 'wrong_phase'
  | 'already_answered'
  | 'too_late'
  | 'no_players'
  | 'no_categories'
  | 'room_full'
  | 'test_exclusive'
  | 'question_locked';

export interface JoinOk {
  playerId: string;
  token: string;
  state: PlayerView;
}

export interface ServerToClientEvents {
  state: (view: HostView | PlayerView) => void;
  roster: (roster: PlayerPublic[]) => void;
  answered: (p: { count: number; total: number }) => void;
  kicked: () => void;
  closed: () => void;
}

export interface ClientToServerEvents {
  'player:join': (p: { code: string; nickname: string }, ack: (r: Ack<JoinOk>) => void) => void;
  'player:resume': (p: { code: string; token: string }, ack: (r: Ack<JoinOk>) => void) => void;
  'player:answer': (p: { index: number; choice: number }, ack: (r: Ack) => void) => void;
  'player:leave': (ack: (r: Ack) => void) => void;
  'host:create': (ack: (r: Ack<{ code: string; state: HostView }>) => void) => void;
  'host:watch': (p: { code: string }, ack: (r: Ack<{ code: string; state: HostView }>) => void) => void;
  'host:settings': (p: Partial<Settings>, ack: (r: Ack<{ settings: Settings }>) => void) => void;
  'host:start': (ack: (r: Ack) => void) => void;
  'host:next': (ack: (r: Ack) => void) => void;
  'host:end': (ack: (r: Ack) => void) => void;
  'host:again': (p: { restart?: boolean }, ack: (r: Ack) => void) => void;
  'host:kick': (p: { playerId: string }, ack: (r: Ack) => void) => void;
}

export const ERROR_TEXT: Record<ErrorCode, string> = {
  unauthorized: 'Bu işlem için host girişi gerekiyor.',
  room_not_found: 'Bu kodla açık bir oda yok.',
  nickname_taken: 'Bu isim odada zaten var, başka bir isim seç.',
  nickname_invalid: 'İsim 1–16 karakter olmalı.',
  invalid_token: 'Oturum bulunamadı, yeniden katıl.',
  bad_request: 'Geçersiz istek.',
  wrong_phase: 'Şu an bu işlem yapılamaz.',
  already_answered: 'Bu soruya zaten cevap verdin.',
  too_late: 'Süre doldu.',
  no_players: 'Başlamak için en az bir oyuncu gerekli.',
  no_categories: 'En az bir kategori seç.',
  room_full: 'Oda dolu.',
  test_exclusive: 'Test kategorisi gerçek kategorilerle birlikte seçilemez.',
  question_locked: 'Şıklar henüz açılmadı.',
};
