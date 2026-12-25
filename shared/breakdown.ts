// Reveal'deki tek satırlık puan dökümü (istemci gösterir, testler doğrular). Puanlar shared/points.ts'den.
import type { LastResult } from './protocol.js';
import { pts, questionValue } from './points.js';

/**
 * Yalnız doğru cevapta anlamlı.
 * Örn. "450 puan + seri 100" · "Altın soru 900 puan" · "200 puan".
 */
export function breakdown(last: Pick<LastResult, 'difficulty' | 'golden' | 'tf' | 'bonus'>): string {
  const base = questionValue(last.difficulty, last.golden, last.tf ? 'tf' : 'mcq');
  const parts = [`${last.golden ? 'Altın soru ' : ''}${pts(base)} puan`];
  if (last.bonus > 0) parts.push(`+ seri ${pts(last.bonus)}`);
  return parts.join(' ');
}
