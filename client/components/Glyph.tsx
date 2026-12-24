// Emoji yerine çizim ikon (stüdyo teması). Klasik temada aynı yerde eski emoji kalır.
// Emoji soruları (soru içeriği) bu bileşeni kullanmaz.
import type { ReactNode } from 'react';
import { studio } from '../lib/theme';

export type GlyphName =
  | 'book' | 'party' | 'hash' | 'crown' | 'swords' | 'fire' | 'target' | 'mic' | 'trophy' | 'ruler'
  | 'stopwatch' | 'wave' | 'moon' | 'gamepad' | 'flask' | 'pencil' | 'check' | 'cross' | 'star' | 'bell';

const EMOJI: Record<GlyphName, string> = {
  book: '📚', party: '🎉', hash: '🔢', crown: '👑', swords: '⚔️', fire: '🔥', target: '🎯', mic: '🎤', trophy: '🏆', ruler: '📏',
  stopwatch: '⏱', wave: '👋', moon: '🌙', gamepad: '🎮', flask: '🧪', pencil: '✍️', check: '✓', cross: '✕', star: '⭐', bell: '🔔',
};

const P: Record<GlyphName, ReactNode> = {
  book: <><path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v15H5.5c-.8 0-1.5.7-1.5 1.5z" /><path d="M20 5.5c0-.8-.7-1.5-1.5-1.5H13v15h5.5c.8 0 1.5.7 1.5 1.5z" /><path d="M11 4h2v15h-2" /></>,
  party: <><path d="M3.5 20.5 8 7l9 9z" /><path d="M8 7c2.5 2.5 5.5 6 9 9" /><path d="M14 3.5v2M19.5 6l-1.5 1.5M20.5 11h-2M12 8.5c.8-1.2 2.2-1.5 3-1" /></>,
  hash: <><path d="M9 3.5 7 20.5M17 3.5l-2 17M4 8.5h16.5M3.5 15.5H20" /></>,
  crown: <><path d="M3.5 8 7.5 12 12 5l4.5 7 4-4-1.8 10.5H5.3z" /><path d="M5.5 21h13" /></>,
  swords: <><path d="m4 4 9.5 9.5M4 4h3.5l9 9M4 4v3.5l9 9" /><path d="m20 4-9.5 9.5M20 4h-3.5M20 4v3.5" /><path d="m6.5 15.5 2 2-3 3-2-2zM17.5 15.5l-2 2 3 3 2-2z" /></>,
  fire: <path d="M12 21c3.9 0 6.5-2.6 6.5-6.3 0-3.9-3-6.2-4.3-10.2-1.9 1.3-3 3.6-2.9 6-1-.8-1.6-1.9-1.8-3.2C7.2 9 5.5 11.6 5.5 14.7 5.5 18.4 8.1 21 12 21z" />,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" /></>,
  trophy: <><path d="M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5M12 14v3.5M8 21h8l-.8-3.5H8.8z" /></>,
  ruler: <><path d="M3 15.5 15.5 3 21 8.5 8.5 21z" /><path d="m7 11.5 2 2M10 8.5l1.5 1.5M13 5.5l2 2M5.5 14l1.5 1.5" /></>,
  stopwatch: <><circle cx="12" cy="13.5" r="7.5" /><path d="M12 13.5V9.5M9.5 2.5h5M12 2.5V6M18.5 6.5l1.5-1.5" /></>,
  wave: <><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4.5-2.5 8-6.5 8-2.6 0-4.3-1.4-5.7-3.8L3.2 13.4a1.4 1.4 0 0 1 2.3-1.6L8 15" /></>,
  moon: <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  gamepad: <><path d="M7 7h10a4.5 4.5 0 0 1 4.4 5.4l-.9 4.4a2.6 2.6 0 0 1-4.4 1.3L14 16h-4l-2.1 2.1a2.6 2.6 0 0 1-4.4-1.3l-.9-4.4A4.5 4.5 0 0 1 7 7z" /><path d="M8 10v4M6 12h4M15.5 11h.01M17.5 13h.01" /></>,
  flask: <><path d="M9.5 3h5M10.5 3v6L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L13.5 9V3" /><path d="M7.5 15h9" /></>,
  pencil: <><path d="M4 20l1-4.5L16 4.5a2.1 2.1 0 0 1 3 3L8 18.5z" /><path d="M14 6.5l3 3" /></>,
  check: <path d="m4.5 12.5 4.5 4.5 10.5-10.5" />,
  cross: <path d="m6 6 12 12M18 6 6 18" />,
  star: <path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5l-5.4 3 1.2-6-4.5-4.2 6.1-.7z" />,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>,
};

/** Stüdyoda çizim ikon, klasikte emoji. `className` boyut ve renk için (size-*, text-*). */
export function Glyph({ name, className = '', label }: { name: GlyphName; className?: string; label?: string }) {
  if (!studio) return <span className={`emoji-font ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>{EMOJI[name]}</span>;
  return (
    <svg viewBox="0 0 24 24" className={`inline-block shrink-0 ${className}`} style={{ width: '1em', height: '1em' }} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {P[name]}
    </svg>
  );
}

/** Metin içinde emoji önekli ifadeler için: stüdyoda ikon, klasikte emoji + boşluk. */
export function GlyphText({ name, children, className = '' }: { name: GlyphName; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.35em] ${className}`}>
      <Glyph name={name} />
      {children}
    </span>
  );
}
