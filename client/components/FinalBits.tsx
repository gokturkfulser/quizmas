import { studio } from '../lib/theme';
// Final turu görselleri: finalist skorları, kategori tahtası, harf kutuları, "SÖYLE" bandı,
// harf harf açılan cevap, beraberlik ekranı. Animasyonlar yalnızca transform/opacity.
import { useEffect, useRef, useState } from 'react';
import type { FinalView, HintCell } from '../../shared/protocol';
import { formatScore } from '../lib/format';
import { Avatar } from './Avatar';
import { CategoryIcon } from './CategoryIcon';
import { Confetti } from './Confetti';
import { CountUp } from './CountUp';
import { Glyph } from './Glyph';

const nameOf = (f: FinalView, id: string | null | undefined) => f.finalists.find((x) => x.id === id)?.nickname ?? '';
export const finalName = nameOf;

/** İki finalist ve canlı skorları. `active`: sırası gelen (seçen/cevaplayan). */
export function FinalScores({ final, active, label, compact = false, me }: { final: FinalView; active?: string; label?: string; compact?: boolean; me?: string }) {
  const lead = final.finalists[0]!.score === final.finalists[1]!.score ? null : final.finalists[0]!.score > final.finalists[1]!.score ? final.finalists[0]!.id : final.finalists[1]!.id;
  return (
    <div className={`grid grid-cols-2 ${compact ? 'gap-2' : 'gap-5'}`} data-final-scores>
      {final.finalists.map((f) => {
        const on = f.id === active;
        return (
          <div
            key={f.id}
            className={`relative flex items-center overflow-hidden rounded-3xl ring-1 ${compact ? 'gap-1.5 px-3 py-2' : 'gap-4 px-6 py-4'} ${on ? 'bg-gold-300/14 ring-gold-300/70' : 'glass ring-white/10'} ${f.connected ? '' : 'opacity-60'}`}
            style={{ transition: 'background-color 300ms, box-shadow 300ms' }}
          >
            {on && <span aria-hidden className="anim-pulse absolute inset-0 rounded-3xl bg-gold-300/8" />}
            {/* telefonda (iki kart yan yana, ~180 px) avatar yerine isme yer açılır */}
            {!compact && <Avatar name={f.nickname} className="relative size-14 shrink-0 text-2xl" />}
            <div className="relative min-w-0 flex-1">
              <div className={`flex items-center gap-1 truncate font-display font-bold ${compact ? 'text-[14px]' : 'text-3xl'}`}>
                {lead === f.id && <Glyph name="crown" className="text-[0.8em] text-gold-300" />}
                <span className="truncate">{f.id === me ? 'Sen' : f.nickname}</span>
              </div>
              {on && label && <div className={`truncate font-bold tracking-wider whitespace-nowrap text-gold-300 uppercase ${compact ? 'text-[9.5px]' : 'text-sm'}`}>{label}</div>}
              {!f.connected && <div className={`font-semibold text-ink-400 ${compact ? 'text-[10px]' : 'text-sm'}`}>çevrimdışı</div>}
            </div>
            <CountUp value={f.score} className={`relative shrink-0 font-display font-black ${compact ? 'text-[15px]' : 'text-4xl'} ${on ? 'gold-text' : ''}`} />
          </div>
        );
      })}
    </div>
  );
}

