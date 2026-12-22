import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { PlayerView } from '../../shared/protocol';
import { Avatar } from '../components/Avatar';
import { CountUp } from '../components/CountUp';
import { formatScore } from '../lib/format';
import { breakdown } from '../lib/breakdown';
import { Ring } from '../components/Ring';
import { Leaderboard } from '../components/Leaderboard';
import { Logo, Snowflake } from '../components/Logo';
import { PODIUM_FIRST_MS, Podium } from '../components/Podium';
import { ANSWERS, Shape } from '../components/Shapes';
import { ConnectionBanner, FullMessage, Spinner } from '../components/Status';
import { TimerBar } from '../components/TimerBar';
import { Confetti } from '../components/Confetti';
import { DifficultyBadge, EmojiLine, Flag, GoldenIntro, visualIndex } from '../components/QuestionBits';
import { LAST_NICK_KEY, store } from '../lib/storage';
import { useSecondsLeft } from '../lib/time';
import { useWakeLock } from '../lib/wakeLock';
import { usePlayer, type PlayerState } from './usePlayer';

export default function Play() {
  const { s, join, answer, leave, reset } = usePlayer();
  // Final ekranında oyun bitmiştir; kopma bandı gösterilmez, arka planda sessizce yeniden bağlanır
  const showBanner = s.status === 'in' && !s.connected && s.view?.phase !== 'podium';
  useWakeLock(s.status === 'in');

  let body;
  if (s.status === 'boot') body = <Spinner label="Bağlanıyor…" />;
  else if (s.status === 'form') body = <JoinForm onJoin={join} error={s.error} connected={s.connected} />;
  else if (s.status === 'kicked')
    body = (
      <FullMessage icon="👋" title="Odadan çıkarıldın" action={<button className="btn-ghost h-14 w-full rounded-2xl" onClick={reset}>Başka odaya katıl</button>}>
        Host seni bu odadan çıkardı.
      </FullMessage>
    );
  else if (s.status === 'closed')
    body = (
      <FullMessage icon="🌙" title="Oda kapandı" action={<button className="btn-gold h-14 w-full rounded-2xl text-lg" onClick={reset}>Yeni odaya katıl</button>}>
        Bu oda uzun süre hareketsiz kaldığı için kapatıldı.
      </FullMessage>
    );
  else if (s.view)
    body = (
      <div key={phaseKey(s)} className="anim-phase flex flex-1 flex-col">
        <InGame s={s} view={s.view} onAnswer={answer} onLeave={leave} />
      </div>
    );

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
      <ConnectionBanner show={showBanner} />
      {body}
    </main>
  );
}

/** Faz anahtarı: değiştiğinde ekran geçiş animasyonu oynar (cevap verince aynı soruda yeniden oynamaz). */
function phaseKey(s: PlayerState): string {
  const v = s.view!;
  // Okuma kilidi ve soru aynı ekran: kilit açılınca ekran yeniden animasyonla gelmesin
  const phase = v.phase === 'reading' ? 'question' : v.phase;
  const idx = 'index' in v ? v.index : v.phase === 'question' || v.phase === 'reading' ? v.question.index : '';
  return `${phase}:${idx}:${v.phase === 'question' && s.myChoice !== null ? 'a' : ''}`;
}

// ------------------------------------------------------------------ katılım

