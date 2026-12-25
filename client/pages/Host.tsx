import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { POINTS, pts } from '../../shared/points';
import { Quip } from '../components/Quip';
import { REVEAL_TIMING, deskClass, deskState } from '../lib/reveal';
import { AnnouncerTitle } from '../components/Headline';
import { DURATIONS_SEC, NUMBER_ANIM_MS, PRESETS, QUESTION_COUNTS, ROUND_META, questionLabel, type HostView, type QuestionPublic, type Settings, type SocialLobby } from '../../shared/protocol';
import { SocialStage, WhoseCounter, isSocialQ } from '../components/SocialBits';
import { Avatar } from '../components/Avatar';
import { CategoryTree } from '../components/CategoryTree';
import { PRESET_LABEL, Segmented, Switch, presetSub } from '../components/Controls';
import { ConfirmButton } from '../components/ConfirmButton';
import { DifficultyBadge, EmojiLine, Flag, GoldenIntro, preloadFlag, visualIndex } from '../components/QuestionBits';
import { NumberScene, NumberWaiting } from '../components/NumberScene';
import { LyricQuote, QuestionImage, ROUND_STYLE, RoundIntro, preloadImage, roundLabel, withUnit } from '../components/RoundBits';
import { AttemptLadder, FinalBoard, FinalScores, HintBoxes, SayBanner, TieScreen, Tries, TypedReveal, finalName } from '../components/FinalBits';
import { RoundsEditor, kindAvailable, lastNormal, roundsTest } from '../components/RoundsEditor';
import { GamepadIcon, HostAdvanceButton, OverrideButtons, RemoteOwnerBadge, RemotePicker, canAdvance, useHostAdvanceKeys } from '../components/RemoteBits';
import { Confetti } from '../components/Confetti';
import { formatScore } from '../lib/format';
import { Leaderboard } from '../components/Leaderboard';
import { HostEntry, ChangePin } from '../components/HostAccount';
import { DiscussionStrip } from '../components/DiscussionStrip';
import { Logo, Snowflake } from '../components/Logo';
import { PODIUM_FIRST_MS, Podium } from '../components/Podium';
import { ANSWERS, Shape } from '../components/Shapes';
import { ConnectionBanner, FullMessage, Spinner } from '../components/Status';
import { TimerBar } from '../components/TimerBar';
import { sfx } from '../lib/sound';
import { useSecondsLeft } from '../lib/time';
import { useHost, type HostState } from './useHost';
import { studio } from '../lib/theme';
import { Glyph, GlyphText } from '../components/Glyph';
import { FlapBoard, StudioTree, ROUND_GLYPH, STUDIO_PODIUM_FIRST_MS, StudioCountdown, StudioPodium } from '../components/studio/Studio';

type H = ReturnType<typeof useHost>;

export default function Host() {
  const h = useHost();
  const { s } = h;
  let body: ReactNode;
  if (s.auth === 'checking') body = <Spinner />;
  else if (s.auth === 'out') body = <HostEntry authenticate={(route, fields) => { sfx.unlock(); return h.authenticate(route, fields); }} />;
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
    <header className="flex min-h-20 shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-8">
      <div className="flex items-center gap-4">
        <Logo size="sm" />
        {studio && <StudioTree className="h-14 w-auto" />}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {v && v.phase === 'lobby' && <RemoteOwnerBadge owner={v.remote} />}
        {v && v.phase !== 'lobby' && <RemotePicker roster={h.s.roster} owner={v.remote} onAssign={(playerId) => void h.remote(playerId)} />}
        {children}
        {v && (
          <span className="rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300">
            Oda <span className="font-display font-bold tracking-widest text-silver-200">{v.code}</span> · <span className="tabular-nums">{h.s.roster.length || v.players}</span> oyuncu
          </span>
        )}
        <MuteButton />
        {(!v || v.phase === 'lobby') && <>
          <span className="max-w-48 truncate text-sm font-semibold text-silver-200" title={h.s.name}>Hoş geldin, {h.s.name}</span>
          <ChangePin onChange={h.changePin} />
          <button onClick={h.logout} className="btn-ghost h-9 rounded-full px-3 text-xs">Çıkış yap</button>
        </>}
      </div>
    </header>
  );
}

// ------------------------------------------------------------------ oyun

function Game({ h, view }: { h: H; view: HostView }) {
  useSounds(view, h.s);
  useHostAdvanceKeys(view, h.s.connected, h.next);
  const inGame = view.phase !== 'lobby' && view.phase !== 'podium';
  return (
    // Görünür alana kilitli: alt çubuk (Devam / Cevapları kapat) hiçbir ekranda aşağı itilmez
    <div className={`flex flex-col ${view.phase === 'lobby' ? 'flex-1 xl:h-dvh xl:overflow-hidden' : 'h-dvh overflow-hidden'}`}>
      <TopBar h={h}>
        {inGame && (
          <ConfirmButton confirmLabel="Oyun bitsin mi?" onConfirm={() => void h.end()}>
            Oyunu bitir
          </ConfirmButton>
        )}
      </TopBar>
      <div key={stageKey(view)} className={`anim-phase flex min-h-0 flex-1 flex-col px-8 ${view.phase === 'lobby' ? 'xl:overflow-hidden' : 'overflow-hidden'} ${canAdvance(view) ? 'pb-0' : 'pb-4'}`}>
        {view.phase === 'lobby' && <Lobby h={h} view={view} />}
        {view.phase === 'round' && <RoundIntro round={view.round} quip={view.quip} />}
        {view.phase === 'golden' && <GoldenIntro index={view.index} total={view.total} />}
        {view.phase === 'countdown' && <Countdown view={view} />}
        {(view.phase === 'question' || view.phase === 'reveal') && h.s.question && (isSocialQ(h.s.question) ? <SocialStageHost h={h} view={view} q={h.s.question} /> : <QuestionStage h={h} view={view} q={h.s.question} />)}
        {view.phase === 'leaderboard' && <Standings view={view} />}
        {view.phase === 'podium' && <Final h={h} view={view} />}
        {view.phase.startsWith('final-') && 'final' in view && <FinalStage h={h} view={view} />}
      </div>
      <HostAdvanceButton view={view} connected={h.s.connected} onAdvance={h.next} />
    </div>
  );
}

/** Ekran geçiş anahtarı: aynı sahnede kalan fazlar (soru→reveal, final denemeleri) yeniden animasyon oynatmaz. */
function stageKey(view: HostView): string {
  if (view.phase === 'question' || view.phase === 'reveal') return 'stage';
  if (view.phase === 'final-say' || view.phase === 'final-judge' || view.phase === 'final-reveal') return `final-q:${view.final.turn}`;
  if (view.phase === 'round') return `round:${view.round.no}`;
  return `${view.phase}:${'index' in view ? view.index : ''}`;
}

