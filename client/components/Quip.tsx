// Yorum yazısı (TV ve telefon): kutusuz, oyunun kalın başlık yazısıyla. Metinler shared/quips.ts'de.
export function Quip({ text, delayMs = 0, size = 'tv', className = '' }: { text?: string | null; delayMs?: number; size?: 'tv' | 'phone' | 'lg'; className?: string }) {
  if (!text) return null;
  const cls = size === 'phone' ? 'text-lg' : size === 'lg' ? 'text-[2.1rem]' : 'text-[1.5rem]';
  return (
    <p data-quip className={`quip anim-rise min-w-0 font-display leading-tight font-bold tracking-tight text-[var(--p-cream,#f3e9d2)] ${cls} ${className}`} style={{ animationDelay: `${delayMs}ms` }}>
      {text}
    </p>
  );
}
