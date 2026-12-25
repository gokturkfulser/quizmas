// Tur girişi, fotoğraf/şarkı sözü soruları, sayı tahmini (tuş takımı + sayı doğrusu).
// Animasyonlar yalnızca transform/opacity.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
export function RoundIntro({ round, compact = false }: { round: RoundIntroInfo; compact?: boolean }) {
  if (studio) return <StudioRoundIntro round={round} compact={compact} />;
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
      <img src={src} alt="Soru fotoğrafı" draggable={false} decoding="async" className="block size-full object-cover" style={{ objectPosition: focus ?? 'center' }} />
    </span>
  );
}

/** Şarkı sözü: büyük, italik, tırnak içinde (en fazla 2 satır). */
export function LyricQuote({ text, compact = false }: { text: string; compact?: boolean }) {
  const lines = text.split('\n').slice(0, 2);
  return (
    <blockquote className={`relative mx-auto w-full text-center font-display font-semibold text-silver-200 italic ${compact ? 'px-3 text-[clamp(1.25rem,5.6vw,1.6rem)] leading-snug' : 'px-14 text-[clamp(2rem,3.4vw,3.4rem)] leading-[1.18]'}`}>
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
const LINE_LEVELS = studio ? 9 : 6;
const CHAR_PX = studio ? 13.5 : 9;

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
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && press(k)}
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
    </div>
  );
}