function JoinForm({ onJoin, error, connected }: { onJoin: (code: string, nick: string) => Promise<boolean>; error: string | null; connected: boolean }) {
  const initialCode = useMemo(() => new URLSearchParams(location.search).get('code')?.replace(/\D/g, '').slice(0, 4) ?? '', []);
  const [code, setCode] = useState(initialCode);
  const [nick, setNick] = useState(() => store.get<string>(LAST_NICK_KEY) ?? '');
  const [busy, setBusy] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const nickRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialCode.length === 4) nickRef.current?.focus();
  }, [initialCode]);
  useEffect(() => {
    if (error) setShakeKey((k) => k + 1);
  }, [error]);

  const ready = code.length === 4 && nick.trim().length > 0 && !busy;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    const ok = await onJoin(code, nick);
    if (ok && initialCode) history.replaceState(null, '', '/');
    setBusy(false);
  };

  return (
    <div className="flex flex-1 flex-col justify-center py-8">
      <div className="anim-rise mb-10 flex flex-col items-center text-center">
        <Logo size="lg" />
        <p className="mt-4 max-w-xs text-ink-300">Yılbaşı gecesinin bilgi yarışması. Kodu gir, ismini seç, hazırsın.</p>
      </div>
      <form onSubmit={submit} className="glass anim-rise flex flex-col gap-4 rounded-[1.75rem] p-5" style={{ animationDelay: '80ms' }}>
        <label className="flex flex-col gap-2">
          <span className="eyebrow">Oda kodu</span>
          <input
            className="field text-center text-4xl font-bold tracking-[0.5em] tabular-nums"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={4}
            placeholder="••••"
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 4);
              setCode(v);
              if (v.length === 4) nickRef.current?.focus();
            }}
            aria-label="Dört haneli oda kodu"
          />
        </label>
        <label className="flex flex-col gap-2">
          <span className="eyebrow">Takma ad</span>
          <input
            ref={nickRef}
            className="field text-xl font-semibold"
            maxLength={16}
            autoComplete="nickname"
            autoCapitalize="words"
            enterKeyHint="go"
            placeholder="Örn. Noel Baba"
            value={nick}
            onChange={(e) => setNick(e.target.value)}
          />
        </label>
        {error && (
          <p key={shakeKey} className="anim-shake rounded-xl bg-[#f0506e]/12 px-4 py-3 text-sm font-semibold text-[#ff9aa9]" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={!ready} className="btn-gold mt-1 h-16 rounded-2xl text-xl">
          {busy ? 'Katılıyor…' : connected ? 'Katıl' : 'Bağlanıyor…'}
        </button>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ oyun içi

function InGame({ s, view, onAnswer, onLeave }: { s: PlayerState; view: PlayerView; onAnswer: (i: number) => void; onLeave: () => void }) {
  switch (view.phase) {
    case 'lobby':
      return <Lobby s={s} view={view} onLeave={onLeave} />;
    case 'golden':
      return (
        <div className="flex flex-1 flex-col">
          <Header view={view} />
          <GoldenIntro compact index={view.index} total={view.total} />
        </div>
      );
    case 'countdown':
      return <Countdown view={view} deadline={s.deadline} />;
    case 'reading':
      return <QuestionScreen s={s} onAnswer={onAnswer} />;
    case 'question':
      return s.myChoice !== null ? <Answered s={s} /> : <QuestionScreen s={s} onAnswer={onAnswer} />;
    case 'reveal':
      return <Reveal s={s} view={view} />;
    case 'leaderboard':
      return <Standing view={view} />;
    case 'podium':
      return <Final view={view} />;
  }
}

function Header({ view, right }: { view: PlayerView; right?: React.ReactNode }) {
  // Puan pill'i oyun gerçekten başladıktan sonra görünür (lobide ve ilk geri sayımda gereksiz)
  const started = !(view.phase === 'lobby' || (view.phase === 'countdown' && view.index === 0));
  return (
    <header className="flex h-12 items-center justify-between">
      <Logo size="sm" />
      <div className="flex items-center gap-2.5 text-sm font-semibold text-ink-300">
        {right}
        {started && <span className="anim-fade rounded-full bg-white/6 px-3 py-1.5 tabular-nums">{formatScore(view.me.score)} puan</span>}
      </div>
    </header>
  );
}

function Clock({ deadline, durationMs }: { deadline: number | null; durationMs: number }) {
  const left = useSecondsLeft(deadline);
  return (
    <span className="flex items-center gap-2" aria-label={`${left} saniye kaldı`}>
      <Ring deadline={deadline} durationMs={durationMs} size={26} stroke={3} />
      <span className={`w-6 font-display text-lg font-bold tabular-nums ${left <= 5 ? 'text-[#ff8a9c]' : 'text-silver-200'}`}>{left}</span>
    </span>
  );
}

function Lobby({ s, view, onLeave }: { s: PlayerState; view: Extract<PlayerView, { phase: 'lobby' }>; onLeave: () => void }) {
  const roster = s.roster.length ? s.roster : view.roster;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <section className="anim-rise flex flex-1 flex-col items-center justify-center py-8 text-center">
        <div className="relative mb-6">
          <div className="anim-pulse absolute -inset-4 rounded-full bg-gold-300/15 blur-xl" />
          <Avatar name={view.me.nickname} className="relative size-24 text-4xl" />
        </div>
        <p className="eyebrow">Oda {view.code}</p>
        <h1 className="mt-2 font-display text-4xl font-bold tracking-tight">Hazırsın, {view.me.nickname}!</h1>
        <p className="mt-3 max-w-xs text-ink-300">Host oyunu başlatınca sorular burada belirecek. Gözün ekranda olsun.</p>
      </section>
      <section className="glass rounded-3xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="eyebrow">Odadakiler</span>
          <span className="text-sm font-bold text-gold-300 tabular-nums">{roster.length}</span>
        </div>
        <ul className="flex flex-wrap gap-2">
          {roster.map((p) => (
            <li key={p.id} className={`anim-pop flex items-center gap-2 rounded-full bg-white/6 py-1 pr-3 pl-1 text-sm font-semibold ${p.connected ? '' : 'opacity-40'}`}>
              <Avatar name={p.nickname} className="size-7 text-xs" />
              {p.nickname}
            </li>
          ))}
        </ul>
      </section>
      <button onClick={onLeave} className="mt-4 self-center py-2 text-sm font-semibold text-ink-400 underline-offset-4 hover:underline">
        Odadan çık
      </button>
    </div>
  );
}

function Countdown({ view, deadline }: { view: Extract<PlayerView, { phase: 'countdown' }>; deadline: number | null }) {
  const left = Math.max(1, useSecondsLeft(deadline));
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <p className="eyebrow">
          Soru {view.index + 1} / {view.total}
        </p>
        <p className="mt-2 font-display text-2xl font-semibold text-gold-300">{view.categoryName}</p>
        {view.golden && <p className="anim-pop mt-3 rounded-full bg-gradient-to-b from-gold-200 to-gold-400 px-3 py-1 text-xs font-black tracking-wide text-night-950">ALTIN SORU · ×3 PUAN</p>}
        <div className="relative mt-10 grid size-48 place-items-center">
          <div className="absolute inset-0 rounded-full border border-gold-300/30" />
          <div className="anim-pulse absolute inset-6 rounded-full bg-gold-300/10" />
          <span key={left} className="anim-count font-display text-[7rem] leading-none font-black gold-text">
            {left}
          </span>
        </div>
        <p className="mt-10 text-ink-300">Hazır ol…</p>
      </div>
    </div>
  );
}

