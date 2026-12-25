// Sıralama spikeri: o soruda olan en ilginç olayı gerçek oyun verisinden seçer.
// Saf fonksiyonlar (room.ts ve testler kullanır). Metinler shared/quips.ts → ANNOUNCER.
import { ANNOUNCER, NOT_FOR_LEADER, QuipDeck, type AnnouncerKind, type Headline } from '../../shared/quips.js';
import type { Rng } from './questionBank.js';

export interface PlayerSnap {
  id: string;
  nickname: string;
  score: number;
  /** Bu sorudan önceki puan. */
  prevScore: number;
  rank: number;
  prevRank: number | null;
  /** Üç soru önceki sıra (yoksa null). */
  rank3Ago: number | null;
  /** Son üç sorunun hepsini bildi mi (bu soru dahil). */
  last3Correct: boolean;
  streak: number;
  /** Bu soruyu bildi mi (şıklı soruda); sayı/sosyal soruda null. */
  correctNow: boolean | null;
  /** Bu soruda bozulan seri (yoksa 0). */
  brokenStreak: number;
}

export interface QuestionSnap {
  /** choice: şıklı bilgi sorusu · number · social */
  kind: 'choice' | 'number' | 'social';
  /** Oyundaki sırası (0 tabanlı). */
  index: number;
  players: number;
  /** Şıklı soruda doğru bilen sayısı. */
  correctCount: number;
}

export interface AnnounceEvent {
  type: AnnouncerKind;
  id?: string;
  name?: string;
  n?: number;
  /** Olaydaki kişinin şimdiki sırası (laf seçimi için). */
  rank?: number;
  impact: number;
}

/** Öncelik sırası (a → m). */
export const PRIORITY: readonly AnnouncerKind[] = ['oneRight', 'comeback', 'newLeader', 'streak', 'streakBroken', 'drop', 'rise', 'noneRight', 'allRight', 'closeTop', 'runaway', 'topTie', 'firstPoints'];

/** O soruda geçerli olayların hepsi (her tür için en etkili kişi; eşitlikte rastgele). */
export function findEvents(players: readonly PlayerSnap[], q: QuestionSnap, rng: Rng): AnnounceEvent[] {
  const out: AnnounceEvent[] = [];
  const n = players.length;
  if (!n) return out;
  const best = (type: AnnouncerKind, list: { p: PlayerSnap; impact: number; n?: number }[]) => {
    if (!list.length) return;
    const top = Math.max(...list.map((x) => x.impact));
    const ties = list.filter((x) => x.impact === top);
    const x = ties[Math.floor(rng() * ties.length)]!;
    out.push({ type, id: x.p.id, name: x.p.nickname, rank: x.p.rank, ...(x.n !== undefined ? { n: x.n } : {}), impact: x.impact });
  };
  const leaders = players.filter((p) => p.rank === 1);
  const sorted = [...players].sort((a, b) => b.score - a.score);
  const choice = q.kind === 'choice';

  // a) tek kişi bildi (en az 4 oyuncu)
  if (choice && n >= 4 && q.correctCount === 1) {
    const p = players.find((x) => x.correctNow);
    if (p) out.push({ type: 'oneRight', id: p.id, name: p.nickname, rank: p.rank, n: n - 1, impact: 1 });
  }
  // b) geri dönüş: son 3 soruyu bildi, 3 soru önce alt yarıda, en az 2 sıra yükseldi
  best('comeback', players.filter((p) => p.last3Correct && p.rank3Ago !== null && p.rank3Ago > n / 2 && p.rank3Ago - p.rank >= 2).map((p) => ({ p, impact: p.rank3Ago! - p.rank })));
  // c) yeni tek lider
  if (leaders.length === 1 && leaders[0]!.prevRank !== null && leaders[0]!.prevRank !== 1) out.push({ type: 'newLeader', id: leaders[0]!.id, name: leaders[0]!.nickname, rank: 1, impact: 1 });
  // d) 4+ seri (bu soruyu da bildi)
  best('streak', players.filter((p) => p.correctNow === true && p.streak >= 4).map((p) => ({ p, impact: p.streak, n: p.streak })));
  // e) 4+ seri bozuldu
  best('streakBroken', players.filter((p) => p.brokenStreak >= 4).map((p) => ({ p, impact: p.brokenStreak, n: p.brokenStreak })));
  // f) 4+ sıra düştü
  best('drop', players.filter((p) => p.prevRank !== null && p.rank - p.prevRank >= 4).map((p) => ({ p, impact: p.rank - p.prevRank!, n: p.rank - p.prevRank! })));
  // g) 3+ sıra yükseldi
  best('rise', players.filter((p) => p.prevRank !== null && p.prevRank - p.rank >= 3).map((p) => ({ p, impact: p.prevRank! - p.rank, n: p.prevRank! - p.rank })));
  // h) kimse bilemedi · i) herkes bildi
  if (choice && n >= 2 && q.correctCount === 0) out.push({ type: 'noneRight', impact: 1 });
  if (choice && n >= 2 && q.correctCount === n) out.push({ type: 'allRight', impact: 1 });
  // j) ilk iki arasında 1–150 · k) lider 1000+ önde
  if (leaders.length === 1 && sorted.length >= 2) {
    const gap = sorted[0]!.score - sorted[1]!.score;
    const l = leaders[0]!;
    if (gap >= 1 && gap <= 150) out.push({ type: 'closeTop', id: l.id, name: l.nickname, rank: 1, n: gap, impact: 1 });
    if (gap >= 1000) out.push({ type: 'runaway', id: l.id, name: l.nickname, rank: 1, n: gap, impact: gap });
  }
  // l) zirvede eşitlik (ilk soru hariç)
  if (q.index > 0 && leaders.length >= 2) out.push({ type: 'topTie', n: leaders.length, impact: leaders.length });
  // m) 4. sorudan sonra ilk puan
  if (q.index >= 4) best('firstPoints', players.filter((p) => p.prevScore === 0 && p.score > 0).map((p) => ({ p, impact: 1 })));
  return out.sort((a, b) => PRIORITY.indexOf(a.type) - PRIORITY.indexOf(b.type));
}