function useSounds(view: HostView, s: HostState) {
  const left = useSecondsLeft(view.phase === 'question' ? s.deadline : null);
  const key = `${view.phase}:${'index' in view ? view.index : view.phase === 'question' ? view.question.index : 'final' in view ? `${view.final.turn}.${view.final.attempt}` : ''}`;
  const prev = useRef('');
  useEffect(() => {
    if (prev.current === key) return;
    prev.current = key;
    if (view.phase === 'question') sfx.go();
    if (view.phase === 'reveal') sfx.reveal();
    if (view.phase === 'golden' || view.phase === 'podium' || view.phase === 'round' || view.phase === 'final-tie') sfx.fanfare();
    if (view.phase === 'final-say') sfx.go();
    if (view.phase === 'final-reveal' || view.phase === 'final-judge') sfx.reveal();
  }, [key, view.phase]);
  useEffect(() => {
    if (view.phase === 'question' && left > 0 && left <= 5) sfx.last();
  }, [left, view.phase]);
}

function SocialStageHost({ h, view, q }: { h: H; view: Extract<HostView, { phase: 'question' | 'reveal' }>; q: QuestionPublic }) {
  return <SocialStage view={view} q={q} deadline={h.s.deadline} answered={h.s.answered} connected={h.s.connected} onClose={() => void h.closeAnswers(view.stepId)} onSkip={() => void h.skipItem(view.stepId)} />;
}

function Lobby({ h, view }: { h: H; view: Extract<HostView, { phase: 'lobby' }> }) {
  const { s } = h;
  const roster = s.roster;
  const joinHost = s.joinOrigin.replace(/^https?:\/\//, '');
  const settings = view.settings;
  const rounds = settings.mode === 'rounds';
  const [sel, setSel] = useState(0);
  const cats = s.categories;
  const test = rounds ? roundsTest(cats, settings.rounds) : settings.categories.length > 0 && settings.categories.every((id) => cats.find((c) => c.id === id)?.test);
  const problem = rounds ? roundsProblem(settings, cats, view.social, roster.length) : settings.categories.length === 0 ? 'En az bir kategori seç' : settings.preset === 'medium-hard' && !cats.some((c) => settings.categories.includes(c.id) && c.mediumHard) ? 'Orta veya zor soru yok' : null;
  const canStart = roster.length > 0 && !problem;
  const label = rounds ? `Başlat · ${settings.rounds.length} tur` : `Başlat · ${settings.questionCount} soru`;
  return (
    // ≥1280: QR | tur akışı / kategori ağacı | ayarlar + oyuncular · 1024–1279: QR solda, sağda alt alta · mobil: tek sütun
    <div className="lobby-grid my-auto grid w-full grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:grid-cols-[minmax(0,3.6fr)_minmax(0,7.8fr)_minmax(0,4.3fr)] 2xl:gap-6">
      {/* katılım kartı */}
      <section className="lobby-qr anim-rise glass relative flex flex-col items-center justify-center self-stretch overflow-hidden rounded-[2rem] px-6 py-8 text-center lg:row-span-2 xl:row-span-1">
        <div className="pointer-events-none absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-gold-300/10 blur-3xl" />
        <p className="eyebrow">Telefonundan katıl</p>
        <p className="mt-2 max-w-full truncate font-display text-xl font-semibold text-ink-300 2xl:text-2xl">{joinHost}</p>
        <div className="mt-5 rounded-3xl bg-white p-3.5 shadow-[0_20px_60px_-20px_rgba(242,210,122,.5)] 2xl:p-4">
          <img src={`/api/rooms/${view.code}/qr.svg`} alt={`Katılım QR kodu, oda ${view.code}`} width={220} height={220} className="size-[180px] 2xl:size-[240px]" />
        </div>
        <p className="eyebrow mt-7">Oda kodu</p>
        {/* tek plaka, panel genişliğine sığar; uzaktan okunur, rakamlarda çizgi yok */}
        <div className="lobby-code anim-pop mt-2 w-full max-w-full rounded-2xl bg-night-950/70 px-3 py-1 text-center font-display font-black tabular-nums ring-1 ring-gold-300/30 gold-text" data-room-code>
          {view.code}
        </div>
      </section>

      {/* tur akışı (turlu) ya da kategori ağacı (tek tur) */}
      <section className="lobby-rounds anim-rise glass flex min-h-0 flex-col overflow-hidden rounded-[2rem] p-5 xl:max-h-[calc(100dvh-7rem)] 2xl:p-6" style={{ animationDelay: '80ms' }}>
        <div className="lobby-mode-inline mb-4">
          <Segmented
            label="Oyun biçimi"
            value={settings.mode}
            items={[
              { value: 'rounds' as const, label: 'Turlu oyun', sub: 'Klasik → Eğlenceli → Sayı → Final' },
              { value: 'single' as const, label: 'Tek tur', sub: 'Klasik bilgi yarışması' },
            ]}
            onChange={(mode) => h.updateSettings({ mode })}
          />
        </div>
        {rounds ? (
          <RoundsEditor categories={cats} settings={settings} onChange={h.updateSettings} sel={sel} setSel={setSel} social={view.social} players={roster.length} detail="inline" />
        ) : (
          <div className="-mr-2 min-h-0 flex-1 overflow-y-auto pr-2">
            <CategoryTree categories={cats.filter((c) => (c.round ?? 'classic') !== 'final')} selected={settings.categories} onChange={(categories) => h.updateSettings({ mode: 'single', categories })} />
          </div>
        )}
      </section>

      {/* ayarlar + oyuncular */}
      <section className="lobby-side flex flex-col gap-5 lg:col-start-2 xl:col-start-3 xl:row-start-1">
        <div className="lobby-settings anim-rise glass flex flex-col gap-4 rounded-[2rem] p-5 2xl:p-6" style={{ animationDelay: '120ms' }}>
          <div className="lobby-mode-side hidden">
          <Segmented
            label="Oyun biçimi"
            value={settings.mode}
            items={[
              { value: 'rounds' as const, label: 'Turlu oyun', sub: 'Klasik → Eğlenceli → Sayı → Final' },
              { value: 'single' as const, label: 'Tek tur', sub: 'Klasik bilgi yarışması' },
            ]}
            onChange={(mode) => h.updateSettings({ mode })}
          />
          </div>
          <Segmented label="Soru geçmişi" value={settings.historyMode ?? 'unseen'} items={[
            { value: 'unseen', label: 'Çıkmışları hariç tut', sub: 'varsayılan' }, { value: 'all', label: 'Hepsi dahil', sub: 'tekrar gelebilir' },
          ] as const} onChange={(historyMode) => h.updateSettings({ historyMode })} />
          <ConfirmButton confirmLabel="Geçmiş silinsin mi?" onConfirm={() => void h.resetHistory()}>Geçmişi sıfırla</ConfirmButton>
          <PoolNotice settings={settings} cats={cats} test={test} />
          {rounds ? <RoundSettings h={h} settings={settings} sel={Math.min(sel, settings.rounds.length - 1)} /> : <SingleSettings h={h} settings={settings} />}
          {/* geniş ekranda seçili turun kategorileri burada (orta sütun tur listesi + oyunculara kalır) */}
          {rounds && <div className="lobby-detail-side hidden"><RoundsEditor categories={cats} settings={settings} onChange={h.updateSettings} sel={sel} setSel={setSel} social={view.social} players={roster.length} detail="only" /></div>}
        </div>

        <div className="lobby-players anim-rise glass flex flex-col rounded-[2rem] p-5 2xl:p-6" style={{ animationDelay: '160ms' }}>
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-xl font-bold">Oyuncular</h2>
            <span className="font-display text-2xl font-bold text-gold-300 tabular-nums">{roster.length}</span>
          </div>
          {rounds && <div className="lobby-whose mt-3"><WhoseCounter social={view.social} /></div>}
          {roster.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-6 text-center text-ink-400">
              <Snowflake className="anim-spin size-7 text-gold-300/60 [animation-duration:6s]" />
              <p className="text-sm">Oyuncular bekleniyor… QR kodu okutun ya da kodu girin.</p>
            </div>
          ) : (
            <ul className="lobby-player-list mt-3 flex max-h-48 flex-wrap content-start gap-2 overflow-y-auto">
              {roster.map((p) => (
                <PlayerChip
                  key={p.id}
                  name={p.nickname}
                  connected={p.connected}
                  isOwner={view.remote?.id === p.id}
                  onGrant={() => void h.remote(p.id)}
                  onRevoke={() => void h.remote(null)}
                  onKick={() => void h.kick(p.id)}
                />
              ))}
            </ul>
          )}
          <button
            className="btn-gold mt-5 h-15 w-full rounded-2xl text-lg"
            disabled={!canStart}
            onClick={() => {
              sfx.unlock();
              void h.start();
            }}
          >
            {roster.length === 0 ? 'Oyuncu bekleniyor' : problem ?? (test ? <GlyphText name="flask">{label}</GlyphText> : label)}
          </button>
        </div>
      </section>
    </div>
  );
}

