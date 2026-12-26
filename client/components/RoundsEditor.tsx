// Host lobisi: tur akışı kurucu. Turlar eklenir, sıralanır, soru sayısı seçilir; seçili turun
// kategorileri (Klasik / Eğlenceli havuzu), zorluk preseti ve altın soru ayarı ayrı tutulur.
import { useEffect } from 'react';
import {
  FINAL_TURNS,
  MAX_ROUNDS,
  ROUND_COUNTS,
  ROUND_META,
  type CategoryInfo,
  type CategoryPool,
  type RoundKind,
  type RoundSetting,
  type Settings,
  type SocialLobby,
} from '../../shared/protocol';
import { CategoryTree } from './CategoryTree';
import { ROUND_STYLE } from './RoundBits';
import { Glyph, type GlyphName } from './Glyph';
import { ROUND_GLYPH } from './studio/Studio';

const poolOf = (c: CategoryInfo): CategoryPool => c.round ?? 'classic';
const normal = (k: RoundKind) => k === 'classic' || k === 'fun';

export function poolSubs(cats: CategoryInfo[], pool: CategoryPool, test: boolean) {
  return cats.filter((c) => c.parent && poolOf(c) === pool && !!c.test === test);
}
export function numberPoolSize(cats: CategoryInfo[], test: boolean) {
  return cats.filter((c) => c.parent && poolOf(c) !== 'final' && !!c.test === test).reduce((s, c) => s + (c.numberCount ?? 0), 0);
}
export function finalReady(cats: CategoryInfo[], test: boolean, off: readonly string[] = []) {
  return poolSubs(cats, 'final', test).filter((c) => c.count > 0 && !off.includes(c.id)).length;
}
/** Lobide en az bu kadar final kategorisi açık kalmalı (sunucu da aynı sınırı uygular). */
export const FINAL_MIN_OPEN = 4;
export const FINAL_BOARD = 10;

/** Final kategorileri: varsayılan hepsi açık; host bazılarını kapatabilir, en az 4 açık kalır. */
function FinalCategoryToggles({ categories, off, onChange }: { categories: CategoryInfo[]; off: readonly string[]; onChange: (off: string[]) => void }) {
  const list = poolSubs(categories, 'final', false).filter((c) => c.count > 0);
  const open = list.filter((c) => !off.includes(c.id)).length;
  return (
    <section className="mt-4" aria-label="Final kategorileri" data-final-toggles>
      <div className="mb-2">
        <h3 className="font-display text-sm font-bold whitespace-nowrap text-silver-200">Final kategorileri</h3>
        <p className="text-xs font-semibold text-ink-300 tabular-nums">{open} / {list.length} açık · her finalde {Math.min(FINAL_BOARD, open)} tanesi rastgele gelir</p>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {list.map((c) => {
          const on = !off.includes(c.id);
          const locked = on && open <= FINAL_MIN_OPEN;
          return (
            <button
              key={c.id}
              role="switch"
              aria-checked={on}
              disabled={locked}
              title={locked ? `En az ${FINAL_MIN_OPEN} kategori açık kalmalı` : undefined}
              onClick={() => onChange(on ? [...off, c.id] : off.filter((x) => x !== c.id))}
              className={`flex min-h-10 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm font-semibold ring-1 ${on ? 'bg-gold-300/10 text-silver-100 ring-gold-300/50' : 'bg-white/3 text-ink-400 ring-white/8 line-through decoration-white/30'} ${locked ? 'cursor-not-allowed opacity-80' : 'hover:ring-gold-300/80'}`}
            >
              <span className={`grid size-4 shrink-0 place-items-center rounded ${on ? 'bg-gold-300 text-night-950' : 'bg-white/10'}`} aria-hidden>{on ? '✓' : ''}</span>
              <span className="min-w-0 flex-1 leading-tight">{c.name}</span>
            </button>
          );
        })}
      </div>
      {open <= FINAL_MIN_OPEN && <p className="mt-2 text-xs font-semibold text-ink-300">En az {FINAL_MIN_OPEN} kategori açık kalmalı.</p>}
    </section>
  );
}
export function kindAvailable(cats: CategoryInfo[], kind: RoundKind, test: boolean): boolean {
  if (kind === 'number') return numberPoolSize(cats, test) > 0;
  if (kind === 'final') return finalReady(cats, test) >= FINAL_TURNS;
  if (kind === 'whose' || kind === 'majority') return true; // sosyal turlar: durum lobide (view.social) gelir
  return poolSubs(cats, kind, test).some((c) => c.playable);
}
export const roundsTest = (cats: CategoryInfo[], rounds: RoundSetting[]) => rounds.some((r) => r.categories.some((id) => cats.find((c) => c.id === id)?.test));
export const lastNormal = (rounds: RoundSetting[]) => rounds.map((r) => normal(r.kind)).lastIndexOf(true);
const defaultCats = (cats: CategoryInfo[], kind: RoundKind, test: boolean) => (normal(kind) ? poolSubs(cats, kind as CategoryPool, test).filter((c) => c.playable).map((c) => c.id) : []);

