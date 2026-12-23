import type { RankRow } from '../../shared/protocol';
import { CountUp } from './CountUp';

const ORDER = [1, 0, 2]; // 2. · 1. · 3.
const HEIGHTS = ['h-56', 'h-40', 'h-28'];
const HEIGHTS_COMPACT = ['h-32', 'h-24', 'h-16'];
/** Sütunlar sırayla aşağıdan yükselir: 3. → 2. → 1. */
const DELAY = [1000, 500, 0];
const RISE_MS = 560;
/** 1. sütunun yerine oturduğu an (confetti burada patlar). */
export const PODIUM_FIRST_MS = DELAY[0]! + RISE_MS - 60;
const MEDAL = [
  'from-gold-200 via-gold-300 to-gold-600 text-night-950',
  'from-silver-200 via-silver-400 to-[#6f7899] text-night-950',
  'from-[#f0b089] via-[#c97b4a] to-[#7a4325] text-night-950',
];

export function Podium({ ranking, compact = false }: { ranking: RankRow[]; compact?: boolean }) {
  const top = ranking.slice(0, 3);
  return (
    <div className={`flex items-end justify-center ${compact ? 'gap-2' : 'gap-4'}`}>
      {ORDER.map((pos) => {
        const r = top[pos];
        if (!r) return <div key={pos} className={compact ? 'w-24' : 'w-44'} />;
        // Beraberlik: aynı sıradakiler aynı renk ve yükseklikte (final berabere → iki altın sütun)
        const tier = Math.min(2, Math.max(0, r.rank - 1));
        return (
          <div key={r.id} className={`flex flex-col items-center ${compact ? 'w-24' : 'w-44'}`}>
            {/* isim ve puan, sütun yükseldikten sonra belirir */}
            <div className="anim-fade mb-3 w-full text-center" style={{ animationDelay: `${DELAY[pos]! + RISE_MS}ms`, animationDuration: '500ms' }}>
              <div className={`truncate font-display font-bold ${compact ? 'max-w-24 text-base' : 'max-w-44 text-2xl'}`}>{r.nickname}</div>
              <CountUp value={r.score} from={0} duration={1400} className={`font-semibold text-ink-300 ${compact ? 'text-xs' : 'text-base'}`} />
            </div>
            <div className="w-full overflow-hidden rounded-t-2xl">
              <div
                className={`anim-slide-up flex w-full flex-col items-center justify-start bg-gradient-to-b pt-4 ${MEDAL[tier]} ${compact ? HEIGHTS_COMPACT[tier] : HEIGHTS[tier]}`}
                style={{ animationDelay: `${DELAY[pos]}ms`, animationDuration: `${RISE_MS}ms` }}
              >
                <span className={`font-display font-black ${compact ? 'text-3xl' : 'text-6xl'}`}>{r.rank}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
