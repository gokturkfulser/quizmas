import { studio } from '../lib/theme';
import { StudioLogo } from './studio/Studio';

export function Snowflake({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7" />
      <path d="m9.5 3.8 2.5 2 2.5-2M9.5 20.2l2.5-2 2.5 2M4 10.3l3-.6-1-2.9M20 13.7l-3 .6 1 2.9M4 13.7l3 .6-1 2.9M20 10.3l-3-.6 1-2.9" />
    </svg>
  );
}

export function Logo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  if (studio) return <StudioLogo size={size} />;
  const cls = size === 'lg' ? 'text-6xl sm:text-7xl' : size === 'sm' ? 'text-2xl' : 'text-4xl';
  const flake = size === 'lg' ? 'size-10 sm:size-12' : size === 'sm' ? 'size-5' : 'size-7';
  return (
    <div className={`flex items-center gap-2.5 font-display font-bold tracking-[-0.04em] ${cls}`}>
      <Snowflake className={`${flake} text-gold-300`} />
      <span>
        <span className="text-silver-200"><span className="relative inline-block">Q<svg viewBox="0 0 28 23" className="pointer-events-none absolute -top-[0.23em] -left-[0.19em] h-[0.58em] w-[0.71em] -rotate-[19deg] drop-shadow-sm" aria-hidden="true" data-santa-hat>
          <path d="M5 18C5.8 10.8 8 4 14.2 3c4.2-.7 7 1.9 9 7-4.8-2-7 .5-5.3 7.3Z" fill="#ef4556" stroke="#981e39" strokeWidth="1.3" />
          <circle cx="23.3" cy="9.7" r="3.2" fill="#fff2e4" />
          <rect x="3.2" y="15.3" width="17.5" height="5.9" rx="2.7" fill="#fff2e4" />
        </svg></span>uiz</span>
        <span className="gold-text">mas</span>
      </span>
    </div>
  );
}
