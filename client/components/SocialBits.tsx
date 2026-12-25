// Sosyal turlar (Kim Yazdı? · Çoğunluk Kazanır): host sahnesi, telefon soru/cevap/sonuç ekranları ve kişisel soru formu.
// Tema bağımsız: ortak sınıflar (glass, btn-gold, field, eyebrow) iki temada da çalışır; stüdyoda yalnız renkler değişir.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { choiceFromKey, useArrowNav, useFinePointer, useKeys } from '../lib/keys';
import { WHOSE_ANSWER_MAX, questionLabel, type HostView, type PlayerView, type QuestionPublic, type SocialLobby, type WhoseMe } from '../../shared/protocol';
import { Avatar } from './Avatar';
import { CountUp } from './CountUp';
import { ANSWERS, Shape } from './Shapes';
import { TimerBar } from './TimerBar';
import { Glyph } from './Glyph';
import { roundLabel } from './RoundBits';
import { formatScore } from '../lib/format';
import { POINTS } from '../../shared/points';
import { FitZoom } from './FitZoom';
import { useSecondsLeft } from '../lib/time';

export const isSocialQ = (q?: QuestionPublic | null): boolean => q?.type === 'whose' || q?.type === 'majority';

/** Şık kişi mi (Kim Yazdı? ve "Aramızda kim?") yoksa 4 renkli şık mı. */
const choicesOf = (q: QuestionPublic) => (q.social && 'choices' in q.social ? q.social.choices : undefined);

// ------------------------------------------------------------------ host

type StageView = Extract<HostView, { phase: 'question' | 'reveal' }>;

/** Açılışta önce kimin kimi seçtiği, kısa bir süre sonra gerçek sahip / kazanan grup. */
function useStage2(reveal: boolean, ms = 1600) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!reveal) return setOn(false);
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [reveal, ms]);
  return on;
}

