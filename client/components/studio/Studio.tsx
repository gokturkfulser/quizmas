// QTV stüdyo teması: yapısı klasikten farklı ekran parçaları. Yalnızca görünüm; oyun mantığına dokunmaz.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { RankRow, RoundIntro as RoundIntroInfo, RoundKind } from '../../../shared/protocol';
import { formatScore } from '../../lib/format';
import { Glyph, type GlyphName } from '../Glyph';
import { CountUp } from '../CountUp';

const isTv = () => document.documentElement.classList.contains('tv');

// ------------------------------------------------------------------ sahne ve süsler

/** Boyalı dekor şeritleri + perspektif zemin + vinyet (arka plan katmanı, içerik altında). */
export function StudioBackdrop() {
  return (
    <div className="backdrop" aria-hidden>
      <div className="st-flats">
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="st-floor" />
      <div className="st-vignette" />
    </div>
  );
}

const BULB_COLORS = ['#e8533f', '#f0c856', '#4fa36b', '#fff0cf', '#2f62d8'];

/** Ölçülü yılbaşı süsü: ampul dizisi, simli yıldız, köşede küçük çam. */
export function StudioDecor() {
  const tv = isTv();
  const n = tv ? 26 : 11;
  const bulbs = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        const x = ((i + 0.5) / n) * 100;
        const seg = ((i + 0.5) / n) * 3; // 3 sarkma
        const y = tv ? 6 + Math.sin((seg % 1) * Math.PI) * 16 : -3 + Math.sin((seg % 1) * Math.PI) * 4;
        return { x, y, c: BULB_COLORS[i % BULB_COLORS.length]!, tw: i % 3 === 0, d: (i * 0.37) % 2.6 };
      }),
    [n],
  );
  return (
    <div className="st-decor" aria-hidden>
      <svg className="st-garland" viewBox="0 0 100 46" preserveAspectRatio="none" style={tv ? undefined : { height: 12 }}>
        <path d="M0 4 Q16.7 26 33.3 4 T66.7 4 T100 4" fill="none" stroke="#2a1a10" strokeWidth="0.5" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />
      </svg>
      {bulbs.map((b, i) => (
        <span
          key={i}
          className={`absolute ${b.tw ? 'st-garland-tw' : ''}`}
          style={{ left: `${b.x}%`, top: `${b.y}px`, transform: 'translateX(-50%)' }}
        >
          <span className={`block translate-x-[2px] rounded-[1px] bg-[#3a2a1c] ${tv ? 'h-[5px] w-[7px]' : 'h-[3px] w-[5px]'}`} />
          <span
            className={`block rounded-[50%_50%_50%_50%/60%_60%_40%_40%] ${tv ? 'h-[14px] w-[11px]' : 'h-[8px] w-[6px]'} ${b.tw ? 'st-bulb-tw' : ''}`}
            style={{ background: b.c, boxShadow: 'inset -2px -3px 0 rgb(0 0 0 / .25)', animationDelay: `${b.d}s` }}
          />
        </span>
      ))}
      <svg className="st-star" viewBox="0 0 54 54">
        <path d="m27 4 6.4 13.8 15.1 1.7-11.2 10.3 3 14.9L27 37.3 13.7 44.7l3-14.9L5.5 19.5l15.1-1.7z" fill="#f0c856" stroke="#8a5a1e" strokeWidth="2" strokeLinejoin="round" />
        <path d="m27 12 3.6 7.8 8.5 1-6.3 5.8 1.7 8.4L27 30.8l-7.5 4.2 1.7-8.4-6.3-5.8 8.5-1z" fill="#ffe6a6" opacity=".55" />
        <path className="spark" d="M45 6v8M41 10h8" stroke="#fff6d8" strokeWidth="2" strokeLinecap="round" />
        <path className="spark" style={{ animationDelay: '1.7s' }} d="M8 40v6M5 43h6" stroke="#fff6d8" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
  );
}


