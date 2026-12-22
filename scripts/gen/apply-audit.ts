// Denetim sonuçlarını bankaya uygular (audit.ts önbelleklerinden):
// kurtarılanlar + düzeltmeler + elle incelenen id'ler + web teyidi + kitle zorluğu → alt kategori başına en fazla 40
// (Emoji / Yılbaşı 30), fazlası trimmed.json; atılanlar nedenleriyle removed.json; özet .data/gen/audit/apply.json.
// Kullanım: npx tsx scripts/gen/apply-audit.ts [--dry]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { answerInQuestion, normalize } from '../validate-questions.js';
import { REVIEW, blindVerify, countBy, difficultyFromPct, log, precheck, realSubs, writeSub, type Draft, type FlagRecord } from './common.js';
import { ADIR, WEB_SUBS, currentItems, type AuditVerdict, type Item, type Removed, type WebCheck } from './audit.js';

const DRY = process.argv.includes('--dry');
const load = <T>(name: string, def: T): T => (existsSync(join(ADIR, name)) ? JSON.parse(readFileSync(join(ADIR, name), 'utf8')) : def);

export const capFor = (sub: string) => (sub === 'emoji-tahmin' || sub === 'yilbasi' ? 30 : 40);

/** Elle incelenen id'ler (kullanıcının işaret ettiği sorunlar). */
const MANUAL: Record<string, { drop: string } | { fix: Partial<Question>; why: string }> = {
  'turkiye-104': {
    why: 'cevap eksikti (göl üç ile yayılır)',
    fix: {
      question: "Tuz Gölü hangi üç ilin sınırları içinde yer alır?",
      options: ['Konya, Aksaray, Ankara', 'Ankara, Eskişehir, Kırşehir', 'Sivas, Kayseri, Nevşehir', 'Burdur, Isparta, Afyon'],
      answerIndex: 0,
      explanation: 'Gölün büyük kısmı Konya ve Aksaray, kuzeyi Ankara sınırlarındadır.',
    },
  },
  'yemek-101': {
    why: 'Baldo da risotto pirinci; yerine paella pirinci Bomba konuldu',
    fix: { options: ['Basmati', 'Arborio', 'Jasmine', 'Bomba'], answerIndex: 1 },
  },
  'nostalji-2000-117': { drop: "dizi 2000'lerde değil (2012–2015) ve cevap soru metninde geçiyor" },
  'hayvanlar-119': { drop: 'savunulabilir ikinci şık (Deniz memelileri), taksonomi tartışmalı (Cetacea artık Artiodactyla içinde)' },
  'video-oyunlari-122': { drop: 'cevap sorudan çıkıyor (kısaltma)' },
  'basketbol-115': { drop: 'cevap sorudan çıkıyor (Toronto → Kanada)' },
};

