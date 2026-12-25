// Kumanda (remote) arayüz parçaları: host'un tek "Devam" düğmesi ve klavye kısayolu,
// kumanda sahibi rozeti, oyuncu seçici, telefonda sabit kumanda çubuğu ve iki adımlı
// "cevap gelmedi" final kararı (host ve telefon aynı bileşeni kullanır).
// Sunucu sözleşmesi: host:next({stepId}), host:remote({playerId}), host:final-override({accept,stepId}),
// player:remote-next({stepId}), player:remote-override({accept,stepId}). Görünümde stepId + remote.
import { useEffect, useRef, useState } from 'react';
import type { HostView, Phase, PlayerPublic, PlayerView } from '../../shared/protocol';
import { Avatar } from './Avatar';
import { useArrowNav, useFinePointer, useKeys } from '../lib/keys';

/** Host'un (ve kumandanın) elle ilerletebildiği fazlar. final-board ve final-say ilerletilemez. */
export const ADVANCE_PHASES: readonly Phase[] = ['round', 'leaderboard', 'final-judge', 'final-reveal', 'final-tie'];
/** Sayı açılışı (reveal + number) ve sosyal tur sonucu da elle ilerler. */
export const canAdvance = (v: { phase: Phase; number?: unknown; social?: unknown; question?: { social?: unknown } }): boolean =>
  ADVANCE_PHASES.includes(v.phase) || (v.phase === 'reveal' && (!!v.number || !!v.social || !!v.question?.social));

const advanceLabel = (): string => 'Devam';

export type RemoteOwner = { id: string; nickname: string };

export function GamepadIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7.5 7h9a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4A2.7 2.7 0 0 1 15.6 17l-1.4-1.7h-4.4L8.4 17a2.7 2.7 0 0 1-4.6-1.2l-.7-3.4A4.5 4.5 0 0 1 7.5 7Z" />
      <path d="M7.5 10.2v2.6M6.2 11.5h2.6M15.6 10.6h.01M17.6 12.6h.01" />
    </svg>
  );
}

// ------------------------------------------------------------------ klavye kısayolu

const INTERACTIVE_SELECTOR = [
  'input',
  'textarea',
  'select',
  'button',
  'a[href]',
  'summary',
  'details',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="checkbox"]',
  '[role="textbox"]',
  '[role="slider"]',
  '[role="combobox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="tab"]',
  '[role="link"]',
].join(', ');

/** Kısayol, yazı alanı/düğme gibi etkileşimli hedeflere basıldığında devreye girmez. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el) return false;
  if (el.closest(INTERACTIVE_SELECTOR)) return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Host'ta Boşluk / → tuşları: mevcut adımı (stepId) ilerletir. Etkileşimli hedefte (düğme, alan),
 * basılı tutmada (repeat) ve değiştirici tuşlarla çalışmaz. Görünüm her değiştiğinde dinleyici
 * yeniden bağlanmaz; en güncel görünüm/eylem ref üzerinden okunur.
 */
