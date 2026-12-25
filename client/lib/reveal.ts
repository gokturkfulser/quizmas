// Cevap açılışı (studio): zaman çizelgesi ve kürsü durumu. Saf fonksiyonlar (testli).
//
// 0 – darkMs      : arka plan (duvar, zemin, şeritler) kararır; dört şık birebir aynı (doğru şık bilgisi stile yansımaz)
// darkMs          : ışık doğru şıkka lightMs içinde yumuşakça gelir; yanlışlar düz koyu petrol olur
// countsMs        : oy sayıları ve çubuklar
// doneMs          : her şey yerinde (≤ 1,5 sn). Hiçbir şey yer ya da boyut değiştirmez.
export const REVEAL_TIMING = { darkMs: 450, lightMs: 300, countsMs: 800, barMs: 450, doneMs: 1500 } as const;

export type DeskState = 'idle' | 'win' | 'lose';

/** Kürsünün açılış durumu. Işık yanmadan (lit=false) bütün şıklar aynı: 'idle'. */
export function deskState(i: number, answerIndex: number | undefined, lit: boolean): DeskState {
  if (!lit || answerIndex === undefined) return 'idle';
  return i === answerIndex ? 'win' : 'lose';
}

/** Kürsünün class listesi: yalnız deskState'e bağlıdır (doğru şık önceden sızmaz). */
export function deskClass(state: DeskState): string {
  return state === 'win' ? 'win' : state === 'lose' ? 'lose' : '';
}
