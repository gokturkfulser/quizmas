import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { DURATIONS_SEC, QUESTION_COUNTS, type HostView, type QuestionPublic } from '../../shared/protocol';
import { Avatar } from '../components/Avatar';
import { CategoryIcon } from '../components/CategoryIcon';
import { ConfirmButton } from '../components/ConfirmButton';
import { Confetti } from '../components/Confetti';
import { formatScore } from '../lib/format';
import { Leaderboard } from '../components/Leaderboard';
import { Logo, Snowflake } from '../components/Logo';
import { PODIUM_FIRST_MS, Podium } from '../components/Podium';
import { ANSWERS, Shape } from '../components/Shapes';
import { ConnectionBanner, FullMessage, Spinner } from '../components/Status';
import { TimerBar } from '../components/TimerBar';
import { sfx } from '../lib/sound';
import { useSecondsLeft } from '../lib/time';
import { useHost, type HostState } from './useHost';

type H = ReturnType<typeof useHost>;

export default function Host() {
  const h = useHost();
  const { s } = h;
  let body: ReactNode;
  if (s.auth === 'checking') body = <Spinner />;
  else if (s.auth === 'out') body = <Login onLogin={h.login} />;
  else if (s.booting && !s.view) body = <Spinner label="Odaya bağlanıyor…" />;
  else if (!s.view) body = <NoRoom h={h} />;
  else body = <Game h={h} view={s.view} />;

  return (
    <main className="flex min-h-dvh flex-col">
      <ConnectionBanner show={s.auth === 'in' && !s.booting && !s.connected && s.view?.phase !== 'podium'} headerHeight="5rem" />
      {body}
      {s.error && s.view && <Toast text={s.error} onClose={h.clearError} />}
    </main>
  );
}

function Toast({ text, onClose }: { text: string; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [text, onClose]);
  return (
    <div className="anim-rise fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-2xl bg-[#2a0f1c] px-5 py-3 text-sm font-semibold text-[#ffb3c0] ring-1 ring-[#f0506e]/40" role="alert">
      {text}
    </div>
  );
}

// ------------------------------------------------------------------ giriş

function Login({ onLogin }: { onLogin: (p: string) => Promise<string | null> }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [k, setK] = useState(0);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    sfx.unlock();
    const e2 = await onLogin(pw);
    setBusy(false);
    if (e2) {
      setErr(e2);
      setK((x) => x + 1);
    }
  };
  return (
    <div className="flex flex-1 items-center justify-center px-6">
      <form onSubmit={submit} className="anim-rise glass w-full max-w-md rounded-[2rem] p-8">
        <Logo />
        <p className="eyebrow mt-8">Host girişi</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Gecenin sunucusu sensin</h1>
        <p className="mt-2 text-ink-300">Oda açmak için host şifresini gir.</p>
        <input type="password" autoFocus autoComplete="current-password" className="field mt-6 text-lg" placeholder="Şifre" value={pw} onChange={(e) => setPw(e.target.value)} />
        {err && (
          <p key={k} className="anim-shake mt-3 text-sm font-semibold text-[#ff9aa9]" role="alert">
            {err}
          </p>
        )}
        <button className="btn-gold mt-6 h-14 w-full rounded-2xl text-lg" disabled={!pw || busy}>
          {busy ? 'Kontrol ediliyor…' : 'Giriş yap'}
        </button>
      </form>
    </div>
  );
}

function NoRoom({ h }: { h: H }) {
  return (
    <div className="flex flex-1 flex-col">
      <TopBar h={h} />
      <FullMessage
        title="Yeni bir oda aç"
        action={
          <button
            className="btn-gold h-16 w-full rounded-2xl text-xl"
            onClick={() => {
              sfx.unlock();
              void h.createRoom();
            }}
          >
            Oda aç
          </button>
        }
      >
        {h.s.error ?? 'Oda kodu ve QR kod oluşur, arkadaşların telefonlarıyla katılır.'}
      </FullMessage>
    </div>
  );
}

// ------------------------------------------------------------------ ortak üst bar