/** Bir turda test kategorisi seçilince diğer normal turlar da test havuzuna geçer (ve tersi). */
function withTestness(cats: CategoryInfo[], rounds: RoundSetting[], changed: number): RoundSetting[] {
  const test = rounds[changed]!.categories.some((id) => cats.find((c) => c.id === id)?.test);
  return rounds.map((r, i) => {
    if (i === changed || !normal(r.kind)) return r;
    const isTest = r.categories.some((id) => cats.find((c) => c.id === id)?.test);
    return isTest === test && r.categories.length ? r : { ...r, categories: defaultCats(cats, r.kind, test) };
  });
}

export function RoundsEditor({ categories, settings, onChange, sel, setSel, social, players = 0, detail = 'inline' }: { categories: CategoryInfo[]; settings: Settings; onChange: (p: Partial<Settings>) => void; sel: number; setSel: (i: number) => void; social?: SocialLobby; players?: number; detail?: 'inline' | 'only' }) {
  const rounds = settings.rounds;
  useEffect(() => {
    if (sel >= rounds.length) setSel(Math.max(0, rounds.length - 1));
  }, [rounds.length, sel, setSel]);
  const test = roundsTest(categories, rounds);
  const set = (next: RoundSetting[]) => onChange({ rounds: next });
  const hasFinal = rounds.some((r) => r.kind === 'final');
  const cur = rounds[Math.min(sel, rounds.length - 1)];

  const add = (kind: RoundKind) => {
    const at = kind === 'final' || !hasFinal ? rounds.length : rounds.length - 1;
    // Yeni tur son normal tur olacaksa altın soru ayarı ondan önceki son normal turdan devralınır
    const prevLast = rounds[lastNormal(rounds)];
    const becomesLast = normal(kind) && at > lastNormal(rounds);
    const r: RoundSetting = { kind, count: kind === 'final' ? FINAL_TURNS : kind === 'number' ? 5 : 10, categories: defaultCats(categories, kind, test), preset: 'balanced', golden: becomesLast ? !!prevLast?.golden : false };
    set([...rounds.slice(0, at), r, ...rounds.slice(at)]);
    setSel(at);
  };
  const remove = (i: number) => {
    if (rounds.length <= 1) return;
    set(rounds.filter((_, k) => k !== i));
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rounds.length || rounds[i]!.kind === 'final' || rounds[j]!.kind === 'final') return;
    const next = rounds.slice();
    [next[i], next[j]] = [next[j]!, next[i]!];
    set(next);
    setSel(j);
  };
  const patchRound = (i: number, p: Partial<RoundSetting>) => {
    const next = rounds.map((r, k) => (k === i ? { ...r, ...p } : r));
    set(p.categories ? withTestness(categories, next, i) : next);
  };

  function renderDetail() {
    if (!cur) return null;
    return (
        <div className="re-detail -mr-2 min-h-0 flex-1 overflow-y-auto border-t border-white/8 pt-4 pr-2">
          {normal(cur.kind) ? (
            <CategoryTree
              title={`${Math.min(sel, rounds.length - 1) + 1}. tur · ${ROUND_META[cur.kind].name} kategorileri`}
              categories={categories.filter((c) => poolOf(c) === cur.kind)}
              selected={cur.categories}
              onChange={(cats) => patchRound(Math.min(sel, rounds.length - 1), { categories: cats })}
            />
          ) : cur.kind === 'whose' ? (
            <InfoCard emoji="pencil" title="Kim Yazdı?">
              Lobide herkesin telefonuna aynı 3 kişisel soru gelir; cevaplar tur gelene kadar yazılabilir. Ekranda bir cevap çıkar, herkes kimin yazdığını seçer. Doğru tahmin 1000; kimse bilemezse sahibi 1000 gizem bonusu alır. Cevaplar ekranda hiç görünmez, oda kapanınca silinir.
            </InfoCard>
          ) : cur.kind === 'majority' ? (
            <InfoCard emoji="target" title="Çoğunluk Kazanır">
              Doğru cevap yok. Genel sorular ve şıkları oyuncu isimleri olan "Aramızda kim?" soruları karışık gelir. En kalabalık grup 1000, zirvede eşitlikte 500 puan.
            </InfoCard>
          ) : cur.kind === 'number' ? (
            <InfoCard emoji="hash" title="Sayı tahmini">
              Tüm kategorilerdeki sayı soruları kullanılır ({numberPoolSize(categories, test)} soru hazır). Telefonda tuş takımı; en yakın tahmin 500, %1 içinde kıl payı 750, tam isabet 1000 puan. Hız puanı yok, seri etkilenmez.
            </InfoCard>
          ) : (
            <InfoCard emoji="crown" title="Final">
              İlk iki kişi finale kalır, puanlar taşınır. Her finalde açık kategorilerden {Math.min(FINAL_BOARD, finalReady(categories, test, settings.finalOff))} tanesi rastgele tahtaya gelir; sırayla 4 kategori seçilir. Her soruda en fazla 4 deneme; her yanlışta ipucu açılır, puan düşer.
            </InfoCard>
          )}
          {cur.kind === 'final' && !test && <FinalCategoryToggles categories={categories} off={settings.finalOff ?? []} onChange={(finalOff) => onChange({ finalOff })} />}
        </div>
    );
  }
  const detailBlock = cur ? renderDetail() : null;
  if (detail === 'only') return detailBlock;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-xl font-bold">Tur akışı</h2>
        <span className="text-xs font-semibold text-ink-400">Puanlar turlar boyunca birikir</span>
      </div>
      <ol className="re-list -mr-2 flex min-h-[5.5rem] shrink flex-col gap-2 overflow-y-auto pr-2" aria-label="Turlar">
        {rounds.map((r, i) => {
          const on = i === sel;
          const st = ROUND_STYLE[r.kind];
          const missing = normal(r.kind) && !r.categories.length;
          return (
            <li key={`${i}-${r.kind}`}>
              <div
                role="button"
                tabIndex={0}
                aria-pressed={on}
                onClick={() => setSel(i)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSel(i)}
                className={`flex h-12 cursor-pointer items-center gap-2.5 rounded-2xl px-2.5 ring-1 ${on ? 'bg-gold-300/10 ring-gold-300/60' : 'bg-white/3 ring-white/8 hover:ring-white/20'}`}
              >
                <span className={`grid size-7 shrink-0 place-items-center rounded-lg font-display text-sm font-black ${on ? 'bg-gold-300 text-night-950' : 'bg-white/8 text-ink-300'}`}>{i + 1}</span>
                <Glyph name={ROUND_GLYPH[r.kind]} className="text-lg text-gold-300" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-display font-bold">{ROUND_META[r.kind].name}</span>
                  {missing && <span className="block text-[11px] font-semibold text-[#ff9aa9]">Kategori seç</span>}
                  {r.golden && i === lastNormal(rounds) && <span className="block text-[11px] font-semibold text-gold-300">Altın soru</span>}
                </span>
                {r.kind === 'final' ? (
                  <span className="shrink-0 rounded-lg bg-white/6 px-2 py-1 text-xs font-bold text-ink-300">{FINAL_TURNS} tur · 2 finalist</span>
                ) : (
                  <span className="flex shrink-0 rounded-xl bg-night-950/60 p-0.5 ring-1 ring-white/8" role="radiogroup" aria-label={`${i + 1}. tur soru sayısı`}>
                    {ROUND_COUNTS[r.kind].map((n) => (
                      <button
                        key={n}
                        role="radio"
                        aria-checked={r.count === n}
                        onClick={(e) => {
                          e.stopPropagation();
                          patchRound(i, { count: n });
                        }}
                        className={`h-8 w-8 rounded-lg font-display text-sm font-bold tabular-nums ${r.count === n ? 'bg-gold-300 text-night-950' : 'text-ink-300 hover:text-silver-200'}`}
                      >
                        {n}
                      </button>
                    ))}
                  </span>
                )}
                <span className="flex shrink-0 items-center">
                  <IconBtn label="Yukarı taşı" disabled={i === 0 || r.kind === 'final'} onClick={() => move(i, -1)}>
                    ↑
                  </IconBtn>
                  <IconBtn label="Aşağı taşı" disabled={i === rounds.length - 1 || r.kind === 'final' || rounds[i + 1]?.kind === 'final'} onClick={() => move(i, 1)}>
                    ↓
                  </IconBtn>
                  <IconBtn label="Turu kaldır" disabled={rounds.length <= 1} onClick={() => remove(i)}>
                    ×
                  </IconBtn>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="re-add flex shrink-0 flex-wrap gap-1.5">
        {(['classic', 'fun', 'number', 'final'] as const).map((k) => {
          const avail = kindAvailable(categories, k, test);
          const disabled = !avail || rounds.length >= MAX_ROUNDS || (k === 'final' && hasFinal);
          return (
            <button
              key={k}
              disabled={disabled}
              onClick={() => add(k)}
              title={!avail ? 'Yakında: bu tur için yeterli soru yok' : undefined}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/5 px-3 text-[13px] font-semibold text-silver-200 ring-1 ring-white/12 hover:ring-gold-300/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="text-gold-300">+</span> {ROUND_META[k].name}
              {!avail && <span className="rounded-full bg-white/8 px-1.5 text-[9.5px] font-bold tracking-wider text-ink-400 uppercase">yakında</span>}
            </button>
          );
        })}
        {(['whose', 'majority'] as const).map((k) => {
          const status = social?.status[k] ?? 'soon';
          if (status === 'off') return null;
          const soon = status !== 'on';
          const ready = social?.ready[k] ?? false;
          const few = !!social && players < social.minPlayers;
          const disabled = soon || !ready || rounds.length >= MAX_ROUNDS;
          return (
            <button
              key={k}
              disabled={disabled}
              onClick={() => add(k)}
              title={soon ? 'Yakında' : !ready ? 'Bu tur için soru yok' : few ? `En az ${social!.minPlayers} oyuncu gerekli (şu an ${players})` : ROUND_META[k].tagline}
              data-social-add={k}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/5 px-3 text-[13px] font-semibold text-silver-200 ring-1 ring-white/12 hover:ring-gold-300/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="text-gold-300">+</span> {ROUND_META[k].name}
              {soon && <span className="rounded-full bg-white/8 px-1.5 text-[9.5px] font-bold tracking-wider text-ink-400 uppercase">yakında</span>}
            </button>
          );
        })}
      </div>
      {social && players < social.minPlayers && rounds.some((r) => r.kind === 'whose' || r.kind === 'majority') && (
        <p className="text-sm font-semibold text-[#ff9aa9]">Sosyal turlar için en az {social.minPlayers} oyuncu gerekli · şu an {players}</p>
      )}

      {detailBlock && <div className="re-detail-inline contents">{detailBlock}</div>}
    </div>
  );
}

function IconBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid size-7 place-items-center rounded-lg text-ink-400 hover:bg-white/8 hover:text-silver-200 disabled:opacity-25"
    >
      {children}
    </button>
  );
}

function InfoCard({ emoji, title, children }: { emoji: GlyphName; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 rounded-2xl bg-white/4 p-4 ring-1 ring-white/8">
      <Glyph name={emoji} className="text-3xl text-gold-300" />
      <div>
        <p className="font-display text-lg font-bold">{title}</p>
        <p className="mt-1 text-sm leading-relaxed text-ink-300">{children}</p>
      </div>
    </div>
  );
}