/** Turlu oyunda başlatmayı engelleyen ilk sorun (buton metni olarak gösterilir). */
function roundsProblem(settings: Settings, cats: HostState['categories'], social?: SocialLobby, players = 0): string | null {
  const test = roundsTest(cats, settings.rounds);
  for (const [i, r] of settings.rounds.entries()) {
    if (r.kind === 'whose' || r.kind === 'majority') {
      if (social && social.status[r.kind] !== 'on') return `${ROUND_META[r.kind].name} yakında`;
      if (social && players < social.minPlayers) return `${ROUND_META[r.kind].name} için en az ${social.minPlayers} oyuncu`;
      continue;
    }
    if ((r.kind === 'classic' || r.kind === 'fun') && !r.categories.length) return `${i + 1}. tur için kategori seç`;
    if (r.preset === 'medium-hard' && r.categories.length && !cats.some((c) => r.categories.includes(c.id) && c.mediumHard)) return `${i + 1}. tur için orta veya zor soru yok`;
    if (!kindAvailable(cats, r.kind, test)) return `${ROUND_META[r.kind].name} turu için soru yok`;
  }
  return settings.rounds.length ? null : 'En az bir tur ekle';
}

function PoolNotice({ settings, cats, test }: { settings: Settings; cats: HostState['categories']; test: boolean }) {
  const rounds = settings.mode === 'rounds' ? settings.rounds : [{ kind: 'classic', count: settings.questionCount, categories: settings.categories, preset: settings.preset }];
  const notices = rounds.flatMap((r, i) => {
    if (r.kind === 'final' || (r.kind !== 'number' && !r.categories.length)) return [];
    const pool = cats.filter((c) => r.kind === 'number' ? c.parent && c.round !== 'final' && !!c.test === test : r.categories.includes(c.id));
    const mediumHard = r.preset === 'medium-hard';
    const total = pool.reduce((sum, c) => sum + (r.kind === 'number' ? c.numberCount ?? 0 : mediumHard ? c.mediumHard ?? 0 : c.count), 0);
    const fresh = pool.reduce((sum, c) => sum + (r.kind === 'number' ? c.numberUnseen ?? 0 : mediumHard ? c.unseenMediumHard ?? 0 : c.unseen ?? c.count), 0);
    const repeat = settings.historyMode !== 'all' && fresh < Math.min(r.count, total) ? ` · ${Math.min(r.count, total) - fresh} soru en eski çıkanlardan tamamlanır` : '';
    return total < r.count || repeat ? [`${rounds.length > 1 ? `${i + 1}. tur: ` : ''}${total} uygun soru var${settings.historyMode !== 'all' ? ` (${fresh} görülmemiş)` : ''}${repeat}.`] : [];
  });
  return notices.length ? <ul className="rounded-xl bg-white/5 p-3 text-xs text-gold-200">{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul> : null;
}

function DurationPicker({ value, onChange }: { value: Settings['durationSec']; onChange: (d: Settings['durationSec']) => void }) {
  return (
    <div>
      <p className="eyebrow mb-2">Süre (sn)</p>
      <Segmented label="Soru başına süre" value={value} items={DURATIONS_SEC.map((n) => ({ value: n, label: n || '∞' }))} onChange={onChange} />
    </div>
  );
}

function PresetPicker({ value, onChange }: { value: Settings['preset']; onChange: (p: Settings['preset']) => void }) {
  return (
    <div>
      <p className="eyebrow mb-2">Zorluk</p>
      <Segmented label="Zorluk" value={value} items={PRESETS.map((p) => ({ value: p, label: PRESET_LABEL[p], sub: presetSub(p) }))} onChange={onChange} />
      <p className="mt-1.5 text-[11px] text-ink-400">Kolay / orta / zor yüzdesi. Şıklı {POINTS.mcq.easy} / {POINTS.mcq.medium} / {POINTS.mcq.hard}, doğru-yanlış {POINTS.tf.easy} / {POINTS.tf.medium} / {POINTS.tf.hard} puan, zor sorulara +5 sn. Hız puanı etkilemez.</p>
    </div>
  );
}

function GoldenSwitch({ on, onChange, disabledNote }: { on: boolean; onChange: (v: boolean) => void; disabledNote?: string }) {
  return (
    <label className={`flex items-center gap-3 rounded-2xl px-4 py-3 ring-1 ${disabledNote ? 'bg-white/3 ring-white/8' : 'bg-gold-300/6 ring-gold-300/20'}`} aria-disabled={!!disabledNote}>
      <span className="min-w-0 flex-1">
        <span className={`block font-display font-bold ${disabledNote ? 'text-ink-300' : 'text-gold-200'}`}>Altın soru</span>
        <span className="block text-[11px] text-ink-400">{disabledNote ?? `Son soru ${POINTS.golden} puan, orta ya da zor sorudan`}</span>
      </span>
      {/* Son normal tur değilse ayar saklanır ama etkisizdir: anahtar kapalı görünür ve değiştirilemez */}
      <span className={disabledNote ? 'pointer-events-none opacity-35' : ''}>
        <Switch on={disabledNote ? false : on} onChange={onChange} label="Altın soru" />
      </span>
    </label>
  );
}

function SingleSettings({ h, settings }: { h: H; settings: Settings }) {
  return (
    <>
      <PresetPicker value={settings.preset} onChange={(preset) => h.updateSettings({ mode: 'single', preset })} />
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="eyebrow mb-2">Soru</p>
          <Segmented label="Soru sayısı" value={settings.questionCount} items={QUESTION_COUNTS.map((n) => ({ value: n, label: n }))} onChange={(questionCount) => h.updateSettings({ mode: 'single', questionCount })} />
        </div>
        <DurationPicker value={settings.durationSec} onChange={(durationSec) => h.updateSettings({ durationSec })} />
      </div>
      <GoldenSwitch on={settings.golden} onChange={(golden) => h.updateSettings({ mode: 'single', golden })} />
    </>
  );
}

/** Seçili turun ayarları: Klasik/Eğlenceli için zorluk preseti ve altın soru (yalnızca son normal turda geçerli). */
function RoundSettings({ h, settings, sel }: { h: H; settings: Settings; sel: number }) {
  const r = settings.rounds[sel];
  const patch = (p: Partial<Settings['rounds'][number]>) => h.updateSettings({ rounds: settings.rounds.map((x, i) => (i === sel ? { ...x, ...p } : x)) });
  const normal = r && (r.kind === 'classic' || r.kind === 'fun');
  const isLast = sel === lastNormal(settings.rounds);
  return (
    <>
      <div className="flex items-center gap-2.5">
        {r && (studio ? <Glyph name={ROUND_GLYPH[r.kind]} className="text-2xl text-gold-300" /> : <span className="emoji-font text-2xl">{ROUND_STYLE[r.kind].emoji}</span>)}
        <div className="min-w-0">
          <p className="eyebrow">Seçili tur ayarları</p>
          <p className="truncate font-display text-lg font-bold">{r ? `${sel + 1}. tur · ${ROUND_META[r.kind].name}` : '—'}</p>
        </div>
      </div>
      {normal ? (
        <>
          <PresetPicker value={r.preset} onChange={(preset) => patch({ preset })} />
          <GoldenSwitch on={r.golden} onChange={(golden) => patch({ golden })} disabledNote={isLast ? undefined : 'Yalnızca son normal turun son sorusunda geçerli'} />
        </>
      ) : (
        <p className="rounded-2xl bg-white/4 px-4 py-3 text-sm text-ink-300 ring-1 ring-white/8">
          {r?.kind === 'whose' || r?.kind === 'majority' ? r?.kind === 'whose' ? `Zorluk ve altın soru yok; seri etkilenmez. Doğru tahmin ${POINTS.whose.correct} puan, kimse bilemezse sahibine ${POINTS.whose.mystery}.` : `Zorluk ve altın soru yok; seri etkilenmez. En kalabalık grup ${POINTS.majority.top} puan, zirvede eşitlikte ${POINTS.majority.tie}.` : r?.kind === 'number' ? `Zorluk preseti ve altın soru yok. En yakın ${POINTS.number.nearest}, %1 içinde kıl payı ${POINTS.number.close}, tam isabet ${pts(POINTS.number.exact)} puan.` : `Final ayarı yok: 4 tur, deneme başına ${POINTS.final.map(pts).join(' / ')} puan.`}
        </p>
      )}
      {r && r.kind !== 'final' && <DurationPicker value={r.durationSec ?? settings.durationSec} onChange={(durationSec) => patch({ durationSec })} />}
    </>
  );
}

/** Oyuncu adı kesilmez: kutuya sığmazsa yazı boyu küçülür. */
function FitName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = '';
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > base * 0.62) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [name]);
  return (
    <span ref={ref} className="player-chip-name max-w-32 min-w-0 overflow-hidden whitespace-nowrap">
      {name}
    </span>
  );
}