function MuteButton() {
  const [m, setM] = useState(sfx.muted);
  useEffect(() => sfx.subscribe(setM) as () => void, []);
  return (
    <button onClick={() => sfx.setMuted(!m)} className="btn-ghost grid size-10 place-items-center rounded-full" aria-label={m ? 'Sesi aç' : 'Sesi kapat'} title={m ? 'Sesi aç' : 'Sesi kapat'}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
        {m ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
      </svg>
    </button>
  );
}

function TopBar({ h, children }: { h: H; children?: ReactNode }) {
  const v = h.s.view;
  return (
    <header className="flex h-20 shrink-0 items-center justify-between gap-4 px-8">
      <Logo size="sm" />
      <div className="flex items-center gap-3">
        {children}
        {v && (
          <span className="rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300">
            Oda <span className="font-display font-bold tracking-widest text-silver-200">{v.code}</span> · <span className="tabular-nums">{h.s.roster.length || v.players}</span> oyuncu
          </span>
        )}
        <MuteButton />
        {!v && (
          <button onClick={h.logout} className="btn-ghost h-10 rounded-full px-4 text-sm">
            Çıkış
          </button>
        )}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------ oyun

function Game({ h, view }: { h: H; view: HostView }) {
  useSounds(view, h.s);
  const inGame = view.phase !== 'lobby' && view.phase !== 'podium';
  return (
    <div className="flex flex-1 flex-col">
      <TopBar h={h}>
        {inGame && (
          <ConfirmButton confirmLabel="Oyun bitsin mi?" onConfirm={() => void h.end()}>
            Oyunu bitir
          </ConfirmButton>
        )}
      </TopBar>
      <div key={view.phase === 'question' || view.phase === 'reveal' ? 'stage' : `${view.phase}:${'index' in view ? view.index : ''}`} className="anim-phase flex flex-1 flex-col px-8 pb-8">
        {view.phase === 'lobby' && <Lobby h={h} view={view} />}
        {view.phase === 'countdown' && <Countdown view={view} deadline={h.s.deadline} />}
        {(view.phase === 'question' || view.phase === 'reveal') && h.s.question && <QuestionStage h={h} view={view} q={h.s.question} />}
        {view.phase === 'leaderboard' && <Standings h={h} view={view} />}
        {view.phase === 'podium' && <Final h={h} view={view} />}
      </div>
    </div>
  );
}

function useSounds(view: HostView, s: HostState) {
  const left = useSecondsLeft(view.phase === 'countdown' || view.phase === 'question' ? s.deadline : null);
  const key = `${view.phase}:${'index' in view ? view.index : view.phase === 'question' ? view.question.index : ''}`;
  const prev = useRef('');
  useEffect(() => {
    if (prev.current === key) return;
    prev.current = key;
    if (view.phase === 'question') sfx.go();
    if (view.phase === 'reveal') sfx.reveal();
    if (view.phase === 'podium') sfx.fanfare();
  }, [key, view.phase]);
  useEffect(() => {
    if (view.phase === 'countdown' && left > 0) sfx.tick();
    if (view.phase === 'question' && left > 0 && left <= 5) sfx.last();
  }, [left, view.phase]);
}

function Segmented<T extends number>({ value, options, onChange, suffix }: { value: T; options: readonly T[]; onChange: (v: T) => void; suffix: string }) {
  return (
    <div className="relative grid rounded-2xl bg-night-950/60 p-1 ring-1 ring-white/8" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      <div
        className="absolute inset-y-1 left-1 rounded-xl bg-gold-300"
        style={{
          width: `calc((100% - .5rem) / ${options.length})`,
          transform: `translate3d(${options.indexOf(value) * 100}%,0,0)`,
          transition: 'transform 320ms var(--ease-out-expo)',
        }}
      />
      {options.map((o) => (
        <button key={o} onClick={() => onChange(o)} className={`relative h-11 rounded-xl font-display text-lg font-semibold ${o === value ? 'text-night-950' : 'text-ink-300'}`}>
          {o}
          <span className="ml-1 text-sm opacity-70">{suffix}</span>
        </button>
      ))}
    </div>
  );
}

function Lobby({ h, view }: { h: H; view: Extract<HostView, { phase: 'lobby' }> }) {
  const { s } = h;
  const roster = s.roster;
  const joinHost = s.joinOrigin.replace(/^https?:\/\//, '');
  const settings = view.settings;
  const toggle = (id: string) => {
    const set = new Set(settings.categories);
    set.has(id) ? set.delete(id) : set.add(id);
    h.updateSettings({ categories: s.categories.map((c) => c.id).filter((c) => set.has(c)) });
  };
  const canStart = roster.length > 0 && settings.categories.length > 0;
  return (
    <div className="my-auto grid w-full grid-cols-1 items-center gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* katılım kartı: dikeyde ortalı */}
      <section className="anim-rise glass relative flex flex-col items-center justify-center self-center overflow-hidden rounded-[2rem] px-8 py-10 text-center">
        <div className="pointer-events-none absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-gold-300/10 blur-3xl" />
        <p className="eyebrow">Telefonundan katıl</p>
        <p className="mt-2 font-display text-2xl font-semibold text-ink-300">{joinHost}</p>
        <div className="mt-6 rounded-3xl bg-white p-4 shadow-[0_20px_60px_-20px_rgba(242,210,122,.5)]">
          <img src={`/api/rooms/${view.code}/qr.svg`} alt={`Katılım QR kodu, oda ${view.code}`} width={220} height={220} className="size-[220px]" />
        </div>
        <p className="eyebrow mt-8">Oda kodu</p>
        <div className="mt-2 flex gap-3">
          {view.code.split('').map((d, i) => (
            <span key={i} className="anim-pop grid h-24 w-20 place-items-center rounded-2xl bg-night-950/70 font-display text-6xl font-black ring-1 ring-gold-300/30 gold-text" style={{ animationDelay: `${i * 70}ms` }}>
              {d}
            </span>
          ))}
        </div>
      </section>

      {/* ayarlar + oyuncular */}
      <section className="flex flex-col gap-6">
        <div className="anim-rise glass rounded-[2rem] p-6" style={{ animationDelay: '80ms' }}>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-bold">Kategoriler</h2>
            <button
              className="text-sm font-semibold text-gold-300"
              onClick={() => h.updateSettings({ categories: settings.categories.length === s.categories.length ? [] : s.categories.map((c) => c.id) })}
            >
              {settings.categories.length === s.categories.length ? 'Hiçbiri' : 'Tümü'}
            </button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-3">
            {s.categories.map((c) => {
              const on = settings.categories.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => toggle(c.id)}
                  aria-pressed={on}
                  className={`relative isolate flex items-center gap-3 rounded-2xl bg-white/4 p-3.5 text-left ring-1 ${on ? 'ring-gold-300/60' : 'ring-white/8'}`}
                >
                  {/* seçili zemin: yalnızca opacity ile geçiş */}
                  <span aria-hidden className="absolute inset-0 -z-1 rounded-2xl bg-gold-300/12" style={{ opacity: on ? 1 : 0, transition: 'opacity 200ms ease' }} />
                  <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${on ? 'bg-gold-300 text-night-950' : 'bg-white/6 text-ink-300'}`}>
                    <CategoryIcon name={c.icon} className="size-5" />
                  </span>
                  <span className="min-w-0 pr-6">
                    <span className="block leading-tight font-semibold text-balance">{c.name}</span>
                    <span className="text-xs text-ink-400">{c.count} soru</span>
                  </span>
                  <span className={`absolute top-2.5 right-2.5 grid size-5 place-items-center rounded-full text-[10px] font-black text-night-950 ${on ? 'bg-gold-300 opacity-100' : 'opacity-0'}`} style={{ transition: 'opacity 160ms' }}>
                    ✓
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <p className="eyebrow mb-2">Soru sayısı</p>
              <Segmented value={settings.questionCount} options={QUESTION_COUNTS} onChange={(v) => h.updateSettings({ questionCount: v })} suffix="soru" />
            </div>
            <div>
              <p className="eyebrow mb-2">Soru başına süre</p>
              <Segmented value={settings.durationSec} options={DURATIONS_SEC} onChange={(v) => h.updateSettings({ durationSec: v })} suffix="sn" />
            </div>
          </div>
        </div>

        <div className="anim-rise glass flex flex-col rounded-[2rem] p-6" style={{ animationDelay: '160ms' }}>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-bold">Oyuncular</h2>
            <span className="font-display text-2xl font-bold text-gold-300 tabular-nums">{roster.length}</span>
          </div>
          {roster.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8 text-ink-400">
              <Snowflake className="anim-spin size-8 text-gold-300/60 [animation-duration:6s]" />
              <p>Oyuncular bekleniyor… QR kodu okutun ya da kodu girin.</p>
            </div>
          ) : (
            <ul className="mt-4 flex flex-wrap content-start gap-2.5">
              {roster.map((p) => (
                <PlayerChip key={p.id} name={p.nickname} connected={p.connected} onKick={() => void h.kick(p.id)} />
              ))}
            </ul>
          )}
          <button
            className="btn-gold mt-6 h-16 w-full rounded-2xl text-xl"
            disabled={!canStart}
            onClick={() => {
              sfx.unlock();
              void h.start();
            }}
          >
            {roster.length === 0 ? 'Oyuncu bekleniyor' : settings.categories.length === 0 ? 'En az bir kategori seç' : `Başlat · ${settings.questionCount} soru`}
          </button>
        </div>
      </section>
    </div>
  );
}

function PlayerChip({ name, connected, onKick }: { name: string; connected: boolean; onKick: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <li className={`anim-pop group flex items-center gap-2 rounded-full bg-white/7 py-1 pr-1.5 pl-1 font-semibold ring-1 ring-white/8 ${connected ? '' : 'opacity-45'}`}>
      <Avatar name={name} className="size-8 text-sm" />
      {name}
      {!connected && <span className="text-xs font-medium text-ink-400">çevrimdışı</span>}
      {armed ? (
        <button onClick={onKick} className="anim-pop h-7 rounded-full bg-[#f0506e] px-2.5 text-xs font-bold text-white">
          Çıkar
        </button>
      ) : (
        <button
          onClick={() => setArmed(true)}
          className="grid size-7 place-items-center rounded-full text-ink-400 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/10 focus:opacity-100"
          aria-label={`${name} adlı oyuncuyu çıkar`}
        >
          ×
        </button>
      )}
    </li>
  );
}

function Countdown({ view, deadline }: { view: Extract<HostView, { phase: 'countdown' }>; deadline: number | null }) {
  const left = Math.max(1, useSecondsLeft(deadline));
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <p className="eyebrow text-base">
        Soru {view.index + 1} / {view.total}
      </p>
      <p className="anim-rise mt-3 font-display text-5xl font-bold text-gold-300">{view.categoryName}</p>
      <div className="relative mt-12 grid size-72 place-items-center">
        <div className="absolute inset-0 rounded-full border border-gold-300/25" />
        <div className="anim-pulse absolute inset-10 rounded-full bg-gold-300/10 blur-sm" />
        <span key={left} className="anim-count font-display text-[11rem] leading-none font-black gold-text">
          {left}
        </span>
      </div>
    </div>
  );
}

function QuestionStage({ h, view, q }: { h: H; view: Extract<HostView, { phase: 'question' | 'reveal' }>; q: QuestionPublic }) {
  const reveal = view.phase === 'reveal';
  const left = useSecondsLeft(reveal ? null : h.s.deadline);
  const counts = reveal ? view.counts : null;
  const maxCount = counts ? Math.max(1, ...counts) : 1;
  const answered = reveal ? counts!.reduce((a, b) => a + b, 0) : h.s.answered.count;
  const [barIn, setBarIn] = useState(false);
  useEffect(() => {
    if (!reveal) return setBarIn(false);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setBarIn(true)));
    return () => cancelAnimationFrame(id);
  }, [reveal]);
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center gap-4 text-sm font-bold tracking-[0.18em] text-ink-400 uppercase">
        <span>
          Soru {q.index + 1} / {q.total}
        </span>
        <span className="text-gold-300">{q.categoryName}</span>
      </div>
      <div className="mt-6 flex items-start gap-8">
        <h1 key={q.index} className="anim-rise flex-1 font-display text-[clamp(2rem,3.6vw,3.6rem)] leading-[1.1] font-bold tracking-tight text-balance">
          {q.text}
        </h1>
        <div className="grid size-28 shrink-0 place-items-center rounded-full bg-night-950/60 ring-1 ring-white/10">
          {reveal ? (
            <span className="anim-pop text-4xl">✓</span>
          ) : (
            <span className={`font-display text-5xl font-black tabular-nums ${left <= 5 ? 'text-[#ff8a9c]' : ''}`}>{left}</span>
          )}
        </div>
      </div>
      <TimerBar className="mt-6" deadline={reveal ? null : h.s.deadline} durationMs={q.durationMs} paused={reveal} />

      <div className="mt-8 grid flex-1 grid-cols-2 gap-4">
        {q.options.map((opt, i) => {
          const a = ANSWERS[i]!;
          const correct = reveal && i === view.answerIndex;
          const dim = reveal && !correct;
          return (
            // Dış katman giriş animasyonu; iç katman reveal soldurması (animasyon fill'i inline opacity'yi ezmesin)
            <div key={`${q.index}-${i}`} className="anim-rise relative flex" style={{ animationDelay: `${120 + i * 70}ms`, zIndex: correct ? 1 : 0 }}>
            <div
              className="relative flex min-h-28 flex-1 items-center gap-5 overflow-hidden rounded-[1.75rem] px-7"
              style={{
                background: `linear-gradient(160deg, color-mix(in oklab, ${a.color} 100%, white 6%), color-mix(in oklab, ${a.color} 80%, black))`,
                color: a.ink,
                opacity: dim ? 0.35 : 1,
                transform: correct ? 'scale(1.03)' : dim ? 'scale(0.98)' : 'none',
                transition: 'opacity 450ms ease, transform 550ms var(--ease-spring)',
                boxShadow: correct ? `0 0 0 4px rgb(255 255 255 / .9), 0 30px 60px -20px ${a.color}` : `inset 0 -5px 0 rgb(0 0 0 / .18)`,
              }}
            >
              <Shape i={i} className="size-11 shrink-0" />
              <span className="flex-1 text-[clamp(1.25rem,2vw,2rem)] leading-tight font-bold">{opt}</span>
              {counts && (
                <>
                  <span className="anim-pop font-display text-4xl font-black tabular-nums" style={{ animationDelay: `${200 + i * 60}ms` }}>
                    {counts[i]}
                  </span>
                  {/* alt kenarda, cevap sayısıyla orantılı ince bar */}
                  <span className="absolute inset-x-0 bottom-0 h-2 bg-black/20">
                    <span
                      className="block h-full origin-left bg-white/85"
                      style={{ transform: `scaleX(${barIn ? counts[i]! / maxCount : 0})`, transition: `transform 800ms var(--ease-out-expo) ${150 + i * 60}ms` }}
                    />
                  </span>
                </>
              )}
              {correct && <span className="anim-pop absolute top-3 right-4 rounded-full bg-white px-2.5 py-0.5 text-xs font-black text-night-950">DOĞRU</span>}
            </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex items-center justify-between">
        <div className="flex items-baseline gap-1.5 text-lg font-semibold text-ink-300">
          <span key={answered} className="anim-bump inline-block font-display text-3xl leading-none font-black text-silver-200 tabular-nums">
            {answered}
          </span>
          <span className="font-display text-xl leading-none tabular-nums">/ {view.players}</span>
          <span className="ml-1">cevapladı</span>
        </div>
        <button onClick={() => void h.next()} className="btn-ghost h-12 rounded-full px-6">
          {reveal ? 'Devam →' : 'Süreyi bitir'}
        </button>
      </div>
    </div>
  );
}

function Standings({ h, view }: { h: H; view: Extract<HostView, { phase: 'leaderboard' }> }) {
  const left = useSecondsLeft(h.s.deadline);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
      <div className="anim-rise text-center">
        <p className="eyebrow text-sm">
          {view.index + 1} / {view.total} soru sonrası
        </p>
        <h1 className="mt-2 font-display text-5xl font-bold tracking-tight">Sıralama</h1>
      </div>
      <div className="mt-10">
        <Leaderboard rows={view.top} />
      </div>
      <div className="mt-auto flex items-center justify-between pt-8 text-ink-400">
        <span className="font-semibold">Sonraki soru {left} sn içinde</span>
        <button onClick={() => void h.next()} className="btn-gold h-12 rounded-full px-6">
          Sonraki soru →
        </button>
      </div>
    </div>
  );
}

function Final({ h, view }: { h: H; view: Extract<HostView, { phase: 'podium' }> }) {
  const [fire, setFire] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setFire(Date.now()), PODIUM_FIRST_MS);
    return () => clearTimeout(t);
  }, []);
  const rest = view.ranking.slice(3);
  return (
    <div className="flex flex-1 flex-col items-center">
      <Confetti fire={fire} />
      <p className="eyebrow anim-rise text-sm">Final</p>
      <h1 className="anim-rise mt-2 font-display text-6xl font-bold tracking-tight">
        Yılın <span className="gold-text">şampiyonu</span>
      </h1>
      <div className="mt-12">
        <Podium ranking={view.ranking} />
      </div>
      {rest.length > 0 && (
        <ol className="anim-rise mt-8 grid w-full max-w-3xl grid-cols-2 gap-x-6 gap-y-2" style={{ animationDelay: `${PODIUM_FIRST_MS + 400}ms` }}>
          {rest.map((r) => (
            <li key={r.id} className="flex items-center gap-3 rounded-xl bg-white/4 px-4 py-2.5">
              <span className="w-6 font-display font-bold text-ink-400 tabular-nums">{r.rank}</span>
              <span className="flex-1 truncate font-semibold">{r.nickname}</span>
              <span className="font-display font-bold tabular-nums">{formatScore(r.score)}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-auto flex gap-3 pt-10">
        <button className="btn-ghost h-14 rounded-2xl px-7 text-lg" onClick={() => void h.again(false)}>
          Lobiye dön
        </button>
        <button className="btn-gold h-14 rounded-2xl px-8 text-lg" onClick={() => void h.again(true)}>
          Tekrar oyna
        </button>
      </div>
    </div>
  );
}
