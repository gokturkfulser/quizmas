// Eğlenceli yazılar: hepsi burada. Metinler olduğu gibi kullanılır; {isim} yalın yazılır (ek getirilmez).
// Seçim kuralı: aynı oyunda bir havuzun hepsi kullanılmadan tekrar yok (QuipDeck). TV'de aynı anda en fazla bir yazı.

export const QUIPS = {
  /** Ana sayfa: sırayla değişir. */
  home: [
    'Yılın son tartışması burada çıkacak.',
    'Genel kültürün kadar konuş.',
    "Google'a bakan bulaşıkları yıkar.",
    "Kaybeden 'zaten ciddi oynamadım' diyecek.",
    'Mandalinanı al, yerine geç.',
  ],
  phone: {
    right: ['Bunu bilmen biraz şüpheli.', 'Sallamadın, değil mi?', "Yaz bunu CV'ye.", 'Helal, devam.'],
    wrong: ['Özgüven tamdı ama.', 'Bunu kimseye söylemeyiz.', 'İlk aklına gelen doğruydu, değil mi?', 'Olsun, ortam güzel.'],
    none: ['Mandalina mı soyuyordun?', 'Telefon sende, sen neredesin?'],
    rose: ['Yukarıda hava güzel.', 'Arkana bakma, geliyorlar.', 'Birilerini üzdün.'],
    fell: ['Taktik icabı geriledin.', 'Manzara buradan da fena değil.', 'Birazdan toparlarsın. Belki.'],
    last: ['Buradan sonrası hep yukarı.', 'Sıralamayı sen taşıyorsun.'],
    streak: ['Durdurabilene aşk olsun.', 'Biri şunun telefonunu kontrol etsin.'],
    streakBroken: ['Güzel seriydi, mekânı cennet olsun.'],
  },
  tv: {
    allRight: ['Bu soru fazla kolaymış.', 'Herkes bildi, kimse hava atamıyor.'],
    noneRight: ['Toplu bir sessizlik.', 'Bu konuyu burada kapatalım.'],
    oneRight: ['Tek bilen: {isim}. Hesabını sorun.'],
    sameWrong: ['Hep birlikte yanıldınız, ne güzel.'],
    other: ['Bilenler gülümsüyor, bilmeyenler tavana bakıyor.', "Şimdi 'ben onu diyecektim' zamanı."],
    newLeader: ['Koltuk el değiştirdi: {isim}', 'Yeni patron: {isim}'],
    sameLeader: ['{isim} hâlâ zirvede, rahatsız edici.', '{isim} yerini sevdi.'],
    riser: ['{isim} asansöre bindi.'],
    topTie: ['Zirve kalabalık, biri insin.'],
    numberExact: ['Bu tahmin değil, istihbarat.'],
    numberZeros: ['Biri sıfırlarla fazla oynamış.'],
    finalStart: ['Şimdiye kadarki her şey ısınmaydı.'],
    champion: ['{isim} bunu bir yıl anlatacak.'],
  },
} as const;

export type TvQuipKind = keyof typeof QUIPS.tv;
export type PhoneQuipKind = keyof typeof QUIPS.phone;

/** {isim} yalın yerleştirilir. */
export const fillName = (text: string, name?: string): string => text.replaceAll('{isim}', name ?? '');

/** Havuz başına "hepsi kullanılmadan tekrar yok" seçici. Oyun başında reset(). */
export class QuipDeck {
  private used = new Map<string, Set<number>>();
  constructor(private rng: () => number = Math.random) {}
  reset(): void {
    this.used.clear();
  }
  pick(key: string, pool: readonly string[]): string {
    let used = this.used.get(key);
    if (!used || used.size >= pool.length) {
      used = new Set();
      this.used.set(key, used);
    }
    const free = pool.map((_, i) => i).filter((i) => !used!.has(i));
    const i = free[Math.floor(this.rng() * free.length)] ?? 0;
    used.add(i);
    return pool[i]!;
  }
}

// ------------------------------------------------------------------ TV: hangi yazı (tek)

export interface RevealStats {
  /** Cevap veren oyuncu sayısı. */
  answered: number;
  /** Odadaki oyuncu sayısı. */
  players: number;
  /** Doğru bilenlerin adları. */
  correct: string[];
  /** Şık başına oy. */
  counts: number[];
  answerIndex: number;
}

/** Şıklı soru sonucu için TV yazısı türü. */
export function revealQuipKind(s: RevealStats): { kind: TvQuipKind; name?: string } {
  if (s.answered > 0 && s.correct.length === s.players && s.players >= 2) return { kind: 'allRight' };
  if (s.correct.length === 0) return { kind: 'noneRight' };
  if (s.correct.length === 1 && s.players >= 3) return { kind: 'oneRight', name: s.correct[0] };
  const wrongMax = Math.max(0, ...s.counts.filter((_, i) => i !== s.answerIndex));
  if (s.answered >= 3 && wrongMax > s.answered / 2) return { kind: 'sameWrong' };
  return { kind: 'other' };
}

export interface RankMove {
  nickname: string;
  rank: number;
  prevRank: number | null;
}

/** Sıralama için TV yazısı türü: zirvede eşitlik > yeni lider > 3+ sıra yükselen > lider aynı. */
export function standingsQuipKind(rows: readonly RankMove[]): { kind: TvQuipKind; name?: string } | null {
  if (rows.length < 2) return null;
  const leaders = rows.filter((r) => r.rank === 1);
  if (leaders.length > 1) return { kind: 'topTie' };
  const leader = leaders[0];
  if (!leader) return null;
  if (leader.prevRank !== null && leader.prevRank !== 1) return { kind: 'newLeader', name: leader.nickname };
  const riser = [...rows].filter((r) => r.prevRank !== null && r.prevRank - r.rank >= 3).sort((a, b) => b.prevRank! - b.rank - (a.prevRank! - a.rank))[0];
  if (riser) return { kind: 'riser', name: riser.nickname };
  if (leader.prevRank === 1) return { kind: 'sameLeader', name: leader.nickname };
  return null;
}

/** Sayı sorusu: tam isabet > en uzak tahmin cevabın 10 katından fazla. */
export function numberQuipKind(bullseye: boolean, guesses: readonly number[], answer: number): TvQuipKind | null {
  if (bullseye) return 'numberExact';
  if (guesses.some((g) => Math.abs(answer) > 0 && g > 10 * Math.abs(answer))) return 'numberZeros';
  return null;
}

// ------------------------------------------------------------------ telefon

export interface PhoneRevealCtx {
  status: 'right' | 'wrong' | 'none';
  streak: number;
  brokenStreak?: number;
}

export function phoneRevealKind(c: PhoneRevealCtx): PhoneQuipKind {
  if (c.status !== 'right' && (c.brokenStreak ?? 0) >= 3) return 'streakBroken';
  if (c.status === 'right' && c.streak >= 3) return 'streak';
  return c.status;
}

export function phoneStandingKind(rank: number, prevRank: number | null | undefined, players: number): PhoneQuipKind | null {
  if (players >= 3 && rank === players) return 'last';
  if (prevRank == null) return null;
  if (rank < prevRank) return 'rose';
  if (rank > prevRank) return 'fell';
  return null;
}
