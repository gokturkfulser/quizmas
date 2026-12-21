// İstemci ve sunucunun paylaştığı tipler ve sabitler.
// Payload'lar bilinçli olarak küçük tutulur: soru metni ve şıklar yalnızca
// soru fazı başladığında (ve yeniden bağlanmada) bir kez gönderilir.

export const CHOICE_COUNT = 4;
export const QUESTION_COUNTS = [10, 15, 20] as const;
export const DURATIONS_SEC = [15, 20, 30] as const;
export const NICKNAME_MAX = 16;
export const ROOM_CODE_LENGTH = 4;

export type QuestionCount = (typeof QUESTION_COUNTS)[number];
export type DurationSec = (typeof DURATIONS_SEC)[number];
export type Difficulty = 'easy' | 'medium' | 'hard';

export type Phase = 'lobby' | 'countdown' | 'question' | 'reveal' | 'leaderboard' | 'podium';

export interface Settings {
  categories: string[];
  questionCount: QuestionCount;
  durationSec: DurationSec;
}

export interface CategoryInfo {
  id: string;
  name: string;
  icon: string;
  count: number;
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
  text: string;
  options: string[];
  durationMs: number;
}

export interface RankRow {
  id: string;
  nickname: string;
  score: number;
  rank: number;
  prevRank: number | null;
  gained: number;
  streak: number;
}

export interface LastResult {
  choice: number | null;
  correct: boolean;
  points: number; // hız puanı
  bonus: number; // seri bonusu
  gained: number; // points + bonus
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
  | (Base & { phase: 'countdown'; index: number; total: number; categoryName: string; remainingMs: number })
  | (Base & { phase: 'question'; question: QuestionPublic; remainingMs: number; answered: number })
  | (Base & {
      phase: 'reveal';
      index: number;
      total: number;
      answerIndex: number;
      counts: number[];
      remainingMs: number;
      question?: QuestionPublic;
    })
  | (Base & { phase: 'leaderboard'; index: number; total: number; top: RankRow[]; remainingMs: number })
  | (Base & { phase: 'podium'; ranking: RankRow[]; total: number });

/** Host'a giden görünüm. */
export type HostView = RoomView;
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
  | 'room_full';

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
};
