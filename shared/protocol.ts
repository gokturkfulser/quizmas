import type { Headline } from './quips.js';
// İstemci ve sunucunun paylaştığı tipler ve sabitler.
// Payload'lar bilinçli olarak küçük tutulur: soru metni ve şıklar yalnızca
// soru fazı başladığında (ve yeniden bağlanmada) bir kez gönderilir.

/** En fazla şık sayısı (mcq/flag/emoji = 4, tf = 2). */
export const CHOICE_COUNT = 4;
export const TF_CHOICE_COUNT = 2;
/** Bir alt kategorinin lobide seçilebilmesi için gereken en az soru. Altındakiler "yakında". */
export const MIN_PLAYABLE = 15;
export const QUESTION_COUNTS = [10, 15, 20] as const;
export const DURATIONS_SEC = [15, 20, 30, 0] as const;
export const NICKNAME_MAX = 16;
export const ROOM_CODE_LENGTH = 4;

export type QuestionCount = (typeof QUESTION_COUNTS)[number];
export type DurationSec = (typeof DURATIONS_SEC)[number];
export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];
/** whose/majority: sosyal turların soruları (soru bankasında yer almaz). */
export type QuestionType = 'mcq' | 'tf' | 'flag' | 'emoji' | 'image' | 'lyric' | 'number' | 'final' | 'whose' | 'majority';
/** Soru bankasındaki tipler. */
export const QUESTION_TYPES: readonly QuestionType[] = ['mcq', 'tf', 'flag', 'emoji', 'image', 'lyric', 'number', 'final'];
/** Şıklı (Klasik/Eğlenceli turlarda sorulan) tipler. number = sayı tahmini turu, final = final turu. */
export const CHOICE_TYPES: readonly QuestionType[] = ['mcq', 'tf', 'flag', 'emoji', 'image', 'lyric'];
export type NumberKind = 'year' | 'quantity';
/** Şarkı sözü: en fazla 2 satır, satır başına en fazla bu kadar karakter. */
export const LYRIC_MAX_LINES = 2;
export const LYRIC_LINE_MAX_CHARS = 60;

// ------------------------------------------------------------------ turlar
export type RoundKind = 'classic' | 'fun' | 'number' | 'final' | 'whose' | 'majority';
export const ROUND_KINDS: readonly RoundKind[] = ['classic', 'fun', 'number', 'final', 'whose', 'majority'];
/** Sosyal turlar: doğru cevabı olmayan, oyuncuların kendisiyle oynanan turlar (ROUND_WHOSE / ROUND_MAJORITY ile açılır). */
export type SocialKind = 'whose' | 'majority';
export const SOCIAL_KINDS: readonly SocialKind[] = ['whose', 'majority'];
export const isSocialKind = (k: RoundKind): k is SocialKind => k === 'whose' || k === 'majority';
/** on = seçilebilir · soon = lobide "Yakında" (seçilemez) · off = hiç görünmez. */
export type RoundStatus = 'on' | 'soon' | 'off';
/** Sosyal turlar için gereken en az oyuncu. */
export const SOCIAL_MIN_PLAYERS = 4;
/** Kim Yazdı?: oyuncu başına kişisel soru, cevap uzunluğu, en fazla isim şıkkı. */
export const WHOSE_PROMPTS = 3;
export const WHOSE_ANSWER_MAX = 80;
/** Kategori havuzu: üst kategorinin hangi turda kullanıldığı (categories.json → round). */
export type CategoryPool = 'classic' | 'fun' | 'final';
/** Tur başına seçilebilen soru sayıları (final: her finalist 2 kez seçer = 4 tur). */
export const ROUND_COUNTS: Record<RoundKind, readonly number[]> = { classic: [5, 10, 15, 20], fun: [5, 10, 15, 20], number: [3, 5, 8, 10], final: [4], whose: [5, 8, 10, 15], majority: [5, 8, 10, 15] };
export const MAX_ROUNDS = 6;
export const FINAL_TURNS = 4;
export const FINAL_ATTEMPTS = 4;
/** name: kısa etiket (tur listesi, "2. tur · …") · title: açılış sayfasındaki program adı · tagline: başlığın altındaki tek satır · rule: kural. */
export const ROUND_META: Record<RoundKind, { name: string; title: string; tagline: string; rule: string }> = {
  classic: { name: 'Klasik', title: 'Bilgi Yarışı', tagline: 'Doğruyu bil, seriyi yakala.', rule: 'Bilgi kategorileri. Kolay 300, orta 450, zor 600 puan; art arda 3. doğrudan itibaren seri bonusu.' },
  fun: { name: 'Eğlenceli', title: 'Eğlence Kanalı', tagline: 'Şarkılar, diziler, ünlüler ve internet.', rule: 'Müzik, dizi, ünlüler, internet ve nostalji. Fotoğraf, şarkı sözü ve emoji soruları.' },
  number: { name: 'Sayı tahmini', title: 'Tahmin Ustası', tagline: 'En yakın tahmin kazanır.', rule: 'Sayıyı tahmin et. En yakın 500 puan, %1 içinde kıl payı 750, tam isabet 1000.' },
  final: { name: 'Final', title: 'Büyük Final', tagline: 'İki finalist, dört soru, tek kupa.', rule: 'İlk iki kişi finalde. Kategori seç, cevabı söyle, yaz. Her yanlışta ipucu açılır: 1000 / 900 / 800 / 700 puan.' },
  whose: { name: 'Kim Yazdı?', title: 'Kim Yazdı?', tagline: 'Cevap ekranda, sahibi aramızda.', rule: 'Ekrandaki cevabı kim yazdı? Doğru tahmin 300 puan. Kimse bilemezse cevabın sahibi 300 gizem bonusu alır.' },
  majority: { name: 'Çoğunluk', title: 'Çoğunluk Kazanır', tagline: 'Doğru cevap yok, kalabalığa uy.', rule: 'Doğru cevap yok. En kalabalık grupta olanlar 300 puan alır, zirvede eşitlik varsa 150.' },
};

