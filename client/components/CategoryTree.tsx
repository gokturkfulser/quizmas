// Host lobisi: üst kategoriler gruplu, alt kategoriler çip. Üst kategoriye tıklamak tüm alt kategorileri
// seçer/kaldırır (kısmi seçimde ara durum). Az sorulu alt kategoriler "yakında", seçilemez.
// Test kategorisi (yalnızca TEST_MODE) ayrı durur ve gerçek kategorilerle birlikte seçilemez.
import type { CategoryInfo } from '../../shared/protocol';
import { CategoryIcon } from './CategoryIcon';
import { GlyphText } from './Glyph';

type Tri = 'none' | 'some' | 'all';

interface Group {
  parent: CategoryInfo;
  subs: CategoryInfo[];
}

export function groupCategories(categories: CategoryInfo[]): Group[] {
  return categories.filter((c) => !c.parent).map((parent) => ({ parent, subs: categories.filter((c) => c.parent === parent.id) }));
}

/** Seçim kuralı: test ve gerçek kategoriler birbirini dışlar. `add` eklenecek alt kategoriler. */
export function applySelection(categories: CategoryInfo[], selected: string[], add: string[], remove: string[]): string[] {
  const isTest = new Map(categories.map((c) => [c.id, !!c.test]));
  const addingTest = add.some((id) => isTest.get(id));
  const addingReal = add.some((id) => !isTest.get(id));
  const set = new Set(selected.filter((id) => !remove.includes(id)));
  if (addingTest) for (const id of [...set]) if (!isTest.get(id)) set.delete(id);
  if (addingReal) for (const id of [...set]) if (isTest.get(id)) set.delete(id);
  for (const id of add) set.add(id);
  // categories.json sırasını koru
  return categories.filter((c) => c.parent && set.has(c.id)).map((c) => c.id);
}

function triState(subs: CategoryInfo[], selected: Set<string>): Tri {
  const playable = subs.filter((s) => s.playable);
  const n = playable.filter((s) => selected.has(s.id)).length;
  return n === 0 ? 'none' : n === playable.length ? 'all' : 'some';
}

function Check({ state }: { state: Tri }) {
  return (
    <span
      aria-hidden
      className={`grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-black ring-1 ${
        state === 'none' ? 'ring-white/25' : 'bg-gold-300 text-night-950 ring-gold-300'
      }`}
      style={{ transition: 'background-color 160ms, box-shadow 160ms' }}
    >
      {state === 'all' ? '✓' : state === 'some' ? '–' : ''}
    </span>
  );
}

