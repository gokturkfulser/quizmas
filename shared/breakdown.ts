// Reveal'deki tek satırlık puan dökümü (istemci gösterir, testler doğrular).
import { DIFFICULTY_MULTIPLIER, TF_MULTIPLIER, type Difficulty, type LastResult } from './protocol.js';

const STARS: Record<Difficulty, string> = { easy: '⭐', medium: '⭐⭐', hard: '⭐⭐⭐' };
const num = (n: number) => String(n).replace('.', ',');
const int = (n: number) => Math.round(n).toLocaleString('tr-TR');

/**
 * Yalnız doğru cevapta anlamlı.
 * Örn. "Hız 912 × ⭐⭐ 1,5 + Seri 200" · "Hız 870 × Altın 3" · "Hız 940 × ⭐ 1 × D/Y 0,75".
 */
export function breakdown(last: Pick<LastResult, 'speed' | 'difficulty' | 'golden' | 'tf' | 'bonus'>): string {
  const parts = [`Hız ${int(last.speed)}`];
  parts.push(last.golden ? '× Altın 3' : `× ${STARS[last.difficulty]} ${num(DIFFICULTY_MULTIPLIER[last.difficulty])}`);
  if (last.tf) parts.push(`× D/Y ${num(TF_MULTIPLIER)}`);
  if (last.bonus > 0) parts.push(`+ Seri ${int(last.bonus)}`);
  return parts.join(' ');
}