export interface RoundSetting {
  kind: RoundKind;
  /** Soru sayısı (final: tur sayısı, sabit 4). */
  count: number;
  /** Klasik/Eğlenceli: seçili alt kategoriler. Sayı tahmini/final: boş. */
  categories: string[];
  preset: Preset;
  /** Yalnızca son normal (Klasik/Eğlenceli) turda geçerli: son soru altın soru. */
  golden: boolean;
  /** 0 = süresiz; belirtilmezse oyun süresi kullanılır. */
  durationSec?: DurationSec;
}

/** Tur etiketi: soru/sıralama görünümlerinde "2. tur · Soru 3 / 10". */
export interface RoundTag {
  /** 1'den başlar. */
  no: number;
  of: number;
  kind: RoundKind;
  name: string;
  /** Tur içindeki soru (1'den başlar). */
  qNo: number;
  qOf: number;
}

export interface RoundIntro {
  no: number;
  of: number;
  kind: RoundKind;
  name: string;
  rule: string;
  title: string;
  tagline: string;
  count: number;
  /** Final turu: finalistler (puanlar taşınır). */
  finalists?: { id: string; nickname: string; score: number }[];
}

/** Puan çarpanı (taban puana uygulanır; seri bonusu çarpandan bağımsız). */
export const DIFFICULTY_MULTIPLIER: Record<Difficulty, number> = { easy: 1, medium: 1.5, hard: 2 };
/** Altın soru (son soru) çarpanı: zorluk çarpanının YERİNE sabit ×3 (orta da zor da ×3). */
export const GOLDEN_MULTIPLIER = 3;
/** Zor sorulara eklenen süre. */
export const HARD_EXTRA_MS = 5000;
/** Doğru/Yanlış soruları: zorluk (ya da altın) çarpanından sonra ×0,75 (yazı-tura şansı %50). */
export const TF_MULTIPLIER = 0.75;
export type Preset = 'relaxed' | 'balanced' | 'hard' | 'medium-hard';
export const PRESETS: readonly Preset[] = ['relaxed', 'balanced', 'hard', 'medium-hard'];
/** Kolay / orta / zor payları. */
export const PRESET_SHARES: Record<Preset, Record<Difficulty, number>> = {
  relaxed: { easy: 0.6, medium: 0.3, hard: 0.1 },
  balanced: { easy: 0.4, medium: 0.4, hard: 0.2 },
  hard: { easy: 0.2, medium: 0.4, hard: 0.4 },
  'medium-hard': { easy: 0, medium: 0.6, hard: 0.4 },
};

