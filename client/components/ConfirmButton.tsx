import { useEffect, useState, type ReactNode } from 'react';

/** İki adımlı onay: ilk basış "Emin misin?" durumuna geçer, 4 sn içinde ikinci basış işlemi yapar. */
export function ConfirmButton({ children, confirmLabel = 'Emin misin?', onConfirm, className = '' }: { children: ReactNode; confirmLabel?: string; onConfirm: () => void; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  if (!armed)
    return (
      <button onClick={() => setArmed(true)} className={`btn-ghost h-10 rounded-full px-4 text-sm text-ink-300 ${className}`}>
        {children}
      </button>
    );
  return (
    <span className="anim-pop flex h-10 items-center gap-1 rounded-full bg-[#f0506e]/14 pr-1 pl-4 text-sm font-semibold text-[#ffb3c0] ring-1 ring-[#f0506e]/40" role="group">
      {confirmLabel}
      <button
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
        className="ml-2 h-8 rounded-full bg-[#f0506e] px-3 font-bold text-white"
        autoFocus
      >
        Evet
      </button>
      <button onClick={() => setArmed(false)} className="h-8 rounded-full px-3 text-ink-300 hover:text-silver-200">
        Vazgeç
      </button>
    </span>
  );
}
