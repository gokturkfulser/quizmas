import { useEffect } from 'react';
import { fx } from '../lib/fx';

/** `fire` değiştiğinde ortak fx döngüsünde confetti patlatır. */
export function Confetti({ fire }: { fire: number }) {
  useEffect(() => {
    if (fire) fx.confetti();
  }, [fire]);
  return null;
}
