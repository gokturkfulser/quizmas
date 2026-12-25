import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { phoneQuip } from '../lib/phoneQuips';
import { QUIPS, phoneRevealKind, phoneStandingKind } from '../../shared/quips';
import { Quip } from '../components/Quip';
import { choiceFromKey, keyOf, useArrowNav, useFinePointer, useKeys } from '../lib/keys';
import { POINTS, pts } from '../../shared/points';
import { questionLabel, type PlayerView } from '../../shared/protocol';
import { Avatar } from '../components/Avatar';
import { CountUp } from '../components/CountUp';
import { formatScore } from '../lib/format';
import { breakdown } from '../lib/breakdown';
import { Ring } from '../components/Ring';
import { Leaderboard } from '../components/Leaderboard';
import { DiscussionStrip } from '../components/DiscussionStrip';
import { Logo, Snowflake } from '../components/Logo';
import { PODIUM_FIRST_MS, Podium } from '../components/Podium';
import { ANSWERS, Shape } from '../components/Shapes';
import { ConnectionBanner, FullMessage, Spinner } from '../components/Status';
import { TimerBar } from '../components/TimerBar';
import { Confetti } from '../components/Confetti';
import { DifficultyBadge, EmojiLine, Flag, GoldenIntro, visualIndex } from '../components/QuestionBits';
import { Keypad, LyricQuote, QuestionImage, RoundIntro, formatNumber, roundLabel, withUnit } from '../components/RoundBits';
import { AttemptLadder, FinalBoard, FinalScores, HintBoxes, TieScreen, Tries, TypedReveal, finalName } from '../components/FinalBits';
import { LAST_NICK_KEY, store } from '../lib/storage';
import { PhoneRemoteBar } from '../components/RemoteBits';
import { useSecondsLeft } from '../lib/time';
import { useWakeLock } from '../lib/wakeLock';
import { usePlayer, type PlayerState } from './usePlayer';
import { studio } from '../lib/theme';
import { Glyph, GlyphText } from '../components/Glyph';
import { STUDIO_PODIUM_FIRST_MS, StudioCountdown, StudioPodium } from '../components/studio/Studio';
import { SocialAnswered, SocialQuestionPhone, SocialRevealPhone, WhoseForm, isSocialQ } from '../components/SocialBits';
import { NumberPhoneResult } from '../components/NumberScene';

export default function Play() {
  const { s, join, answer, guess, finalPick, finalAnswer, remoteNext, remoteOverride, whoseAnswer, whoseSwap, remoteSkip, leave, reset } = usePlayer();
  // Final ekranında oyun bitmiştir; kopma bandı gösterilmez, arka planda sessizce yeniden bağlanır
  const showBanner = s.status === 'in' && !s.connected && s.view?.phase !== 'podium';
  useWakeLock(s.status === 'in');
  useKeepSubmitVisible();
  // Kumanda sahibi: sabit kumanda çubuğu görünür, içerik altta çubuk kadar boşluk bırakır
  // Kendi final cevabını yazarken kumanda çubuğu gizlenir: klavyeyle birlikte gönder butonunu örtmesin
  const typing = s.view?.phase === 'final-say' && 'final' in s.view && s.view.final.attempter === s.view.me.id;
  const remoteBar = !!s.view && s.view.remote?.id === s.view.me.id && !typing;

  let body;
  if (s.status === 'boot') body = <Spinner label="Bağlanıyor…" />;
  else if (s.status === 'form') body = <JoinForm onJoin={join} error={s.error} connected={s.connected} />;
  else if (s.status === 'kicked')
    body = (
      <FullMessage icon={<Glyph name="wave" className="text-4xl text-gold-300" />} title="Odadan çıkarıldın" action={<button className="btn-ghost h-14 w-full rounded-2xl" onClick={reset}>Başka odaya katıl</button>}>
        Host seni bu odadan çıkardı.
      </FullMessage>
    );
  else if (s.status === 'closed')
    body = (
      <FullMessage icon={<Glyph name="moon" className="text-4xl text-gold-300" />} title="Oda kapandı" action={<button className="btn-gold h-14 w-full rounded-2xl text-lg" onClick={reset}>Yeni odaya katıl</button>}>
        Bu oda uzun süre hareketsiz kaldığı için kapatıldı.
      </FullMessage>
    );
  else if (s.view)
    body = (
      <div key={phaseKey(s)} className="anim-phase flex flex-1 flex-col">
        <InGame s={s} view={s.view} actions={{ onAnswer: answer, onGuess: guess, onPick: finalPick, onFinalAnswer: finalAnswer, onWhoseSave: whoseAnswer, onWhoseSwap: whoseSwap }} onLeave={leave} />
      </div>
    );

  return (
    <main
      data-remote={remoteBar ? '' : undefined}
      className={`mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-[max(env(safe-area-inset-top),1rem)] ${
        remoteBar ? 'pb-[calc(max(env(safe-area-inset-bottom),1rem)+4.75rem)]' : 'pb-[max(env(safe-area-inset-bottom),1rem)]'
      }`}
    >
      <ConnectionBanner show={showBanner} />
      {body}
      {s.view && remoteBar && (
        <PhoneRemoteBar view={s.view} connected={s.connected} onNext={(stepId) => void remoteNext(stepId)} onOverride={(accept, stepId) => void remoteOverride(accept, stepId)} onSkip={(stepId) => void remoteSkip(stepId)} />
      )}
    </main>
  );
}