function QuestionScreen({ s, onAnswer }: { s: PlayerState; onAnswer: (i: number) => void }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' | 'reading' }>;
  const q = view.question;
  // Okuma kilidi: soru görünür, butonlar soluk ve basılamaz; süre çubuğu dolu bekler
  const locked = view.phase === 'reading';
  const tf = q.type === 'tf';
  const visual = q.type === 'flag' || q.type === 'emoji';
  return (
    <div className="flex flex-1 flex-col">
      <Header
        view={view}
        right={
          locked ? (
            <span className="flex items-center gap-2 rounded-full bg-white/6 px-3 py-1 text-xs font-bold tracking-[0.18em] text-silver-200 uppercase">
              <span className="anim-pulse size-1.5 rounded-full bg-silver-200" />
              Oku
            </span>
          ) : (
            <Clock deadline={s.deadline} durationMs={q.durationMs} />
          )
        }
      />
      <div className="anim-fade mt-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold tracking-[0.18em] text-ink-400 uppercase">
          <span className="shrink-0">
            {q.index + 1} / {q.total}
          </span>
          <span className="min-w-0 truncate text-gold-300">{q.categoryName}</span>
          <DifficultyBadge difficulty={q.difficulty} golden={q.golden} size="sm" />
        </div>
        <TimerBar deadline={locked ? null : s.deadline} durationMs={q.durationMs} paused={locked} full={locked} />
      </div>
      {/* Soru (ve varsa bayrak/emoji), süre çubuğu ile şıklar arasındaki alanın tam ortasında */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 py-3">
        {q.type === 'flag' && q.flag && <Flag key={`f${q.index}`} code={q.flag} className="anim-pop h-[min(17dvh,8.5rem)]" />}
        {q.type === 'emoji' && q.emoji && <EmojiLine key={`e${q.index}`} text={q.emoji} className="anim-pop text-[min(13vw,3.6rem)]" />}
        <h1
          key={q.index}
          className={`anim-rise w-full font-display leading-[1.16] font-semibold tracking-tight text-balance ${visual ? 'line-clamp-3 text-[clamp(1.2rem,5.4vw,1.5rem)]' : 'line-clamp-6 text-[clamp(1.55rem,7vw,2rem)]'}`}
        >
          {q.text}
        </h1>
      </div>
      <div className={`grid shrink-0 gap-3 ${tf ? 'h-[min(44dvh,22rem)] grid-cols-1 grid-rows-2' : `grid-cols-2 grid-rows-2 ${visual ? 'h-[min(42dvh,21rem)]' : 'h-[min(50dvh,25rem)]'}`}`}>
        {q.options.map((opt, i) => (
          <AnswerButton key={i} i={visualIndex(q.type, i)} label={opt} big={tf} state={locked ? 'locked' : 'idle'} onPress={locked ? undefined : () => onAnswer(i)} />
        ))}
      </div>
      {s.notice && <p className="mt-3 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
    </div>
  );
}

/** `i` renk/şekil indeksidir (D/Y'de visualIndex ile eşlenir); basılınca onPress gerçek şık indeksini yollar. */
function AnswerButton({ i, label, onPress, state = 'idle', big = false }: { i: number; label: string; onPress?: () => void; state?: 'idle' | 'picked' | 'dim' | 'locked'; big?: boolean }) {
  const a = ANSWERS[i]!;
  const locked = state === 'locked';
  return (
    <button
      type="button"
      disabled={locked}
      aria-disabled={locked}
      onPointerDown={(e) => {
        // pointerdown: dokunur dokunmaz kayıt (click gecikmesi yok)
        if (e.pointerType !== 'mouse' || e.button === 0) onPress?.();
      }}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPress?.()}
      aria-label={locked ? `${a.name}: şıklar birazdan açılacak` : `${a.name}: ${label}`}
      className={`group relative flex h-full min-h-0 overflow-hidden rounded-3xl p-4 ${locked ? 'cursor-not-allowed' : 'active:scale-[0.96]'} ${big ? 'flex-row items-center justify-center gap-4 text-center' : 'flex-col items-start justify-between text-left'}`}
      style={{
        background: `linear-gradient(160deg, color-mix(in oklab, ${a.color} 100%, white 8%), color-mix(in oklab, ${a.color} 82%, black))`,
        color: a.ink,
        boxShadow: locked ? 'none' : `inset 0 1px 0 rgb(255 255 255 / .25), inset 0 -4px 0 rgb(0 0 0 / .18), 0 14px 30px -14px ${a.color}`,
        transition: 'transform 120ms var(--ease-out-expo), opacity 260ms ease',
        opacity: state === 'dim' ? 0.35 : locked ? 0.28 : 1,
      }}
    >
      <Shape i={i} className={`drop-shadow-sm ${big ? 'size-11' : 'size-8'}`} />
      <span className={big ? 'font-display text-[2.1rem] leading-none font-bold' : 'mt-3 line-clamp-3 text-[1.05rem] leading-tight font-bold'}>{label}</span>
    </button>
  );
}

function Answered({ s }: { s: PlayerState }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' }>;
  const vi = visualIndex(view.question.type, s.myChoice!);
  const a = ANSWERS[vi]!;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} right={<Clock deadline={s.deadline} durationMs={view.question.durationMs} />} />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <div className="anim-pop relative grid size-36 place-items-center rounded-[2.25rem]" style={{ background: a.color, color: a.ink, boxShadow: `0 24px 60px -20px ${a.color}` }}>
          <Shape i={vi} className="size-16" />
        </div>
        <h1 className="anim-rise mt-8 font-display text-3xl font-bold tracking-tight" style={{ animationDelay: '80ms' }}>
          Cevabın alındı
        </h1>
        <p className="anim-rise mt-2 line-clamp-2 max-w-xs text-ink-300" style={{ animationDelay: '140ms' }}>
          {view.question.options[s.myChoice!]}
        </p>
        <div className="anim-rise mt-8 flex items-center gap-2 rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300" style={{ animationDelay: '200ms' }}>
          <span className="anim-pulse size-2 rounded-full bg-gold-300" />
          {s.answered.count} / {s.answered.total} kişi cevapladı
        </div>
        {s.notice && <p className="mt-4 text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
      </div>
    </div>
  );
}