async function main() {
  const resc = load<{ items: Item[]; removed: Removed[] }>('rescue.json', { items: [], removed: [] });
  const audit = load<Record<string, AuditVerdict>>('audit.json', {});
  const fixes = load<Record<string, { ok: boolean; q?: Question; reason?: string }>>('fixes.json', {});
  const web = load<Record<string, WebCheck>>('web.json', {});
  const sources = load<Record<string, { url?: string; how: string }>>('sources.json', {});
  const pool: Item[] = [...currentItems(), ...resc.items];
  const flaggedAll: FlagRecord[] = JSON.parse(readFileSync(join(REVIEW, 'flagged.json'), 'utf8'));
  const removed: Removed[] = resc.removed.map((r) => {
    const f = flaggedAll[Number(r.id.split('#')[1])];
    return f ? { ...r, question: f.question.question, answer: f.correctAnswer } : r;
  });
  const kept: (Item & { pct: number })[] = [];
  const stats: Record<string, { rescued: number; removed: number; web: number }> = {};
  const st = (sub: string) => (stats[sub] ??= { rescued: 0, removed: 0, web: 0 });
  for (const r of resc.removed) st(r.subcategory).removed++;
  const drop = (it: Item, stage: string, reasons: string[]) => {
    removed.push({ id: it.id, subcategory: it.sub, stage, reasons, question: it.q.question, answer: it.q.options[it.q.answerIndex] });
    st(it.sub).removed++;
  };

  // Elle düzeltilenler: kör yeniden doğrulama (Codex)
  const manualFixed = new Map<string, Question>();
  const mf = pool.filter((it) => MANUAL[it.id] && 'fix' in MANUAL[it.id]!);
  if (mf.length) {
    const qs = mf.map((it) => ({ ...it.q, ...(MANUAL[it.id] as { fix: Partial<Question> }).fix }) as Question);
    const vs = await blindVerify('codex', qs as Draft[]);
    qs.forEach((q, i) => {
      const v = vs[i];
      const ok = !precheck(q as Draft).length && !!v && normalize(String(v.answer)) === normalize(q.options[q.answerIndex]!) && Number(v.confidence) >= 4 && !v.multipleDefensible;
      log(`elle düzeltme ${mf[i]!.id}: ${ok ? 'doğrulandı' : `doğrulanmadı (${JSON.stringify(v)})`}`);
      if (ok) manualFixed.set(mf[i]!.id, q);
    });
  }

  for (const it0 of pool) {
    let it = it0;
    const m = MANUAL[it.id];
    if (m && 'drop' in m) {
      drop(it, 'elle inceleme', [m.drop]);
      continue;
    }
    const a = audit[it.id];
    if (!a) {
      drop(it, 'denetim', ['denetim sonucu yok']);
      continue;
    }
    if (m && 'fix' in m) {
      const q = manualFixed.get(it.id);
      if (!q) {
        drop(it, 'elle inceleme', [`${m.why}; düzeltme doğrulanamadı`]);
        continue;
      }
      it = { ...it, q };
    } else if (a.action === 'fix') {
      const f = fixes[it.id];
      if (!f?.ok || !f.q) {
        drop(it, 'denetim', [`düzeltme önerisi: ${a.note ?? ''}`, f?.reason ?? 'düzeltme yok']);
        continue;
      }
      it = { ...it, q: f.q };
    } else {
      const why: string[] = [];
      if (a.action === 'drop') why.push('denetçi: at');
      if (!a.keyCorrect) why.push('cevap anahtarı şüpheli');
      if (a.otherDefensible) why.push('başka şık savunulabilir');
      if (a.leak) why.push('cevap sorudan çıkıyor');
      if (!a.periodOk) why.push('dönem yanlış');
      if (!a.categoryOk) why.push('kategori uygun değil');
      if (why.length) {
        drop(it, 'denetim', [...why, a.note ?? ''].filter(Boolean));
        continue;
      }
    }
    const pct = Number(a.knowPct);
    const diff = difficultyFromPct(Number.isFinite(pct) ? pct : 50);
    if (diff === 'obscure') {
      drop(it, 'kitle zorluğu', [`çok obskür (%${pct})`]);
      continue;
    }
    if (it.q.type !== 'tf' && answerInQuestion(it.q.question, it.q.options[it.q.answerIndex]!)) {
      drop(it, 'otomatik kontrol', ['doğru cevap soru metninde geçiyor']);
      continue;
    }
    if (WEB_SUBS.includes(it.sub)) {
      const w = web[it.id];
      if (!w?.verified) {
        drop(it, 'web teyidi', [w ? `teyit edilemedi: ${w.how}${w.found && !w.confirmed ? ` (kaynağa göre: başka cevap)` : ''}` : 'web teyidi yapılmadı']);
        continue;
      }
      st(it.sub).web++;
    }
    const q: Question = { ...it.q, difficulty: diff as Difficulty };
    if (it.rescued === 'source') {
      const s = sources[it.id];
      if (s?.url) q.source = s.url;
      else delete q.source;
    }
    if (WEB_SUBS.includes(it.sub) && web[it.id]?.url && /wikipedia\.org\/wiki\//.test(web[it.id]!.url!) && !q.source) q.source = web[it.id]!.url;
    if (it.rescued === 'difficulty' || it.rescued === 'source') st(it.sub).rescued++;
    kept.push({ ...it, q, pct });
  }

  // Alt kategori başına sınır: hedef pay 40/40/20; önce zor, sonra orta ve kolay; aynı zorlukta önce eski/kabul edilmiş sorular
  const trimmed: Question[] = [];
  const final: Record<string, Question[]> = {};
  const prio = (it: Item) => (it.rescued === undefined ? 0 : it.rescued === 'trim' ? 1 : 2);
  for (const def of realSubs()) {
    const list = kept.filter((k) => k.sub === def.id);
    const cap = capFor(def.id);
    const want = { hard: Math.round(cap * 0.2), medium: Math.round(cap * 0.4), easy: cap - Math.round(cap * 0.2) - Math.round(cap * 0.4) };
    const by = (d: Difficulty) => list.filter((k) => k.q.difficulty === d).sort((x, y) => prio(x) - prio(y));
    const pick: typeof list = [];
    const rest: typeof list = [];
    for (const d of ['hard', 'medium', 'easy'] as Difficulty[]) {
      const l = by(d);
      pick.push(...l.slice(0, want[d]));
      rest.push(...l.slice(want[d]));
    }
    // Boş kalan yer: önce zor fazlası (pay sınırı %30), sonra orta, sonra kolay
    rest.sort((x, y) => ['hard', 'medium', 'easy'].indexOf(x.q.difficulty) - ['hard', 'medium', 'easy'].indexOf(y.q.difficulty) || prio(x) - prio(y));
    for (const r of rest) {
      const hardNow = pick.filter((p) => p.q.difficulty === 'hard').length;
      if (pick.length < cap && !(r.q.difficulty === 'hard' && hardNow + 1 > Math.floor(cap * 0.3))) pick.push(r);
      else trimmed.push(r.q);
    }
    // Orijinal sıra: eski id'ler önce
    final[def.id] = pick.map((p) => p.q).sort((x, y) => x.id.localeCompare(y.id, 'tr', { numeric: true }));
  }

  const summary = realSubs().map((d) => ({ sub: d.id, ...st(d.id), final: final[d.id]!.length, ...countBy(final[d.id]!) }));
  writeFileSync(join(ADIR, 'apply.json'), JSON.stringify({ summary, removed: removed.length, trimmed: trimmed.length }, null, 2));
  log(`uygula: kalan ${Object.values(final).flat().length} · atılan ${removed.length} · ayrılan ${trimmed.length}`);
  console.table(summary);
  if (DRY) return;
  for (const [sub, list] of Object.entries(final)) writeSub(sub, list);
  writeFileSync(join(REVIEW, 'trimmed.json'), JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
  writeFileSync(join(REVIEW, 'removed.json'), JSON.stringify(removed, null, 2) + '\n', 'utf8');
}

await main();
