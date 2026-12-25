// Oyundaki yazılar: hepsi burada. Metinler olduğu gibi kullanılır; {isim} yalın yazılır (ek getirilmez), {n} sayıdır.
// Seçim kuralı: aynı oyunda bir grubun hepsi kullanılmadan tekrar yok (QuipDeck).

export const QUIPS = {
  /** Ana sayfa: sırayla değişir. */
  home: [
    'Yılın son tartışması burada çıkacak.',
    'Genel kültürün kadar konuş.',
    "Google'a bakan bulaşıkları yıkar.",
    "Kaybeden 'zaten ciddi oynamadım' diyecek.",
    'Mandalinanı al, yerine geç.',
  ],
  /** Telefondaki sıralama ekranı. */
  phone: {
    rose: ['Yukarıda hava güzel.', 'Arkana bakma, geliyorlar.', 'Birilerini üzdün.'],
    fell: ['Taktik icabı geriledin.', 'Manzara buradan da fena değil.', 'Birazdan toparlarsın. Belki.'],
    last: ['Buradan sonrası hep yukarı.', 'Sıralamayı sen taşıyorsun.'],
  },
  tv: {
    finalStart: ['Şimdiye kadarki her şey ısınmaydı.'],
    champion: ['{isim} bunu bir yıl anlatacak.'],
  },
} as const;

/** Sıralama spikeri (öncelik: server/game/announcer.ts → PRIORITY) ve sayı turu yorumları. */
export const ANNOUNCER = {
  // a) tek kişi bildi
  oneRight: ['Tek bilen {isim}. Kalanlar figüran.', '{isim} bildi, {n} kişi izledi.', 'Salonda bir kişi çalışmış: {isim}', '{isim} kopya vermedi, belli.'],
  // b) geri dönüş
  comeback: ['Comeback is real: {isim}', '{isim} için erken konuşmuşuz.', '{isim} geri döndü, kapıyı da çarptı.', 'Üst sıralar tedirgin, {isim} geliyor.'],
  // c) yeni tek lider
  newLeader: ['Koltuk el değiştirdi: {isim}', 'Yeni patron: {isim}', '{isim} zirvede. Bakalım ne kadar.', '{isim} öne geçti, eski lider susuyor.'],
  // d) 4+ seri
  streak: ['{isim} üst üste {n} soru bildi. Normal mi?', '{isim} için doping testi istiyoruz.', '{isim} yanılmayı unuttu.', 'Biri {isim} ile konuşsun.'],
  // e) 4+ seri bozuldu
  streakBroken: ['Seri bitti, {isim} aramıza döndü.', '{isim} sonunda yanıldı, salon rahatladı.', '{n} soruluk rüya bitti: {isim}'],
  // f) 4+ sıra düştü
  drop: ['{isim} serbest düşüşte.', '{isim} için kemerler bağlansın.', '{isim} az önce yukarıdaydı.'],
  // g) 3+ sıra yükseldi
  rise: ['{isim} asansöre bindi.', '{isim} tek soruda {n} sıra atladı.', '{isim} sollamaya çıktı.'],
  // h) kimse bilemedi
  noneRight: ['Soru 1, salon 0.', 'Kimse bilemedi, konu kapandı.', 'Toplu sessizlik. Devam edelim.'],
  // i) herkes bildi
  allRight: ['Bu soru hediyeydi.', 'Herkes bildi, kimse hava atamıyor.', 'Bunu bilmeyen zaten gelmezdi.'],
  // j) ilk iki arasında 1–150 puan
  closeTop: ['Zirvede fark {n} puan.', '{isim} önde ama arkasına bakıyor.', 'Zirvede nefesler tutuldu.'],
  // k) lider 1000+ önde
  runaway: ['{isim} başka bir yarışmada.', '{isim} farkı açtı: {n} puan.', 'Biri {isim} için bir şey yapsın.'],
  // l) zirvede eşitlik
  topTie: ['Zirvede {n} kişi, tek koltuk.', 'Zirve kalabalık, biri insin.'],
  // m) 4. sorudan sonra ilk puan
  firstPoints: ['{isim} siftahı yaptı.', '{isim} sıfırdan çıktı, alkış.'],
  // sayı turu (kazananın altında)
  numberExact: ['Bu tahmin değil, istihbarat.', '{isim} bunu bir yerden biliyor.', 'Sayaç bile şaşırdı.'],
  numberClose: ['Bir nefes kalmış.', '{isim} ucundan kaçırdı.'],
  numberZeros: ['Biri sıfırlarla fazla oynamış.'],
  numberFar: ['En iyisi buysa yandık.'],
} as const;

/** Birinci için söylenemeyecek laflar (kişinin arkadan geldiğini söyler). */
export const NOT_FOR_LEADER: readonly string[] = ['Üst sıralar tedirgin, {isim} geliyor.'];

export type NumberCommentKind = 'numberExact' | 'numberClose' | 'numberZeros' | 'numberFar';
export type AnnouncerKind = Exclude<keyof typeof ANNOUNCER, NumberCommentKind>;
export type TvQuipKind = keyof typeof QUIPS.tv;
export type PhoneQuipKind = keyof typeof QUIPS.phone;

/** Spiker başlığı / yorum: şablon + yalın isim + sayı (istemci isim kısmını hardal yazar). */
export interface Headline {
  tpl: string;
  name?: string;
  n?: number;
}

/** {isim} ve {n} yerleştirilmiş düz metin. */
export function headlineText(h: Headline): string {
  return h.tpl.replaceAll('{isim}', h.name ?? '').replaceAll('{n}', h.n !== undefined ? h.n.toLocaleString('tr-TR') : '');
}

/** {isim} yalın yerleştirilir. */
export const fillName = (text: string, name?: string): string => text.replaceAll('{isim}', name ?? '');

/** Grup başına "hepsi kullanılmadan tekrar yok" seçici. Oyun başında reset(). */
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

/** Telefondaki sıralama yazısı türü. */
export function phoneStandingKind(rank: number, prevRank: number | null | undefined, players: number): PhoneQuipKind | null {
  if (players >= 3 && rank === players) return 'last';
  if (prevRank == null) return null;
  if (rank < prevRank) return 'rose';
  if (rank > prevRank) return 'fell';
  return null;
}