function Reveal({ s, view }: { s: PlayerState; view: Extract<PlayerView, { phase: 'reveal' }> }) {
  const last = view.me.last;
  const q = s.question;
  const correctText = q?.options[view.answerIndex];
  const cvi = visualIndex(q?.type ?? 'mcq', view.answerIndex);
  const status = !last || last.choice === null ? 'none' : last.correct ? 'right' : 'wrong';
  const tone = {
    right: { bg: 'from-[#22b07d]/35', title: 'Doğru!', emoji: '✓', ring: 'bg-[#22b07d]' },
    wrong: { bg: 'from-[#f0506e]/30', title: 'Olmadı', emoji: '✕', ring: 'bg-[#f0506e]' },
    none: { bg: 'from-white/10', title: 'Süre doldu', emoji: '⏱', ring: 'bg-ink-500' },
  }[status];
  return (
    <div className="flex flex-1 flex-col">
      <div className={`pointer-events-none fixed inset-0 -z-1 bg-gradient-to-b ${tone.bg} to-transparent anim-fade`} />
      <Header view={view} />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <div className="relative">
          {status === 'right' && <div aria-hidden className="anim-glow absolute -inset-6 rounded-full bg-[#22b07d]/30 blur-2xl" />}
          <div className={`anim-pop relative grid size-28 place-items-center rounded-full text-5xl font-black text-white ${tone.ring}`}>{tone.emoji}</div>
        </div>
        <h1 className="anim-rise mt-6 font-display text-5xl font-bold tracking-tight">{tone.title}</h1>
        {status === 'right' && last ? (
          <div className="anim-rise mt-4 flex flex-col items-center" style={{ animationDelay: '120ms' }}>
            <CountUp value={last.gained} from={0} sign className="font-display text-5xl font-black gold-text" />
            {last.golden && (
              <span className="anim-pop mt-2 text-sm font-bold text-gold-300" style={{ animationDelay: '300ms' }}>
                Altın soru · ×3 puan
              </span>
            )}
            {/* Puan dökümü: tek küçük satır */}
            <span data-breakdown className="anim-pop mt-1.5 text-xs font-semibold text-ink-400 tabular-nums" style={{ animationDelay: '380ms' }}>
              {breakdown(last)}
            </span>
            {last.bonus > 0 && (
              <span className="anim-pop mt-3 rounded-full bg-[#f0506e]/15 px-3 py-1.5 text-sm font-bold text-[#ff9aa9]" style={{ animationDelay: '500ms' }}>
                🔥 {view.me.streak}'li seri · {formatScore(last.bonus, { sign: true })} bonus
              </span>
            )}
          </div>
        ) : (
          correctText && (
            <div className="anim-rise mt-5 flex max-w-xs items-center gap-3 rounded-2xl bg-white/6 px-4 py-3 text-left" style={{ animationDelay: '120ms' }}>
              <span className="grid size-9 shrink-0 place-items-center rounded-xl" style={{ background: ANSWERS[cvi]!.color, color: ANSWERS[cvi]!.ink }}>
                <Shape i={cvi} className="size-5" />
              </span>
              <span>
                <span className="block text-xs font-bold tracking-wider text-ink-400 uppercase">Doğru cevap</span>
                <span className="font-semibold">{correctText}</span>
              </span>
            </div>
          )
        )}
      </div>
      <div className="anim-rise glass grid grid-cols-3 divide-x divide-white/8 rounded-3xl py-4 text-center" style={{ animationDelay: '220ms' }}>
        <Stat label="Sıran" value={`#${view.me.rank}`} />
        <Stat label="Puan" value={<CountUp value={view.me.score} from={view.me.score - (last?.gained ?? 0)} />} />
        <Stat label="Seri" value={view.me.streak ? `🔥 ${view.me.streak}` : '—'} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="px-2">
      <div className="eyebrow">{label}</div>
      <div className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</div>
    </div>
  );
}