/** Sayı doğrusu: tahminler isimlerle belirir, doğru cevap çizgisi düşer, kazanan(lar) parlar; tam isabette kutlama. */
export function NumberLine({ reveal, highlight }: { reveal: NumberReveal; highlight?: string }) {
  const { guesses, answer, kind, unit, exact } = reveal;
  const n = guesses.length;
  const lineAt = 300 + n * 160 + 500;
  const winAt = lineAt + 750;
  const [fire, setFire] = useState(0);
  useEffect(() => {
    if (!exact) return;
    const t = setTimeout(() => setFire(Date.now()), winAt);
    return () => clearTimeout(t);
  }, [exact, winAt]);

  const { x, levels } = useMemo(() => {
    const vals = [...guesses.map((g) => g.value), answer];
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi - lo < 1e-9) {
      lo -= Math.max(1, Math.abs(lo) * 0.1);
      hi += Math.max(1, Math.abs(hi) * 0.1);
    }
    const pad = (hi - lo) * 0.08;
    lo -= pad;
    hi += pad;
    const x = (v: number) => ((v - lo) / (hi - lo)) * 100;
    // İsim etiketleri üst üste binmesin: etiket genişliği tahmin edilir (≈ % olarak), çakışan bir üst satıra çıkar
    const right: number[] = [];
    const levels = guesses.map((g) => {
      const half = (([...g.nickname].length + formatNumber(g.value, kind).length) * CHAR_PX + (studio ? 72 : 56)) / 13 / 2; // px → % (≈1300 px genişlik)
      const px = x(g.value);
      let lv = 0;
      while (lv < LINE_LEVELS - 1 && right[lv] !== undefined && px - half < right[lv]! + 0.6) lv++;
      right[lv] = Math.max(right[lv] ?? -Infinity, px + half);
      return lv;
    });
    return { x, levels };
  }, [guesses, answer, kind]);

  return (
    <div className="relative w-full select-none" data-number-line>
      <Confetti fire={fire} />
      <div className={`relative mx-10 ${studio ? 'h-[25rem]' : 'h-[22rem]'}`}>
        {/* doğru cevap çizgisi: etiketlerin arkasında, yukarıdan eksene düşer */}
        <div className="absolute top-0 bottom-20 w-1 -translate-x-1/2" style={{ left: `${x(answer)}%` }}>
          <div className="anim-drop h-full w-full origin-top rounded-full bg-gradient-to-b from-gold-300/0 via-gold-300/70 to-gold-300 shadow-[0_0_24px_rgba(242,210,122,.6)]" style={{ animationDelay: `${lineAt}ms` }} />
        </div>
        {/* eksen */}
        <div className="absolute inset-x-0 bottom-20 h-1.5 translate-y-1/2 rounded-full bg-gradient-to-r from-white/10 via-white/25 to-white/10" />
        {/* tahminler */}
        {guesses.map((g, i) => {
          const lv = levels[i]!;
          const me = g.id === highlight;
          return (
            <div key={g.id} className="absolute z-10 -translate-x-1/2" style={{ left: `${x(g.value)}%`, bottom: 'calc(5rem - 8px)' }}>
              <div className="anim-dot-in flex flex-col items-center" style={{ animationDelay: `${300 + i * 160}ms` }}>
                <span className={`flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm font-bold whitespace-nowrap ring-1 ${g.winner ? 'bg-[#123b2e] ring-[#3ddc97]/70' : me ? 'bg-[#3a3216] ring-gold-300/60' : 'bg-night-800 ring-white/14'}`}>
                  <Avatar name={g.nickname} className="size-6 text-[11px]" />
                  <span className="max-w-28 truncate">{g.nickname}</span>
                  <span className="font-display text-gold-200 tabular-nums">{formatNumber(g.value, kind)}</span>
                </span>
                <span className="w-px bg-white/25" style={{ height: `${12 + lv * (studio ? 36 : 40)}px` }} />
                <span className="relative grid size-4 place-items-center">
                  {g.winner && <span aria-hidden className="anim-win-pulse absolute -inset-3 rounded-full bg-[#3ddc97]/45 blur-[2px]" style={{ animationDelay: `${winAt}ms`, opacity: 0 }} />}
                  <span className={`relative size-4 rounded-full ring-2 ring-night-950 ${g.winner ? 'bg-[#3ddc97]' : 'bg-silver-200'}`} />
                </span>
              </div>
            </div>
          );
        })}
        {/* doğru cevap etiketi: eksenin altında */}
        <div className="absolute bottom-0 -translate-x-1/2" style={{ left: `${x(answer)}%` }}>
          <span className="anim-pop block rounded-2xl bg-gradient-to-b from-gold-200 to-gold-400 px-4 py-1.5 font-display text-2xl font-black whitespace-nowrap text-night-950 shadow-[0_16px_40px_-14px_rgba(242,210,122,.9)] tabular-nums" style={{ animationDelay: `${lineAt + 350}ms` }}>
            ✓ {formatNumber(answer, kind)}
            {unit ? <span className="ml-1.5 text-base font-bold">{unit}</span> : null}
          </span>
        </div>
      </div>
      {exact && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center">
          <span className="anim-stamp rounded-3xl border-4 border-[#3ddc97] bg-night-950/85 px-8 py-3 font-display text-6xl font-black tracking-tight text-[#3ddc97] shadow-[0_0_60px_-10px_rgba(61,220,151,.8)]" style={{ animationDelay: `${winAt}ms` }}>
            TAM İSABET! ×2
          </span>
        </div>
      )}
    </div>
  );
}

/** Reveal satırı: kazanan(lar) ve puan. */
export function NumberWinners({ reveal }: { reveal: NumberReveal }): ReactNode {
  const winners = reveal.guesses.filter((g) => g.winner);
  const lineAt = 300 + reveal.guesses.length * 160 + 500;
  if (!reveal.guesses.length) return <p className="text-center text-lg text-ink-400">Kimse tahmin göndermedi.</p>;
  return (
    <p className="anim-rise text-center text-xl font-semibold text-ink-300" style={{ animationDelay: `${lineAt + 900}ms` }}>
      <Glyph name={reveal.exact ? 'target' : 'trophy'} className="mr-1.5 align-[-0.15em] text-gold-300" />
      <span className="font-display font-bold text-silver-200">{winners.map((w) => w.nickname).join(', ')}</span>
      {reveal.exact ? ' tam isabet!' : ` en yakın (${formatNumber(winners[0]!.diff, reveal.kind)} fark)`}
      <span className="ml-2 font-display font-black text-[#3ddc97] tabular-nums">{formatScore(reveal.points, { sign: true })}</span>
    </p>
  );
}
