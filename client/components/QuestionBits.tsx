// Soru tiplerine özel görseller: bayrak, emoji, zorluk rozeti, altın soru girişi.
import { studio } from '../lib/theme';
import { Glyph } from './Glyph';
import { StudioGolden } from './studio/Studio';
import { flagUrl, type Difficulty, type QuestionType } from '../../shared/protocol';
import { POINTS, pointsLabel, pts } from '../../shared/points';

/**
 * Şık indeksi → renk/şekil indeksi. D/Y sorularında 2 şık, mevcut sistemden mavi elmas (Doğru)
 * ve kırmızı üçgen (Yanlış) kullanılır; diğer tiplerde birebir.
 */
export const visualIndex = (type: QuestionType, i: number) => (type === 'tf' ? ([1, 0][i] ?? i) : i);

const preloaded = new Set<string>();
/** Geri sayım sırasında sıradaki bayrağı önden indirir (tarayıcı önbelleğine). */
export function preloadFlag(code: string | undefined) {
  if (!code || preloaded.has(code)) return;
  preloaded.add(code);
  const img = new Image();
  img.decoding = 'async';
  img.src = flagUrl(code);
}

/** Bayrak: ince açık + koyu kenarlık, beyaz bayraklar zeminde kaybolmaz. 4:3 oran. */
export function Flag({ code, className = '', label }: { code: string; className?: string; label?: string }) {
  return (
    <span
      className={`inline-block overflow-hidden rounded-[min(0.75rem,6%)] bg-white/5 ${className}`}
      style={{ aspectRatio: '4 / 3', boxShadow: '0 0 0 1px rgb(255 255 255 / .38), 0 0 0 3px rgb(5 7 26 / .55), 0 24px 50px -24px rgb(0 0 0 / .8)' }}
    >
      <img src={flagUrl(code)} alt={label ?? 'Bayrak'} draggable={false} className="block size-full object-cover" decoding="async" />
    </span>
  );
}

export function EmojiLine({ text, className = '' }: { text: string; className?: string }) {
  return (
    <span className={`emoji-font block text-center select-none ${className}`} role="img" aria-label="Emoji ipucu">
      {text}
    </span>
  );
}

const STARS: Record<Difficulty, string> = { easy: '⭐', medium: '⭐⭐', hard: '⭐⭐⭐' };
const STAR_N: Record<Difficulty, number> = { easy: 1, medium: 2, hard: 3 };
const DIFF_NAME: Record<Difficulty, string> = { easy: 'Kolay', medium: 'Orta', hard: 'Zor' };


/** Küçük zorluk rozeti: ⭐ / ⭐⭐ / ⭐⭐⭐ (+ çarpan). Altın soruda altın pill. */
export function DifficultyBadge({ difficulty, golden = false, size = 'md', type = 'mcq', social }: { difficulty: Difficulty; golden?: boolean; size?: 'sm' | 'md'; type?: QuestionType; social?: { kind: 'whose' | 'majority' } }) {
  const sm = size === 'sm';
  const label = pointsLabel({ difficulty, type, social });
  return (
    <span className="inline-flex items-center gap-1.5 normal-case" aria-label={`${DIFF_NAME[difficulty]} soru, ${golden ? `altın soru ${pts(POINTS.golden)}` : label} puan`}>
      <span className={`inline-flex items-center gap-1 rounded-full bg-white/7 font-bold tracking-normal text-silver-200 ring-1 ring-white/10 ${sm ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}>
        {studio ? <span className="flex gap-0.5 text-[var(--p-mustard)]" aria-hidden>{Array.from({ length: STAR_N[difficulty] }, (_, i) => <svg key={i} viewBox="0 0 24 24" style={{ width: '0.95em', height: '0.95em' }} fill="currentColor"><path d="m12 2.5 2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17.4l-6 3.4 1.3-6.7-5-4.6 6.8-.8z" /></svg>)}</span> : <span className="emoji-font tracking-[-0.12em]">{STARS[difficulty]}</span>}
        {/* Altın soruda zorluk puanı uygulanmaz (yerine sabit altın puanı) */}
        {!golden && <span className="text-ink-300">{label} puan</span>}
      </span>
      {golden && (
        <span className={`rounded-full bg-gradient-to-b from-gold-200 to-gold-400 font-black tracking-wide text-night-950 ${sm ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}>ALTIN · {pts(POINTS.golden)} PUAN</span>
      )}
    </span>
  );
}

/** Altın soru giriş ekranı (host ve telefon). Animasyonlar yalnızca transform/opacity. */
export function GoldenIntro({ compact = false, index, total }: { compact?: boolean; index: number; total: number }) {
  if (studio) return <StudioGolden index={index} total={total} compact={compact} />;
  const ray = compact ? 'size-[36rem]' : 'size-[70rem]';
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden text-center">
      {/* ışınlar */}
      <div
        aria-hidden
        className={`anim-golden-rays pointer-events-none absolute top-1/2 left-1/2 ${ray} -translate-x-1/2 -translate-y-1/2 opacity-60`}
        style={{
          background:
            'repeating-conic-gradient(from 0deg, rgb(242 210 122 / .16) 0deg 7deg, transparent 7deg 22deg)',
          maskImage: 'radial-gradient(circle, black 0%, black 28%, transparent 62%)',
          WebkitMaskImage: 'radial-gradient(circle, black 0%, black 28%, transparent 62%)',
        }}
      />
      <div aria-hidden className={`anim-golden-halo pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold-300/25 blur-3xl ${compact ? 'size-72' : 'size-[34rem]'}`} />
      <p className={`eyebrow anim-fade relative ${compact ? '' : 'text-base'}`}>
        Son soru · {index + 1} / {total}
      </p>
      <div className="anim-golden-in relative mt-4">
        <div className="relative overflow-hidden rounded-[2rem] px-2">
          <h1 className={`font-display leading-none font-black tracking-tight gold-text ${compact ? 'text-6xl' : 'text-[9rem]'}`}>ALTIN SORU</h1>
          <span aria-hidden className="anim-golden-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/55 to-transparent mix-blend-overlay" />
        </div>
      </div>
      <div className="anim-golden-x2 relative mt-6 flex items-center gap-3">
        <span className={`rounded-full bg-gradient-to-b from-gold-200 via-gold-300 to-gold-600 font-display font-black text-night-950 shadow-[0_20px_60px_-15px_rgba(242,210,122,.8)] ${compact ? 'px-5 py-2 text-3xl' : 'px-8 py-3 text-6xl'}`}>
          {pts(POINTS.golden)} puan
        </span>
      </div>
      <p className={`anim-rise relative mt-6 text-ink-300 ${compact ? 'max-w-xs text-sm' : 'text-xl'}`} style={{ animationDelay: '900ms' }}>
        Zorluk ne olursa olsun {pts(POINTS.golden)} puan. Her şey bu soruda değişebilir.
      </p>
    </div>
  );
}