/**
 * iOS/Android klavye açılınca görünür alan küçülür: odaktaki alanın formundaki gönder butonu ekranda kalsın
 * (katılım formu, final cevabı). Yalnızca kaydırma; düzen değişmez.
 */
function useKeepSubmitVisible() {
  useEffect(() => {
    const vv = window.visualViewport;
    const keep = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLInputElement)) return;
      const submit = el.form?.querySelector<HTMLElement>('[type=submit]');
      (submit ?? el).scrollIntoView({ block: 'end', behavior: 'instant' as ScrollBehavior });
    };
    vv?.addEventListener('resize', keep);
    document.addEventListener('focusin', keep);
    return () => {
      vv?.removeEventListener('resize', keep);
      document.removeEventListener('focusin', keep);
    };
  }, []);
}

/** Faz anahtarı: değiştiğinde ekran geçiş animasyonu oynar (cevap verince aynı soruda yeniden oynamaz). */
function phaseKey(s: PlayerState): string {
  const v = s.view!;
  // Okuma kilidi ve soru aynı ekran: kilit açılınca ekran yeniden animasyonla gelmesin
  const phase = v.phase === 'final-judge' || v.phase === 'final-reveal' ? 'final-say' : v.phase;
  if ('final' in v) return `${phase}:${v.final.turn}:${v.phase === 'final-say' ? v.final.attempt : ''}`;
  if (v.phase === 'round') return `round:${v.round.no}`;
  const idx = 'index' in v ? v.index : v.phase === 'question' ? v.question.index : '';
  return `${phase}:${idx}:${v.phase === 'question' && (s.myChoice !== null || s.myGuess !== null) ? 'a' : ''}`;
}

// ------------------------------------------------------------------ katılım

/** Ana sayfa yazısı: sırayla değişir (4,5 sn). */
function HomeQuip() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % QUIPS.home.length), 4500);
    return () => clearInterval(t);
  }, []);
  return <Quip key={i} size="phone" className="mt-4" text={QUIPS.home[i]} />;
}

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
        <HomeQuip />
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

interface Actions {
  onAnswer: (i: number) => void;
  onGuess: (v: number) => void;
  onPick: (category: string) => Promise<boolean>;
  onFinalAnswer: (text: string) => Promise<boolean>;
  onWhoseSave: (slot: number, text: string) => Promise<boolean>;
  onWhoseSwap: (slot: number) => Promise<boolean>;
}