/**
 * Önceliğe göre ilk olay; ama bir önceki duyuruyla aynı tür ya da aynı kişi olursa (başka uygun olay varsa) sıradakine geçer.
 */
export function chooseEvent(events: readonly AnnounceEvent[], last: { type: AnnouncerKind; id?: string } | null): AnnounceEvent | null {
  if (!events.length) return null;
  const fresh = events.find((e) => !last || (e.type !== last.type && (!e.id || e.id !== last.id)));
  return fresh ?? events[0]!;
}

/** Olayın metni: türün grubundan, grup bitmeden tekrarsız. {isim} ve {n} istemcide yerleşir. */
export function headlineFor(e: AnnounceEvent, deck: QuipDeck): Headline {
  // birinciye "arkadan geliyor" denmez (o kişi için ayrı deste: grup kuralı korunur)
  const leader = e.rank === 1;
  const pool = leader ? ANNOUNCER[e.type].filter((t) => !NOT_FOR_LEADER.includes(t)) : ANNOUNCER[e.type];
  return { tpl: deck.pick(`ann:${e.type}${leader ? ':lider' : ''}`, pool), ...(e.name ? { name: e.name } : {}), ...(e.n !== undefined ? { n: e.n } : {}) };
}

// ------------------------------------------------------------------ sayı turu yorumu

export function numberComment(
  r: { bullseye: boolean; exact: boolean; winners: string[]; winnerDiff: number | null },
  guesses: readonly number[],
  answer: number,
  kind: 'year' | 'quantity' | string,
  winnerName: string | undefined,
  deck: QuipDeck,
): Headline | null {
  const pick = (k: 'numberExact' | 'numberClose' | 'numberZeros' | 'numberFar', name?: string): Headline => ({ tpl: deck.pick(`num:${k}`, ANNOUNCER[k]), ...(name ? { name } : {}) });
  if (!guesses.length) return null;
  if (r.bullseye) return pick('numberExact', winnerName);
  if (kind === 'year') return null;
  if (r.exact) return pick('numberClose', winnerName);
  const a = Math.abs(answer);
  if (a > 0 && guesses.some((g) => g > 10 * a)) return pick('numberZeros');
  if (a > 0 && r.winnerDiff !== null && r.winnerDiff > 0.5 * a) return pick('numberFar');
  return null;
}
