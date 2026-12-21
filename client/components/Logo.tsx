export function Snowflake({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7" />
      <path d="m9.5 3.8 2.5 2 2.5-2M9.5 20.2l2.5-2 2.5 2M4 10.3l3-.6-1-2.9M20 13.7l-3 .6 1 2.9M4 13.7l3 .6-1 2.9M20 10.3l-3-.6 1-2.9" />
    </svg>
  );
}

export function Logo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const cls = size === 'lg' ? 'text-6xl sm:text-7xl' : size === 'sm' ? 'text-2xl' : 'text-4xl';
  const flake = size === 'lg' ? 'size-10 sm:size-12' : size === 'sm' ? 'size-5' : 'size-7';
  return (
    <div className={`flex items-center gap-2.5 font-display font-bold tracking-[-0.04em] ${cls}`}>
      <Snowflake className={`${flake} text-gold-300`} />
      <span>
        <span className="text-silver-200">Quiz</span>
        <span className="gold-text">mas</span>
      </span>
    </div>
  );
}