function PlayerChip({
  name,
  connected,
  isOwner,
  onGrant,
  onRevoke,
  onKick,
}: {
  name: string;
  connected: boolean;
  isOwner: boolean;
  onGrant: () => void;
  onRevoke: () => void;
  onKick: () => void;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <li
      className={`anim-pop group flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-1 font-semibold ring-1 ${
        isOwner ? 'bg-gold-300/10 ring-gold-300/50' : 'bg-white/7 ring-white/8'
      } ${connected ? '' : 'opacity-45'}`}
    >
      <Avatar name={name} className="size-8 text-sm" />
      <FitName name={name} />
      {!connected && <span className="text-xs font-medium text-ink-400">çevrimdışı</span>}
      {isOwner ? (
        <>
          <span className="flex items-center gap-1 rounded-full bg-gold-300/18 px-2 py-0.5 text-[10px] font-black tracking-wide text-gold-200 ring-1 ring-gold-300/40" title="Kumanda sahibi">
            <GamepadIcon className="size-3.5" />
            KUMANDA
          </span>
          <button
            type="button"
            onClick={onRevoke}
            aria-label="Kumandayı geri al"
            title={`${name} oyuncusundan kumandayı geri al`}
            className="h-7 rounded-full bg-white/10 px-2.5 text-xs font-bold text-silver-200 ring-1 ring-white/12 hover:bg-white/15"
          >
            Geri al
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onGrant}
          title={`${name} oyuncusuna kumandayı ver`}
          className="flex h-7 items-center gap-1 rounded-full bg-white/8 px-2.5 text-xs font-bold text-gold-200 ring-1 ring-gold-300/30 hover:bg-gold-300/15"
        >
          <GamepadIcon className="size-3.5" />
          Kumandayı ver
        </button>
      )}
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

/** Geri sayım sonunda soru otomatik açılır. */
function Countdown({ view }: { view: Extract<HostView, { phase: 'countdown' }> }) {
  const [deadline] = useState(() => performance.now() + view.remainingMs);
  const left = useSecondsLeft(deadline);
  useEffect(() => preloadFlag(view.preload?.flag), [view.preload?.flag]);
  useEffect(() => preloadImage(view.preload?.image), [view.preload?.image]);
  if (studio) return <StudioCountdown left={left} label={`${view.round ? `${roundLabel(view.round)} · ` : ''}Soru ${questionLabel(view)}`} category={view.categoryName} golden={view.golden} />;
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <p className="eyebrow text-base">
        {view.round ? `${roundLabel(view.round)} · ` : ''}Soru {questionLabel(view)}
      </p>
      <p className="anim-rise mt-3 font-display text-5xl font-bold text-gold-300">{view.categoryName}</p>
      {view.golden && <p className="anim-pop mt-4 rounded-full bg-gradient-to-b from-gold-200 to-gold-400 px-4 py-1.5 text-sm font-black tracking-wide text-night-950">ALTIN SORU · {pts(POINTS.golden)} PUAN</p>}
      <div className="relative mt-10 grid size-56 place-items-center">
        <div className="absolute inset-0 rounded-full border border-gold-300/25" />
        <div className="anim-pulse absolute inset-8 rounded-full bg-gold-300/10 blur-sm" />
        <Snowflake className="anim-spin relative size-24 text-gold-300 [animation-duration:14s]" />
      </div>
      <p className="anim-rise mt-8 text-lg font-semibold text-ink-300">Hazır ol · {Math.max(1, left)}</p>
    </div>
  );
}

