import type { ReactNode } from 'react';
import { Snowflake } from './Logo';

/**
 * Bağlantı koptu şeridi: header'ın yerini geçici olarak alır (opak, aynı yükseklik + safe-area),
 * böylece logo/puan ile asla üst üste binmez.
 */
export function ConnectionBanner({ show, headerHeight = '4rem' }: { show: boolean; headerHeight?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-hidden={!show}
      className="fixed inset-x-0 top-0 z-[60] flex items-end justify-center border-b border-white/8 bg-night-900/96 px-4 pb-3"
      style={{
        height: `calc(env(safe-area-inset-top) + ${headerHeight})`,
        transform: show ? 'none' : 'translate3d(0,-105%,0)',
        transition: 'transform 380ms var(--ease-out-expo)',
      }}
    >
      <div className="flex items-center gap-2.5 text-sm font-semibold text-silver-200">
        <Snowflake className="anim-spin size-4 text-gold-300" />
        Bağlantı koptu, yeniden bağlanıyor…
      </div>
    </div>
  );
}

export function FullMessage({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="anim-rise mx-auto flex min-h-[70dvh] max-w-sm flex-col items-center justify-center px-6 text-center">
      <div className="mb-6 grid size-20 place-items-center rounded-3xl bg-white/5 text-4xl ring-1 ring-white/10">{icon ?? <Snowflake className="size-9 text-gold-300" />}</div>
      <h1 className="font-display text-3xl font-bold tracking-tight">{title}</h1>
      {children && <p className="mt-3 text-ink-300">{children}</p>}
      {action && <div className="mt-8 w-full">{action}</div>}
    </div>
  );
}

export function Spinner({ label = 'Yükleniyor…' }: { label?: string }) {
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 text-ink-300" role="status">
      <Snowflake className="anim-spin size-9 text-gold-300" />
      <span className="text-sm font-semibold">{label}</span>
    </div>
  );
}