function InGame({ s, view, actions, onLeave }: { s: PlayerState; view: PlayerView; actions: Actions; onLeave: () => void }) {
  const { onAnswer } = actions;
  if ('final' in view) return <FinalPhone s={s} view={view} actions={actions} />;
  switch (view.phase) {
    case 'round':
      return (
        <div className="flex flex-1 flex-col">
          <Header view={view} />
          <RoundIntro round={view.round} compact />
        </div>
      );
    case 'lobby':
      return <Lobby s={s} view={view} onLeave={onLeave} actions={actions} />;
    case 'golden':
      return (
        <div className="flex flex-1 flex-col">
          <Header view={view} />
          <GoldenIntro compact index={view.index} total={view.total} />
        </div>
      );
    case 'countdown':
      return <Countdown view={view} />;
    case 'question':
      if (isSocialQ(view.question))
        return (
          <div className="flex flex-1 flex-col">
            <Header view={view} right={view.question.durationMs > 0 && <Clock deadline={s.deadline} durationMs={view.question.durationMs} />} />
            {view.question.durationMs > 0 && <TimerBar className="mt-2" deadline={s.deadline} durationMs={view.question.durationMs} />}
            {s.myChoice !== null ? <SocialAnswered q={view.question} choice={s.myChoice} answered={s.answered} /> : <SocialQuestionPhone view={view} q={view.question} onAnswer={onAnswer} />}
            {s.notice && <p className="mt-3 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
          </div>
        );
      if (view.question.type === 'number') return s.myGuess !== null ? <Guessed s={s} /> : <NumberScreen s={s} onGuess={actions.onGuess} />;
      return s.myChoice !== null ? <Answered s={s} /> : <QuestionScreen s={s} onAnswer={onAnswer} />;
    case 'reveal':
      if (view.social)
        return (
          <div className="flex flex-1 flex-col">
            <Header view={view} />
            <SocialRevealPhone view={view} />
          </div>
        );
      return view.number ? <NumberRevealPhone view={view} /> : <Reveal s={s} view={view} />;
    case 'leaderboard':
      return (
        <>
          <Standing view={view} />
          {view.me.whose && <div className="mt-3"><WhoseForm compact whose={view.me.whose} onSave={actions.onWhoseSave} onSwap={actions.onWhoseSwap} /></div>}
        </>
      );
    case 'podium':
      return <Final view={view} />;
    default:
      return null;
  }
}

function Header({ view, right }: { view: PlayerView; right?: React.ReactNode }) {
  // Puan pill'i oyun gerçekten başladıktan sonra görünür (lobide ve ilk geri sayımda gereksiz)
  const started = !(view.phase === 'lobby' || (view.phase === 'countdown' && view.index === 0) || (view.phase === 'round' && view.round.no === 1));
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

function Lobby({ s, view, onLeave, actions }: { s: PlayerState; view: Extract<PlayerView, { phase: 'lobby' }>; onLeave: () => void; actions: Actions }) {
  const roster = s.roster.length ? s.roster : view.roster;
  const whose = view.me.whose;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      {whose ? (
        // Kim Yazdı? formu varken karşılama kısa: form ilk ekranda görünsün
        <section className="anim-rise flex items-center gap-3 py-3">
          <Avatar name={view.me.nickname} className="size-11 text-lg" />
          <div className="min-w-0">
            <p className="eyebrow">Oda {view.code}</p>
            <h1 className="truncate font-display text-2xl font-bold tracking-tight">Hazırsın, {view.me.nickname}!</h1>
          </div>
        </section>
      ) : (
        <section className="anim-rise flex flex-1 flex-col items-center justify-center py-8 text-center">
          <div className="relative mb-6">
            <div className="anim-pulse absolute -inset-4 rounded-full bg-gold-300/15 blur-xl" />
            <Avatar name={view.me.nickname} className="relative size-24 text-4xl" />
          </div>
          <p className="eyebrow">Oda {view.code}</p>
          <h1 className="mt-2 font-display text-4xl font-bold tracking-tight">Hazırsın, {view.me.nickname}!</h1>
          <p className="mt-3 max-w-xs text-ink-300">Host oyunu başlatınca sorular burada belirecek. Gözün ekranda olsun.</p>
        </section>
      )}
      {whose && (
        <div className="mb-4">
          <WhoseForm whose={whose} onSave={actions.onWhoseSave} onSwap={actions.onWhoseSwap} />
          {s.notice && <p className="mt-2 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
        </div>
      )}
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
              {view.remote?.id === p.id && (
                <span className="text-xs" title="Kumanda sahibi" aria-label="Kumanda sahibi">
                  <Glyph name="gamepad" />
                </span>
              )}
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

/** Geri sayım sonunda soru otomatik açılır. */
function Countdown({ view }: { view: Extract<PlayerView, { phase: 'countdown' }> }) {
  const [deadline] = useState(() => performance.now() + view.remainingMs);
  const left = useSecondsLeft(deadline);
  if (studio)
    return (
      <div className="flex flex-1 flex-col">
        <Header view={view} />
        <StudioCountdown compact left={left} label={`${view.round ? `${roundLabel(view.round)} · ` : ''}Soru ${questionLabel(view)}`} category={view.categoryName} golden={view.golden} />
      </div>
    );
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <p className="eyebrow">
          {view.round ? `${roundLabel(view.round)} · ` : ''}Soru {questionLabel(view)}
        </p>
        <p className="mt-2 font-display text-2xl font-semibold text-gold-300">{view.categoryName}</p>
        {view.golden && <p className="anim-pop mt-3 rounded-full bg-gradient-to-b from-gold-200 to-gold-400 px-3 py-1 text-xs font-black tracking-wide text-night-950">ALTIN SORU · {pts(POINTS.golden)} PUAN</p>}
        <div className="relative mt-10 grid size-44 place-items-center">
          <div className="absolute inset-0 rounded-full border border-gold-300/30" />
          <div className="anim-pulse absolute inset-6 rounded-full bg-gold-300/10" />
          <Snowflake className="anim-spin relative size-20 text-gold-300 [animation-duration:14s]" />
        </div>
        <p className="mt-10 text-ink-300">Hazır ol · {Math.max(1, left)}</p>
      </div>
    </div>
  );
}

function QuestionScreen({ s, onAnswer }: { s: PlayerState; onAnswer: (i: number) => void }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' }>;
  const q = view.question;
  const tf = q.type === 'tf';
  const fine = useFinePointer();
  const grid = useRef<HTMLDivElement>(null);
  // Klavye: şıklarda A/B/C/D ve 1/2/3/4; doğru-yanlışta D ve Y. Dokunmayla aynı işlev (onAnswer).
  const tfIndex = (word: string) => q.options.findIndex((o) => o.toLocaleLowerCase('tr').startsWith(word));
  useKeys((e) => {
    if (tf) {
      const k = keyOf(e);
      const i = k === 'd' ? tfIndex('doğru') : k === 'y' ? tfIndex('yanlış') : -1;
      if (i >= 0) return onAnswer(i), true;
      return;
    }
    const i = choiceFromKey(e, q.options.length);
    if (i !== null) return onAnswer(i), true;
  });
  useArrowNav(grid);
  const visual = q.type === 'flag' || q.type === 'emoji' || q.type === 'image' || q.type === 'lyric';
  return (
    <div className="flex flex-1 flex-col">
      <Header
        view={view}
        right={q.durationMs > 0 && <Clock deadline={s.deadline} durationMs={q.durationMs} />}
      />
      <div className="anim-fade mt-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold tracking-[0.18em] text-ink-400 uppercase">
          <span className="shrink-0">{questionLabel(q)}</span>
          <span className="min-w-0 truncate text-gold-300">{q.categoryName}</span>
          <DifficultyBadge difficulty={q.difficulty} golden={q.golden} size="sm" />
        </div>
        {q.durationMs > 0 && <TimerBar deadline={s.deadline} durationMs={q.durationMs} />}
      </div>
      {/* Soru (ve varsa bayrak/emoji), süre çubuğu ile şıklar arasındaki alanın tam ortasında */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 py-3">
        {q.type === 'flag' && q.flag && <Flag key={`f${q.index}`} code={q.flag} className="anim-pop h-[min(17dvh,8.5rem)]" />}
        {q.type === 'emoji' && q.emoji && <EmojiLine key={`e${q.index}`} text={q.emoji} className="anim-pop text-[min(13vw,3.6rem)]" />}
        {q.type === 'image' && q.image && <QuestionImage key={`i${q.index}`} src={q.image} focus={q.imageFocus} className="q-image anim-pop h-[min(25dvh,13rem)] w-full shrink-0" />}
        {q.type === 'lyric' && q.lyric && (
          <div key={`l${q.index}`} className="q-lyric w-full pt-5 pb-9">
            <LyricQuote text={q.lyric} compact />
          </div>
        )}
        <h1
          key={q.index}
          className={`anim-rise w-full font-display leading-[1.16] font-semibold tracking-tight text-balance ${visual ? 'line-clamp-3 text-[clamp(1.2rem,5.4vw,1.5rem)]' : 'line-clamp-6 text-[clamp(1.55rem,7vw,2rem)]'}`}
        >
          {q.text}
        </h1>
      </div>
      <div ref={grid} className={`answer-grid grid shrink-0 gap-3 ${tf ? 'h-[min(44dvh,22rem)] grid-cols-1 grid-rows-2' : `grid-cols-2 grid-rows-2 ${visual ? 'h-[min(42dvh,21rem)]' : 'h-[min(50dvh,25rem)]'}`}`}>
        {q.options.map((opt, i) => (
          <AnswerButton key={i} i={visualIndex(q.type, i)} label={opt} big={tf} onPress={() => onAnswer(i)} />
        ))}
      </div>
      {fine && <p className="kbd-hint mt-2 text-center text-xs font-semibold text-ink-400" data-kbd-hint>{tf ? 'Klavye: D doğru · Y yanlış' : 'Klavye: A B C D ya da 1 2 3 4'}</p>}
      {s.notice && <p className="mt-3 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
    </div>
  );
}

/** `i` renk/şekil indeksidir (D/Y'de visualIndex ile eşlenir); basılınca onPress gerçek şık indeksini yollar. */
function AnswerButton({ i, label, onPress, state = 'idle', big = false }: { i: number; label: string; onPress?: () => void; state?: 'idle' | 'picked' | 'dim'; big?: boolean }) {
  const a = ANSWERS[i]!;
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        // pointerdown: dokunur dokunmaz kayıt (click gecikmesi yok)
        if (e.pointerType !== 'mouse' || e.button === 0) onPress?.();
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          onPress?.();
        }
      }}
      aria-label={`${a.name}: ${label}`}
      className={`answer-key st-tone-${i} group relative flex h-full min-h-0 overflow-hidden rounded-3xl p-4 active:scale-[0.96] ${big ? 'flex-row items-center justify-center gap-4 text-center' : 'flex-col items-start justify-between text-left'}`}
      style={{
        background: `linear-gradient(160deg, color-mix(in oklab, ${a.color} 100%, white 8%), color-mix(in oklab, ${a.color} 82%, black))`,
        color: a.ink,
        boxShadow: `inset 0 1px 0 rgb(255 255 255 / .25), inset 0 -4px 0 rgb(0 0 0 / .18), 0 14px 30px -14px ${a.color}`,
        transition: 'transform 120ms var(--ease-out-expo), opacity 260ms ease',
        opacity: state === 'dim' ? 0.35 : 1,
      }}
    >
      {!big && <span className="key-letter" aria-hidden>{a.letter}</span>}
      <Shape i={i} className={`drop-shadow-sm ${big ? 'size-11' : 'size-8'}`} />
      <span className={`key-label ${big ? 'font-display text-[2.1rem] leading-none font-bold' : 'mt-3 line-clamp-3 text-[1.05rem] leading-tight font-bold'}`}>{label}</span>
    </button>
  );
}

function Answered({ s }: { s: PlayerState }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' }>;
  const vi = visualIndex(view.question.type, s.myChoice!);
  const a = ANSWERS[vi]!;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} right={view.question.durationMs > 0 && <Clock deadline={s.deadline} durationMs={view.question.durationMs} />} />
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

/** TV'de doğru şık 0,5 sn karartmadan sonra parlar; telefonda sonuç ondan önce görünmez. */
const PHONE_REVEAL_HOLD_MS = 550;
function useRevealHold(key: number): boolean {
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [held, setHeld] = useState(!reduce);
  useEffect(() => {
    if (reduce) return setHeld(false);
    setHeld(true);
    const t = setTimeout(() => setHeld(false), PHONE_REVEAL_HOLD_MS);
    return () => clearTimeout(t);
  }, [key, reduce]);
  return held;
}

function Reveal({ s, view }: { s: PlayerState; view: Extract<PlayerView, { phase: 'reveal' }> }) {
  const held = useRevealHold(view.stepId);
  if (held)
    return (
      <div className="flex flex-1 flex-col" data-reveal-hold>
        <Header view={view} />
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <p className="anim-pulse font-display text-3xl font-bold text-ink-300">Gözün ekranda…</p>
        </div>
      </div>
    );
  return <RevealResult s={s} view={view} />;
}

function RevealResult({ s, view }: { s: PlayerState; view: Extract<PlayerView, { phase: 'reveal' }> }) {
  const last = view.me.last;
  const q = s.question;
  const correctText = q?.options[view.answerIndex];
  const cvi = visualIndex(q?.type ?? 'mcq', view.answerIndex);
  const status = !last || last.choice === null ? 'none' : last.correct ? 'right' : 'wrong';
  const tone = {
    right: { bg: 'from-[#22b07d]/35', title: 'Doğru!', emoji: studio ? <Glyph name="check" /> : '✓', ring: 'bg-[#22b07d]' },
    wrong: { bg: 'from-[#f0506e]/30', title: 'Olmadı', emoji: studio ? <Glyph name="cross" /> : '✕', ring: studio ? 'bg-[#d9483b]' : 'bg-[#f0506e]' },
    none: { bg: 'from-white/10', title: 'Süre doldu', emoji: <Glyph name="stopwatch" />, ring: 'bg-ink-500' },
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
        <Quip size="phone" delayMs={250} className="mt-3 max-w-xs" text={phoneQuip(view.code, view.stepId, phoneRevealKind({ status, streak: view.me.streak, brokenStreak: last?.brokenStreak }))} />
        {status === 'right' && last ? (
          <div className="anim-rise mt-4 flex flex-col items-center" style={{ animationDelay: '120ms' }}>
            <CountUp value={last.gained} from={0} sign className="font-display text-5xl font-black gold-text" />
            {last.golden && (
              <span className="anim-pop mt-2 text-sm font-bold text-gold-300" style={{ animationDelay: '300ms' }}>
                Altın soru · {pts(POINTS.golden)} puan
              </span>
            )}
            {/* Puan dökümü: tek küçük satır */}
            <span data-breakdown className="anim-pop mt-1.5 text-xs font-semibold text-ink-400 tabular-nums" style={{ animationDelay: '380ms' }}>
              {breakdown(last)}
            </span>
            {last.bonus > 0 && (
              <span className="anim-pop mt-3 rounded-full bg-[#f0506e]/15 px-3 py-1.5 text-sm font-bold text-[#ff9aa9]" style={{ animationDelay: '500ms' }}>
                <GlyphText name="fire">{view.me.streak}'li seri</GlyphText> · {formatScore(last.bonus, { sign: true })} bonus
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
        <Stat label="Seri" value={view.me.streak ? <GlyphText name="fire">{view.me.streak}</GlyphText> : '—'} />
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
  const quip = phoneQuip(view.code, view.stepId, phoneStandingKind(view.me.rank, view.me.prevRank, view.players));
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <Quip size="phone" delayMs={400} className="mx-auto mt-2 w-fit max-w-full" text={quip} />
      <DiscussionStrip recap={view.recap} />
      <div className="anim-rise mt-6 text-center">
        <p className="eyebrow">{view.roundEnd && view.round ? `${roundLabel(view.round)} bitti · genel sıralama` : `Soru ${questionLabel(view)} sonrası`}</p>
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
            <span className="flex shrink-0 flex-col items-end leading-tight">
              <span className="font-display text-lg font-bold tabular-nums">{formatScore(view.me.score)}</span>
              {view.me.last && view.me.last.gained > 0 && <span className="text-xs font-bold text-[#3ddc97] tabular-nums">{formatScore(view.me.last.gained, { sign: true })}</span>}
            </span>
          </div>
        </>
      ) : null}
      <div className="anim-rise glass mt-auto grid grid-cols-3 divide-x divide-white/8 rounded-3xl py-4 text-center" style={{ animationDelay: '700ms' }}>
        <Stat label="Bu soru" value={formatScore(view.me.last?.gained ?? 0, { sign: true })} />
        <Stat label="Puan" value={formatScore(view.me.score)} />
        <Stat label="Seri" value={view.me.streak ? <GlyphText name="fire">{view.me.streak}</GlyphText> : '—'} />
      </div>
    </div>
  );
}

function Final({ view }: { view: Extract<PlayerView, { phase: 'podium' }> }) {
  const place = view.me.rank;
  const [fire, setFire] = useState(0);
  useEffect(() => {
    // 3 → 2 → 1 sütunları yükselir; 1. sütun yerine oturunca confetti
    const t = setTimeout(() => setFire(Date.now()), studio ? STUDIO_PODIUM_FIRST_MS : PODIUM_FIRST_MS);
    return () => clearTimeout(t);
  }, []);
  const title = place === 1 ? (view.finalTie ? 'Ortak şampiyonsun!' : 'Şampiyon sensin!') : place <= 3 ? 'Podyumdasın!' : 'Oyun bitti';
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
        {studio ? <StudioPodium ranking={view.ranking} compact /> : <Podium ranking={view.ranking} compact />}
      </div>
      <p className="mt-auto flex items-center justify-center gap-2 pt-8 text-sm text-ink-400">
        <Snowflake className="size-4 text-gold-300" />
        Host yeni bir oyun başlatabilir, burada bekle.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ sayı tahmini

function NumberScreen({ s, onGuess }: { s: PlayerState; onGuess: (v: number) => void }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' }>;
  const q = view.question;
  const [value, setValue] = useState('');
  return (
    <div className="flex flex-1 flex-col">
      <Header
        view={view}
        right={q.durationMs > 0 && <Clock deadline={s.deadline} durationMs={q.durationMs} />}
      />
      <div className="anim-fade mt-2">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold tracking-[0.18em] text-ink-400 uppercase">
          <span className="shrink-0">{questionLabel(q)}</span>
          <span className="min-w-0 truncate text-gold-300">Sayı tahmini</span>
          <DifficultyBadge difficulty={q.difficulty} size="sm" />
        </div>
        {q.durationMs > 0 && <TimerBar deadline={s.deadline} durationMs={q.durationMs} />}
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center py-3">
        <h1 key={q.index} className="anim-rise line-clamp-5 w-full text-center font-display text-[clamp(1.3rem,6vw,1.65rem)] leading-[1.18] font-semibold tracking-tight text-balance">
          {q.text}
        </h1>
      </div>
      {q.tiebreak && !q.tiebreak.includes(view.me.id) ? <p className="my-8 text-center text-ink-300">Final elemesi · Sadece eşit sıradaki oyuncular tahmin ediyor.</p> :
        <Keypad value={value} onChange={setValue} onSubmit={() => onGuess(Number(value))} kind={q.kind ?? 'quantity'} unit={q.unit} />}

      {s.notice && <p className="mt-3 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
    </div>
  );
}

function Guessed({ s }: { s: PlayerState }) {
  const view = s.view as Extract<PlayerView, { phase: 'question' }>;
  const q = view.question;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} right={q.durationMs > 0 && <Clock deadline={s.deadline} durationMs={q.durationMs} />} />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Glyph name="hash" className="anim-pop text-6xl text-gold-300" />
        <p className="eyebrow mt-6">Tahminin alındı</p>
        <p className="anim-pop mt-2 font-display text-6xl font-black tabular-nums gold-text" style={{ animationDelay: '80ms' }}>
          {formatNumber(s.myGuess!, q.kind)}
        </p>
        {q.unit && <p className="mt-1 text-lg font-semibold text-ink-300">{q.unit}</p>}
        <div className="anim-rise mt-8 flex items-center gap-2 rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300" style={{ animationDelay: '200ms' }}>
          <span className="anim-pulse size-2 rounded-full bg-gold-300" />
          {s.answered.count} / {s.answered.total} kişi tahmin etti
        </div>
        <p className="mt-4 max-w-xs text-sm text-ink-400">{q.durationMs ? 'Tahminler süre bitince ya da herkes onaylayınca açılır.' : 'Tahminler herkes onaylayınca veya host cevapları kapatınca açılır.'}</p>
        {s.notice && <p className="mt-4 text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
      </div>
    </div>
  );
}

function NumberRevealPhone({ view }: { view: Extract<PlayerView, { phase: 'reveal' }> }) {
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} />
      <NumberPhoneResult reveal={view.number!} meId={view.me.id} gained={view.me.last?.gained ?? 0} />
    </div>
  );
}

function Fact({ label, value, gold = false }: { label: string; value: string; gold?: boolean }) {
  return (
    <div className={`rounded-2xl px-3.5 py-2.5 ring-1 ${gold ? 'bg-gold-300/12 ring-gold-300/40' : 'bg-white/5 ring-white/8'}`}>
      <div className="text-[10.5px] font-bold tracking-wider text-ink-400 uppercase">{label}</div>
      <div className={`truncate font-display text-xl font-bold tabular-nums ${gold ? 'text-gold-200' : ''}`}>{value}</div>
    </div>
  );
}

// ------------------------------------------------------------------ final

function FinalPhone({ s, view, actions }: { s: PlayerState; view: Extract<PlayerView, { final: unknown }>; actions: Actions }) {
  const f = view.final;
  const me = view.me.id;
  if (view.phase === 'final-tie')
    return (
      <div className="flex flex-1 flex-col">
        <Header view={view} />
        <TieScreen final={f} compact />
      </div>
    );
  const finalist = f.finalists.some((x) => x.id === me);
  const picking = view.phase === 'final-board';
  const active = picking ? f.picker : view.phase === 'final-reveal' ? (f.winner ?? undefined) : f.attempter;
  const myTurnToType = view.phase === 'final-say' && f.attempter === me;
  return (
    <div className="flex flex-1 flex-col">
      <Header view={view} right={<span className="rounded-full bg-gold-300/14 px-3 py-1 text-xs font-black tracking-wider text-gold-300">FİNAL · {f.turn + 1}/{f.turns}</span>} />
      <div className="mt-2">
        <FinalScores final={f} active={active} compact me={me} label={picking ? 'seçiyor' : view.phase === 'final-reveal' ? undefined : `${f.attempt + 1}. deneme`} />
      </div>
      {picking ? (
        <div className="flex flex-1 flex-col justify-center gap-4 py-4">
          <h1 className="anim-rise text-center font-display text-2xl font-bold">{f.picker === me ? <GlyphText name="target">Kategorini seç!</GlyphText> : `${finalName(f, f.picker)} kategori seçiyor…`}</h1>
          <PickBoard enabled={f.picker === me}>
            <FinalBoard final={f} compact onPick={f.picker === me ? (id) => void actions.onPick(id) : undefined} />
          </PickBoard>
          {!finalist && <p className="text-center text-xs text-ink-400">Finali izliyorsun. Sıradaki: {finalName(f, f.picker)}</p>}
        </div>
      ) : myTurnToType ? (
        <TypeAnswer key={`${f.turn}.${f.attempt}`} s={s} view={view} onSubmit={actions.onFinalAnswer} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 py-4 text-center">
          {f.question && <p className="text-xs font-bold tracking-[0.18em] text-gold-300 uppercase">{f.question.categoryName}</p>}
          {f.question && <h1 className="font-display text-[1.35rem] leading-snug font-semibold text-balance">{f.question.text}</h1>}
          {f.hint && <HintBoxes cells={f.hint} compact tone={view.phase === 'final-reveal' ? 'answer' : 'idle'} />}
          {view.phase === 'final-say' && (
            <p className="anim-pop flex items-center gap-2 rounded-full bg-white/6 px-4 py-2 font-semibold text-ink-300">
              <Glyph name="mic" className="anim-mic" /> {f.attempter === me ? 'Sıra sende' : `Sıra ${finalName(f, f.attempter)}'de`} · {f.points} puan
            </p>
          )}
          {view.phase === 'final-judge' && <TypedReveal typed={f.typed} verdict={!!f.verdict} overridden={f.overridden} compact />}
          {view.phase === 'final-reveal' && (
            <div className="anim-pop">
              {f.winner ? (
                <p className="font-display text-2xl font-black">
                  <span className="text-[#3ddc97]">{f.winner === me ? 'Bildin!' : `${finalName(f, f.winner)} bildi`}</span> <span className="gold-text">+{f.gained}</span>
                </p>
              ) : (
                <p className="font-display text-xl font-bold text-ink-300">Kimse bilemedi: <span className="gold-text">{f.answer}</span></p>
              )}
            </div>
          )}
          <Tries final={f} compact />
          {!finalist && <p className="text-xs text-ink-400">Finali izliyorsun</p>}
        </div>
      )}
      {s.notice && <p className="mt-2 text-center text-sm font-semibold text-[#ff9aa9]">{s.notice}</p>}
    </div>
  );
}

/** Final kategori seçimi: ok tuşları ve Enter (yalnız seçme sırası bendeyken). */
function PickBoard({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const fine = useFinePointer();
  useArrowNav(ref, enabled);
  return (
    <div ref={ref}>
      {children}
      {enabled && fine && <p className="kbd-hint mt-2 text-center text-xs font-semibold text-ink-400" data-kbd-hint>Klavye: ok tuşları ile seç, Enter</p>}
    </div>
  );
}

function TypeAnswer({ view, onSubmit }: { s: PlayerState; view: Extract<PlayerView, { final: unknown }>; onSubmit: (text: string) => Promise<boolean> }) {
  const f = view.final;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 700);
    // Klavye açılınca (görünür alan küçülür) gönder butonu ekranın içinde kalsın
    const vv = window.visualViewport;
    const keep = () => {
      if (document.activeElement === ref.current) send.current?.scrollIntoView({ block: 'end', behavior: 'instant' as ScrollBehavior });
    };
    vv?.addEventListener('resize', keep);
    window.addEventListener('resize', keep);
    return () => {
      clearTimeout(t);
      vv?.removeEventListener('resize', keep);
      window.removeEventListener('resize', keep);
    };
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit(text);
    if (!ok) setBusy(false);
  };
  return (
    <form onSubmit={submit} className="flex flex-1 flex-col gap-4 py-4" data-type-answer>
      <div className="ta-context text-center">
        {f.question && <p className="text-xs font-bold tracking-[0.18em] text-gold-300 uppercase">{f.question.categoryName}</p>}
        {f.question && <h1 className="mt-1 font-display text-[1.25rem] leading-snug font-semibold text-balance">{f.question.text}</h1>}
      </div>
      {f.hint && <div className="ta-context"><HintBoxes cells={f.hint} compact /></div>}
      <div className="ta-context flex justify-center">
        <AttemptLadder final={f} compact />
      </div>
      <div className="anim-say-in mt-auto rounded-3xl bg-gold-300/10 p-4 ring-1 ring-gold-300/40">
        <p className="font-display text-lg leading-snug font-bold"><GlyphText name="pencil">Söylediğini yaz.</GlyphText></p>
        <p className="mt-0.5 text-sm font-semibold text-[#ffb3c0]">Yazım hatası yapma, dikkatli yaz!</p>
        <input
          ref={ref}
          className="field mt-3 text-2xl font-bold"
          value={text}
          maxLength={80}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="words"
          spellCheck={false}
          enterKeyHint="send"
          placeholder="Cevabın"
          onChange={(e) => setText(e.target.value)}
          aria-label="Cevabını yaz"
        />
        <button ref={send} type="submit" disabled={!text.trim() || busy} className="btn-gold mt-3 h-14 w-full rounded-2xl text-lg">
          {busy ? 'Gönderiliyor…' : `Gönder · ${f.points} puan`}
        </button>
      </div>
    </form>
  );
}
