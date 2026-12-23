// Tur yapısı veri göçü: eski "Özel" alt kategorilerinin sorularını Eğlence Turu'na taşır.
//   emoji-tahmin   → emoji-film-dizi    (Emojiyle film/dizi)
//   nostalji-2000  → 2000ler-cocuklugu  (2000'ler çocukluğu)
// Soru id'leri korunur (istatistik geçmişi id'ye bağlı), yalnızca category alanı ve dosya değişir.
// categories.json'da eski alt kategoriler varsa kaldırılır, yenileri yoksa eklenir.
// İdempotent: ikinci çalıştırmada yapacak iş kalmaz. --dry-run hiçbir dosyaya yazmaz.
//
// Kullanım: npx tsx scripts/migrate-rounds.ts [--dry-run] [--data <data-klasörü>]
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findRoot } from '../server/config.js';
import type { CategoryDef } from '../server/game/questionBank.js';

export interface Move {
  from: string;
  to: string;
  /** Yeni alt kategori categories.json'da yoksa eklenecek tanım. */
  def: CategoryDef;
}

export const MOVES: Move[] = [
  { from: 'emoji-tahmin', to: 'emoji-film-dizi', def: { id: 'emoji-film-dizi', name: 'Emojiyle film/dizi', icon: 'tv', parent: 'fun-dizi-sinema' } },
  { from: 'nostalji-2000', to: '2000ler-cocuklugu', def: { id: '2000ler-cocuklugu', name: "2000'ler çocukluğu", icon: 'clock', parent: 'fun-nostalji' } },
];

export interface MigrationReport {
  dryRun: boolean;
  actions: string[];
  /** Taşınan soru sayısı (hedefte zaten olanlar hariç). */
  moved: number;
  changed: boolean;
}

type Q = { id: string; category: string; [k: string]: unknown };

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const writeJson = (path: string, data: unknown) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');

export function migrateRounds(dataDir: string, opts: { dryRun?: boolean } = {}): MigrationReport {
  const dryRun = !!opts.dryRun;
  const actions: string[] = [];
  let moved = 0;
  const qDir = join(dataDir, 'questions');
  const catsPath = join(dataDir, 'categories.json');
  let defs = readJson<CategoryDef[]>(catsPath);
  let defsChanged = false;

  for (const m of MOVES) {
    const src = join(qDir, `${m.from}.json`);
    const dst = join(qDir, `${m.to}.json`);
    if (existsSync(src)) {
      const from = readJson<Q[]>(src);
      const to = existsSync(dst) ? readJson<Q[]>(dst) : [];
      const have = new Set(to.map((q) => q.id));
      const add = from.filter((q) => !have.has(q.id)).map((q) => ({ ...q, category: m.to }));
      const merged = [...to.map((q) => ({ ...q, category: m.to })), ...add];
      moved += add.length;
      actions.push(`${m.from}.json → ${m.to}.json: ${add.length} soru taşınır${from.length - add.length ? ` (${from.length - add.length} zaten hedefte)` : ''}, kaynak dosya silinir`);
      if (!dryRun) {
        writeJson(dst, merged);
        rmSync(src);
      }
    } else if (existsSync(dst)) {
      // Hedefte yanlış category kalmış soru varsa düzelt (yarım kalmış göç)
      const to = readJson<Q[]>(dst);
      const wrong = to.filter((q) => q.category !== m.to).length;
      if (wrong) {
        actions.push(`${m.to}.json: ${wrong} sorunun category alanı düzeltilir`);
        if (!dryRun) writeJson(dst, to.map((q) => ({ ...q, category: m.to })));
      }
    }
    if (defs.some((d) => d.id === m.from)) {
      actions.push(`categories.json: "${m.from}" alt kategorisi kaldırılır`);
      defs = defs.filter((d) => d.id !== m.from);
      defsChanged = true;
    }
    if (!defs.some((d) => d.id === m.to)) {
      if (!defs.some((d) => d.id === m.def.parent)) throw new Error(`categories.json: üst kategori "${m.def.parent}" yok; önce tur yapısı (feat/rounds) gelmeli`);
      // Üst kategorinin son alt kategorisinden sonra ekle
      const lastIdx = defs.map((d) => d.parent ?? d.id).lastIndexOf(m.def.parent!);
      defs.splice(lastIdx + 1, 0, m.def);
      actions.push(`categories.json: "${m.to}" alt kategorisi eklenir`);
      defsChanged = true;
    }
  }
  if (defsChanged && !dryRun) writeJson(catsPath, defs);
  return { dryRun, actions, moved, changed: actions.length > 0 };
}

// CLI
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const di = args.indexOf('--data');
  const dataDir = di >= 0 && args[di + 1] ? resolve(args[di + 1]!) : join(findRoot(), 'data');
  const r = migrateRounds(dataDir, { dryRun });
  console.log(`${dryRun ? '[dry-run] ' : ''}migrate-rounds · ${dataDir}`);
  if (!r.changed) console.log('✓ Yapılacak iş yok (göç zaten uygulanmış).');
  else for (const a of r.actions) console.log(`${dryRun ? '  (yapılacak) ' : '  ✓ '}${a}`);
  if (dryRun && r.changed) console.log('\nDosyalara yazılmadı. Uygulamak için --dry-run olmadan çalıştır.');
}
