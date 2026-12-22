import { useLayoutEffect, useRef } from 'react';

/**
 * Süre çubuğu: tek bir CSS transform geçişi (scaleX) — frame başına JS yok.
 * Son %25'te kırmızı katman opacity ile belirir.
 */
export function TimerBar({
  deadline,
  durationMs,
  paused = false,
  full = false,
  className = '',
}: {
  deadline: number | null;
  durationMs: number;
  paused?: boolean;
  /** Süre henüz başlamadı (okuma kilidi): çubuk dolu ve duruk. */
  full?: boolean;
  className?: string;
}) {
  const fill = useRef<HTMLDivElement>(null);
  const warn = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = fill.current;
    const wr = warn.current;
    if (!el || !wr) return;
    const remainingMs = full ? durationMs : deadline === null ? 0 : Math.max(0, deadline - performance.now());
    const ratio = Math.max(0, Math.min(1, remainingMs / durationMs));
    el.style.transition = 'none';
    el.style.transform = `scaleX(${ratio})`;
    const warnAt = durationMs * 0.25;
    wr.style.transition = 'none';
    wr.style.opacity = remainingMs <= warnAt ? '1' : '0';
    if (paused) return;
    const id = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        el.style.transition = `transform ${remainingMs}ms linear`;
        el.style.transform = 'scaleX(0)';
        if (remainingMs > warnAt) {
          wr.style.transition = `opacity 600ms ease ${remainingMs - warnAt}ms`;
          wr.style.opacity = '1';
        }
      }),
    );
    return () => cancelAnimationFrame(id);
  }, [deadline, durationMs, paused, full]);

  return (
    <div className={`relative h-2.5 w-full overflow-hidden rounded-full bg-white/8 ${className}`} role="presentation">
      <div ref={fill} data-timer-bar className="timer-fill absolute inset-0 origin-left rounded-full will-change-transform" style={{ transform: 'scaleX(1)' }}>
        <div className="absolute inset-0 rounded-full bg-gradient-to-r from-gold-400 to-gold-200" />
        <div ref={warn} className="absolute inset-0 rounded-full bg-gradient-to-r from-[#f0506e] to-[#ff8a7a] opacity-0" />
      </div>
    </div>
  );
}
