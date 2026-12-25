// Sayı tahmini açılış sahnesi (TV) ve telefon sonucu. Tema bağımsız: renkler .nsc-* sınıflarında CSS değişkenleriyle.
// Adımlar sunucudan gelir (guesses → count → result); count adımında zaman çizelgesi elapsedMs'ten sürdürülür.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { NUMBER_TIMELINE, type NumberReveal, type PlayerPublic } from '../../shared/protocol';
import { buildTimeline, counterAt, decimalsOf, diffLabel, formatCard, formatCounter } from '../lib/numberTimeline';
import { formatScore } from '../lib/format';
import { Confetti } from './Confetti';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Sayaç adımının başından beri geçen süre (ms). result adımında ya da azaltılmış harekette: sonsuz (son durum). */
export function useNumberClock(reveal: NumberReveal | undefined): number {
  const [t, setT] = useState(0);
  const stage = reveal?.stage;
  const elapsed = reveal?.elapsedMs ?? 0;
  useEffect(() => {
    if (!stage || stage === 'guesses') return setT(0);
    if (stage === 'result' || reducedMotion()) return setT(Number.POSITIVE_INFINITY);
    const t0 = performance.now() - elapsed;
    let raf = 0;
    const tick = () => {
      const now = performance.now() - t0;
      setT(now);
      if (now < 15_000) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stage, elapsed]);
  return t;
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 1600, h: 800 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Tek satır metni kesmeden sığdırır: yazı boyu korunur (≥ 28px), gerekirse yatayda daraltılır. */
function Fit({ className, children, style }: { className: string; children: ReactNode; style?: CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    el.style.transform = '';
    const avail = box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight);
    const need = el.scrollWidth;
    if (need > avail && avail > 0) el.style.transform = `scaleX(${Math.max(0.55, avail / need)})`;
  });
  return (
    <span ref={ref} className={`nsc-fit ${className}`} style={style}>
      {children}
    </span>
  );
}

const stretchFor = (name: string) => ([...name].length > 13 ? '72%' : [...name].length > 10 ? '85%' : '100%');

// ------------------------------------------------------------------ (a) cevap toplanırken: kapalı kartlar