export function SocialStage({
  view,
  q,
  deadline,
  answered,
  connected,
  onClose,
  onSkip,
}: {
  view: StageView;
  q: QuestionPublic;
  deadline: number | null;
  answered: { count: number; total: number };
  connected: boolean;
  onClose: () => void;
  onSkip: () => void;
}) {
  const reveal = view.phase === 'reveal';
  const social = reveal ? view.social : undefined;
  const stage2 = useStage2(reveal);
  const left = useSecondsLeft(reveal ? null : deadline);
  const untimed = q.durationMs === 0;
  const whose = q.social?.kind === 'whose' ? q.social : null;
  const people = choicesOf(q);
  const picks = social?.kind === 'whose' ? social.picks : null;
  const groups = social?.kind === 'majority' ? social.groups : null;
  const winners = social?.kind === 'majority' ? social.winners : [];
  const ownerIdx = view.phase === 'reveal' && social?.kind === 'whose' && !social.skipped ? view.answerIndex : -1;
  const count = reveal ? (picks ? picks.length : (groups ?? []).reduce((s, g) => s + g.length, 0)) : answered.count;
  const many = q.options.length > 4;

  let banner: string | null = null;
  if (social?.kind === 'whose') {
    if (social.skipped) banner = 'Bu cevap geçildi · kimse puan almadı';
    else if (stage2) banner = social.mystery ? `Kimse bilemedi! ${social.ownerNickname} gizem bonusu alıyor · +${POINTS.whose.mystery}` : `Yazan: ${social.ownerNickname}`;
  } else if (social?.kind === 'majority' && stage2) {
    banner = !winners.length ? 'Herkes farklı düşündü · puan yok' : winners.length > 1 ? `Zirvede eşitlik · kazanan gruplara +${POINTS.majority.tie}` : `Çoğunluk bu! · +${POINTS.majority.top}`;
  }

  return (
    <div className="social-stage flex min-h-0 flex-1 flex-col" data-social={q.type}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-2xl font-bold tracking-[0.12em] text-ink-400 uppercase">
        {q.round && <span className="text-silver-200">{roundLabel(q.round)}</span>}
        <span>Soru {questionLabel(q)}</span>
        {q.social?.kind === 'majority' && q.social.among && <span className="text-gold-300">Aramızda kim?</span>}
        {banner && <span className="anim-pop ml-auto rounded-2xl bg-gold-300/15 px-5 py-2 font-display text-[1.9rem] font-bold tracking-normal text-gold-200 normal-case ring-1 ring-gold-300/30" data-social-banner>{banner}</span>}
      </div>
      <div className="mt-4 flex items-start gap-8">
        <h1 key={q.index} className="anim-rise min-w-0 flex-1 font-display text-[clamp(2rem,3.4vw,3.4rem)] leading-[1.1] font-bold tracking-tight text-balance">
          {q.text}
        </h1>
        <div className="grid size-28 shrink-0 place-items-center rounded-full bg-night-950/60 ring-1 ring-white/10">
          {reveal ? <Glyph name="check" className="anim-pop text-5xl" /> : untimed ? <span className="font-display text-5xl">∞</span> : <span className={`font-display text-5xl font-black tabular-nums ${left <= 5 ? 'text-[#ff8a9c]' : ''}`}>{left}</span>}
        </div>
      </div>
      {whose && (
        <blockquote key={`a${q.index}`} className={`social-answer anim-pop rounded-[1.75rem] bg-white/8 text-center font-display leading-tight font-bold ring-1 ring-white/15 ${reveal ? 'mt-3 px-6 py-3 text-[clamp(1.8rem,3vw,3rem)]' : 'mt-5 px-8 py-6 text-[clamp(2.2rem,4vw,4rem)]'}`}>
          “{whose.answer}”
        </blockquote>
      )}
      {!untimed && <TimerBar className="mt-5" deadline={reveal ? null : deadline} durationMs={q.durationMs} paused={reveal} />}

      {people ? (
        <PeopleStage q={q} people={people} reveal={reveal} stage2={stage2} picks={picks} groups={groups} winners={winners} ownerIdx={ownerIdx} />
      ) : (
      <FitZoom className={`flex min-h-0 flex-1 flex-col ${reveal ? 'mt-4' : 'mt-6'}`} deps={`g${reveal}-${stage2}`}>
      <div className={`grid content-start ${reveal ? 'gap-3' : 'gap-4'} ${many ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {q.options.map((opt, i) => {
          const person = (people as { nickname: string }[] | undefined)?.[i];
          const chosen = picks ? picks.filter((p) => p.choice === i) : (groups?.[i] ?? []);
          const win = stage2 && (ownerIdx === i || winners.includes(i));
          const dim = stage2 && (ownerIdx >= 0 || winners.length > 0) && !win;
          const a = !person ? ANSWERS[i % 4]! : null;
          return (
            <div
              key={`${q.index}-${i}`}
              className={`anim-rise relative flex flex-col justify-center rounded-[1.6rem] ${reveal ? 'min-h-20 gap-2 px-5 py-3' : 'min-h-24 gap-3 px-6 py-4'} ${person ? 'bg-white/8 ring-1 ring-white/12' : ''}`}
              style={{
                animationDelay: `${i * 50}ms`,
                ...(a ? { background: `linear-gradient(160deg, ${a.color}, color-mix(in oklab, ${a.color} 80%, black))`, color: a.ink } : {}),
                opacity: dim ? 0.4 : 1,
                transform: win ? 'scale(1.03)' : 'none',
                boxShadow: win ? '0 0 0 4px rgb(255 255 255 / .9)' : undefined,
                transition: 'opacity 450ms ease, transform 550ms var(--ease-spring)',
              }}
            >
              <div className="flex items-center gap-4">
                {person ? <Avatar name={person.nickname} className="size-12 shrink-0 text-2xl" /> : <Shape i={i % 4} className="size-10 shrink-0" />}
                <span className="min-w-0 flex-1 text-[clamp(1.5rem,2vw,2.1rem)] leading-tight font-bold break-words">{opt}</span>
                {reveal && <span className="anim-pop font-display text-4xl font-black tabular-nums">{chosen.length}</span>}
                {win && <span className="anim-pop rounded-full bg-white px-3 py-1 text-2xl font-black text-night-950">{ownerIdx === i ? 'YAZAN' : 'ÇOĞUNLUK'}</span>}
              </div>
              {reveal && chosen.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {chosen.map((p, k) => (
                    <span key={p.id} className="anim-pop inline-flex items-center gap-2 rounded-full bg-black/25 py-1 pr-3 pl-1 text-2xl font-semibold" style={{ animationDelay: `${250 + k * 70}ms` }}>
                      <Avatar name={p.nickname} className="size-9 text-xl" />
                      {p.nickname}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      </FitZoom>
      )}

      {!reveal && (
      <div className="mt-5 flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-2 text-2xl font-semibold text-ink-300">
          <span className="font-display text-4xl font-black text-silver-200 tabular-nums">{count}</span>
          <span className="font-display tabular-nums">/ {answered.total}</span>
          <span>{whose ? 'tahmin etti' : 'seçti'}</span>
        </div>
        {!reveal && (
          <div className="flex gap-3">
            {whose && (
              <button type="button" disabled={!connected} className="btn-ghost h-14 rounded-xl px-5 text-2xl" onClick={onSkip}>
                Bu cevabı geç
              </button>
            )}
            <button type="button" disabled={!connected} className="btn-gold h-14 rounded-xl px-5 text-2xl" onClick={onClose}>
              Cevapları kapat
            </button>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

/**
 * Kişi soruları (Kim Yazdı?, "Aramızda kim?"): adaylar odadaki herkes, alfabetik.
 * Soru sırasında isim ızgarası; sonuçta oy alanlar (ve açılınca cevabı yazan) büyük kartta, oy verenlerin adlarıyla;
 * oy almayanlar altta tek satır. Cevabı yazan, sahibi açıklanmadan önce büyük kartta ayrıca gösterilmez.
 */
function PeopleStage({
  q,
  people,
  reveal,
  stage2,
  picks,
  groups,
  winners,
  ownerIdx,
}: {
  q: QuestionPublic;
  people: { id: string; nickname: string }[];
  reveal: boolean;
  stage2: boolean;
  picks: { id: string; nickname: string; choice: number }[] | null;
  groups: { id: string; nickname: string }[][] | null;
  winners: number[];
  ownerIdx: number;
}) {
  const n = people.length;
  if (!reveal) {
    const cols = n <= 6 ? 2 : n <= 12 ? 3 : n <= 20 ? 4 : 5;
    return (
      <FitZoom className="mt-5 flex min-h-0 flex-1 flex-col" deps={`q${n}`}>
      <div className="grid content-start gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} data-people={n}>
        {people.map((p, i) => (
          <div key={p.id} className="anim-rise flex min-w-0 items-center gap-3 rounded-2xl bg-white/8 px-4 py-2.5 ring-1 ring-white/12" style={{ animationDelay: `${i * 30}ms` }}>
            <Avatar name={p.nickname} className="size-10 shrink-0 text-xl" />
            <span className={`min-w-0 flex-1 leading-tight font-bold break-words ${n > 12 ? 'text-[1.5rem]' : 'text-[1.8rem]'}`}>{p.nickname}</span>
          </div>
        ))}
      </div>
      </FitZoom>
    );
  }
  const votesOf = (i: number) => (picks ? picks.filter((p) => p.choice === i) : (groups?.[i] ?? []));
  const big = people.map((p, i) => ({ p, i, votes: votesOf(i) })).filter(({ i, votes }) => votes.length > 0 || (stage2 && ownerIdx === i));
  const rest = people.filter((_, i) => !big.some((b) => b.i === i));
  const k = big.length;
  const cols = k <= 2 ? Math.max(1, k) : k <= 6 ? 3 : 4;
  const dense = k > 6;
  return (
    <FitZoom className="mt-4 flex min-h-0 flex-1 flex-col" deps={`${k}-${stage2}-${rest.length}`}>
    <div className="flex flex-col gap-3" data-people-result={k}>
      <div className="grid min-h-0 content-start gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {big.map(({ p, i, votes }, idx) => {
          const win = stage2 && (ownerIdx === i || winners.includes(i));
          const dim = stage2 && (ownerIdx >= 0 || winners.length > 0) && !win;
          return (
            <div
              key={p.id}
              className={`anim-rise flex min-w-0 flex-col gap-2 rounded-[1.4rem] bg-white/10 ring-1 ring-white/14 ${dense ? 'px-4 py-2.5' : 'px-5 py-3'}`}
              style={{ animationDelay: `${idx * 50}ms`, opacity: dim ? 0.45 : 1, boxShadow: win ? '0 0 0 4px rgb(255 255 255 / .9)' : undefined, transition: 'opacity 450ms ease' }}
              data-people-card
            >
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={p.nickname} className={`shrink-0 ${dense ? 'size-9 text-lg' : 'size-11 text-2xl'}`} />
                <span className={`min-w-0 flex-1 leading-tight font-bold break-words ${dense ? 'text-[1.45rem]' : 'text-[1.9rem]'}`}>{p.nickname}</span>
                <span className={`anim-pop font-display font-black tabular-nums ${dense ? 'text-3xl' : 'text-4xl'}`}>{votes.length}</span>
              </div>
              {win && <span className="anim-pop self-start rounded-full bg-white px-3 py-0.5 text-xl font-black text-night-950">{ownerIdx === i ? 'YAZAN' : 'ÇOĞUNLUK'}</span>}
              {votes.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {votes.map((v, j) => (
                    <span key={v.id} className={`anim-pop inline-flex min-w-0 items-center gap-1.5 rounded-full bg-black/25 py-0.5 pr-2.5 pl-0.5 font-semibold ${dense ? 'text-[1.1rem]' : 'text-[1.35rem]'}`} style={{ animationDelay: `${250 + j * 50}ms` }}>
                      <Avatar name={v.nickname} className={dense ? 'size-6 text-xs' : 'size-7 text-sm'} />
                      <span className="min-w-0 break-words">{v.nickname}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rest.length > 0 && (
        <p className="anim-rise shrink-0 rounded-2xl bg-white/5 px-5 py-2 text-[1.35rem] leading-snug text-ink-300 ring-1 ring-white/10" style={{ animationDelay: '400ms' }} data-people-rest>
          <span className="font-bold text-silver-200">Oy almayan:</span> {rest.map((p) => p.nickname).join(' · ')}
        </p>
      )}
    </div>
    </FitZoom>
  );
}


/** Host lobisi: Kim Yazdı? planlıysa "8/10 kişi yazdı" (cevaplar asla görünmez). */
export function WhoseCounter({ social }: { social?: SocialLobby }) {
  if (!social?.whose) return null;
  const { written, of } = social.whose;
  return (
    <p className="rounded-2xl bg-white/5 px-4 py-3 text-lg font-semibold text-ink-300 ring-1 ring-white/10" data-whose-counter>
      <span className="text-silver-200">Kim Yazdı?</span> · <span className="font-display text-2xl font-bold text-gold-300 tabular-nums">{written}/{of}</span> kişi yazdı
    </p>
  );
}

// ------------------------------------------------------------------ telefon

/** Soru ekranı: tek dokunuşla cevap; isim şıkları boş alanı doldurur. */
export function SocialQuestionPhone({ view, q, onAnswer }: { view: Extract<PlayerView, { phase: 'question' }>; q: QuestionPublic; onAnswer: (i: number) => void }) {
  const people = choicesOf(q);
  const whose = q.social?.kind === 'whose' ? q.social : null;
  const n = q.options.length;
  const fine = useFinePointer();
  const list = useRef<HTMLDivElement>(null);
  const cols = people && n > 6 ? 2 : 1;
  // Kim Yazdı?: kendi adın "Sen" diye görünür, seçilemez. Çoğunlukta kendini seçebilirsin.
  const selfIdx = whose && people ? people.findIndex((p) => p.id === view.me.id) : -1;
  const pick = (i: number) => {
    if (i === selfIdx) return;
    onAnswer(i);
  };
  // Klavye: kişi sorusunda 1–9 ilk dokuz aday; şıklı soruda A–D / 1–4. Ok tuşları + Enter hepsinde.
  useKeys((e) => {
    if (people) {
      if (/^[1-9]$/.test(e.key)) {
        const i = Number(e.key) - 1;
        if (i < n && i !== selfIdx) return pick(i), true;
        return true;
      }
      return;
    }
    const i = choiceFromKey(e, n);
    if (i !== null) return pick(i), true;
  });
  useArrowNav(list, true, cols);
  const [more, setMore] = useState(false);
  const [maxH, setMaxH] = useState<number | undefined>(undefined);
  // aday listesi ekranın (ve kumanda çubuğunun) üstünde biter; fazlası liste içinde kayar (boyamadan önce ölçülür)
  useLayoutEffect(() => {
    if (!people) return;
    const fit = () => {
      const el = list.current;
      if (!el) return;
      const bar = document.querySelector('[data-remote-bar]')?.firstElementChild?.getBoundingClientRect();
      const bottom = (bar ? bar.top : (window.visualViewport?.height ?? innerHeight)) - 12;
      setMaxH(Math.max(160, Math.floor(bottom - el.getBoundingClientRect().top - 22 - (fine ? 24 : 0))));
    };
    fit();
    const t = setTimeout(fit, 450);
    window.addEventListener('resize', fit);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', fit);
    };
  }, [people, n, fine, view.remote?.id]);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const on = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    on();
    el.addEventListener('scroll', on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', on);
      ro.disconnect();
    };
  }, [n]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 py-2">
      {view.me.mine && (
        <p className="anim-pop rounded-2xl bg-gold-300/18 px-4 py-2.5 text-center font-display text-lg font-bold text-gold-200 ring-1 ring-gold-300/35" data-mine>
          Bu senin, belli etme!
        </p>
      )}
      <h1 className="anim-rise line-clamp-3 font-display text-[clamp(1.3rem,6vw,1.7rem)] leading-tight font-semibold text-balance">{q.text}</h1>
      {whose && <blockquote className="anim-pop line-clamp-3 rounded-2xl bg-white/8 px-4 py-3 text-center text-xl font-bold ring-1 ring-white/12">“{whose.answer}”</blockquote>}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={list}
          className={`social-choices grid min-h-0 flex-1 gap-2.5 overscroll-contain ${people ? 'content-start overflow-y-auto pr-1 [scrollbar-color:var(--p-mustard,#e9b949)_transparent] [scrollbar-width:thin]' : ''}`}
          style={people ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, maxHeight: maxH } : { gridTemplateRows: `repeat(${n}, minmax(0, 1fr))` }}
          data-candidates={people ? n : undefined}
        >
          {q.options.map((opt, i) => {
            const person = people?.[i];
            const self = i === selfIdx;
            const a = !person ? ANSWERS[i % 4]! : null;
            return (
              <button
                key={i}
                type="button"
                disabled={self}
                aria-disabled={self || undefined}
                onPointerDown={(e) => (e.pointerType !== 'mouse' || e.button === 0) && pick(i)}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
                    e.preventDefault();
                    pick(i);
                  }
                }}
                className={`flex items-center gap-2.5 rounded-2xl text-left font-bold active:scale-[0.97] ${person ? `min-h-14 bg-white/8 px-3 ring-1 ring-white/14 focus-visible:ring-2 focus-visible:ring-gold-300 ${cols > 1 ? 'text-base' : 'text-lg'}` : 'min-h-12 px-4 text-lg'} ${self ? 'opacity-45' : ''}`}
                style={a ? { background: `linear-gradient(160deg, ${a.color}, color-mix(in oklab, ${a.color} 82%, black))`, color: a.ink } : undefined}
                data-self={self || undefined}
              >
                {person ? <Avatar name={person.nickname} className="size-8 shrink-0 text-sm" /> : <Shape i={i % 4} className="size-7 shrink-0" />}
                <span className="min-w-0 flex-1 leading-tight break-words">{self ? 'Sen' : opt}</span>
                {person && fine && i < 9 && !self && <kbd className="shrink-0 rounded bg-black/20 px-1.5 text-[11px] text-ink-300">{i + 1}</kbd>}
              </button>
            );
          })}
        </div>
        {people && (
          // listenin altında (üstüne binmez): kaydırılabildiği belli olsun
          <p className={`h-5 shrink-0 text-center text-xs font-bold text-silver-200 ${more ? '' : 'invisible'}`} data-scroll-more aria-hidden={!more}>
            ▼ kaydır, devamı var
          </p>
        )}
      </div>
      {fine && <p className="kbd-hint text-center text-xs font-semibold text-ink-400" data-kbd-hint>Klavye: {people ? '1–9 ilk dokuz aday' : n <= 4 ? 'A B C D ya da 1–4' : `A–F ya da 1–${n}`}, ok tuşları ve Enter</p>}
    </div>
  );
}

export function SocialAnswered({ q, choice, answered }: { q: QuestionPublic; choice: number; answered: { count: number; total: number } }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <div className="anim-pop grid size-28 place-items-center rounded-[2rem] bg-white/10 ring-1 ring-white/15">
        {choicesOf(q)?.[choice] ? <Avatar name={q.options[choice]!} className="size-20 text-3xl" /> : <Shape i={choice % 4} className="size-14" />}
      </div>
      <h1 className="anim-rise mt-7 font-display text-3xl font-bold">Seçimin alındı</h1>
      <p className="mt-2 line-clamp-2 max-w-xs font-display text-2xl font-bold text-gold-200" data-chosen>{q.options[choice]}</p>
      <p className="mt-7 rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300">
        {answered.count} / {answered.total} kişi seçti
      </p>
    </div>
  );
}

export function SocialRevealPhone({ view }: { view: Extract<PlayerView, { phase: 'reveal' }> }) {
  const last = view.me.last;
  const s = view.social;
  const extra = last?.social;
  let title = 'Süre doldu';
  let sub = '';
  if (s?.kind === 'whose') {
    if (s.skipped) (title = 'Geçildi'), (sub = 'Bu cevap için kimse puan almadı.');
    else if (extra?.mine) (title = s.mystery ? 'Kimse bilemedi!' : 'Seni buldular'), (sub = s.mystery ? 'Gizem bonusu senin.' : 'Bir dahakine daha gizemli ol.');
    else if (last?.choice !== null && last) (title = last.correct ? 'Bildin!' : 'Olmadı'), (sub = `Yazan: ${s.ownerNickname}`);
    else sub = `Yazan: ${s.ownerNickname}`;
  } else if (s?.kind === 'majority') {
    if (last?.choice !== null && last) {
      title = last.correct ? (extra?.tie ? 'Eşitlik!' : 'Çoğunluktasın!') : s.winners.length ? 'Azınlıkta kaldın' : 'Herkes farklı';
      sub = !s.winners.length ? 'Bu soruda puan yok.' : last.correct ? '' : 'Kalabalık başka yerdeydi.';
    }
  }
  const won = (last?.gained ?? 0) > 0;
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center" data-social-reveal>
      <div className={`anim-pop grid size-24 place-items-center rounded-full text-4xl text-white ${won ? 'bg-[#22b07d]' : 'bg-white/12'}`}>
        <Glyph name={won ? 'check' : s?.kind === 'whose' && s.skipped ? 'wave' : 'cross'} />
      </div>
      <h1 className="anim-rise mt-6 font-display text-4xl font-bold">{title}</h1>
      {won && <CountUp value={last!.gained} from={0} sign className="mt-3 font-display text-5xl font-black gold-text" />}
      {sub && <p className="mt-3 max-w-xs text-ink-300">{sub}</p>}
      <p className="mt-8 rounded-full bg-white/6 px-4 py-2 text-sm font-semibold text-ink-300 tabular-nums">
        #{view.me.rank} · {formatScore(view.me.score)} puan
      </p>
    </div>
  );
}

/** Kişisel sorular: her biri ayrı form (gönder butonu klavye açıkken görünür kalır), soru bir kez değişir. */
export function WhoseForm({ whose, onSave, onSwap, compact = false }: { whose: WhoseMe; onSave: (slot: number, text: string) => Promise<boolean>; onSwap: (slot: number) => Promise<boolean>; compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  // Klavye açılınca (görünür alan küçülür) yazılan satır ve kaydet butonu görünür kalsın
  useEffect(() => {
    const keep = () => {
      const el = document.activeElement;
      const form = el instanceof HTMLInputElement ? el.closest('[data-whose-form] form') : null;
      if (form) form.scrollIntoView({ block: 'center' });
    };
    const vv = window.visualViewport;
    vv?.addEventListener('resize', keep);
    window.addEventListener('resize', keep);
    return () => {
      vv?.removeEventListener('resize', keep);
      window.removeEventListener('resize', keep);
    };
  }, []);
  const done = whose.prompts.filter((p) => p.answer).length;
  if (!open)
    return (
      <button type="button" className="glass flex items-center justify-between rounded-2xl px-4 py-3 text-left font-semibold" onClick={() => setOpen(true)}>
        <span>Kim Yazdı? cevapların</span>
        <span className="text-gold-300 tabular-nums">{done}/{whose.prompts.length} · düzenle</span>
      </button>
    );
  return (
    <section className="glass flex flex-col gap-3 rounded-3xl p-4" data-whose-form>
      <div>
        <p className="eyebrow">Kim Yazdı? turu için</p>
        <p className="mt-1 text-sm text-ink-300">Kısa yaz, kimse bilmesin. Cevaplar ekranda isimsiz çıkacak; istemediğini boş bırak.</p>
      </div>
      {whose.prompts.map((p) => (
        <PromptRow key={`${p.slot}:${p.text}`} prompt={p} onSave={onSave} onSwap={onSwap} />
      ))}
    </section>
  );
}

function PromptRow({ prompt, onSave, onSwap }: { prompt: WhoseMe['prompts'][number]; onSave: (slot: number, text: string) => Promise<boolean>; onSwap: (slot: number) => Promise<boolean> }) {
  const [text, setText] = useState(prompt.answer ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = text.trim() !== (prompt.answer ?? '');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    await onSave(prompt.slot, text);
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-2xl bg-white/4 p-3 ring-1 ring-white/8">
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold leading-snug">{prompt.text}</span>
        {!prompt.swapped && (
          <button type="button" className="shrink-0 rounded-full bg-white/8 px-2.5 py-1 text-xs font-bold text-ink-300" onClick={() => void onSwap(prompt.slot)}>
            Değiştir
          </button>
        )}
      </div>
      <div className="flex gap-2">
        <input
          className="field min-w-0 flex-1 text-base"
          maxLength={WHOSE_ANSWER_MAX}
          enterKeyHint="send"
          placeholder="Cevabın…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={prompt.text}
        />
        <button type="submit" disabled={!dirty || busy} className="btn-gold h-12 shrink-0 rounded-xl px-4 text-sm">
          {prompt.answer && !dirty ? '✓' : 'Kaydet'}
        </button>
      </div>
      <span className="self-end text-[11px] text-ink-500 tabular-nums">{[...text].length}/{WHOSE_ANSWER_MAX}</span>
    </form>
  );
}