export type Phase =
  | 'lobby'
  | 'round'
  | 'golden'
  | 'countdown'
  | 'question'
  | 'reveal'
  | 'leaderboard'
  | 'final-board'
  | 'final-say'
  | 'final-judge'
  | 'final-reveal'
  | 'final-tie'
  | 'podium';

export type GameMode = 'single' | 'rounds';

export interface Settings {
  /** rounds = sıralı turlar (varsayılan) · single = eski tek turluk oyun (aşağıdaki alanlar). */
  mode: GameMode;
  rounds: RoundSetting[];
  // ---- tek tur (single) ayarları; durationSec iki modda da geçerli
  categories: string[];
  questionCount: QuestionCount;
  durationSec: DurationSec;
  preset: Preset;
  /** Son soru altın soru (sabit ×3) olsun mu. */
  golden: boolean;
  historyMode?: 'unseen' | 'all';
  /** Otomasyon denemesinde soru geçmişi ve istatistik yazılmaz. */
  recordGame?: boolean;
  /** Host'un lobide kapattığı final kategorileri (varsayılan: hepsi açık; en az 4 açık kalır). */
  finalOff?: string[];
}

export interface CategoryInfo {
  id: string;
  name: string;
  icon: string;
  /** Üst kategori id'si; üst kategorilerde null. */
  parent: string | null;
  /** Alt kategoride soru sayısı; üst kategoride alt kategorilerin toplamı. */
  count: number;
  unseen?: number;
  mediumHard?: number;
  unseenMediumHard?: number;
  numberUnseen?: number;
  /** Alt kategori seçilebilir mi (count ≥ MIN_PLAYABLE). Üst kategoride: en az bir alt kategori seçilebilir. */
  playable: boolean;
  /** Yalnızca TEST_MODE'da görünen test kategorisi (gerçek kategorilerle birlikte seçilemez). */
  test?: boolean;
  /** Hangi turun havuzu (yoksa classic). */
  round?: CategoryPool;
  /** Alt kategorideki sayı tahmini (type=number) soruları; count'a dahil değildir. */
  numberCount?: number;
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
  /** 0 = süresiz; diğerlerinde zor sorularda +5 sn dahil. */
  durationMs: number;
  /** type=flag: ISO 3166-1 alpha-2 (küçük harf). */
  flag?: string;
  /** type=emoji: gösterilecek emoji dizisi. */
  emoji?: string;
  /** type=image: self-host webp adresi (içerik hash'i; dosya adı cevabı sızdırmaz). */
  image?: string;
  /** type=image: CSS object-position (yüz kesilmesin). */
  imageFocus?: string;
  /** type=lyric: en fazla 2 satır şarkı sözü. */
  lyric?: string;
  /** type=number: birim (örn. "metre") ve tür. Şık yoktur (options boş). */
  unit?: string;
  kind?: NumberKind;
  /** Final elemesi: yalnızca verilen oyuncular tahmin yapabilir. */
  tiebreak?: string[];
  /** Turlu oyunda tur etiketi. */
  round?: RoundTag;
  /** Sosyal tur sorusu. whose: ekrandaki cevap ve isim şıkları (options = isimler) · majority: among = şıklar oyuncu isimleri. */
  social?: { kind: 'whose'; answer: string; choices: { id: string; nickname: string }[] } | { kind: 'majority'; among: boolean; choices?: { id: string; nickname: string }[] };
}

/** Sosyal tur reveal'i. whose: önce kimin kimi seçtiği (picks), sonra gerçek sahip · majority: isimler şıkların altında, kazanan şıklar. */
export type SocialReveal =
  | { kind: 'whose'; skipped: boolean; ownerId: string | null; ownerNickname: string | null; mystery: boolean; picks: { id: string; nickname: string; choice: number }[] }
  | { kind: 'majority'; groups: { id: string; nickname: string }[][]; winners: number[]; points: number };

