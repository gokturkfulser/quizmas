// Telefon yazıları: oyun (oda kodu) başına tekrarsız; aynı adımda hep aynı yazı.
import { QUIPS, QuipDeck, type PhoneQuipKind } from '../../shared/quips';

let deck: { code: string; deck: QuipDeck } | null = null;
const chosen = new Map<string, string>();

export function phoneQuip(code: string, stepId: number, kind: PhoneQuipKind | null): string | null {
  if (!kind) return null;
  if (deck?.code !== code) {
    deck = { code, deck: new QuipDeck() };
    chosen.clear();
  }
  const key = `${stepId}:${kind}`;
  let text = chosen.get(key);
  if (!text) {
    text = deck.deck.pick(kind, QUIPS.phone[kind]);
    chosen.set(key, text);
  }
  return text;
}