export function CategoryTree({ categories, selected, onChange, title = 'Kategoriler' }: { categories: CategoryInfo[]; selected: string[]; onChange: (next: string[]) => void; title?: string }) {
  const sel = new Set(selected);
  const groups = groupCategories(categories);
  const real = groups.filter((g) => !g.parent.test);
  const test = groups.filter((g) => g.parent.test);
  const realPlayable = real.flatMap((g) => g.subs.filter((s) => s.playable).map((s) => s.id));
  const allReal = realPlayable.length > 0 && realPlayable.every((id) => sel.has(id));
  const count = (c: CategoryInfo) => `${c.unseen ?? c.count} / ${c.count}`;
  const pickedCount = categories.filter((c) => c.parent && sel.has(c.id)).reduce((s, c) => s + c.count, 0);

  const toggleSub = (c: CategoryInfo) => onChange(sel.has(c.id) ? applySelection(categories, selected, [], [c.id]) : applySelection(categories, selected, [c.id], []));
  const toggleGroup = (g: Group) => {
    const ids = g.subs.filter((s) => s.playable).map((s) => s.id);
    onChange(triState(g.subs, sel) === 'all' ? applySelection(categories, selected, [], ids) : applySelection(categories, selected, ids, []));
  };

  const renderGroup = (g: Group) => {
    const state = triState(g.subs, sel);
    const isTest = !!g.parent.test;
    const playableSubs = g.subs.filter((x) => x.playable);
    const soonSubs = g.subs.filter((x) => !x.playable);
    return (
      <div
        key={g.parent.id}
        className={`min-w-0 overflow-hidden rounded-2xl px-3 py-2.5 ring-1 ${isTest ? 'bg-[#7c5cff]/8 ring-transparent' : state === 'none' ? 'bg-white/3 ring-white/8' : 'bg-gold-300/6 ring-gold-300/30'}`}
        style={isTest ? { outline: '1px dashed rgb(160 139 255 / .45)', outlineOffset: '-1px' } : undefined}
      >
        <button
          onClick={() => g.parent.playable && toggleGroup(g)}
          disabled={!g.parent.playable}
          aria-pressed={state === 'all' ? true : state === 'some' ? 'mixed' : false}
          className="flex w-full items-center gap-2.5 rounded-xl text-left disabled:cursor-not-allowed"
        >
          {g.parent.playable ? <Check state={state} /> : <span className="size-5 shrink-0" />}
          <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${isTest ? 'bg-[#a08bff]/20 text-[#d4c9ff]' : state === 'none' ? 'bg-white/6 text-ink-300' : 'bg-gold-300/90 text-night-950'}`}>
            <CategoryIcon name={g.parent.icon} className="size-4" />
          </span>
          <span className={`min-w-0 flex-1 truncate font-display font-bold ${g.parent.playable ? '' : 'text-ink-400'}`}>{isTest ? <GlyphText name="flask">Test</GlyphText> : g.parent.name}</span>
          <span className="text-xs font-semibold text-ink-400 tabular-nums">{count(g.parent)}</span>
        </button>
        {playableSubs.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {playableSubs.map((s) => {
              const on = sel.has(s.id);
              return (
                <button
                  key={s.id}
                  onClick={() => toggleSub(s)}
                  aria-pressed={on}
                  className={`relative isolate inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold ring-1 ${on ? 'text-night-950 ring-gold-300' : 'text-silver-200 ring-white/14 hover:ring-white/30'}`}
                >
                  <span aria-hidden className="absolute inset-0 -z-1 rounded-full bg-gold-300" style={{ opacity: on ? 1 : 0, transition: 'opacity 160ms ease' }} />
                  {s.name}
                  <span className={`text-[11px] font-bold tabular-nums ${on ? 'text-night-950/70' : 'text-ink-400'}`}>{count(s)}</span>
                </button>
              );
            })}
          </div>
        )}
        {/* 15'ten az sorulu alt kategoriler: görünür ama seçilemez */}
        {soonSubs.length > 0 && (
          <p className="mt-2 text-[11.5px] leading-[1.55] text-ink-500">
            <span className="mr-1.5 rounded-full bg-white/6 px-1.5 py-px text-[9.5px] font-bold tracking-wider text-ink-400 uppercase">Yakında</span>
            {soonSubs.map((s, i) => (
              <span key={s.id}>
                <span aria-disabled title={`${s.count} soru · en az 15 gerekli`} className="whitespace-nowrap">
                  {s.name}
                  {s.count > 0 && <span className="ml-1 text-ink-500/80 tabular-nums">{count(s)}</span>}
                </span>
                {i < soonSubs.length - 1 && <span className="text-ink-500/60"> · </span>}
              </span>
            ))}
          </p>
        )}
      </div>
    );
  };

  const testFirst = test.length > 0 && test.some((g) => g.subs.some((s) => sel.has(s.id)));
  const testBlock =
    test.length > 0 ? (
      <div className={testFirst ? 'mt-3 border-b border-white/8 pb-3' : 'mt-3 border-t border-white/8 pt-3'}>
        <p className="mb-2 text-xs font-semibold text-[#c7b8ff]">Yalnızca deneme için (TEST_MODE açık). Gerçek kategorilerle birlikte seçilemez.</p>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">{test.map(renderGroup)}</div>
      </div>
    ) : null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="min-w-0 font-display text-xl leading-tight font-bold text-balance">{title}</h2>
        <span className="ml-auto text-xs font-semibold text-ink-400 tabular-nums">Görülmemiş / toplam · {pickedCount} soru seçili</span>
        <button className="text-sm font-semibold text-gold-300" onClick={() => onChange(allReal ? [] : applySelection(categories, selected, realPlayable, []))}>
          {allReal ? 'Hiçbiri' : 'Tümü'}
        </button>
      </div>
      {/* Test seçiliyse test grubu üstte (seçim görünür kalsın) */}
      {testFirst && testBlock}
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">{real.map(renderGroup)}</div>
      {!testFirst && testBlock}
    </div>
  );
}
