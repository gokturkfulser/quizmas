import { useEffect, useRef, useState } from 'react';

/** Sunucudan gelen remainingMs'i yerel monoton saate çevirir (istemci duvar saatine güvenmez). */
export function deadlineFrom(remainingMs: number): number {
  return performance.now() + remainingMs;
}

/** Saniye cinsinden kalan süre; yalnızca saniye değişince yeniden render eder. */
export function useSecondsLeft(deadline: number | null): number {
  const calc = () => (deadline === null ? 0 : Math.max(0, Math.ceil((deadline - performance.now()) / 1000)));
  const [s, setS] = useState(calc);
  const ref = useRef(deadline);
  ref.current = deadline;
  useEffect(() => {
    setS(calc());
    if (deadline === null) return;
    const id = setInterval(() => setS(calc()), 200);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline]);
  return s;
}

export function usePrefersReducedMotion(): boolean {
  const q = '(prefers-reduced-motion: reduce)';
  const [v, setV] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const h = () => setV(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return v;
}