/** Lobide sosyal turların durumu. */
export interface SocialLobby {
  status: Record<SocialKind, RoundStatus>;
  /** Soru içeriği hazır mı (yoksa tur eklenemez). */
  ready: Record<SocialKind, boolean>;
  minPlayers: number;
  /** Kim Yazdı? turu planlandıysa: en az bir cevap yazan oyuncu sayısı (cevaplar asla gönderilmez). */
  whose?: { written: number; of: number };
}

/** Kim Yazdı?: oyuncunun kendi kişisel soruları ve cevapları (yalnızca kendisine gider). */
export interface WhoseMe {
  prompts: { slot: number; text: string; answer: string | null; swapped: boolean }[];
  /** Tur gelene kadar true (sonra cevaplar kilitlenir). */
  open: boolean;
}

/**
 * Sayı tahmini açılışı üç adımdır, host "Devam" ile ilerler (kendiliğinden ilerlemez):
 * - guesses: kartlar döner, tahminler görünür. Doğru cevap, fark ve kazanan bu adımda HİÇBİR istemciye gitmez.
 * - count: sayaç yükselir (NUMBER_ANIM_MS); doğru cevap ve sonuçlar bu adımda gider. elapsedMs = adımın başından beri geçen süre.
 * - result: animasyon sürerken "Devam" basıldıysa sonuç hareketsiz gösterilir. Sonraki "Devam" sıralamaya geçer.
 */
export type NumberStage = 'guesses' | 'count' | 'result';
export interface NumberGuess {
  id: string;
  nickname: string;
  value: number;
  /** count/result adımında. */
  diff?: number;
  winner?: boolean;
}
export interface NumberReveal {
  stage: NumberStage;
  tiebreak?: boolean;
  unit?: string;
  kind: NumberKind;
  /** Küçükten büyüğe. */
  guesses: NumberGuess[];
  /** Tahmin göndermeyenler (takma adlar). */
  missing: string[];
  /** count/result: doğru cevap. */
  answer?: number;
  /** count/result: tam isabet var mı (kazananlar ×2). */
  exact?: boolean;
  /** count/result: kazanana verilen puan (tam isabette ×2 dahil). */
  points?: number;
  /** count/result: kazananın farkı 0 (exact && !bullseye → kıl payı). */
  bullseye?: boolean;
  /** Sayı turu yorumu (kazananın altında, tek satır). */
  note?: Headline;
  /** count: adım başladığından beri geçen süre (yeniden bağlanan istemci animasyonu buradan sürdürür). */
  elapsedMs?: number;
}
/** Sayaç + doğru cevap + eleme + kazanan toplamı (≤ 12 sn). TV ve telefon aynı zaman çizelgesini kullanır. */
export const NUMBER_TIMELINE = { countMs: 5200, holdMs: 1300, eliminateMs: 2600, pauseMs: 700, winnerMs: 1400 } as const;
export const NUMBER_ANIM_MS = NUMBER_TIMELINE.countMs + NUMBER_TIMELINE.holdMs + NUMBER_TIMELINE.eliminateMs + NUMBER_TIMELINE.pauseMs + NUMBER_TIMELINE.winnerMs;

/** Final tahtasındaki hücre: harf kutusu (box) gizliyse ch=null. Boşluk ve noktalama baştan görünür. */
export interface HintCell {
  ch: string | null;
  box: boolean;
}

export interface FinalView {
  finalists: { id: string; nickname: string; score: number; connected: boolean }[];
  board: { id: string; name: string; taken: boolean; available: boolean; by?: string }[];
  /** 0'dan başlar; toplam FINAL_TURNS. */
  turn: number;
  turns: number;
  /** Bu turda kategori seçen finalist. */
  picker: string;
  question?: { category: string; categoryName: string; text: string; difficulty: Difficulty };
  /** 0–3. */
  attempt: number;
  /** Sıradaki/şu anki deneme sahibi. */
  attempter: string;
  /** Bu denemede doğru cevabın değeri. */
  points: number;
  /** 2. denemeden itibaren: harf uzunluğu (+ açılan harfler). */
  hint?: HintCell[];
  /** final-judge/final-reveal: yazılan cevap. */
  typed?: string;
  verdict?: boolean;
  overridden?: boolean;
  /** Yalnızca final-reveal'de: doğru cevap. */
  answer?: string;
  winner?: string | null;
  gained?: number;
  /** Bu sorudaki denemeler (yazılanlar ve sonuçları). */
  tries: { by: string; typed: string | null; correct: boolean }[];
  tie?: boolean;
}

