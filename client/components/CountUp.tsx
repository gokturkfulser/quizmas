import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../lib/time';

const fmt = new Intl.NumberFormat('tr-TR');

/** Sayıyı önceki değerden yeni değere yumuşakça sayar. */
export function CountUp({ value, from, duration = 900, className = '', prefix = '' }: { value: number; from?: number; duration?: number; className?: string; prefix?: string }) {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState(from ?? value);
  const prev = useRef(from ?? value);

  useEffect(() => {
    const start = prev.current;
    prev.current = value;
    if (reduced || start === value) {
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const e = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(start + (value - start) * e));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduced]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {fmt.format(shown)}
    </span>
  );
}

export const formatNumber = (n: number) => fmt.format(n);
