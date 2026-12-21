import { useEffect, useRef } from 'react';
import { fx } from '../lib/fx';

/** Kar + confetti'nin çizildiği tek canvas (tek rAF döngüsü: lib/fx.ts). */
export function FxCanvas({ snow = 1 }: { snow?: number }) {
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  useEffect(() => fx.mount(back.current!, front.current!), []);
  useEffect(() => fx.setSnow(snow), [snow]);
  return (
    <>
      {/* kar: arka plan ile içerik arasında (#root isolate; içerik z-0) */}
      <canvas ref={back} aria-hidden className="pointer-events-none fixed inset-0 -z-1 h-full w-full" />
      {/* confetti: her şeyin üstünde */}
      <canvas ref={front} aria-hidden className="pointer-events-none fixed inset-0 z-50 h-full w-full" />
    </>
  );
}