function QuestionStage({ h, view, q }: { h: H; view: Extract<HostView, { phase: 'question' | 'reveal' }>; q: QuestionPublic }) {
  // (kök min-h-0: içerik sahneden uzunsa alt çubuk aşağı itilmez, şıklar küçülür)
  const reveal = view.phase === 'reveal';
  const untimed = q.durationMs === 0;
  const left = useSecondsLeft(reveal ? null : h.s.deadline);
  const counts = reveal ? view.counts : null;
  const answered = reveal ? (view.number ? view.number.guesses.length : counts!.reduce((a, b) => a + b, 0)) : h.s.answered.count;
  const visual = q.type === 'flag' || q.type === 'emoji' || q.type === 'lyric';
  const image = q.type === 'image';
  const number = q.type === 'number';
  const explanation = view.phase === 'reveal' ? view.explanation : undefined;
  const answerIndex = view.phase === 'reveal' ? view.answerIndex : -1;
  const [barIn, setBarIn] = useState(false);
  useEffect(() => {
    if (!reveal) return setBarIn(false);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setBarIn(true)));
    return () => cancelAnimationFrame(id);
  }, [reveal]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-stage-phase={view.phase}>
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-bold tracking-[0.18em] text-ink-400 uppercase ${studio ? 'st-q-meta' : ''}`}>
        {q.round && <span className="text-silver-200">{roundLabel(q.round)}</span>}
        <span>Soru {questionLabel(q)}</span>
        <span className="text-gold-300">{q.categoryName}</span>
        <DifficultyBadge difficulty={q.difficulty} golden={q.golden} type={q.type} social={q.social} />
      </div>
      {number && reveal ? (
        // sayı açılışı: soru tek satır, sahne tüm alanı kullanır
        <p className="mt-3 truncate font-display text-[2.2rem] leading-tight font-extrabold" title={q.text} data-number-title>
          {q.text}
        </p>
      ) : studio ? (
        <div key={q.index} className={`st-marquee st-marquee-sm chase mt-4 ${visual || image || number ? '' : 'min-h-[min(30vh,17rem)]'} flex`}>
          <div className="st-board flex flex-1 items-center gap-6 px-8 py-5">
            <h1 className={`anim-rise min-w-0 flex-1 font-display leading-[1.12] font-extrabold text-balance ${visual || image ? 'text-[clamp(1.7rem,2.5vw,2.7rem)]' : 'text-[clamp(2rem,3.1vw,3.4rem)]'}`}>{q.text}</h1>
            <div className="grid size-[6.5rem] shrink-0 place-items-center rounded-[8px] bg-[var(--p-ink)] text-[var(--p-mustard-hi)]">
              {reveal ? (
                <Glyph name="check" className="anim-pop text-5xl text-[#9ff0c9]" label="Cevap açıklandı" />
              ) : untimed ? (
                <span className="font-display text-6xl" aria-label="Süresiz">∞</span>
              ) : (
                <span key="clock" className={`anim-pop font-mono text-[3.2rem] font-extrabold tabular-nums ${left <= 5 ? 'text-[#ff8a7a]' : ''}`}>{left}</span>
              )}
            </div>
          </div>
        </div>
      ) : (
      <div className="mt-5 flex items-start gap-8">
        <div className="min-w-0 flex-1">
          <h1
            key={q.index}
            className={`anim-rise font-display leading-[1.1] font-bold tracking-tight text-balance ${visual ? 'text-[clamp(1.7rem,2.8vw,2.8rem)]' : 'text-[clamp(2rem,3.6vw,3.6rem)]'}`}
          >
            {q.text}
          </h1>
        </div>
        <div className="grid size-28 shrink-0 place-items-center rounded-full bg-night-950/60 ring-1 ring-white/10">
          {reveal ? (
            <span className="anim-pop text-4xl">✓</span>
          ) : untimed ? (
            <span className="font-display text-5xl" aria-label="Süresiz">∞</span>
          ) : (
            <span key="clock" className={`anim-pop font-display text-5xl font-black tabular-nums ${left <= 5 ? 'text-[#ff8a9c]' : ''}`}>{left}</span>
          )}
        </div>
      </div>
      )}
      {visual && (
        <div key={`v${q.index}`} className="anim-pop mt-4 flex justify-center" style={{ animationDelay: '80ms' }}>
          {q.type === 'flag' && q.flag && <Flag code={q.flag} className={studio ? 'h-[min(19vh,12rem)]' : 'h-[clamp(9rem,24vh,16rem)]'} />}
          {q.type === 'emoji' && q.emoji && <EmojiLine text={q.emoji} className={studio ? 'text-[min(10vh,6.5rem)]' : 'text-[clamp(4.5rem,11vh,8rem)]'} />}
          {q.type === 'lyric' && q.lyric && (
            <div className={`w-full max-w-5xl ${studio ? 'py-2' : 'py-6'}`}>
              <LyricQuote text={q.lyric} />
            </div>
          )}
        </div>
      )}
      {!untimed && !(number && reveal) && <TimerBar className="mt-5" deadline={reveal ? null : h.s.deadline} durationMs={q.durationMs} paused={reveal} />}
      {/* Fotoğraf sorusu: solda büyük fotoğraf, sağda şıklar alt alta */}
      {image && q.image && (
        <div className="mt-5 grid min-h-0 flex-1 grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-6">
          <QuestionImage key={`i${q.index}`} src={q.image} focus={q.imageFocus} className={`anim-pop h-full max-h-[36rem] w-full`} />
          <Options q={q} view={view} barIn={barIn} stacked className="min-h-0" />
        </div>
      )}

      {number ? (
        <NumberPanel h={h} view={view} q={q} />
      ) : image ? null : (
        <Options q={q} view={view} barIn={barIn} className="mt-6 min-h-0 flex-1" />
      )}

      {/* alt çubuk sabit yükseklikte: açılışta (buton gidince, açıklama gelince) sahne boyu değişmez */}
      <div className="mt-5 flex min-h-12 items-center justify-between gap-6">
        <div className="flex shrink-0 items-baseline gap-1.5 text-lg font-semibold text-ink-300">
          <span key={answered} className="anim-bump inline-block font-display text-3xl leading-none font-black text-silver-200 tabular-nums">
            {answered}
          </span>
          <span className="font-display text-xl leading-none tabular-nums">/ {view.phase === 'question' ? h.s.answered.total : view.players}</span>
          <span className="ml-1">{number ? 'tahmin etti' : 'cevapladı'}</span>
        </div>
        {/* reveal: doğru cevabın açıklaması tek satır, alt çubukta */}
        {explanation && !number && reveal && (
          <p className="anim-rise flex h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl bg-white/5 px-5 text-lg ring-1 ring-white/10" style={{ animationDelay: '1000ms' }}>
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#22b07d] text-sm font-black text-white">✓</span>
            <span className="shrink-0 font-bold text-silver-200">{q.options[answerIndex]}</span>
            <span className="text-ink-500">·</span>
            <span className="min-w-0 truncate text-ink-300" title={explanation}>
              {explanation}
            </span>
          </p>
        )}
        {!reveal && <button type="button" disabled={!h.s.connected} className="btn-gold h-12 rounded-xl px-5" onClick={() => void h.closeAnswers(view.stepId)}>Cevapları kapat</button>}
      </div>
    </div>
  );
}

/** Şık kartları (reveal'de doğru şık ve dağılım). `stacked`: tek sütun (fotoğraf yanında). */
function Options({ q, view, barIn, stacked = false, className = '' }: { q: QuestionPublic; view: Extract<HostView, { phase: 'question' | 'reveal' }>; barIn: boolean; stacked?: boolean; className?: string }) {
  const reveal = view.phase === 'reveal';
  const counts = reveal ? view.counts : null;
  const maxCount = counts ? Math.max(1, ...counts) : 1;
  const tf = q.type === 'tf';
  const visual = q.type !== 'mcq' && q.type !== 'tf';
  if (studio) return <DeskOptions q={q} view={view} barIn={barIn} stacked={stacked} className={className} />;
  return (
    <div className={`grid gap-4 ${stacked ? 'grid-cols-1 grid-rows-4' : 'grid-cols-2'} ${className}`}>
        {q.options.map((opt, i) => {
          const vi = visualIndex(q.type, i);
          const a = ANSWERS[vi]!;
          const correct = reveal && i === (view as { answerIndex: number }).answerIndex;
          const dim = reveal && !correct;
          return (
            // Dış katman giriş animasyonu; iç katman reveal soldurması (animasyon fill'i inline opacity'yi ezmesin)
            <div key={`${q.index}-${i}`} className="anim-rise relative flex" style={{ animationDelay: `${i * 60}ms`, zIndex: correct ? 1 : 0 }}>
              <div
                className={`relative flex flex-1 items-center overflow-hidden rounded-[1.75rem] ${tf ? 'min-h-40 flex-col justify-center gap-3 px-8 text-center' : visual ? 'min-h-20 gap-5 px-7' : 'min-h-28 gap-5 px-7'}`}
                style={{
                  background: `linear-gradient(160deg, color-mix(in oklab, ${a.color} 100%, white 6%), color-mix(in oklab, ${a.color} 80%, black))`,
                  color: a.ink,
                  opacity: dim ? 0.35 : 1,
                  transform: correct ? 'scale(1.03)' : dim ? 'scale(0.98)' : 'none',
                  transition: 'opacity 450ms ease, transform 550ms var(--ease-spring)',
                  boxShadow: correct ? `0 0 0 4px rgb(255 255 255 / .9), 0 30px 60px -20px ${a.color}` : `inset 0 -5px 0 rgb(0 0 0 / .18)`,
                }}
              >
                <Shape i={vi} className={`shrink-0 ${tf ? 'size-16' : 'size-11'}`} />
                <span className={`leading-tight font-bold ${tf ? 'font-display text-[clamp(2.2rem,3.6vw,3.4rem)]' : 'flex-1 text-[clamp(1.25rem,2vw,2rem)]'}`}>{opt}</span>
                {counts && (
                  <>
                    <span className={`anim-pop font-display text-4xl font-black tabular-nums ${tf ? 'absolute top-4 left-6' : ''}`} style={{ animationDelay: `${200 + i * 60}ms` }}>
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
  );
}

/** Sayı tahmini: soru sırasında tahminler gizli; reveal'de sayı doğrusu. */
/** Sayı tahmini: soru sırasında kapalı kartlar (tahmin gelenin ampulü yanar), açılışta sayaç sahnesi. */
function NumberPanel({ h, view, q }: { h: H; view: Extract<HostView, { phase: 'question' | 'reveal' }>; q: QuestionPublic }) {
  if (view.phase === 'reveal' && view.number) return <NumberScene reveal={view.number} studio={studio} />;
  const roster = q.tiebreak ? h.s.roster.filter((p) => q.tiebreak!.includes(p.id)) : h.s.roster.filter((p) => p.connected);
  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <p className="text-center text-2xl font-bold text-ink-300">
        {q.tiebreak ? 'Finale kalmak için son tahmin · en yakın kalır, puan değişmez' : `Tahminini telefonuna yaz · ${q.kind === 'year' ? 'cevap bir yıl' : q.unit ? `birim: ${q.unit}` : 'cevap bir sayı'} · en yakın kazanır, tam isabet ${pts(POINTS.number.exact)} puan`}
      </p>
      <NumberWaiting roster={roster} guessed={h.s.answered.ids ?? []} />
    </div>
  );
}

function Standings({ view }: { view: Extract<HostView, { phase: 'leaderboard' }> }) {
  const finalists = view.finalists?.map((id) => view.top.find((r) => r.id === id)?.nickname ?? '').filter(Boolean);
  return (
    <div className={`mx-auto flex min-h-0 w-full flex-1 flex-col ${studio ? (view.top.length > 16 ? 'max-w-none' : view.top.length > 8 ? 'max-w-[96rem]' : 'max-w-[80rem]') : 'max-w-3xl'}`}>
      <DiscussionStrip recap={view.recap} />
      <div className={`anim-rise text-center ${studio && view.top.length > 5 ? 'st-lb-title-tight' : ''}`}>
        <p className="eyebrow text-sm">{view.headline ? (view.roundEnd ? 'Genel sıralama · ' : 'Sıralama · ') : ''}{view.roundEnd && view.round ? `${roundLabel(view.round)} bitti` : `${view.round ? `${roundLabel(view.round)} · ` : ''}${questionLabel(view)} soru sonrası`}</p>
        <div className="mt-2">
          <AnnouncerTitle h={view.headline} fallback={view.roundEnd ? 'Genel sıralama' : 'Sıralama'} delayMs={1500} maxPx={studio ? (view.top.length > 8 ? 56 : 64) : 48} minPx={studio ? 30 : 28} />
        </div>
      </div>
      <div className={studio ? 'mt-4 min-h-0 flex-1' : 'mt-10 min-h-0 flex-1 overflow-y-auto'}>
        {studio ? <FlapBoard rows={view.top} /> : <Leaderboard rows={view.top} />}
      </div>
      {finalists && finalists.length === 2 && (
        <p className="anim-rise mt-3 shrink-0 text-center text-xl font-semibold text-ink-300" style={{ animationDelay: '900ms' }}>
          <Glyph name="crown" className="text-gold-300" /> Finale kalanlar: <span className="font-display font-bold text-gold-300">{finalists.join(' & ')}</span>
        </p>
      )}
      <div className="flex shrink-0 items-center justify-between gap-6 pt-3 pb-1 text-ink-400">
        <span className="ml-auto shrink-0 font-semibold">{{ podium: 'Podyum', round: 'Sıradaki tur', tiebreak: 'Final elemesi', question: 'Sonraki soru' }[view.next]} için Devam'a bas</span>
      </div>
    </div>
  );
}

function Final({ h, view }: { h: H; view: Extract<HostView, { phase: 'podium' }> }) {
  const [fire, setFire] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setFire(Date.now()), studio ? STUDIO_PODIUM_FIRST_MS : PODIUM_FIRST_MS);
    return () => clearTimeout(t);
  }, []);
  const rest = view.ranking.slice(3);
  if (studio) return <StudioFinal h={h} view={view} fire={fire} />;
  return (
    <div className="flex flex-1 flex-col items-center">
      <Confetti fire={fire} />
      <p className="eyebrow anim-rise text-sm">Oyun bitti</p>
      <h1 className="anim-rise mt-2 font-display text-6xl font-bold tracking-tight">
        {view.finalTie ? (
          <>
            Yılın <span className="gold-text">şampiyonları</span>
          </>
        ) : (
          <>
            Yılın <span className="gold-text">şampiyonu</span>
          </>
        )}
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

// ------------------------------------------------------------------ final

function FinalStage({ h, view }: { h: H; view: Extract<HostView, { final: unknown }> }) {
  const f = view.final;
  if (view.phase === 'final-tie') return <TieScreen final={f} />;
  const picking = view.phase === 'final-board';
  const active = picking ? f.picker : view.phase === 'final-reveal' ? (f.winner ?? undefined) : f.attempter;
  const label = picking ? 'kategori seçiyor' : view.phase === 'final-reveal' ? (f.winner ? `+${f.gained}` : undefined) : `${f.attempt + 1}. deneme`;
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex items-center justify-between">
        <p className="eyebrow text-sm">
          Final · Tur {f.turn + 1} / {f.turns}
          {f.question && <span className="ml-3 text-gold-300">{f.question.categoryName}</span>}
        </p>
        {!picking && <AttemptLadder final={f} />}
      </div>
      <FinalScores final={f} active={active} label={label} />
      {picking ? (
        <div className="flex flex-1 flex-col justify-center gap-8">
          <h1 className="anim-rise text-center font-display text-5xl font-bold tracking-tight">
            <Glyph name="target" className="text-gold-300" /> <span className="gold-text">{finalName(f, f.picker)}</span>, kategorini seç!
          </h1>
          <FinalBoard final={f} onPick={(id) => void h.finalPick(id)} />
          <p className="text-center text-sm text-ink-400">Finalist telefonundan seçer. Telefonu yoksa bir kategoriye tıklayıp onun yerine seçebilirsin.</p>
        </div>
      ) : (
        <FinalQuestion h={h} view={view} />
      )}
    </div>
  );
}

function FinalQuestion({ h, view }: { h: H; view: Extract<HostView, { final: unknown }> }) {
  const f = view.final;
  const reveal = view.phase === 'final-reveal';
  const judge = view.phase === 'final-judge';
  return (
    <div className="flex flex-1 flex-col items-center gap-6 text-center">
      {f.question && (
        <h2 key={f.question.text} className="anim-rise max-w-5xl font-display text-[clamp(2rem,3.2vw,3.2rem)] leading-tight font-bold text-balance">
          {f.question.text}
        </h2>
      )}
      {f.hint && <HintBoxes key={`h${f.attempt}${reveal}`} cells={f.hint} tone={reveal ? 'answer' : 'idle'} />}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
        {view.phase === 'final-say' && <SayBanner key={`say${f.attempt}`} name={finalName(f, f.attempter)} />}
        {judge && <TypedReveal typed={f.typed} verdict={!!f.verdict} overridden={f.overridden} />}
        {reveal && (
          <div className="anim-pop flex flex-col items-center gap-3">
            {f.winner ? (
              <p className="font-display text-5xl font-black">
                <span className="text-[#3ddc97]">✓ {finalName(f, f.winner)}</span> <span className="gold-text">+{formatScore(f.gained ?? 0)}</span>
              </p>
            ) : (
              <p className="font-display text-4xl font-bold text-ink-300">Kimse bilemedi. Doğru cevap:</p>
            )}
            {!f.winner && <p className="font-display text-6xl font-black gold-text">{f.answer}</p>}
          </div>
        )}
      </div>
      <Tries final={f} />
      {(view.phase === 'final-say' || judge) && (
        <div className="flex w-full items-center justify-between gap-4">
          <span className="text-sm text-ink-400">
            {view.phase === 'final-say' ? `Sıra ${finalName(f, f.attempter)}'de: söyledikten sonra telefonuna yazacak.` : 'Otomatik kontrol: büyük/küçük harf, Türkçe karakter ve noktalama yok sayılır.'}
          </span>
          <OverrideButtons
            key={view.stepId}
            answered={judge && f.typed !== undefined}
            disabled={!h.s.connected}
            onDecide={(accept) => void h.finalOverride(accept, view.stepId)}
          />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ stüdyo teması

