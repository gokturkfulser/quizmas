/**
 * Küçük dairesel süre halkası. Yalnızca transform (rotate) ile çalışır:
 * iki yarım halka, kırpılmış kutularda negatif animation-delay ile sunucu süresine hizalanır.
 */
export function Ring({ deadline, durationMs, size = 30, stroke = 3 }: { deadline: number | null; durationMs: number; size?: number; stroke?: number }) {
  const remaining = deadline === null ? 0 : Math.max(0, deadline - performance.now());
  const elapsed = durationMs - remaining;
  const half = durationMs / 2;
  const arc = {
    position: 'absolute' as const,
    inset: 0,
    borderRadius: '50%',
    border: `${stroke}px solid transparent`,
    borderLeftColor: 'var(--color-gold-300)',
    borderBottomColor: 'var(--color-gold-300)',
  };
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }} aria-hidden key={deadline ?? 0}>
      <span className="absolute inset-0 rounded-full" style={{ border: `${stroke}px solid rgb(255 255 255 / .12)` }} />
      {/* Kalan süre: halka dolu başlar ve saat yönünde boşalır (süre çubuğu ile aynı deadline) */}
      {/* sağ yarı: ilk yarı sürede boşalır */}
      <span className="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
        <span className="absolute inset-y-0 right-0" style={{ width: size }}>
          <span className="timer-fill" style={{ ...arc, transform: 'rotate(225deg)', animation: `ring-b ${half}ms linear ${-elapsed}ms both` }} />
        </span>
      </span>
      {/* sol yarı: ikinci yarı sürede boşalır */}
      <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
        <span className="absolute inset-y-0 left-0" style={{ width: size }}>
          <span className="timer-fill" style={{ ...arc, transform: 'rotate(45deg)', animation: `ring-a ${half}ms linear ${half - elapsed}ms both` }} />
        </span>
      </span>
    </span>
  );
}
