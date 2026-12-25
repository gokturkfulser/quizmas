// Tur girişi, fotoğraf/şarkı sözü soruları, sayı tahmini (tuş takımı + sayı doğrusu).
// Animasyonlar yalnızca transform/opacity.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useFinePointer, useKeys } from '../lib/keys';
import type { NumberKind, NumberReveal, RoundIntro as RoundIntroInfo, RoundKind } from '../../shared/protocol';
import { formatScore } from '../lib/format';
import { Avatar } from './Avatar';
import { Confetti } from './Confetti';
import { Glyph } from './Glyph';
import { StudioRoundIntro } from './studio/Studio';
import { studio } from '../lib/theme';

export const ROUND_STYLE: Record<RoundKind, { emoji: string; ray: string; text: string; ring: string }> = {
  classic: { emoji: '📚', ray: 'rgb(242 210 122 / .14)', text: 'from-gold-200 via-gold-300 to-gold-600', ring: 'ring-gold-300/40' },
  fun: { emoji: '🎉', ray: 'rgb(255 120 190 / .14)', text: 'from-[#ffd1ec] via-[#ff8ccf] to-[#b44cff]', ring: 'ring-[#ff8ccf]/40' },
  number: { emoji: '🔢', ray: 'rgb(110 200 255 / .14)', text: 'from-[#d7f2ff] via-[#7cd0ff] to-[#3b7bff]', ring: 'ring-[#7cd0ff]/40' },
  final: { emoji: '👑', ray: 'rgb(242 210 122 / .2)', text: 'from-gold-200 via-gold-300 to-gold-600', ring: 'ring-gold-300/50' },
  whose: { emoji: '🕵️', ray: 'rgb(170 140 255 / .16)', text: 'from-[#e9e0ff] via-[#b9a2ff] to-[#7a5cff]', ring: 'ring-[#b9a2ff]/40' },
  majority: { emoji: '👥', ray: 'rgb(120 230 170 / .14)', text: 'from-[#dcffe9] via-[#7fe3ae] to-[#22a86a]', ring: 'ring-[#7fe3ae]/40' },
};

/** "1. tur" · "Final" kısa etiketi. */
export const roundLabel = (r: { no: number; of: number; kind: RoundKind; name: string }) => (r.kind === 'final' ? 'Final' : `${r.no}. tur · ${r.name}`);

