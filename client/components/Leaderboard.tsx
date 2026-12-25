import { useLayoutEffect, useState } from 'react';
import type { RankRow } from '../../shared/protocol';
import { formatScore } from '../lib/format';
import { CountUp } from './CountUp';
import { GlyphText } from './Glyph';

/**
 * Sıralama listesi. Satırlar absolute + translateY ile konumlanır;
 * ilk karede önceki sıradan başlayıp yeni sıraya kayar (FLIP, yalnızca transform).
 */
export function Leaderboard({ rows, highlight, size = 'lg' }: { rows: RankRow[]; highlight?: string; size?: 'lg' | 'sm' }) {
  const rowH = size === 'lg' ? 84 : 60;
  const gap = size === 'lg' ? 12 : 8;
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    setSettled(false);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setSettled(true)));
    return () => cancelAnimationFrame(id);
  }, [rows]);

  const sorted = [...rows].sort((a, b) => a.rank - b.rank || b.score - a.score);
  const index = new Map(sorted.map((r, i) => [r.id, i]));
  const prevOrder = [...rows].sort((a, b) => (a.prevRank ?? 99) - (b.prevRank ?? 99) || (b.score - b.gained) - (a.score - a.gained));
  const prevIndex = new Map(prevOrder.map((r, i) => [r.id, i]));
  const stable = [...rows].sort((a, b) => a.id.localeCompare(b.id));

  return (
    <ol className="relative w-full" style={{ height: rows.length * (rowH + gap) - gap }}>
      {stable.map((r) => {
        const target = index.get(r.id)!;
        const from = Math.min(prevIndex.get(r.id) ?? target, rows.length);
        const i = settled ? target : from;
        const up = r.prevRank !== null && r.rank < r.prevRank;
        const me = r.id === highlight;
        return (
          <li
            key={r.id}
            data-me={me || undefined}
            className={`absolute inset-x-0 flex items-center gap-3 rounded-2xl px-4 ${me ? 'bg-gold-300/20 ring-2 ring-gold-300' : 'glass'} ${r.connected === false ? 'opacity-50' : ''}`}
            style={{
              height: rowH,
              transform: `translate3d(0, ${i * (rowH + gap)}px, 0)`,
              transition: settled ? 'transform 900ms var(--ease-out-expo)' : 'none',
            }}
          >
            <span className={`w-9 shrink-0 text-center font-display font-bold tabular-nums ${size === 'lg' ? 'text-3xl' : 'text-xl'} ${target === 0 ? 'gold-text' : 'text-ink-300'}`}>
              {r.rank}
            </span>
            <span className={`min-w-0 flex-1 truncate font-display font-semibold ${size === 'lg' ? 'text-2xl' : 'text-lg'}`}>{r.nickname}</span>
            {r.streak >= 3 && (
              <span className="hidden shrink-0 rounded-full bg-[#f0506e]/15 px-2.5 py-1 text-xs font-bold text-[#ff8a9c] sm:inline">
                <GlyphText name="fire">{r.streak}</GlyphText>
              </span>
            )}
            {/* puan ve kazanç alt alta: isim için yer kalır */}
            <span className="flex shrink-0 flex-col items-end leading-tight">
              <CountUp value={r.score} from={r.score - r.gained} className={`text-right font-display font-bold ${size === 'lg' ? 'text-2xl' : 'text-lg'}`} />
              {r.gained > 0 && <span className={`font-bold tabular-nums text-[#3ddc97] ${size === 'lg' ? 'text-base' : 'text-xs'} ${up ? 'anim-pop' : 'anim-fade'}`}>{formatScore(r.gained, { sign: true })}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
