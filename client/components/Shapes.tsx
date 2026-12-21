import type { CSSProperties } from 'react';

export const ANSWERS = [
  { name: 'Üçgen', color: 'var(--color-a0)', ink: '#fff' },
  { name: 'Elmas', color: 'var(--color-a1)', ink: '#fff' },
  { name: 'Daire', color: 'var(--color-a2)', ink: '#1a1200' },
  { name: 'Kare', color: 'var(--color-a3)', ink: '#fff' },
] as const;

const PATHS = [
  <path key="t" d="M12 3.2 21.6 20H2.4z" />,
  <path key="d" d="M12 1.8 22.2 12 12 22.2 1.8 12z" />,
  <circle key="c" cx="12" cy="12" r="9.6" />,
  <rect key="s" x="3" y="3" width="18" height="18" rx="2.2" />,
];

export function Shape({ i, className = '', style }: { i: number; className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} style={style} fill="currentColor">
      {PATHS[i]}
    </svg>
  );
}