export interface RankRow {
  id: string;
  nickname: string;
  score: number;
  /** Beraberlik bozma: doğru cevap sayısı, sonra zor doğru sayısı. */
  correct: number;
  hardCorrect: number;
  rank: number;
  prevRank: number | null;
  gained: number;
  streak: number;
  /** Bağlantısı kopan oyuncu listede soluk görünür (kaybolmaz). */
  connected?: boolean;
}

export interface LastResult {
  choice: number | null;
  correct: boolean;
  points: number; // shared/points.ts (bonus hariç)
  bonus: number; // seri bonusu (çarpandan bağımsız)
  gained: number; // points + bonus
  multiplier: number; // uygulanan toplam çarpan: (altın ? 3 : zorluk) × (D/Y ? 0,75 : 1)
  difficulty: Difficulty;
  /** Doğru/Yanlış sorusu (×0,75 uygulandı). */
  tf: boolean;
  golden: boolean;
  /** Sosyal tur: mine = cevap bu oyuncunundu (seçimi puan getirmez) · mystery = kimse bilemedi, gizem bonusu · skipped = cevap geçildi · tie = zirvede eşitlik. */
  social?: { kind: SocialKind; mine?: boolean; mystery?: boolean; skipped?: boolean; tie?: boolean };
  /** Bu yanlışla bozulan seri (3 ve üzeriyse telefonda yazı çıkar). */
  brokenStreak?: number;
  /** Sayı tahmini sorusu: kendi tahmini, farkı, kazandı mı. */
  number?: { guess: number | null; diff: number | null; winner: boolean; exact: boolean; bullseye?: boolean; winnerDiff: number | null };
}

export interface Me {
  id: string;
  nickname: string;
  score: number;
  rank: number;
  streak: number;
  /** Bu soru için gönderilmiş cevap (yeniden bağlanınca "cevabın alındı" ekranını göstermek için). */
  answered: number | null;
  /** Sayı tahmini: bu soru için onaylanmış tahmin. */
  guess?: number | null;
  last: LastResult | null;
  /** Önceki sıralamadaki yeri (telefondaki "yükseldin/düştün" yazısı için). */
  prevRank?: number | null;
  /** Kim Yazdı?: ekrandaki cevap bu oyuncunun ("Bu senin, belli etme!"). Yalnızca sahibine gider. */
  mine?: boolean;
  /** Kim Yazdı? turu planlandıysa kişisel sorular. */
  whose?: WhoseMe;
}

interface Base {
  /** TV yazısı (final açılışı, şampiyon; shared/quips.ts). */
  quip?: string;
  stepId: number;
  remote: { id: string; nickname: string } | null;
  code: string;
  players: number;
}