function Standing({ view }: { view: Extract<PlayerView, { phase: 'leaderboard' }> }) {
  const inTop = view.top.some((r) => r.id === view.me.id);
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <div className="anim-rise mt-6 text-center">
        <p className="eyebrow">Soru {view.index + 1} / {view.total} sonrası</p>
        <h1 className="mt-2 font-display text-5xl font-bold tracking-tight">
          <span className="gold-text">#{view.me.rank}</span>
          <span className="text-2xl text-ink-400"> / {view.players}</span>
        </h1>
      </div>
      <div className="mt-8">
        <Leaderboard rows={view.top} highlight={view.me.id} size="sm" />
      </div>
      {!inTop ? (
        <>
          <div className="my-1 text-center font-display text-xl leading-none text-ink-500" aria-hidden>
            ⋯
          </div>
          <div className="anim-rise flex h-[60px] items-center gap-4 rounded-2xl bg-gold-300/14 px-5 ring-1 ring-gold-300/50" style={{ animationDelay: '600ms' }}>
            <span className="w-9 text-center font-display text-xl font-bold">{view.me.rank}</span>
            <span className="flex-1 truncate font-display text-lg font-semibold">
              Sen <span className="text-sm font-medium text-ink-400">· {view.me.nickname}</span>
            </span>
            {view.me.last && view.me.last.gained > 0 && <span className="text-xs font-bold text-[#3ddc97] tabular-nums">{formatScore(view.me.last.gained, { sign: true })}</span>}
            <span className="font-display text-lg font-bold tabular-nums">{formatScore(view.me.score)}</span>
          </div>
        </>
      ) : null}
      <div className="anim-rise glass mt-auto grid grid-cols-3 divide-x divide-white/8 rounded-3xl py-4 text-center" style={{ animationDelay: '700ms' }}>
        <Stat label="Bu soru" value={formatScore(view.me.last?.gained ?? 0, { sign: true })} />
        <Stat label="Puan" value={formatScore(view.me.score)} />
        <Stat label="Seri" value={view.me.streak ? `🔥 ${view.me.streak}` : '—'} />
      </div>
    </div>
  );
}