/** Gösterişli tur giriş ekranı (host ve telefon). */
export function RoundIntro({ round, compact = false, quip }: { round: RoundIntroInfo; compact?: boolean; quip?: string }) {
  if (studio) return <StudioRoundIntro round={round} compact={compact} quip={quip} />;
  const st = ROUND_STYLE[round.kind];
  const final = round.kind === 'final';
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden text-center">
      <div
        aria-hidden
        className={`anim-golden-rays pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-70 ${compact ? 'size-[40rem]' : 'size-[80rem]'}`}
        style={{
          background: `repeating-conic-gradient(from 0deg, ${st.ray} 0deg 8deg, transparent 8deg 20deg)`,
          maskImage: 'radial-gradient(circle, black 0%, black 25%, transparent 60%)',
          WebkitMaskImage: 'radial-gradient(circle, black 0%, black 25%, transparent 60%)',
        }}
      />
      {/* tur ilerlemesi */}
      <div className="anim-fade relative flex items-center gap-2">
        {Array.from({ length: round.of }, (_, i) => (
          <span key={i} className={`h-1.5 rounded-full ${i + 1 === round.no ? 'w-10 bg-gold-300' : i + 1 < round.no ? 'w-5 bg-gold-300/50' : 'w-5 bg-white/15'}`} />
        ))}
      </div>
      <p className={`eyebrow anim-fade relative mt-4 ${compact ? '' : 'text-base'}`}>
        {final ? 'Büyük final' : `Tur ${round.no} / ${round.of}`}
      </p>
      <div className={`anim-pop relative emoji-font ${compact ? 'mt-3 text-6xl' : 'mt-6 text-[7rem]'}`} style={{ animationDelay: '120ms' }}>
        {st.emoji}
      </div>
      <h1
        className={`anim-intro-in relative bg-gradient-to-b bg-clip-text font-display leading-none font-black tracking-tight text-transparent ${st.text} ${compact ? 'mt-2 text-6xl' : 'mt-4 text-[clamp(6rem,11vw,10rem)]'}`}
        style={{ animationDelay: '200ms' }}
      >
        {round.title ?? round.name}
      </h1>
      {round.tagline && (
        <p className={`anim-rise relative font-display font-bold text-gold-200 ${compact ? 'mt-3 text-lg' : 'mt-5 text-4xl'}`} style={{ animationDelay: '500ms' }}>
          {round.tagline}
        </p>
      )}
      <p className={`anim-rise relative text-ink-300 ${compact ? 'mt-3 max-w-xs text-[15px]' : 'mt-4 max-w-3xl text-2xl'}`} style={{ animationDelay: '650ms' }}>
        {round.rule}
      </p>
      {!final && (
        <span
          className={`anim-pop relative rounded-full bg-white/8 font-display font-bold ring-1 ${st.ring} ${compact ? 'mt-5 px-4 py-1.5 text-lg' : 'mt-8 px-7 py-2.5 text-3xl'}`}
          style={{ animationDelay: '900ms' }}
        >
          {round.count} soru
        </span>
      )}
      {final && round.finalists && (
        <div className={`relative flex items-stretch ${compact ? 'mt-6 gap-3' : 'mt-10 gap-6'}`}>
          {round.finalists.map((f, i) => (
            <div
              key={f.id}
              className={`anim-slide-x glass flex items-center rounded-3xl ring-1 ring-gold-300/40 ${compact ? 'gap-2 px-3 py-2' : 'gap-4 px-6 py-4'}`}
              style={{ animationDelay: `${900 + i * 180}ms` }}
            >
              <span className={`emoji-font ${compact ? 'text-xl' : 'text-4xl'}`}>{i === 0 ? '👑' : '⚔️'}</span>
              <span className="text-left">
                <span className={`block font-display font-bold ${compact ? 'max-w-24 truncate text-base' : 'text-3xl'}`}>{f.nickname}</span>
                <span className={`block font-semibold text-gold-300 tabular-nums ${compact ? 'text-xs' : 'text-lg'}`}>{formatScore(f.score)} puan</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ fotoğraf ve şarkı sözü

const preloaded = new Set<string>();
/** Geri sayım sırasında sıradaki fotoğrafı önden indirir. */
export function preloadImage(url: string | undefined) {
  if (!url || preloaded.has(url)) return;
  preloaded.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}

/** Soru fotoğrafı: object-fit cover, yüz kesilmesin diye object-position = imageFocus. */
export function QuestionImage({ src, focus, className = '' }: { src: string; focus?: string; className?: string }) {
  return (
    <span className={`relative block overflow-hidden rounded-[1.6rem] bg-white/5 ${className}`} style={{ boxShadow: '0 0 0 1px rgb(255 255 255 / .18), 0 30px 60px -30px rgb(0 0 0 / .9)' }}>
      {/* Fotoğraf kesilmez (contain); boş kalan kenarları aynı fotoğrafın bulanık hali doldurur */}
      <img src={src} alt="" aria-hidden draggable={false} decoding="async" className="q-image-fill absolute inset-0 size-full scale-110 object-cover opacity-55 blur-2xl" />
      <img src={src} alt="Soru fotoğrafı" draggable={false} decoding="async" data-q-image className="relative block size-full object-contain" style={{ objectPosition: focus ?? 'center' }} />
    </span>
  );
}

/** Şarkı sözü: büyük, italik, tırnak içinde (en fazla 2 satır). */
export function LyricQuote({ text, compact = false }: { text: string; compact?: boolean }) {
  const lines = text.split('\n').slice(0, 2);
  return (
    <blockquote className={`relative mx-auto w-full text-center font-display font-semibold text-silver-200 italic ${compact ? 'px-3 text-[clamp(1.25rem,5.6vw,1.6rem)] leading-snug' : 'px-14 text-[clamp(1.5rem,min(3.4vw,5.2vh),3.4rem)] leading-[1.18]'}`}>
      <span aria-hidden className={`absolute font-serif text-gold-300/70 not-italic ${compact ? '-top-3 left-0 text-5xl' : '-top-6 left-0 text-[7rem] leading-none'}`}>
        “
      </span>
      {lines.map((l, i) => (
        <span key={i} className="anim-rise block text-balance" style={{ animationDelay: `${i * 180}ms` }}>
          {l}
        </span>
      ))}
      <span aria-hidden className={`absolute font-serif text-gold-300/70 not-italic ${compact ? '-bottom-8 right-0 text-5xl' : '-bottom-16 right-0 text-[7rem] leading-none'}`}>
        ”
      </span>
    </blockquote>
  );
}

// ------------------------------------------------------------------ sayı tahmini

const grouped = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
/** Binlik ayırıcı (tr-TR); yıllarda ayırıcı yok (1923, 1.923 değil). */
export const formatNumber = (n: number, kind: NumberKind = 'quantity') => (kind === 'year' ? String(n) : grouped.format(n));
export const withUnit = (n: number, kind: NumberKind, unit?: string) => (unit ? `${formatNumber(n, kind)} ${unit}` : formatNumber(n, kind));

export const KEYPAD_MAX_DIGITS = 12;

/** Büyük sayı tuş takımı: 0–9, sil, onay. Değer metin olarak tutulur (baştaki sıfırlar atılır). */
export function Keypad({ value, onChange, onSubmit, kind, unit, disabled = false }: { value: string; onChange: (v: string) => void; onSubmit: () => void; kind: NumberKind; unit?: string; disabled?: boolean }) {
  const press = (k: string) => {
    if (disabled) return;
    if (k === '⌫') return onChange(value.slice(0, -1));
    if (k === '✓') return value && onSubmit();
    if (value.length >= KEYPAD_MAX_DIGITS) return;
    onChange(value === '0' ? k : value + k);
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'];
  const shown = value ? formatNumber(Number(value), kind) : '';
  const fine = useFinePointer();
  // Klavye: rakamlar, Backspace/Delete, Enter gönderir. Nokta binlik ayırıcı gibi yazılabilir (yok sayılır);
  // tahminler tam sayı olduğundan virgül de yok sayılır (bankada ondalık cevap yok).
  useKeys((e) => {
    if (/^[0-9]$/.test(e.key)) return press(e.key), true;
    if (e.key === 'Backspace' || e.key === 'Delete') return press('⌫'), true;
    if (e.key === 'Enter' || e.key === 'NumpadEnter') return press('✓'), true;
    if (e.key === ',' || e.key === '.' || e.key === 'Decimal') return true;
  }, !disabled);
  return (
    <div className="flex flex-col gap-3">
      <div className="kp-display glass flex h-20 items-center justify-center gap-2 rounded-3xl px-4" aria-live="polite" data-keypad-display>
        <span style={{ fontStretch: shown.length > 10 ? '100%' : undefined }} className={`min-w-0 truncate font-display font-black tabular-nums ${shown.length > 13 ? (unit ? 'text-[1.35rem]' : 'text-[1.6rem]') : shown.length > 10 ? (unit ? 'text-[1.7rem]' : 'text-[2rem]') : 'text-[2.6rem]'} ${shown ? 'text-silver-200' : 'text-ink-500'}`}>{shown || (kind === 'year' ? 'yıl' : '0')}</span>
        {unit && <span className={`shrink-0 pt-1 font-semibold text-ink-400 ${shown.length > 10 ? 'text-sm' : 'text-lg'}`}>{unit}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {keys.map((k) => {
          const action = k === '⌫' || k === '✓';
          const ok = k === '✓';
          return (
            <button
              key={k}
              type="button"
              disabled={disabled || (ok && !value)}
              aria-label={k === '⌫' ? 'Sil' : ok ? 'Onayla' : k}
              onPointerDown={(e) => {
                if (e.pointerType !== 'mouse' || e.button === 0) press(k);
              }}
              onKeyDown={(e) => {
                // odaklı tuşta Enter/Boşluk o tuşa basar (pencere kısayolu ayrıca çalışmasın)
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.repeat) press(k);
                }
              }}
              className={`kp-key grid h-[min(8.4dvh,4.4rem)] place-items-center rounded-2xl font-display text-3xl font-bold active:scale-[0.95] disabled:opacity-35 ${
                ok ? 'bg-gradient-to-b from-gold-200 to-gold-400 text-night-950' : action ? 'bg-white/8 text-ink-300 ring-1 ring-white/10' : 'bg-white/10 text-silver-200 ring-1 ring-white/12'
              }`}
              style={{ transition: 'transform 120ms var(--ease-out-expo)', touchAction: 'manipulation' }}
            >
              {k}
            </button>
          );
        })}
      </div>
      {fine && !disabled && <p className="kbd-hint text-center text-xs font-semibold text-ink-400" data-kbd-hint>Klavye: rakamlar, ⌫ silme, Enter gönder</p>}
    </div>
  );
}