export type RoomView =
  | (Base & { phase: 'lobby'; settings: Settings; roster: PlayerPublic[]; social: SocialLobby })
  | (Base & { phase: 'round'; round: RoundIntro; remainingMs: number })
  | (Base & { phase: 'golden'; index: number; total: number; remainingMs: number; round?: RoundTag })
  | (Base & {
      phase: 'countdown';
      index: number;
      total: number;
      categoryName: string;
      golden: boolean;
      remainingMs: number;
      round?: RoundTag;
      /** Sıradaki sorunun önden yüklenecek görseli (bayrak/fotoğraf). Cevapla ilgisi yoktur. */
      preload?: { flag?: string; image?: string };
    })
  | (Base & { phase: 'question'; question: QuestionPublic; remainingMs: number; answered: number; eligible: number; /** Sayı: tahmin gönderenlerin id'leri (değer yok). */ guessed?: string[] })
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
      round?: RoundTag;
      /** type=number: tahminler ve kazanan(lar). answerIndex -1, counts boş. */
      number?: NumberReveal;
      /** Sosyal tur (whose: answerIndex = sahibin şıkkı, geçildiyse -1 · majority: -1). */
      social?: SocialReveal;
    })
  | (Base & {
      phase: 'leaderboard';
      index: number;
      total: number;
      top: RankRow[];
      recap: { text: string; answer: string; flag?: string; image?: string; emoji?: string; lyric?: string };
      next: 'question' | 'round' | 'podium' | 'tiebreak';
      /** Spiker başlığı: bu sorudaki en ilginç olay (yoksa "Sıralama"). */
      headline?: Headline;
      remainingMs: number;
      round?: RoundTag;
      /** Turun son sorusundan sonraki genel sıralama. */
      roundEnd?: boolean;
      /** Sıradaki tur final ise: finale kalanlar. */
      finalists?: string[];
    })
  | (Base & { phase: 'final-board' | 'final-say' | 'final-judge' | 'final-reveal' | 'final-tie'; final: FinalView; remainingMs: number })
  | (Base & { phase: 'podium'; ranking: RankRow[]; total: number; /** Final berabere bitti: iki finalist de 1. */ finalTie?: boolean });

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
  | 'final_min'
  | 'round_unavailable'
  | 'not_your_turn'
  | 'not_enough_players'
  | 'round_soon';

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
  /** Sayı tahmini: tek onaylı tahmin (tam sayı, ≥ 0). */
  'player:guess': (p: { index: number; value: number }, ack: (r: Ack) => void) => void;
  /** Final: sırası gelen finalist kategori seçer. */
  'player:final-pick': (p: { category: string }, ack: (r: Ack) => void) => void;
  /** Final: sırası gelen finalist söylediğini yazar. */
  'player:final-answer': (p: { text: string }, ack: (r: Ack) => void) => void;
  'host:final-pick': (p: { category: string }, ack: (r: Ack) => void) => void;
  /** Final: host kararı (kabul/ret). final-say'de (yazılmadan) ve final-judge'da geçerli. */
  'host:final-override': (p: { accept: boolean; stepId: number }, ack: (r: Ack) => void) => void;
  'host:remote': (p: { playerId: string | null }, ack: (r: Ack) => void) => void;
  'player:remote-next': (p: { stepId: number }, ack: (r: Ack) => void) => void;
  'player:remote-override': (p: { accept: boolean; stepId: number }, ack: (r: Ack) => void) => void;
  'host:create': (ack: (r: Ack<{ code: string; state: HostView }>) => void) => void;
  'host:watch': (p: { code: string }, ack: (r: Ack<{ code: string; state: HostView }>) => void) => void;
  'host:settings': (p: Partial<Settings>, ack: (r: Ack<{ settings: Settings }>) => void) => void;
  'host:start': (ack: (r: Ack) => void) => void;
  'host:next': (p: { stepId: number }, ack: (r: Ack) => void) => void;
  'host:close-answers': (p: { stepId: number }, ack: (r: Ack) => void) => void;
  'host:end': (ack: (r: Ack) => void) => void;
  'host:again': (p: { restart?: boolean }, ack: (r: Ack) => void) => void;
  'host:kick': (p: { playerId: string }, ack: (r: Ack) => void) => void;
  /** Kim Yazdı?: kişisel soruya cevap (boş = sil). En fazla WHOSE_ANSWER_MAX karakter. */
  'player:whose-answer': (p: { slot: number; text: string }, ack: (r: Ack) => void) => void;
  /** Kim Yazdı?: soruyu bir kez değiştir (o sorunun cevabı silinir). */
  'player:whose-swap': (p: { slot: number }, ack: (r: Ack<{ text: string }>) => void) => void;
  /** Kim Yazdı?: "Bu cevabı geç" (kimse puan almaz, sahibi açıklanmaz). */
  'host:skip-item': (p: { stepId: number }, ack: (r: Ack) => void) => void;
  'player:remote-skip': (p: { stepId: number }, ack: (r: Ack) => void) => void;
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
  final_min: 'En az 4 final kategorisi açık kalmalı.',
  round_unavailable: 'Bu tur için yeterli soru yok.',
  not_your_turn: 'Sıra sende değil.',
  not_enough_players: `Bu tur için en az ${SOCIAL_MIN_PLAYERS} oyuncu gerekli.`,
  round_soon: 'Bu tur yakında açılacak.',
};

/** Gösterilecek "Soru x / y": turlu oyunda tur içi sıra. */
export function questionLabel(v: { index: number; total: number; round?: RoundTag }): string {
  return v.round ? `${v.round.qNo} / ${v.round.qOf}` : `${v.index + 1} / ${v.total}`;
}