/** Şıklar yarışmacı kürsüleri: renk + şekil + harf (telefondaki tuşlarla aynı). */
/** Cevap açılışı (studio): client/lib/reveal.ts (zaman çizelgesi ve kürsü durumu). */
export { REVEAL_TIMING };

/** Işık anı: reveal başladıktan darkMs sonra (hareket azaltılmışsa hemen). */
function useRevealLit(reveal: boolean, key: string): boolean {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (!reveal) return setLit(false);
    if (reduce) return setLit(true);
    setLit(false);
    const t = setTimeout(() => setLit(true), REVEAL_TIMING.darkMs);
    return () => clearTimeout(t);
  }, [reveal, key, reduce]);
  return reveal && lit;
}

function DeskOptions({ q, view, barIn, stacked, className }: { q: QuestionPublic; view: Extract<HostView, { phase: 'question' | 'reveal' }>; barIn: boolean; stacked: boolean; className: string }) {
  const reveal = view.phase === 'reveal';
  const lit = useRevealLit(reveal, `${q.index}`);
  const counts = reveal ? view.counts : null;
  const maxCount = counts ? Math.max(1, ...counts) : 1;
  const tf = q.type === 'tf';
  const compact = q.type !== 'mcq' && q.type !== 'tf';
  const answerIndex = reveal ? (view as { answerIndex: number }).answerIndex : undefined;
  return (
    <div style={{ gridAutoRows: '1fr' }} className={`grid min-h-0 gap-x-6 ${stacked ? 'st-stacked grid-cols-1 grid-rows-[repeat(4,minmax(0,1fr))] gap-y-4' : tf ? 'grid-cols-2 gap-y-6' : 'grid-cols-2 gap-y-7'} ${className}`}>
      {q.options.map((opt, i) => {
        const vi = visualIndex(q.type, i);
        const a = ANSWERS[vi]!;
        // doğru şık bilgisi yalnız ışık anında stile yansır (deskState testli)
        const state = deskState(i, answerIndex, lit);
        return (
          <div key={`${q.index}-${i}`} className="anim-rise flex" style={{ animationDelay: `${i * 70}ms` }}>
            <div className={`st-desk st-tone-${vi} flex-1 ${compact ? 'st-desk-compact' : ''} ${reveal ? 'revealing' : ''} ${deskClass(state)}`} data-desk-state={state}>
              <span className="st-desk-top" aria-hidden />
              <div className={`st-desk-front ${tf ? 'min-h-[min(24vh,13rem)] justify-center' : compact ? '' : 'min-h-[min(15vh,8.5rem)]'}`}>
                {/* harf açılışta gizlenir: oy sayısı sağda tek başına */}
                {!tf && !reveal && <span className="st-desk-letter" aria-hidden>{a.letter}</span>}
                <span className="st-desk-id" aria-hidden>
                  {state === 'win' ? <span className="st-desk-check">✓</span> : <Shape i={vi} className="st-desk-shape size-9" />}
                </span>
                <span className={`st-desk-text ${tf ? 'flex-none text-[clamp(2.4rem,3.6vw,3.6rem)]' : compact ? 'text-[clamp(1.35rem,1.75vw,2rem)]' : 'text-[clamp(1.5rem,2.05vw,2.35rem)]'}`}>{opt}</span>
                {/* Oy kutusu soru sırasında da yer tutar (görünmez): açılışta şık yazısı ve kürsü boyu değişmez */}
                <span className={`st-desk-count text-[2rem] ${counts ? 'st-count-in' : 'invisible'}`} style={counts ? { animationDelay: `${REVEAL_TIMING.countsMs + i * 40}ms` } : undefined} aria-hidden={!counts}>
                  {counts ? counts[i] : 0}
                </span>
                {counts && (
                  <span className="st-desk-bar" aria-hidden>
                    <span style={{ transform: `scaleX(${barIn ? counts[i]! / maxCount : 0})`, transition: `transform ${REVEAL_TIMING.barMs}ms var(--ease-out-expo) ${REVEAL_TIMING.countsMs + i * 40}ms` }} />
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function StudioFinal({ h, view, fire }: { h: H; view: Extract<HostView, { phase: 'podium' }>; fire: number }) {
  const rest = view.ranking.slice(3);
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center">
      <Confetti fire={fire} />
      <span className="st-plate anim-rise text-[1.2rem]">
        <span className="lamp st-round" />
        Oyun bitti · canlı yayın
      </span>
      <h1 className="anim-rise mt-2 font-display text-[3.2rem] leading-none font-black" style={{ fontStretch: '125%' }}>
        Yılın <span className="text-gold-300">{view.finalTie ? 'şampiyonları' : 'şampiyonu'}</span>
      </h1>
      <Quip text={view.quip} size="lg" delayMs={STUDIO_PODIUM_FIRST_MS} className="mt-2" />
      <div className="mt-3">
        <StudioPodium ranking={view.ranking} />
      </div>
      {rest.length > 0 && (
        // 4. sıradan sonrası: herkes, kaydırmadan (yüksekliğe sığar)
        <div className={`anim-rise mt-4 min-h-0 w-full flex-1 pb-4 ${rest.length > 16 ? '' : 'max-w-6xl'}`} style={{ animationDelay: `${STUDIO_PODIUM_FIRST_MS + 400}ms` }}>
          <FlapBoard rows={rest} compact />
        </div>
      )}
      <div className="fixed top-[6.2rem] right-8 z-10 flex gap-4">
        <button className="btn-ghost h-14 px-7 text-lg" onClick={() => void h.again(false)}>
          Lobiye dön
        </button>
        <button className="btn-gold h-14 px-8 text-lg" onClick={() => void h.again(true)}>
          Tekrar oyna
        </button>
      </div>
    </div>
  );
}