export function useHostAdvanceKeys(view: HostView | null, enabled: boolean, onAdvance: (stepId: number) => void): void {
  const ref = useRef({ view, enabled, onAdvance });
  ref.current = { view, enabled, onAdvance };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const space = e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space';
      if (!space && e.key !== 'ArrowRight' && e.key !== 'Right') return;
      const cur = ref.current;
      const v = cur.view;
      if (!cur.enabled || !v || !canAdvance(v)) return;
      if (isInteractiveTarget(e.target)) return;
      e.preventDefault();
      cur.onAdvance(v.stepId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// ------------------------------------------------------------------ iki adımlı final kararı

/**
 * Kabul / Reddet. Telefondan cevap gelmeden ikisi de soluktur; basılınca iki adımlı onay ister
 * ("Cevap gelmedi, yine de kabul?"), böylece telefonu kapanan finalist için host (ya da kumanda
 * sahibi) elle karar verebilir. Cevap geldikten sonra (ya da bir kez karar verildikten sonra)
 * tek dokunuşla çalışır. `compact`: telefon kumanda çubuğu (dar yer).
 */
export function OverrideButtons({
  answered,
  onDecide,
  compact = false,
  disabled = false,
  className = '',
}: {
  answered: boolean;
  onDecide: (accept: boolean) => void;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [arm, setArm] = useState<null | boolean>(null);
  useEffect(() => {
    if (arm === null) return;
    const t = setTimeout(() => setArm(null), 4000);
    return () => clearTimeout(t);
  }, [arm]);
  useEffect(() => setArm(null), [answered]);
  const press = (accept: boolean) => {
    if (answered || arm === accept) {
      setArm(null);
      onDecide(accept);
    } else setArm(accept);
  };
  const soft = !answered && arm === null;
  const btn = (accept: boolean) => {
    const armed = arm === accept;
    const base = accept ? 'bg-[#22b07d]/20 text-[#9ff0c9] ring-[#3ddc97]/60 hover:bg-[#22b07d]/30' : 'bg-[#f0506e]/15 text-[#ff9aa9] ring-[#f0506e]/50 hover:bg-[#f0506e]/25';
    const label = armed
      ? compact
        ? `Yine de ${accept ? 'kabul?' : 'reddet?'}`
        : `Cevap gelmedi, yine de ${accept ? 'kabul' : 'reddet'}?`
      : accept
        ? '✓ Kabul et'
        : '✕ Reddet';
    return (
      <button
        type="button"
        onClick={() => press(accept)}
        disabled={disabled}
        data-override={accept ? 'accept' : 'reject'}
        data-armed={armed || undefined}
        className={`shrink-0 rounded-full font-bold ring-1 transition-opacity disabled:opacity-40 ${compact ? 'h-11 px-2.5 text-xs' : 'h-12 px-6'} ${base} ${soft || (arm !== null && !armed) ? 'opacity-70' : ''} ${armed ? 'anim-pop ring-2' : ''}`}
      >
        {label}
      </button>
    );
  };
  return (
    <div className={`flex items-center ${compact ? 'gap-1.5' : 'gap-3'} ${className}`}>
      {(!compact || arm !== true) && btn(false)}
      {(!compact || arm !== false) && btn(true)}
      {arm !== null && (
        <button type="button" onClick={() => setArm(null)} aria-label="Vazgeç" className={`shrink-0 rounded-full font-semibold text-ink-300 hover:text-silver-200 ${compact ? 'size-9' : 'h-12 px-4 text-sm'}`}>
          {compact ? '×' : 'Vazgeç'}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ host: rozet, seçici, Devam

/** Host üst barında kumanda sahibi rozeti (tek `data-remote-owner` düğümü). */
export function RemoteOwnerBadge({ owner, className = '' }: { owner: RemoteOwner | null; className?: string }) {
  if (!owner) return null;
  return (
    <span
      data-remote-owner
      title={`Kumanda sahibi: ${owner.nickname}`}
      className={`flex h-10 max-w-56 items-center gap-2 rounded-full bg-gold-300/12 px-4 text-sm font-semibold text-gold-200 ring-1 ring-gold-300/40 ${className}`}
    >
      <GamepadIcon className="size-4 shrink-0 text-gold-300" />
      <span className="min-w-0 truncate">Kumanda: {owner.nickname}</span>
    </span>
  );
}

/**
 * Oyun içi kumanda sahibi seçici: üst bardaki düğme kumanda sahibini gösterir (rozet),
 * açılınca oyuncu listesinden "Kumandayı ver" / "Kumandayı geri al" yapılır.
 */
export function RemotePicker({
  roster,
  owner,
  onAssign,
}: {
  roster: PlayerPublic[];
  owner: RemoteOwner | null;
  onAssign: (playerId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const assign = (playerId: string | null) => {
    setOpen(false);
    if ((owner?.id ?? null) !== playerId) onAssign(playerId);
  };
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-remote-picker
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={owner ? `Kumanda: ${owner.nickname}` : 'Kumanda'}
        onClick={() => setOpen((o) => !o)}
        className={`btn-ghost flex h-10 items-center gap-2 rounded-full px-4 text-sm ${owner ? 'ring-1 ring-gold-300/40' : ''}`}
      >
        <GamepadIcon className="size-4 shrink-0 text-gold-300" />
        {owner ? (
          <span data-remote-owner className="max-w-44 truncate">
            Kumanda: {owner.nickname}
          </span>
        ) : (
          <span>Kumanda</span>
        )}
        <svg viewBox="0 0 24 24" aria-hidden className={`size-3.5 text-ink-400 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="dialog" aria-label="Kumanda" className="anim-rise glass absolute top-[calc(100%+0.5rem)] right-0 z-50 w-80 rounded-3xl bg-night-800 p-3 shadow-2xl">
          <p className="eyebrow px-1">Kumanda</p>
          <p className="mt-1 px-1 text-xs leading-snug text-ink-400">
            Kumandayı verdiğin oyuncu telefonundan Devam'a basabilir; finalde kabul/red kararını değiştirebilir.
          </p>
          {roster.length === 0 ? (
            <p className="px-1 py-3 text-sm text-ink-400">Oyuncu yok.</p>
          ) : (
            <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto">
              {roster.map((p) => {
                const isOwner = owner?.id === p.id;
                return (
                  <li key={p.id} className={`flex items-center gap-2 rounded-2xl px-2 py-1.5 ${isOwner ? 'bg-gold-300/12 ring-1 ring-gold-300/40' : ''} ${p.connected ? '' : 'opacity-55'}`}>
                    <Avatar name={p.nickname} className="size-8 text-xs" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                      {p.nickname}
                      {!p.connected && <span className="ml-1.5 text-xs font-medium text-ink-400">çevrimdışı</span>}
                    </span>
                    {isOwner ? (
                      <button type="button" onClick={() => assign(null)} className="h-8 shrink-0 rounded-full bg-white/10 px-3 text-xs font-bold text-silver-200 ring-1 ring-white/12 hover:bg-white/15">
                        Kumandayı geri al
                      </button>
                    ) : (
                      <button type="button" onClick={() => assign(p.id)} className="h-8 shrink-0 rounded-full bg-gold-300/16 px-3 text-xs font-bold text-gold-200 ring-1 ring-gold-300/40 hover:bg-gold-300/25">
                        Kumandayı ver
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Host'un tek belirgin Devam düğmesi + klavye ipucu. */
export function HostAdvanceButton({ view, connected, onAdvance }: { view: HostView; connected: boolean; onAdvance: (stepId: number) => void }) {
  if (!canAdvance(view)) return null;
  return (
    <footer className="flex h-16 shrink-0 items-center justify-end gap-4 px-8">
      <span className="hidden items-center gap-1.5 text-xs font-semibold text-ink-400 sm:flex" aria-hidden>
        <kbd className="rounded-md bg-white/8 px-1.5 py-0.5 font-sans ring-1 ring-white/10">Boşluk</kbd>
        <span>/</span>
        <kbd className="rounded-md bg-white/8 px-1.5 py-0.5 font-sans ring-1 ring-white/10">→</kbd>
      </span>
      <button
        type="button"
        data-host-advance
        disabled={!connected}
        aria-keyshortcuts="Space ArrowRight"
        onClick={(e) => {
          // Tıklamadan sonra odak gövdeye dönsün: Boşluk/→ kısayolları düğmeye takılmasın
          if (e.detail > 0) e.currentTarget.blur();
          onAdvance(view.stepId);
        }}
        className="btn-gold h-14 min-w-44 rounded-2xl px-10 text-xl font-bold"
      >
        {advanceLabel()}
      </button>
    </footer>
  );
}

// ------------------------------------------------------------------ telefon: sabit kumanda çubuğu

function idleNote(phase: Phase, finalist: boolean): string {
  switch (phase) {
    case 'lobby':
      return 'Kumanda sende · oyun bekleniyor';
    case 'final-board':
      return 'Kategoriyi finalist seçiyor';
    case 'final-say':
      return finalist ? 'Finalistsin · bu turda kararı host verir' : 'Kumanda sende';
    case 'podium':
      return 'Kumanda sende · oyun bitti';
    default:
      return 'Kumanda sende';
  }
}

/**
 * Telefonda yalnız kumanda sahibine görünen sabit, kompakt çubuk (`data-remote-bar`).
 * Faz duyarlı: ilerletilebilir fazlarda Devam, final-say/final-judge'da
 * iki adımlı Kabul/Reddet; kumanda sahibi finalistse karar düğmeleri gösterilmez (finalist istisnası).
 */
export function PhoneRemoteBar({
  view,
  connected,
  onNext,
  onOverride,
  onSkip,
}: {
  view: PlayerView;
  connected: boolean;
  onNext: (stepId: number) => void;
  onOverride: (accept: boolean, stepId: number) => void;
  onSkip?: (stepId: number) => void;
}) {
  const owner = view.remote;
  const mine = !!owner && owner.id === view.me.id;
  const bar = useRef<HTMLDivElement>(null);
  const fine = useFinePointer();
  const advanceOk = mine && canAdvance(view) && connected;
  // Kumanda bendeyse Boşluk = "Devam" (yazı yazarken çalışmaz: useKeys yazı alanını yok sayar)
  useKeys((e) => {
    if (e.key === ' ' || e.code === 'Space') return onNext(view.stepId), true;
  }, advanceOk);
  // Onay (kabul/reddet) ve Devam butonları arasında ok tuşları + Enter
  useArrowNav(bar, mine);
  if (!mine) return null;
  const phase = view.phase;
  const judging = phase === 'final-say' || phase === 'final-judge';
  const finalView = 'final' in view ? view.final : null;
  const finalist = !!finalView && finalView.finalists.some((f) => f.id === view.me.id);
  const showOverride = judging && !finalist;
  const showAdvance = canAdvance(view);
  const answered = phase === 'final-judge' && finalView?.typed !== undefined;
  // Kim Yazdı?: soru sırasında "Bu cevabı geç"
  const showSkip = !!onSkip && phase === 'question' && view.question.social?.kind === 'whose';
  return (
    <div data-remote-bar role="region" aria-label="Kumanda çubuğu" className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3 pt-1 pb-[max(env(safe-area-inset-bottom),0.55rem)]">
      <div ref={bar} className="glass pointer-events-auto mx-auto flex max-w-md items-center gap-2 rounded-2xl border-white/12 px-2.5 py-2 shadow-[0_-18px_44px_-18px_rgba(0,0,0,.95)]">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gold-300/14 text-gold-300 ring-1 ring-gold-300/30" title="Kumanda sende" aria-hidden>
          <GamepadIcon className="size-5" />
        </span>
        {showOverride && (
          <OverrideButtons
            key={`ov${view.stepId}`}
            compact
            answered={answered}
            disabled={!connected}
            onDecide={(accept) => onOverride(accept, view.stepId)}
            className="min-w-0 flex-1 justify-center"
          />
        )}
        {showAdvance && (
          <button
            type="button"
            disabled={!connected}
            onClick={() => onNext(view.stepId)}
            className={`btn-gold h-11 rounded-xl text-base font-bold ${showOverride ? 'shrink-0 px-4' : 'min-w-0 flex-1 px-5'}`}
          >
            {advanceLabel()}
            {fine && <kbd className="ml-2 rounded bg-black/15 px-1.5 text-[11px] font-bold" data-kbd-hint>Boşluk</kbd>}
          </button>
        )}
        {showSkip && (
          <button type="button" disabled={!connected} onClick={() => onSkip!(view.stepId)} className="btn-ghost h-11 min-w-0 flex-1 rounded-xl px-4 text-base font-bold">
            Bu cevabı geç
          </button>
        )}
        {!showOverride && !showAdvance && !showSkip && <span className="min-w-0 flex-1 truncate px-1 text-right text-xs font-semibold text-ink-300">{idleNote(phase, finalist)}</span>}
      </div>
    </div>
  );
}
