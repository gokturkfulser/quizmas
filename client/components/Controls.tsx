// Host lobisi kontrolleri: kayan seçimli segment ve anahtar.
import type { ReactNode } from 'react';
import { PRESET_SHARES, type Preset } from '../../shared/protocol';

interface SegItem<T> {
  value: T;
  label: ReactNode;
  sub?: string;
}

export function Segmented<T extends string | number>({ value, items, onChange, label }: { value: T; items: SegItem<T>[]; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, items.findIndex((i) => i.value === value));
  const tall = items.some((i) => i.sub);
  return (
    <div role="radiogroup" aria-label={label} className="relative grid rounded-2xl bg-night-950/60 p-1 ring-1 ring-white/8" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      <div
        className="absolute inset-y-1 left-1 rounded-xl bg-gold-300"
        style={{
          width: `calc((100% - .5rem) / ${items.length})`,
          transform: `translate3d(${idx * 100}%,0,0)`,
          transition: 'transform 320ms var(--ease-out-expo)',
        }}
      />
      {items.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative flex flex-col items-center justify-center rounded-xl font-display font-semibold ${tall ? 'h-13' : 'h-11 text-lg'} ${o.value === value ? 'text-night-950' : 'text-ink-300'}`}
        >
          <span className={tall ? 'whitespace-nowrap text-[14px] leading-tight' : ''}>{o.label}</span>
          {o.sub && <span className="font-sans text-[10.5px] leading-tight font-bold opacity-70 tabular-nums">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}

export const PRESET_LABEL: Record<Preset, string> = { relaxed: 'Rahat', balanced: 'Dengeli', hard: 'Zorlu', 'medium-hard': 'Orta + Zor' };
export const presetSub = (p: Preset) => {
  const s = PRESET_SHARES[p];
  return `${s.easy * 100}/${s.medium * 100}/${s.hard * 100}`;
};

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-7 w-12 shrink-0 rounded-full ring-1 ${on ? 'ring-gold-300' : 'ring-white/15'}`}>
      <span aria-hidden className="absolute inset-0 rounded-full bg-gold-300" style={{ opacity: on ? 1 : 0, transition: 'opacity 200ms' }} />
      <span aria-hidden className="absolute inset-0 rounded-full bg-white/8" style={{ opacity: on ? 0 : 1, transition: 'opacity 200ms' }} />
      <span
        aria-hidden
        className={`absolute top-1 left-1 size-5 rounded-full shadow ${on ? 'bg-night-950' : 'bg-ink-300'}`}
        style={{ transform: `translate3d(${on ? 20 : 0}px,0,0)`, transition: 'transform 260ms var(--ease-spring)' }}
      />
    </button>
  );
}

