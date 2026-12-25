// QTV stüdyo teması: yapısı klasikten farklı ekran parçaları. Yalnızca görünüm; oyun mantığına dokunmaz.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Quip } from '../Quip';
import { POINTS, pts } from '../../../shared/points';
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
      <div className="st-dimmer" />
    </div>
  );
}

const BULB_COLORS = ['var(--p-red)', 'var(--p-mustard)', '#4fa36b', 'var(--p-cream)', '#2f62d8'];

/** Ölçülü yılbaşı süsü: ampul dizisi, simli yıldız, köşede küçük çam. */
export function StudioDecor() {
  const tv = isTv();
  const n = tv ? 26 : 11;
  const bulbs = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        const x = ((i + 0.5) / n) * 100;
        const seg = ((i + 0.5) / n) * 3; // 3 sarkma
        // sarkma sığ: ampuller üst çubuktaki düğmelerin üstüne/arkasına gelmez
        const y = tv ? -2 + Math.sin((seg % 1) * Math.PI) * 5 : -3 + Math.sin((seg % 1) * Math.PI) * 3;
        return { x, y, c: BULB_COLORS[i % BULB_COLORS.length]!, tw: i % 3 === 0, d: (i * 0.37) % 2.6 };
      }),
    [n],
  );
  return (
    <div className="st-decor" aria-hidden>
      <svg className="st-garland" viewBox="0 0 100 46" preserveAspectRatio="none" style={{ height: tv ? 12 : 10 }}>
        <path d="M0 4 Q16.7 26 33.3 4 T66.7 4 T100 4" fill="none" stroke="var(--p-ink)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" style={{ strokeWidth: 2 }} />
      </svg>
      {bulbs.map((b, i) => (
        <span
          key={i}
          className={`absolute ${b.tw ? 'st-garland-tw' : ''}`}
          style={{ left: `${b.x}%`, top: `${b.y}px`, transform: 'translateX(-50%)' }}
        >
          <span className={`block translate-x-[2px] rounded-[1px] bg-[var(--p-deep)] ${tv ? 'h-[4px] w-[6px]' : 'h-[3px] w-[5px]'}`} />
          <span
            className={`block rounded-[50%_50%_50%_50%/60%_60%_40%_40%] ${tv ? 'h-[11px] w-[9px]' : 'h-[8px] w-[6px]'} ${b.tw ? 'st-bulb-tw' : ''}`}
            style={{ background: b.c, boxShadow: 'inset -2px -3px 0 rgb(0 0 0 / .25)', animationDelay: `${b.d}s` }}
          />
        </span>
      ))}
      {/* yıldız süsü kaldırıldı: üst çubuktaki düğmelerin üstüne geliyordu */}
    </div>
  );
}