/** Sahne kenarındaki küçük çam (host üst çubuğunda, logonun yanında). */
export function StudioTree({ className = '' }: { className?: string }) {
  return (
      <svg className={className} aria-hidden viewBox="0 0 120 150">
      <rect x="52" y="124" width="16" height="20" fill="#5a3a22" />
      <rect x="38" y="140" width="44" height="8" fill="#3a2516" />
      <path d="M60 10 92 60H74l26 36H78l28 34H14l28-34H20l26-36H28z" fill="#2f7a4f" stroke="#1a4a2e" strokeWidth="3" strokeLinejoin="round" />
      <path d="M34 62q26 10 52-2M26 98q34 12 68-2" fill="none" stroke="#f0c856" strokeWidth="2.5" strokeDasharray="4 5" />
      <circle cx="46" cy="76" r="4.5" fill="#e8533f" />
      <circle cx="76" cy="84" r="4.5" fill="#f0c856" />
      <circle cx="58" cy="108" r="4.5" fill="#2f62d8" />
      <circle cx="88" cy="114" r="4.5" fill="#e8533f" />
      <circle cx="34" cy="116" r="4.5" fill="#fff0cf" />
      <path d="m60 2 3 6.5 7 .8-5.2 4.8 1.4 7L60 17.6l-6.2 3.5 1.4-7L50 9.3l7-.8z" fill="#f0c856" stroke="#8a5a1e" strokeWidth="1.5" />
      </svg>
  );
}

// ------------------------------------------------------------------ logo

