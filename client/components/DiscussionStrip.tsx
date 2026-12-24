import { flagUrl, type RoomView } from '../../shared/protocol';

export function DiscussionStrip({ recap }: { recap: Extract<RoomView, { phase: 'leaderboard' }>['recap'] }) {
  return <aside aria-label="Son soru ve doğru cevap" className="mb-4 flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-3 text-sm ring-1 ring-white/10">
    {(recap.flag || recap.image) && <img alt={recap.flag ? 'Soru bayrağı' : 'Soru görseli'} className="max-h-12 max-w-20 shrink-0 rounded object-contain" src={recap.flag ? flagUrl(recap.flag) : recap.image} />}
    {recap.emoji && <span className="emoji-font shrink-0 text-xl">{recap.emoji}</span>}
    <div className="min-w-0">
      <p className="text-ink-300">{recap.text}</p>
      {recap.lyric && <p className="text-xs text-ink-400">{recap.lyric}</p>}
      <p className="mt-0.5 font-bold text-[#9ff0c9]">✓ {recap.answer}</p>
    </div>
  </aside>;
}