/** Kategori tahtası: 10 kategori (20 kategoriden rastgele); seçilen kategori tahtadan düşer. onPick verilirse seçilebilir. */
export function FinalBoard({ final, onPick, compact = false }: { final: FinalView; onPick?: (id: string) => void; compact?: boolean }) {
  const prevTaken = useRef<Set<string> | null>(null);
  const [falling, setFalling] = useState<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(final.board.filter((c) => c.taken).map((c) => c.id));
    const prev = prevTaken.current;
    prevTaken.current = now;
    if (!prev) return;
    const fresh = [...now].filter((id) => !prev.has(id));
    if (!fresh.length) return;
    setFalling(new Set(fresh));
    const t = setTimeout(() => setFalling(new Set()), 950);
    return () => clearTimeout(t);
  }, [final.board]);
  return (
    <div className={`grid ${compact ? 'grid-cols-2 gap-2' : 'grid-cols-5 gap-4'}`} data-final-board>
      {final.board.map((c, i) => {
        const can = !!onPick && !c.taken && c.available;
        if (c.taken && !falling.has(c.id))
          return (
            <div key={c.id} className={`grid place-items-center rounded-2xl border border-dashed border-white/12 text-ink-500 ${compact ? 'min-h-12 text-xs' : 'h-28 text-sm'}`}>
              <span className="truncate px-2">{nameOf(final, c.by)} seçti</span>
            </div>
          );
        return (
          <button
            key={c.id}
            type="button"
            disabled={!can}
            onClick={() => can && onPick!(c.id)}
            className={`relative flex items-center overflow-hidden rounded-2xl text-left ring-1 ${compact ? 'min-h-12 gap-2 px-3 py-1.5' : 'h-28 flex-col justify-center gap-2 px-4 text-center'} ${
              falling.has(c.id) ? 'anim-tile-fall bg-gold-300/30 ring-gold-300' : can ? 'bg-gradient-to-b from-plum-500/40 to-night-800/80 ring-gold-300/45 hover:ring-gold-300 active:scale-[0.97]' : 'bg-gradient-to-b from-plum-500/25 to-night-800/70 ring-white/12'
            } ${c.available ? '' : 'opacity-40'}`}
            style={{ animationDelay: falling.has(c.id) ? '0ms' : undefined, transition: 'transform 120ms var(--ease-out-expo)' }}
          >
            {!falling.has(c.id) && <span aria-hidden className="anim-pop absolute inset-0" style={{ animationDelay: `${i * 40}ms` }} />}
            <CategoryIcon name="crown" className={`shrink-0 text-gold-300 ${compact ? 'size-4' : 'size-6'}`} />
            <span className={`relative font-display leading-tight font-bold ${compact ? 'text-[13.5px] break-words hyphens-auto' : 'text-xl text-balance'}`}>{c.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Harf kutuları (adam asmaca gibi): boşluklar baştan görünür, açılan harfler döner. */
export function HintBoxes({ cells, compact = false, tone = 'idle' }: { cells: HintCell[]; compact?: boolean; tone?: 'idle' | 'answer' }) {
  // Kelimelere böl: satır sonunda kelime ortadan bölünmesin
  const words: { cells: HintCell[]; start: number }[] = [];
  let cur: HintCell[] = [];
  let start = 0;
  cells.forEach((c, i) => {
    if (!c.box && c.ch === ' ') {
      if (cur.length) words.push({ cells: cur, start });
      cur = [];
      start = i + 1;
    } else cur.push(c);
  });
  if (cur.length) words.push({ cells: cur, start });
  const box = compact ? 'h-9 w-7 text-lg rounded-lg' : 'h-20 w-15 text-5xl rounded-2xl';
  return (
    <div className={`flex flex-wrap justify-center ${compact ? 'gap-x-3 gap-y-2' : 'gap-x-8 gap-y-4'}`} data-hint aria-label={`${cells.filter((c) => c.box).length} harf`}>
      {words.map((w) => (
        <div key={w.start} className={`flex ${compact ? 'gap-1' : 'gap-2'}`}>
          {w.cells.map((c, k) =>
            c.box ? (
              <span
                key={`${w.start + k}${c.ch ?? ''}`}
                className={`grid place-items-center font-display font-black uppercase ring-1 ${box} ${
                  c.ch ? (tone === 'answer' ? 'anim-flip bg-[#22b07d] text-white ring-[#3ddc97]' : 'anim-flip bg-gold-300 text-night-950 ring-gold-200') : 'bg-white/6 ring-white/18'
                }`}
                style={c.ch && tone === 'answer' ? { animationDelay: `${(w.start + k) * 45}ms` } : undefined}
              >
                {c.ch ? c.ch.toLocaleUpperCase('tr') : ''}
              </span>
            ) : (
              <span key={w.start + k} className={`grid place-items-center font-display font-black text-ink-300 ${compact ? 'h-9 text-lg' : 'h-20 text-5xl'}`}>
                {c.ch}
              </span>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/** "🎤 İSİM, cevabını SÖYLE!" bandı ve kısa mikrofon animasyonu. */
export function SayBanner({ name, compact = false }: { name: string; compact?: boolean }) {
  return (
    <div className="relative flex flex-col items-center text-center" data-say>
      <div className={`relative grid place-items-center ${compact ? 'size-16' : 'size-28'}`}>
        <span aria-hidden className="anim-wave absolute inset-0 rounded-full bg-gold-300/30" />
        <span aria-hidden className="anim-wave absolute inset-0 rounded-full bg-gold-300/25" style={{ animationDelay: '0.8s' }} />
        <Glyph name="mic" className={`anim-mic relative text-gold-300 ${compact ? 'text-4xl' : 'text-7xl'}`} />
      </div>
      <h2 className={`anim-say-in mt-3 font-display leading-[0.95] font-black tracking-tight uppercase ${compact ? 'text-3xl' : 'text-[clamp(3.5rem,6.5vw,6.5rem)]'}`}>
        <span className="gold-text">{name.toLocaleUpperCase('tr')}</span>
        <span className="text-silver-200">, cevabını </span>
        <span className={studio ? 'text-[#f58b53]' : 'text-[#ff8ccf]'}>SÖYLE!</span>
      </h2>
    </div>
  );
}

/** Yazılan cevap harf harf açılır; ardından doğruysa yeşil, yanlışsa kırmızı + sallanma. */
export function TypedReveal({ typed, verdict, overridden, compact = false }: { typed: string | undefined; verdict: boolean; overridden?: boolean; compact?: boolean }) {
  const chars = [...(typed ?? '')];
  const per = Math.min(110, 1800 / Math.max(1, chars.length));
  const at = typed ? chars.length * per + 350 : 150;
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    const t = setTimeout(() => setDone(true), at);
    return () => clearTimeout(t);
  }, [typed, verdict, overridden, at]);
  const tone = !done ? 'bg-white/6 ring-white/15 text-silver-200' : verdict ? 'bg-[#22b07d]/25 ring-[#3ddc97] text-[#c9ffe6]' : 'bg-[#f0506e]/20 ring-[#f0506e] text-[#ffc2cd]';
  return (
    <div className="flex flex-col items-center" data-typed>
      <div key={`${done}-${verdict}`} className={`rounded-3xl px-6 ring-2 ${compact ? 'py-3' : 'py-5'} ${tone} ${done && !verdict ? 'anim-shake' : done ? 'anim-pop' : ''}`} style={{ transition: 'background-color 250ms' }}>
        {typed ? (
          <span className={`font-display font-black tracking-tight ${compact ? 'text-2xl' : 'text-[clamp(3rem,5vw,5rem)]'}`}>
            {chars.map((c, i) => (
              <span key={i} className={done ? '' : 'anim-letter-in inline-block whitespace-pre'} style={done ? undefined : { animationDelay: `${i * per}ms` }}>
                {c}
              </span>
            ))}
          </span>
        ) : (
          <span className={`font-display font-bold ${compact ? 'text-lg' : 'text-3xl'}`}>Sözlü cevap</span>
        )}
      </div>
      {done && (
        <p className={`anim-pop mt-3 font-display font-black tracking-wide uppercase ${compact ? 'text-xl' : 'text-4xl'} ${verdict ? 'text-[#3ddc97]' : 'text-[#ff8a9c]'}`}>
          {verdict ? '✓ Doğru' : '✕ Yanlış'}
          {overridden && <span className="ml-3 align-middle text-[0.45em] font-bold tracking-wider text-ink-400">host kararı</span>}
        </p>
      )}
    </div>
  );
}

/** Önceki denemeler: kim, ne yazdı. */
export function Tries({ final, compact = false }: { final: FinalView; compact?: boolean }) {
  if (!final.tries.length) return null;
  return (
    <ol className={`flex flex-wrap justify-center ${compact ? 'gap-1.5' : 'gap-2.5'}`}>
      {final.tries.map((t, i) => (
        <li key={i} className={`rounded-full px-3 py-1 font-semibold ${compact ? 'text-xs' : 'text-base'} ${t.correct ? 'bg-[#22b07d]/20 text-[#9ff0c9]' : 'bg-[#f0506e]/14 text-[#ff9aa9]'}`}>
          {i + 1}. {nameOf(final, t.by)}: <span className={t.correct ? '' : 'line-through decoration-2'}>{t.typed ?? 'sözlü'}</span>
        </li>
      ))}
    </ol>
  );
}

/** Deneme değerleri: 1000 / 900 / 800 / 700 (mevcut parlak). */
export function AttemptLadder({ final, compact = false }: { final: FinalView; compact?: boolean }) {
  return (
    <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`} aria-label={`${final.attempt + 1}. deneme, ${final.points} puan`}>
      {[0, 1, 2, 3].map((a) => (
        <span
          key={a}
          className={`rounded-full font-display font-bold tabular-nums ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-3.5 py-1 text-base'} ${
            a === final.attempt ? 'bg-gradient-to-b from-gold-200 to-gold-400 text-night-950' : a < final.attempt ? 'bg-white/5 text-ink-500 line-through' : 'bg-white/8 text-ink-300'
          }`}
        >
          {a + 1}. deneme
        </span>
      ))}
    </div>
  );
}

/** "BERABERE!" ekranı: iki finaliste de taç iner. */
export function TieScreen({ final, compact = false }: { final: FinalView; compact?: boolean }) {
  const [fire, setFire] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setFire(Date.now()), 1300);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden text-center" data-tie>
      <Confetti fire={fire} />
      <div
        aria-hidden
        className={`anim-golden-rays pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-70 ${compact ? 'size-[40rem]' : 'size-[80rem]'}`}
        style={{
          background: 'repeating-conic-gradient(from 0deg, rgb(255 140 207 / .14) 0deg 7deg, rgb(242 210 122 / .12) 7deg 14deg, transparent 14deg 24deg)',
          maskImage: 'radial-gradient(circle, black 0%, black 25%, transparent 60%)',
          WebkitMaskImage: 'radial-gradient(circle, black 0%, black 25%, transparent 60%)',
        }}
      />
      <p className={`eyebrow anim-fade relative ${compact ? '' : 'text-base'}`}>Final bitti · 4 tur sonra</p>
      <h1 className={`anim-golden-in relative font-display leading-none font-black tracking-tight ${compact ? 'mt-3 text-6xl' : 'mt-5 text-[11rem]'}`}>
        <span className="anim-wobble inline-block bg-gradient-to-b from-[#ffd1ec] via-gold-300 to-[#ff8ccf] bg-clip-text text-transparent">BERABERE!</span>
      </h1>
      <div className={`relative flex items-end ${compact ? 'mt-10 gap-4' : 'mt-16 gap-14'}`}>
        {final.finalists.map((f, i) => (
          <div key={f.id} className="flex flex-col items-center">
            <span className={`anim-crown-drop emoji-font ${compact ? 'text-4xl' : 'text-8xl'}`} style={{ animationDelay: `${700 + i * 250}ms` }}>
              <Glyph name="crown" />
            </span>
            <Avatar name={f.nickname} className={`anim-pop ${compact ? 'mt-1 size-16 text-2xl' : 'mt-2 size-32 text-5xl'}`} />
            <span className={`mt-3 font-display font-bold ${compact ? 'max-w-28 truncate text-lg' : 'text-4xl'}`}>{f.nickname}</span>
            <span className={`font-display font-black text-gold-300 tabular-nums ${compact ? 'text-base' : 'text-3xl'}`}>{formatScore(f.score)}</span>
          </div>
        ))}
      </div>
      <p className={`anim-rise relative text-ink-300 ${compact ? 'mt-8 max-w-xs text-sm' : 'mt-12 text-2xl'}`} style={{ animationDelay: '1600ms' }}>
        İki şampiyon, tek taç yetmedi. Bu yılın kupası ikinize!
      </p>
    </div>
  );
}