export function NumberWaiting({ roster, guessed }: { roster: PlayerPublic[]; guessed: string[] }) {
  const set = new Set(guessed);
  const many = roster.length > 10;
  return (
    <div className="nsc-wait mt-6 grid flex-1 content-center gap-4" style={{ gridTemplateColumns: `repeat(${many ? 5 : Math.min(5, Math.max(3, roster.length))}, minmax(0, 1fr))` }} data-number-waiting>
      {roster.map((p) => {
        const on = set.has(p.id);
        return (
          <div key={p.id} className={`nsc-card nsc-closed ${on ? 'lit' : ''}`}>
            <span className="nsc-bulb st-round" aria-hidden />
            <Fit className="nsc-name" style={{ fontStretch: stretchFor(p.nickname) }}>{p.nickname}</Fit>
            <span className="nsc-sub">{on ? 'tahmin geldi' : 'bekleniyor'}</span>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ (b–e) açılış

export function NumberScene({ reveal, studio = false }: { reveal: NumberReveal; studio?: boolean }) {
  const [ref, { w: W, h: H }] = useSize<HTMLDivElement>();
  const t = useNumberClock(reveal);
  const open = reveal.stage !== 'guesses' && reveal.answer !== undefined;
  const guesses = reveal.guesses;
  const n = guesses.length;
  const dec = useMemo(() => decimalsOf([...(reveal.answer !== undefined ? [reveal.answer] : []), ...guesses.map((g) => g.value)]), [reveal.answer, guesses]);
  const tl = useMemo(
    () => (open ? buildTimeline(guesses.map((g) => ({ id: g.id, value: g.value, diff: g.diff ?? 0, winner: !!g.winner })), reveal.answer!, reveal.kind) : null),
    [open, guesses, reveal.answer, reveal.kind],
  );
  const s = Math.max(0.62, Math.min(1.1, W / 1800));
  const missingText = reveal.missing.join(' · ');
  const missingH = reveal.missing.length ? (missingText.length > 95 ? 84 : 48) * s : 0;
  const headH = open ? 56 * s : 0;
  const gap = 14 * s;

  // kart ölçüsü: tek tarafta 15 kart da sığar (gerekirse iki sütun)
  const sideW = W * 0.34;
  const sideCols = n > 7 ? 2 : 1;
  const sideRows = Math.max(1, Math.ceil(n / sideCols));
  const zoneH = H - missingH - headH;
  const cardH = Math.max(80 * s, Math.min(112 * s, (zoneH - (sideRows - 1) * gap) / sideRows));
  const cardW = (sideW - (sideCols - 1) * gap) / sideCols;

  // (b) tahminler: ortada ızgara
  const gCols = Math.min(n, n > 12 ? 5 : n > 6 ? 4 : n);
  const gRows = Math.max(1, Math.ceil(n / Math.max(1, gCols)));
  const gW = Math.min(360 * s, (W - (gCols - 1) * gap) / Math.max(1, gCols));
  const gH = Math.min(150 * s, (zoneH - (gRows - 1) * gap) / gRows);

  const side = (id: string) => {
    const p = tl?.passAt.get(id);
    return p !== null && p !== undefined && t >= p + 380 ? 'left' : 'right';
  };
  const pos = (id: string, i: number) => {
    if (!open) {
      const r = Math.floor(i / gCols), c = i % gCols;
      const rowN = Math.min(gCols, n - r * gCols);
      const x0 = (W - (rowN * gW + (rowN - 1) * gap)) / 2;
      const y0 = (zoneH - (gRows * gH + (gRows - 1) * gap)) / 2;
      return { x: x0 + c * (gW + gap), y: y0 + r * (gH + gap), w: gW, h: gH };
    }
    // sabit yuva: kart sırası (küçükten büyüğe) her iki tarafta aynı satır → kart yalnız yatay kayar, kimse yer değiştirmez
    const l = side(id) === 'left';
    const r = i % sideRows, c = Math.floor(i / sideRows);
    const x = l ? c * (cardW + gap) : W - sideW + c * (cardW + gap);
    return { x, y: headH + r * (cardH + gap), w: cardW, h: cardH };
  };

  const answered = tl ? t >= tl.answerAt : false;
  const winnersOn = tl ? t >= tl.winnerAt : false;
  const value = tl ? counterAt(tl, t) : 0;
  const winners = guesses.filter((g) => g.winner);
  const counterText = tl ? formatCounter(value, reveal.kind, dec) : '';
  const boardW = W - 2 * sideW - 2 * gap * 2;
  const counterFont = Math.min(200 * s, (boardW - 60) / Math.max(4, counterText.length * 0.62));
  const [fire, setFire] = useState(0);
  useEffect(() => {
    if (winnersOn && reveal.exact && Number.isFinite(t)) setFire(Date.now());
  }, [winnersOn, reveal.exact, t === Number.POSITIVE_INFINITY]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={ref} className={`nsc relative min-h-0 flex-1 select-none ${studio ? 'nsc-studio' : ''}`} style={{ fontSize: `${s}px` }} data-number-scene={reveal.stage}>
      <Confetti fire={fire} />
      {open && (
        <>
          <div className="nsc-zone-title absolute left-0 flex items-center justify-center" style={{ width: sideW, height: headH - 10 * s }}>
            AZ DEDİ
          </div>
          <div className="nsc-zone-title absolute right-0 flex items-center justify-center" style={{ width: sideW, height: headH - 10 * s }}>
            ÇOK DEDİ
          </div>
          {/* (c) ampullü dev pano */}
          <div
            className={`nsc-board absolute z-10 flex flex-col items-center justify-center ${studio ? 'st-marquee' : ''} ${answered ? (studio ? 'chase-loop lit' : 'lit') : ''}`}
            style={{ left: sideW + gap * 2, width: boardW, top: headH, height: Math.min(zoneH, 520 * s) }}
            data-number-board
          >
            <div className="nsc-board-face flex h-full w-full flex-col items-center justify-center">
              <span className="nsc-board-label">{answered ? 'Doğru cevap' : 'Sayaç'}</span>
              <span className={`nsc-counter tabular-nums ${answered ? 'anim-pop' : ''}`} style={{ fontSize: counterFont }} data-counter>
                {counterText}
              </span>
              {reveal.unit && <span className="nsc-unit">{reveal.unit}</span>}
            </div>
          </div>
        </>
      )}

      {guesses.map((g, i) => {
        const p = pos(g.id, i);
        const passAt = tl?.passAt.get(g.id);
        const glowing = passAt !== null && passAt !== undefined && t >= passAt && t < passAt + 700;
        const out = tl ? (tl.outAt.get(g.id) ?? Infinity) <= t : false;
        const win = winnersOn && !!g.winner;
        return (
          <div
            key={g.id}
            className={`nsc-card nsc-open absolute ${glowing ? 'pass' : ''} ${out ? 'out' : ''} ${win ? 'win' : ''}`}
            style={{ transform: `translate3d(${p.x}px, ${p.y}px, 0)`, width: p.w, height: p.h, left: 0, top: 0 }}
            data-card={g.id}
            data-side={open ? side(g.id) : 'grid'}
          >
            <div className="nsc-flip" style={{ animationDelay: open ? '0ms' : `${200 + i * 110}ms` }}>
              <Fit className="nsc-name" style={{ fontStretch: stretchFor(g.nickname) }}>{g.nickname}</Fit>
              <Fit className="nsc-row">
                <span className="nsc-value tabular-nums">{formatCard(g.value, reveal.kind, dec)}</span>
                {answered && <span className={`nsc-diff ${g.value === reveal.answer ? 'exact' : ''}`}>{diffLabel(g.value, reveal.answer!, reveal.kind, dec)}</span>}
              </Fit>
            </div>
          </div>
        );
      })}

      {!n && (
        <p className="nsc-empty absolute inset-x-0 text-center" style={{ top: open ? headH + Math.min(zoneH, 520 * s) + 20 * s : zoneH / 2 - 30 * s }}>
          Kimse tahmin göndermedi
        </p>
      )}

      {/* (e) kazanan(lar) spot ışığında */}
      {winnersOn && winners.length > 0 && (
        <div className="nsc-spot absolute inset-y-0 z-20 grid place-items-center" style={{ left: sideW + gap, width: W - 2 * (sideW + gap) }} data-number-winner>
          <div className="nsc-spot-card anim-pop flex flex-col items-center text-center">
            {reveal.exact && <span className="nsc-exact">TAM İSABET · ×2</span>}
            <div className="flex flex-wrap justify-center gap-x-10 gap-y-3">
              {winners.map((w) => (
                <div key={w.id} className="flex flex-col items-center">
                  <span className="nsc-spot-name">{w.nickname}</span>
                  <span className="nsc-spot-line tabular-nums">
                    Tahmin {formatCard(w.value, reveal.kind, dec)} · {w.value === reveal.answer ? 'tam!' : `fark ${formatCounter(w.diff ?? 0, reveal.kind === 'year' ? 'quantity' : reveal.kind, dec)}`}
                  </span>
                </div>
              ))}
            </div>
            <span className="nsc-spot-points tabular-nums">{reveal.tiebreak ? (winners.length > 1 ? 'Finale kalanlar' : 'Finale kalan') : `${formatScore(reveal.points ?? 0, { sign: true })} puan`}</span>
          </div>
        </div>
      )}

      {reveal.missing.length > 0 && (
        <p className="nsc-missing absolute inset-x-0 bottom-0 flex items-center justify-center text-center" style={{ height: missingH }}>
          <span className="line-clamp-2">Tahmin yok: {missingText}</span>
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ telefon

export function NumberPhoneResult({ reveal, meId, gained }: { reveal: NumberReveal; meId: string; gained: number }) {
  const t = useNumberClock(reveal);
  const mine = reveal.guesses.find((g) => g.id === meId);
  const dec = decimalsOf([...(reveal.answer !== undefined ? [reveal.answer] : []), ...reveal.guesses.map((g) => g.value)]);
  const fmt = (v: number) => `${formatCard(v, reveal.kind, dec)}${reveal.unit ? ` ${reveal.unit}` : ''}`;
  // TV'den önce belli olmasın: sonuç, sayaç doğru cevapta durduğu anda
  const shown = reveal.stage !== 'guesses' && reveal.answer !== undefined && t >= NUMBER_TIMELINE.countMs;
  if (!shown)
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-center" data-number-phone="wait">
        <p className="eyebrow">{reveal.stage === 'guesses' ? 'Tahminler açılıyor' : 'Sayaç yükseliyor'}</p>
        <p className="mt-4 text-ink-300">{mine ? 'Senin tahminin' : 'Bu soruda tahmin göndermedin'}</p>
        {mine && <p className="anim-pop mt-1 font-display text-5xl font-black tabular-nums">{fmt(mine.value)}</p>}
        <p className="mt-8 rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300">Gözün ekranda olsun</p>
      </div>
    );
  const order = [...reveal.guesses].sort((a, b) => (a.diff ?? 0) - (b.diff ?? 0));
  const place = mine ? 1 + order.filter((g) => (g.diff ?? 0) < (mine.diff ?? 0)).length : null;
  const won = !!mine?.winner;
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center" data-number-phone="result">
      <h1 className={`anim-rise font-display font-bold ${won ? 'text-4xl text-[#3ddc97]' : 'text-3xl'}`}>
        {!mine ? 'Tahmin yok' : won ? (reveal.exact ? 'TAM İSABET!' : reveal.tiebreak ? 'Finaldesin!' : 'En yakın sensin!') : `${place}. en yakın`}
      </h1>
      {won && !reveal.tiebreak && gained > 0 && <p className="anim-pop mt-2 font-display text-5xl font-black gold-text tabular-nums">{formatScore(gained, { sign: true })}</p>}
      {won && reveal.exact && <span className="mt-1 text-sm font-bold text-[#9ff0c9]">×2 puan</span>}
      <div className="mt-6 grid w-full grid-cols-2 gap-2.5 text-left">
        <Fact label="Senin tahminin" value={mine ? fmt(mine.value) : '—'} />
        <Fact label="Doğru cevap" value={fmt(reveal.answer!)} gold />
        <Fact label="Farkın" value={mine ? diffLabel(mine.value, reveal.answer!, reveal.kind, dec) : '—'} />
        <Fact label="Sıran" value={place ? `${place}. / ${reveal.guesses.length}` : '—'} />
      </div>
    </div>
  );
}

function Fact({ label, value, gold = false }: { label: string; value: string; gold?: boolean }) {
  return (
    <div className={`rounded-2xl px-3.5 py-2.5 ring-1 ${gold ? 'bg-gold-300/12 ring-gold-300/40' : 'bg-white/5 ring-white/8'}`}>
      <div className="text-[11px] font-bold tracking-wider text-ink-400 uppercase">{label}</div>
      <div className={`truncate font-display text-xl font-bold tabular-nums ${gold ? 'text-gold-200' : ''}`}>{value}</div>
    </div>
  );
}