/** Sahne kenarındaki küçük çam (host üst çubuğunda, logonun yanında). */
export function StudioTree({ className = '' }: { className?: string }) {
  return (
      <svg className={className} aria-hidden viewBox="0 0 120 150">
      <rect x="52" y="124" width="16" height="20" fill="#5a3a22" />
      <rect x="38" y="140" width="44" height="8" fill="var(--p-ink)" />
      <path d="M60 10 92 60H74l26 36H78l28 34H14l28-34H20l26-36H28z" fill="#2f7a4f" stroke="#1a4a2e" strokeWidth="3" strokeLinejoin="round" />
      <path d="M34 62q26 10 52-2M26 98q34 12 68-2" fill="none" stroke="var(--p-mustard)" strokeWidth="2.5" strokeDasharray="4 5" />
      <circle cx="46" cy="76" r="4.5" fill="var(--p-red)" />
      <circle cx="76" cy="84" r="4.5" fill="var(--p-mustard)" />
      <circle cx="58" cy="108" r="4.5" fill="#2f62d8" />
      <circle cx="88" cy="114" r="4.5" fill="var(--p-red)" />
      <circle cx="34" cy="116" r="4.5" fill="var(--p-cream)" />
      <path d="m60 2 3 6.5 7 .8-5.2 4.8 1.4 7L60 17.6l-6.2 3.5 1.4-7L50 9.3l7-.8z" fill="var(--p-mustard)" stroke="var(--p-mustard-deep)" strokeWidth="1.5" />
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
        style={{ fontStretch: '125%', letterSpacing: '-0.035em', transform: 'skewX(-7deg)', color: 'var(--p-cream)', textShadow: '0 0.07em 0 var(--p-red-deep)' }}
      >
        <span className="relative inline-block">
          Q
          <svg viewBox="0 0 28 23" className="pointer-events-none absolute -top-[0.3em] -left-[0.16em] h-[0.6em] w-[0.73em] -rotate-[20deg]" aria-hidden data-santa-hat>
            <path d="M5 18C5.8 10.8 8 4 14.2 3c4.2-.7 7 1.9 9 7-4.8-2-7 .5-5.3 7.3Z" fill="var(--p-red)" stroke="var(--p-red-deep)" strokeWidth="1.4" />
            <circle cx="23.3" cy="9.7" r="3.2" fill="var(--p-cream)" />
            <rect x="3.2" y="15.3" width="17.5" height="5.9" rx="2.7" fill="var(--p-cream)" stroke="#c9b48e" strokeWidth=".8" />
          </svg>
        </span>
        uiz<span style={{ color: 'var(--p-mustard)' }}>mas</span>
      </span>
      {size !== 'lg' && (tv || size === 'md') && (
        <span
          className="inline-block bg-[var(--p-cream)] px-1.5 py-0.5 font-display text-[0.7rem] leading-none font-black text-[var(--p-ink)]"
          style={{ transform: 'skewX(-8deg)', boxShadow: '0 3px 0 var(--p-red-deep)', fontStretch: '120%' }}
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

export function StudioRoundIntro({ round, compact = false, quip }: { round: RoundIntroInfo; compact?: boolean; quip?: string }) {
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
        <div className={`st-board text-center ${compact ? 'px-4 pt-0 pb-4' : 'px-14 pb-[3vh]'}`}>
          <div className={`st-board-slate ${compact ? '-mx-4 mb-3 px-3 py-2 text-[0.78rem]' : '-mx-14 mb-[2vh] px-8 py-[1vh] text-[1.3rem]'}`}>
            <span>QTV · Yılbaşı özel</span>
            <b>{final ? 'Büyük final' : `Tur ${round.no} / ${round.of}`}</b>
          </div>
          <Glyph name={ROUND_GLYPH[round.kind]} className={`st-intro-line mx-auto text-[var(--p-red-deep)] ${compact ? 'text-5xl' : 'text-[min(6rem,8vh)]'}`} />
          <h1
            className={`st-intro-line mt-2 font-display leading-none font-black ${compact ? 'text-[2.6rem]' : 'text-[clamp(3.6rem,min(8vw,11vh),8.5rem)]'}`}
            style={{ fontStretch: '125%', letterSpacing: '-0.03em', animationDelay: '900ms' }}
          >
            {round.title ?? round.name}
          </h1>
          {round.tagline && (
            <p className={`st-intro-line font-display font-extrabold text-[var(--p-red-deep)] ${compact ? 'mt-2 text-[1.15rem]' : 'mt-[1.5vh] text-[min(2.4rem,3.6vh)]'}`} style={{ animationDelay: '1050ms' }}>
              {round.tagline}
            </p>
          )}
          <p className={`st-intro-line mx-auto font-semibold text-[var(--p-board-sub)] ${compact ? 'mt-3 text-[1rem]' : 'mt-[1.5vh] max-w-4xl text-[min(1.8rem,2.8vh)]'}`} style={{ animationDelay: '1150ms' }}>
            {round.rule}
          </p>
          {quip && !compact && <Quip text={quip} size="lg" delayMs={1500} className="mx-auto mt-[2vh] w-fit" />}
        </div>
      </div>
      {!final && (
        <span className={`st-intro-line st-plate st-plate-gold relative ${compact ? 'mt-6 text-lg' : 'mt-[3vh] text-[min(2rem,3vh)]'}`} style={{ animationDelay: '1400ms' }}>
          {round.count} soru
        </span>
      )}
      {final && round.finalists && (
        <div className={`relative flex items-stretch ${compact ? 'mt-6 gap-3' : 'mt-10 gap-8'}`}>
          {round.finalists.map((f, i) => (
            <div key={f.id} className={`anim-slide-x st-plate flex-col !items-start ${compact ? 'px-3 py-2' : 'px-7 py-4'}`} style={{ animationDelay: `${1400 + i * 180}ms` }}>
              <span className={`flex items-center gap-2 normal-case ${compact ? 'max-w-28 text-base' : 'text-[2rem]'}`}>
                <Glyph name={i === 0 ? 'crown' : 'swords'} className="text-[var(--p-mustard)]" />
                <span className="truncate">{f.nickname}</span>
              </span>
              <span className={`font-mono text-[var(--p-mustard)] tabular-nums ${compact ? 'text-sm' : 'text-[1.4rem]'}`}>{formatScore(f.score)} puan</span>
            </div>
          ))}
        </div>
      )}
      <div className={`relative flex items-center gap-2 ${compact ? 'mt-5' : 'mt-[2.5vh]'}`} aria-hidden>
        {Array.from({ length: round.of }, (_, i) => (
          <span key={i} className={`st-round block ${compact ? 'size-3' : 'size-5'} ${i + 1 === round.no ? 'bg-[var(--p-mustard)]' : i + 1 < round.no ? 'bg-[var(--p-mustard-deep)]' : 'bg-[var(--p-deep)]'}`} style={{ boxShadow: 'inset 0 0 0 2px var(--p-ink)' }} />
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
      <p className={`anim-rise mt-4 font-display font-black text-[var(--p-mustard)] ${compact ? 'text-3xl' : 'text-[3.4rem]'}`} style={{ fontStretch: '118%' }}>
        {category}
      </p>
      {golden && <span className={`anim-pop st-plate st-plate-gold mt-3 ${compact ? 'text-sm' : 'text-[1.4rem]'}`}>Altın soru · {pts(POINTS.golden)} puan</span>}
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
        <div className={`flex items-center gap-5 bg-[var(--p-mustard)] text-[var(--p-ink)] ${compact ? 'px-5 py-4' : 'px-14 py-8'}`} style={{ border: '4px solid var(--p-ink)', boxShadow: 'inset 0 -10px 0 var(--p-mustard-deep)' }}>
          <Glyph name="star" className={compact ? 'text-5xl' : 'text-[7rem]'} />
          <h1 className={`font-display leading-none font-black ${compact ? 'text-[2.6rem]' : 'text-[8rem]'}`} style={{ fontStretch: '125%' }}>
            ALTIN SORU
          </h1>
        </div>
      </div>
      <span className={`anim-golden-x2 st-plate st-plate-gold mt-8 ${compact ? 'text-2xl' : 'text-[3.4rem]'}`}>{pts(POINTS.golden)} puan</span>
      <p className={`anim-rise mt-6 text-ink-300 ${compact ? 'max-w-xs text-sm' : 'text-[1.6rem]'}`} style={{ animationDelay: '900ms' }}>
        Zorluk ne olursa olsun {pts(POINTS.golden)} puan. Her şey bu soruda değişebilir.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ skor tabelası

/** Puan: yalnızca rakamlar dönen tabela plakası gibi döner (ortadan çizgi yok, sıfır çizgisiz). */
function ScoreFlaps({ text, delay }: { text: string; delay: number }) {
  return (
    <span className="st-score" aria-label={text}>
      {[...text].map((ch, i) => (
        <span key={`${i}:${ch}`} className={`st-digit spin ${/\d/.test(ch) ? '' : 'sep'}`} style={{ animationDelay: `${delay + i * 40}ms` }} aria-hidden>
          {ch}
        </span>
      ))}
    </span>
  );
}

/** Sütun sayısı: 8 kişiye kadar 1, 9–16 arası 2, fazlası 3. */
export const boardColumns = (n: number): number => (n <= 8 ? 1 : n <= 16 ? 2 : 3);
/** 1920×1080'de (1rem = 20px) isim boyu: tek sütun 44px, iki sütun 34px, üç sütun 28px. */
const BOARD_REM = [2.2, 1.7, 1.4] as const;

/**
 * Sıralama: herkes, kaydırmadan. Sıra soldan aşağı, sonra sağ sütun. İsim tek parça, kalın, normal yazımla.
 * Yazı boyu sütun sayısına göre; kutu yetmezse (çok kısa ekran) yüksekliğe sığacak kadar küçülür.
 * Sıra değişimi satırın önceki yerinden (başka sütundan da) kaymasıyla görünür (yalnızca transform). Birinci hardal satır.
 */
export function FlapBoard({ rows, compact = false, title, right }: { rows: RankRow[]; nameLen?: number; compact?: boolean; title?: ReactNode; right?: ReactNode }) {
  const sorted = [...rows].sort((a, b) => a.rank - b.rank || b.score - a.score);
  const n = sorted.length;
  const cols = boardColumns(n);
  const perCol = Math.max(1, Math.ceil(n / cols));
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  // kutunun yüksekliğine sığdır: önce tahmin (satır ≈ 1.62em), sonra gerçek yüksekliğe göre düzelt; isim sığmazsa o satırda küçülür
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const want = (compact ? Math.min(BOARD_REM[cols - 1]!, 1.4) : BOARD_REM[cols - 1]!) * rem;
      const head = el.querySelector<HTMLElement>('.st-lb-head')?.offsetHeight ?? 0;
      const h = el.clientHeight - head;
      if (h <= 0) return setFit(want);
      let f = Math.max(10, Math.min(want, h / (perCol * 1.62 + (perCol - 1) * 0.2)));
      const ol = el.querySelector<HTMLElement>('ol');
      if (ol) {
        for (let k = 0; k < 4; k++) {
          el.style.fontSize = `${f}px`;
          // offsetHeight: kayan satırların (transform) taşması sayılmaz
          const used = ol.offsetHeight;
          if (used <= h + 1) break;
          f = Math.max(10, f * (h / used) * 0.99);
        }
        // isim: kesilmesin, sığmazsa o satırda küçülsün (en az %72)
        for (const n of el.querySelectorAll<HTMLElement>('.st-lb-name')) {
          n.style.fontSize = '';
          let scale = 1;
          while (n.scrollWidth > n.clientWidth + 0.5 && scale > 0.72) {
            scale -= 0.04;
            n.style.fontSize = `${scale}em`;
          }
        }
      }
      setFit(f);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cols, perCol, compact, n]);
  const pos = (i: number) => ({ col: Math.floor(i / perCol), row: i % perCol });
  // önceki sıralamadaki yer: prevRank sırasına göre (eşitlikte önceki puan)
  const prevOrder = [...sorted].sort((a, b) => (a.prevRank ?? 999) - (b.prevRank ?? 999) || b.score - b.gained - (a.score - a.gained));
  const prevIdx = new Map(prevOrder.map((r, i) => [r.id, i]));
  return (
    <div ref={box} className={`st-lb flex h-full min-h-0 w-full flex-col ${compact ? 'compact' : ''}`} style={{ fontSize: fit ? `${fit}px` : undefined, visibility: fit ? undefined : 'hidden' }} data-leaderboard data-cols={cols}>
      {(title || right) && (
        <div className="st-lb-head">
          <span>{title}</span>
          <span>{right}</span>
        </div>
      )}
      <ol className="st-lb-grid grid grid-flow-col content-start" style={{ gridTemplateRows: `repeat(${perCol}, auto)`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {sorted.map((r, i) => {
          const at = pos(i);
          const was = pos(r.prevRank !== null && r.prevRank !== r.rank ? (prevIdx.get(r.id) ?? i) : i);
          const fx = was.col - at.col;
          const fy = was.row - at.row;
          const top = r.rank === 1;
          return (
            <li
              key={r.id}
              className={`st-lb-row ${top ? 'first' : ''} ${fx || fy ? 'moved' : ''} ${r.connected === false ? 'offline' : ''}`}
              style={{ '--fx': fx, '--fy': fy, animationDelay: `${300 + at.row * 60 + at.col * 120}ms` } as CSSProperties}
              data-row={r.rank}
            >
              <span className="st-lb-rank tabular-nums">{r.rank}</span>
              <span className="st-lb-name" title={r.nickname}>
                {r.nickname}
              </span>
              {!compact && (
                <span className="st-lb-badges">
                  {r.streak >= 3 && (
                    <span className="st-lb-streak">
                      <Glyph name="fire" /> {r.streak}
                    </span>
                  )}
                  {r.gained > 0 && <span className="st-lb-gain tabular-nums">{formatScore(r.gained, { sign: true })}</span>}
                </span>
              )}
              <ScoreFlaps text={formatScore(r.score)} delay={500 + at.row * 90} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ podyum

const STEP: { h: string; hc: string; block: string; dark: string }[] = [
  { h: 'h-[min(17vh,11rem)]', hc: 'h-32', block: 'var(--p-mustard)', dark: 'var(--p-mustard-deep)' },
  { h: 'h-[min(11vh,7rem)]', hc: 'h-24', block: 'var(--p-cream)', dark: 'var(--p-cream-2)' },
  { h: 'h-[min(8.5vh,5.4rem)]', hc: 'h-16', block: 'var(--p-red)', dark: 'var(--p-red-deep)' },
];
const ORDER = [1, 0, 2];
const DELAY = [1000, 500, 0];
export const STUDIO_PODIUM_FIRST_MS = 1000 + 560 - 60;

function Trophy({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 96 110" className={className} style={style} aria-hidden>
      <path d="M22 8h52v26c0 16-11.6 30-26 30S22 50 22 34z" fill="var(--p-mustard)" stroke="var(--p-ink)" strokeWidth="4" strokeLinejoin="round" />
      <path d="M22 16H8v6c0 11 8 18 18 18M74 16h14v6c0 11-8 18-18 18" fill="none" stroke="var(--p-ink)" strokeWidth="4" />
      <path d="M34 14v18c0 6 3 11 7 14" fill="none" stroke="var(--p-mustard-hi)" strokeWidth="4" strokeLinecap="round" />
      <path d="M42 64h12v14H42z" fill="var(--p-mustard)" stroke="var(--p-ink)" strokeWidth="4" />
      <path d="M28 78h40l4 14H24z" fill="#8a5a2e" stroke="var(--p-ink)" strokeWidth="4" strokeLinejoin="round" />
      <rect x="20" y="92" width="56" height="12" fill="#5a3a22" stroke="var(--p-ink)" strokeWidth="4" />
      <path d="M48 22l3 6.5 7 .8-5.2 4.8 1.4 7L48 37.6l-6.2 3.5 1.4-7-5.2-4.8 7-.8z" fill="var(--p-mustard-hi)" />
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
              <div className="flex min-h-[2.4em] flex-col items-center justify-center border-[3px] border-b-0 bg-[var(--p-deep)] px-2 py-1" style={{ borderColor: st.block }}>
                <span className={`block max-w-full font-display leading-tight font-black ${compact ? 'text-center text-[0.85rem] break-words' : 'truncate text-[1.75rem]'}`} style={{ fontStretch: compact ? '100%' : '108%' }} title={r.nickname}>
                  {r.nickname}
                </span>
                <CountUp value={r.score} from={0} duration={1400} className={`font-mono font-bold text-[var(--p-text)] ${compact ? 'text-xs' : 'text-[1.3rem]'}`} />
              </div>
            </div>
            <div className="w-full overflow-hidden">
              <div
                className={`st-step anim-slide-up grid w-full place-items-center ${compact ? st.hc : st.h}`}
                style={{ '--block': st.block, '--blockdark': st.dark, animationDelay: `${DELAY[pos]}ms`, animationDuration: '560ms' } as CSSProperties}
              >
                <b className={`font-display leading-none font-black ${compact ? 'text-4xl' : tier === 0 ? 'text-[5rem]' : tier === 1 ? 'text-[3.6rem]' : 'text-[3rem]'}`}>{r.rank}</b>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
