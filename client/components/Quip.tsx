// Eğlenceli yazı plakası (TV ve telefon). Metinler shared/quips.ts'de.
export function Quip({ text, delayMs = 0, size = 'tv', className = '' }: { text?: string | null; delayMs?: number; size?: 'tv' | 'phone' | 'lg'; className?: string }) {
  if (!text) return null;
  const cls = size === 'phone' ? 'text-base px-3 py-1.5' : size === 'lg' ? 'text-[1.9rem] px-6 py-2' : 'text-[1.35rem] px-5 py-1.5';
  return (
    <p
      data-quip
      className={`quip anim-rise min-w-0 rounded-full bg-[var(--p-cream,#f3e9d2)] font-display leading-tight font-bold text-[var(--p-ink,#1b1b1b)] italic ${cls} ${className}`}
      style={{ animationDelay: `${delayMs}ms` }}
    >
      {text}
    </p>
  );
}