/** "Quizmas" yazısı, Q'da Noel şapkası; QTV yalnızca küçük kanal amblemi. */
export function StudioLogo({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const tv = isTv();
  const cls = size === 'lg' ? 'text-[3.6rem] sm:text-[4.4rem]' : size === 'sm' ? (tv ? 'text-[1.7rem]' : 'text-[1.45rem]') : 'text-[2.6rem]';
  return (
    <div className="flex items-center gap-3" aria-label="Quizmas">
      <span
        className={`inline-block font-display leading-none font-black whitespace-nowrap ${cls}`}
        style={{ fontStretch: '125%', letterSpacing: '-0.035em', transform: 'skewX(-7deg)', color: '#fff0cf', textShadow: '0 0.07em 0 #9d5334' }}
      >
        <span className="relative inline-block">
          Q
          <svg viewBox="0 0 28 23" className="pointer-events-none absolute -top-[0.3em] -left-[0.16em] h-[0.6em] w-[0.73em] -rotate-[20deg]" aria-hidden data-santa-hat>
            <path d="M5 18C5.8 10.8 8 4 14.2 3c4.2-.7 7 1.9 9 7-4.8-2-7 .5-5.3 7.3Z" fill="#e8453a" stroke="#7d1d1a" strokeWidth="1.4" />
            <circle cx="23.3" cy="9.7" r="3.2" fill="#fff6e8" />
            <rect x="3.2" y="15.3" width="17.5" height="5.9" rx="2.7" fill="#fff6e8" stroke="#c9b48e" strokeWidth=".8" />
          </svg>
        </span>
        uiz<span style={{ color: '#f0c856' }}>mas</span>
      </span>
      {size !== 'lg' && (tv || size === 'md') && (
        <span
          className="inline-block bg-[#fce6b3] px-1.5 py-0.5 font-display text-[0.7rem] leading-none font-black text-[#3a2418]"
          style={{ transform: 'skewX(-8deg)', boxShadow: '0 3px 0 #9d5334', fontStretch: '120%' }}
          aria-hidden
        >
          QTV
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tur girişi (program jeneriği)

export const ROUND_GLYPH: Record<RoundKind, GlyphName> = { classic: 'book', fun: 'party', number: 'hash', final: 'crown', whose: 'pencil', majority: 'target' };

export function StudioRoundIntro({ round, compact = false }: { round: RoundIntroInfo; compact?: boolean }) {
  const final = round.kind === 'final';
  return (
    <div className="st-intro">
      {!compact && (
        <>
          <span className="st-beam l" aria-hidden />
          <span className="st-beam r" aria-hidden />
        </>
      )}
      <span className="st-curtain l" aria-hidden />
      <span className="st-curtain r" aria-hidden />
      <div className={`st-intro-card st-marquee chase ${compact ? 'st-marquee-sm w-full' : 'w-[min(72rem,86vw)]'}`}>
        <div className={`st-board text-center ${compact ? 'px-4 pt-0 pb-4' : 'px-14 pb-10'}`}>
          <div className={`st-board-slate ${compact ? '-mx-4 mb-3 px-3 py-2 text-[0.78rem]' : '-mx-14 mb-6 px-8 py-3 text-[1.3rem]'}`}>
            <span>QTV · Yılbaşı özel</span>
            <b>{final ? 'Büyük final' : `Tur ${round.no} / ${round.of}`}</b>
          </div>
          <Glyph name={ROUND_GLYPH[round.kind]} className={`st-intro-line mx-auto text-[#9a3f2d] ${compact ? 'text-5xl' : 'text-[6rem]'}`} />
          <h1
            className={`st-intro-line mt-2 font-display leading-none font-black ${compact ? 'text-[2.6rem]' : 'text-[clamp(5rem,8vw,8.5rem)]'}`}
            style={{ fontStretch: '125%', letterSpacing: '-0.03em', animationDelay: '900ms' }}
          >
            {round.title ?? round.name}
          </h1>
          {round.tagline && (
            <p className={`st-intro-line font-display font-extrabold text-[#9a3f2d] ${compact ? 'mt-2 text-[1.15rem]' : 'mt-4 text-[2.4rem]'}`} style={{ animationDelay: '1050ms' }}>
              {round.tagline}
            </p>
          )}
          <p className={`st-intro-line mx-auto font-semibold text-[#533123] ${compact ? 'mt-3 text-[1rem]' : 'mt-5 max-w-4xl text-[1.8rem]'}`} style={{ animationDelay: '1150ms' }}>
            {round.rule}
          </p>
        </div>
      </div>
      {!final && (
        <span className={`st-intro-line st-plate st-plate-gold relative ${compact ? 'mt-6 text-lg' : 'mt-10 text-[2rem]'}`} style={{ animationDelay: '1400ms' }}>
          {round.count} soru
        </span>
      )}
      {final && round.finalists && (
        <div className={`relative flex items-stretch ${compact ? 'mt-6 gap-3' : 'mt-10 gap-8'}`}>
          {round.finalists.map((f, i) => (
            <div key={f.id} className={`anim-slide-x st-plate flex-col !items-start ${compact ? 'px-3 py-2' : 'px-7 py-4'}`} style={{ animationDelay: `${1400 + i * 180}ms` }}>
              <span className={`flex items-center gap-2 normal-case ${compact ? 'max-w-28 text-base' : 'text-[2rem]'}`}>
                <Glyph name={i === 0 ? 'crown' : 'swords'} className="text-[#f0c856]" />
                <span className="truncate">{f.nickname}</span>
              </span>
              <span className={`font-mono text-[#f0c856] tabular-nums ${compact ? 'text-sm' : 'text-[1.4rem]'}`}>{formatScore(f.score)} puan</span>
            </div>
          ))}
        </div>
      )}
      <div className={`relative flex items-center gap-2 ${compact ? 'mt-5' : 'mt-8'}`} aria-hidden>
        {Array.from({ length: round.of }, (_, i) => (
          <span key={i} className={`st-round block ${compact ? 'size-3' : 'size-5'} ${i + 1 === round.no ? 'bg-[#f0c856]' : i + 1 < round.no ? 'bg-[#a8732a]' : 'bg-[#3a261c]'}`} style={{ boxShadow: 'inset 0 0 0 2px #24140d' }} />
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ geri sayım

export function StudioCountdown({ left, label, category, golden, compact = false }: { left: number; label: string; category: string; golden?: boolean; compact?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <span className={`st-plate ${compact ? 'text-[0.85rem]' : 'text-[1.3rem]'}`}>
        <span className="lamp st-round" />
        {label}
      </span>
      <p className={`anim-rise mt-4 font-display font-black text-[#f0c856] ${compact ? 'text-3xl' : 'text-[3.4rem]'}`} style={{ fontStretch: '118%' }}>
        {category}
      </p>
      {golden && <span className={`anim-pop st-plate st-plate-gold mt-3 ${compact ? 'text-sm' : 'text-[1.4rem]'}`}>Altın soru · ×3 puan</span>}
      <div className={`st-leader mt-8 ${compact ? 'size-44' : 'size-[min(46vh,22rem)]'}`}>
        <span className="sweep" aria-hidden />
        <span key={left} className={`num anim-pop ${compact ? 'text-[5.5rem]' : 'text-[min(26vh,12rem)]'}`}>
          {Math.max(1, left)}
        </span>
      </div>
      <p className={`mt-6 font-display font-bold text-ink-300 ${compact ? 'text-base' : 'text-[1.4rem]'}`}>Hazır ol</p>
    </div>
  );
}

// ------------------------------------------------------------------ altın soru

export function StudioGolden({ index, total, compact = false }: { index: number; total: number; compact?: boolean }) {
  return (
    <div className="st-intro">
      {!compact && (
        <>
          <span className="st-beam l" aria-hidden />
          <span className="st-beam r" aria-hidden />
        </>
      )}
      <span className={`st-plate ${compact ? 'text-sm' : 'text-[1.3rem]'}`}>
        Son soru · {index + 1} / {total}
      </span>
      <div className={`st-intro-card st-marquee chase-loop mt-6 ${compact ? 'st-marquee-sm' : ''}`} style={{ animationDelay: '0ms' }}>
        <div className={`flex items-center gap-5 bg-[#f0c856] text-[#24140d] ${compact ? 'px-5 py-4' : 'px-14 py-8'}`} style={{ border: '4px solid #24140d', boxShadow: 'inset 0 -10px 0 #b9862f' }}>
          <Glyph name="star" className={compact ? 'text-5xl' : 'text-[7rem]'} />
          <h1 className={`font-display leading-none font-black ${compact ? 'text-[2.6rem]' : 'text-[8rem]'}`} style={{ fontStretch: '125%' }}>
            ALTIN SORU
          </h1>
        </div>
      </div>
      <span className={`anim-golden-x2 st-plate st-plate-gold mt-8 ${compact ? 'text-2xl' : 'text-[3.4rem]'}`}>×3 puan</span>
      <p className={`anim-rise mt-6 text-ink-300 ${compact ? 'max-w-xs text-sm' : 'text-[1.6rem]'}`} style={{ animationDelay: '900ms' }}>
        Zorluk ne olursa olsun üç kat puan. Her şey bu soruda değişebilir.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ harfli skor tabelası

const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length));

/** Bir satırın plakaları. `delay` ms sonra dönmeye başlar; değer değişmedikçe yeniden dönmez. */
function Flaps({ text, delay, step = 28, gold = false, className = '' }: { text: string; delay: number; step?: number; gold?: boolean; className?: string }) {
  return (
    <span className={`st-flaps ${className}`}>
      {[...text].map((ch, i) => (
        <span key={`${i}:${ch}`} className={`st-flap spin ${gold ? 'gold' : ''} ${ch === ' ' ? 'blank' : ''}`} style={{ animationDelay: `${delay + i * step}ms` }}>
          {ch === ' ' ? '·' : ch}
        </span>
      ))}
    </span>
  );
}

/**
 * Sıralama: mekanik harfli tabela. Satırlar yerinde durur, içerik plaka plaka döner (yalnızca transform + opacity).
 * Satır başına tek gecikme + karakter başına küçük kayma; 15 satırda da toplam ≈ 2 sn.
 */
export function FlapBoard({ rows, nameLen = 12, compact = false, title, right }: { rows: RankRow[]; nameLen?: number; compact?: boolean; title?: ReactNode; right?: ReactNode }) {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || b.score - a.score);
  const many = sorted.length > 8;
  const rowStep = many ? 70 : 140;
  const font = compact ? (many ? '1.25rem' : '1.5rem') : many ? '1.55rem' : '2.3rem';
  const scoreLen = Math.max(5, ...sorted.map((r) => formatScore(r.score).length));
  return (
    <div className="st-flapboard w-full" style={{ fontSize: font }}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-4 border-b-2 border-[#76593d] py-3 font-display font-black text-[#ffe4a4]" style={{ fontSize: '0.7em', fontStretch: '118%' }}>
          <span>{title}</span>
          <span className="font-mono text-[#edbf7e]">{right}</span>
        </div>
      )}
      <ol className={many ? 'grid grid-cols-2 gap-x-8' : ''}>
        {sorted.map((r, i) => {
          const name = pad([...r.nickname.toLocaleUpperCase('tr')].join(''), nameLen);
          const score = formatScore(r.score).padStart(scoreLen, ' ');
          const top = r.rank === 1;
          return (
            <li key={r.id} className="st-flap-row" style={{ paddingBlock: many ? '0.16em' : '0.38em', gridTemplateColumns: many ? '2.4em minmax(0,1fr) auto' : undefined }}>
              <span className={`font-mono font-extrabold tabular-nums ${top ? 'text-[#ffdc79]' : 'text-[#f4cea0]'}`}>{r.rank}</span>
              <span className="min-w-0 overflow-hidden" title={r.nickname}>
                <Flaps text={name} delay={i * rowStep} gold={top} />
              </span>
              {!many && (
                <span className="flex items-center gap-2" style={{ fontSize: '0.55em' }}>
                  {r.streak >= 3 && (
                    <span className="flex items-center gap-1 bg-[#5a2418] px-2 py-1 font-bold text-[#ffb3a0]">
                      <Glyph name="fire" /> {r.streak}
                    </span>
                  )}
                  {r.gained > 0 && <span className="bg-[#1f4a35] px-2 py-1 font-mono font-bold text-[#9ff0c9] tabular-nums">{formatScore(r.gained, { sign: true })}</span>}
                </span>
              )}
              <Flaps text={score} delay={i * rowStep + nameLen * 20} step={34} gold={top} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ podyum

const STEP: { h: string; hc: string; block: string; dark: string }[] = [
  { h: 'h-[min(17vh,11rem)]', hc: 'h-32', block: '#f0c856', dark: '#a97532' },
  { h: 'h-[min(11vh,7rem)]', hc: 'h-24', block: '#e98957', dark: '#a84c31' },
  { h: 'h-[min(8.5vh,5.4rem)]', hc: 'h-16', block: '#79c2b4', dark: '#427c71' },
];
const ORDER = [1, 0, 2];
const DELAY = [1000, 500, 0];
export const STUDIO_PODIUM_FIRST_MS = 1000 + 560 - 60;

function Trophy({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 96 110" className={className} style={style} aria-hidden>
      <path d="M22 8h52v26c0 16-11.6 30-26 30S22 50 22 34z" fill="#f0c856" stroke="#24140d" strokeWidth="4" strokeLinejoin="round" />
      <path d="M22 16H8v6c0 11 8 18 18 18M74 16h14v6c0 11-8 18-18 18" fill="none" stroke="#24140d" strokeWidth="4" />
      <path d="M34 14v18c0 6 3 11 7 14" fill="none" stroke="#fff3c4" strokeWidth="4" strokeLinecap="round" />
      <path d="M42 64h12v14H42z" fill="#d9a23a" stroke="#24140d" strokeWidth="4" />
      <path d="M28 78h40l4 14H24z" fill="#8a5a2e" stroke="#24140d" strokeWidth="4" strokeLinejoin="round" />
      <rect x="20" y="92" width="56" height="12" fill="#5a3a22" stroke="#24140d" strokeWidth="4" />
      <path d="M48 22l3 6.5 7 .8-5.2 4.8 1.4 7L48 37.6l-6.2 3.5 1.4-7-5.2-4.8 7-.8z" fill="#fff3c4" />
    </svg>
  );
}

export function StudioPodium({ ranking, compact = false }: { ranking: RankRow[]; compact?: boolean }) {
  const top = ranking.slice(0, 3);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), STUDIO_PODIUM_FIRST_MS + 200);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="flex items-end justify-center">
      {ORDER.map((pos) => {
        const r = top[pos];
        const w = compact ? 'w-[7rem]' : 'w-[min(22vw,20rem)]';
        if (!r) return <div key={pos} className={w} />;
        const tier = Math.min(2, Math.max(0, r.rank - 1));
        const st = STEP[tier]!;
        return (
          <div key={r.id} className={`relative flex flex-col items-center ${w}`} style={{ zIndex: pos === 0 ? 2 : 1 }}>
            {tier === 0 && show && <Trophy className={`st-trophy ${compact ? 'mb-1 h-16' : 'mb-2 h-[min(10vh,6rem)]'}`} />}
            <div className="anim-fade w-full" style={{ animationDelay: `${DELAY[pos]! + 560}ms`, animationDuration: '500ms' }}>
              <div className="flex min-h-[2.4em] flex-col items-center justify-center border-[3px] border-b-0 bg-[#291b15] px-2 py-1" style={{ borderColor: st.block }}>
                <span className={`block max-w-full truncate font-display font-black ${compact ? 'text-[0.85rem]' : 'text-[1.75rem]'}`} style={{ fontStretch: compact ? '100%' : '108%' }} title={r.nickname}>
                  {r.nickname}
                </span>
                <CountUp value={r.score} from={0} duration={1400} className={`font-mono font-bold text-[#f9daad] ${compact ? 'text-xs' : 'text-[1.3rem]'}`} />
              </div>
            </div>
            <div className="w-full overflow-hidden">
              <div
                className={`st-step anim-slide-up grid w-full place-items-center ${compact ? st.hc : st.h}`}
                style={{ '--block': st.block, '--blockdark': st.dark, animationDelay: `${DELAY[pos]}ms`, animationDuration: '560ms' } as CSSProperties}
              >
                <b className={`font-display font-black ${compact ? 'text-4xl' : tier === 0 ? 'text-[5rem]' : tier === 1 ? 'text-[3.6rem]' : 'text-[3rem]'}`}>{r.rank}</b>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
