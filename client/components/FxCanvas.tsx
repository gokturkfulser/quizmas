import { useEffect, useRef } from 'react';
import { fx } from '../lib/fx';

/** Kar + confetti'nin çizildiği tek canvas (tek rAF döngüsü: lib/fx.ts). */
export function FxCanvas({ snow = 1 }: { snow?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => fx.mount(ref.current!), []);
  useEffect(() => fx.setSnow(snow), [snow]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-50 h-full w-full" />;
}