function Final({ view }: { view: Extract<PlayerView, { phase: 'podium' }> }) {
  const place = view.me.rank;
  const [fire, setFire] = useState(0);
  useEffect(() => {
    // 3 → 2 → 1 sütunları yükselir; 1. sütun yerine oturunca confetti
    const t = setTimeout(() => setFire(Date.now()), PODIUM_FIRST_MS);
    return () => clearTimeout(t);
  }, []);
  const title = place === 1 ? 'Şampiyon sensin!' : place <= 3 ? 'Podyumdasın!' : 'Oyun bitti';
  return (
    <div className="flex flex-1 flex-col">
      <Confetti fire={fire} />
      <Header view={view} />
      <div className="anim-rise mt-6 text-center">
        <p className="eyebrow">Final</p>
        <h1 className="mt-2 font-display text-4xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-ink-300">
          {view.players} kişi içinde <span className="font-bold text-gold-300">{place}.</span> oldun · {formatScore(view.me.score)} puan
        </p>
      </div>
      <div className="mt-10">
        <Podium ranking={view.ranking} compact />
      </div>
      <p className="mt-auto flex items-center justify-center gap-2 pt-8 text-sm text-ink-400">
        <Snowflake className="size-4 text-gold-300" />
        Host yeni bir oyun başlatabilir, burada bekle.
      </p>
    </div>
  );
}
