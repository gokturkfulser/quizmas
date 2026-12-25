// Klavye testi (yalnız test içeriği): bilgisayardan oynayan oyuncu tüm adımları klavyeyle yapar.
// Şık (A–D, 1–4), D/Y (D, Y), basılı tutma tek gönderim, sayı (rakam, ⌫, Enter), çoğunluk oyu (rakam),
// final kategorisi (ok + Enter), final cevabı (yazı + Enter), kumanda Boşluk = Devam (yazı alanında çalışmaz),
// tuş ipucu fareli cihazda var, telefonda yok.
// Kullanım: npm run build:client && npx tsx scripts/keyboard-test.ts
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import { nullStats } from '../server/game/stats.js';
import { EMPTY_SOCIAL } from '../server/game/social.js';

process.env.TEST_MODE = 'true';
const root = findRoot();
const tmp = mkdtempSync(join(tmpdir(), 'qm-kbd-'));
const all = loadQuestionBank(join(root, 'data'), { testMode: true });
const cats = all.categories.filter((c) => c.test);
const ids = new Set(cats.map((c) => c.id));
const classic = all.byCategory.get('test-sorulari')!;
const byCategory = new Map([...all.byCategory].filter(([id]) => ids.has(id)));
// her soru tipinden: önce 2 şıklı, 2 D/Y (sıra sabit olsun diye yalnız bunlar)
byCategory.set('test-sorulari', [...classic.filter((q) => q.type === 'mcq').slice(0, 2), ...classic.filter((q) => q.type === 'tf').slice(0, 2), ...classic.filter((q) => q.type === 'number')]);
const bank = { categories: cats, byCategory, byId: new Map([...all.byId].filter(([, q]) => ids.has(q.category))), numbers: new Map([...(all.numbers ?? new Map())].filter(([id]) => ids.has(id))), social: EMPTY_SOCIAL };
const server = createServer({
  config: { port: 0, hostPassword: 'kbd', publicUrl: null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null, profilesFile: join(tmp, 'h.json'), uiTheme: 'studio' },
  bank, stats: nullStats, recordGames: false,
  timings: { answerGraceMs: 300, countdownMs: 600, goldenMs: 600, revealMs: 1500 },
} as never);
await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fails: string[] = [];
const ok = (c: unknown, m: string) => { if (!c) fails.push(m); console.log(`${c ? '✓' : '✗'} ${m}`); };
async function until(f: () => boolean, label: string, ms = 8000) {
  for (let t = 0; t < ms / 50; t++) { if (f()) return true; await sleep(50); }
  fails.push(`zaman aşımı: ${label}`); console.log(`✗ zaman aşımı: ${label}`); return false;
}

const room = server.manager.create() as any;
room.updateSettings({ mode: 'rounds', durationSec: 0, rounds: [
  { kind: 'classic', count: 5, categories: ['test-sorulari'], preset: 'balanced', golden: false },
  { kind: 'majority', count: 5, categories: [], preset: 'balanced', golden: false },
  { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
  { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
] });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
const errors: string[] = [];
desk.on('pageerror', (e) => errors.push(e.message));
await desk.goto(`${url}/?code=${room.code}`);
await desk.fill('input[autocomplete=nickname]', 'Klavye');
await desk.keyboard.press('Enter');
await phone.goto(`${url}/?code=${room.code}`);
await phone.fill('input[autocomplete=nickname]', 'Telefon');
await phone.click('button:has-text("Katıl")');
await until(() => room.playerCount === 2, 'iki oyuncu katıldı');
const bots = ['Bot A', 'Bot B', 'Bot C'].map((n) => room.join(n).player.id as string);
const me = [...room.players.values()].find((p: any) => p.nickname === 'Klavye').id as string;
room.assignRemote(me);
room.start();
const q = () => room.questions[room.index];
const answerOf = (id: string) => room.answers.get(id)?.choice;
const tested = new Set<string>();
const hint = async (p: typeof desk) => (await p.locator('[data-kbd-hint]').count()) > 0;

for (let guard = 0; guard < 3000 && room.phase !== 'podium'; guard++) {
  if (process.env.KBD_DEBUG) console.log('faz', room.phase, room.final?.finalists);
  const ph = room.phase;
  if (ph === 'question') {
    const cur = q();
    const type = cur.number ? 'number' : cur.social ? 'majority' : cur.public.type;
    await desk.locator(type === 'number' ? '[data-keypad-display]' : 'button[aria-label*=": "], .social-choices button').first().waitFor({ timeout: 5000 }).catch(() => {});
    await sleep(250);
    if (type === 'mcq' && !tested.has('mcq')) {
      tested.add('mcq');
      ok(await hint(desk), 'şık: masaüstünde tuş ipucu görünüyor');
      ok(!(await hint(phone)), 'şık: telefonda tuş ipucu yok');
      // basılı tutma: B iki kez (ikincisi repeat) → tek gönderim
      await desk.keyboard.down('b'); await desk.keyboard.down('b'); await desk.keyboard.up('b');
      await until(() => answerOf(me) !== undefined, 'B ile cevap');
      ok(answerOf(me) === 1, `B → 2. şık (${answerOf(me)})`);
      ok((await desk.locator('text=zaten').count()) === 0, 'basılı tutma ikinci kez göndermedi');
    } else if (type === 'mcq' && !tested.has('mcq-num')) {
      tested.add('mcq-num');
      await desk.keyboard.press('3');
      await until(() => answerOf(me) !== undefined, '3 ile cevap');
      ok(answerOf(me) === 2, `3 → 3. şık (${answerOf(me)})`);
    } else if (type === 'tf' && !tested.has('tf')) {
      tested.add('tf');
      const yi = cur.public.options.findIndex((o: string) => o.toLocaleLowerCase('tr').startsWith('yanlış'));
      await desk.keyboard.press('y');
      await until(() => answerOf(me) !== undefined, 'Y ile cevap');
      ok(answerOf(me) === yi, `Y → Yanlış (${answerOf(me)} / ${yi})`);
    } else if (type === 'tf' && !tested.has('tf-d')) {
      tested.add('tf-d');
      const di = cur.public.options.findIndex((o: string) => o.toLocaleLowerCase('tr').startsWith('doğru'));
      await desk.keyboard.press('d');
      await until(() => answerOf(me) !== undefined, 'D ile cevap');
      ok(answerOf(me) === di, `D → Doğru (${answerOf(me)} / ${di})`);
    } else if (type === 'majority' && !tested.has('majority')) {
      tested.add('majority');
      await desk.keyboard.press('2');
      await until(() => answerOf(me) !== undefined, 'oy 2');
      ok(answerOf(me) === 1, `çoğunluk: 2 → 2. şık (${answerOf(me)})`);
    } else if (type === 'number' && !tested.has('number')) {
      tested.add('number');
      ok(await hint(desk), 'sayı: tuş ipucu');
      await desk.keyboard.type('1.2349');
      await desk.keyboard.press('Backspace');
      await desk.keyboard.press(',');
      await desk.keyboard.press('Enter');
      await until(() => answerOf(me) !== undefined, 'sayı Enter');
      ok(answerOf(me) === 1234, `sayı: "1.2349" ⌫ Enter → 1234 (${answerOf(me)})`);
    } else if (answerOf(me) === undefined) {
      try { cur.number ? room.guess(me, cur.public.index, cur.number.answer) : room.answer(me, cur.public.index, cur.social ? 1 : cur.answerIndex); } catch {}
    }
    // botlar hep yanlış/uzak: klavye oyuncusu finale kalsın
    const wrong = cur.social ? 3 : (Math.max(0, cur.answerIndex) + 1) % cur.public.options.length;
    for (const b of bots) try { cur.number ? room.guess(b, cur.public.index, 999_999_999) : room.answer(b, cur.public.index, wrong); } catch {}
    try { const t = [...room.players.values()].find((p: any) => p.nickname === 'Telefon'); cur.number ? room.guess(t.id, cur.public.index, 999_999_998) : room.answer(t.id, cur.public.index, cur.social ? 1 : cur.answerIndex); } catch {}
    await until(() => room.phase !== 'question', 'soru bitti', 4000);
  } else if (ph === 'reveal' || ph === 'leaderboard' || ph === 'round' || ph === 'final-reveal' || ph === 'final-tie' || ph === 'final-judge') {
    const step = room.view().stepId;
    if (!tested.has('space') && ph === 'leaderboard') {
      tested.add('space');
      await desk.locator('[data-remote-bar] button.btn-gold').waitFor({ timeout: 4000 }).catch(() => {});
      await desk.keyboard.press(' ');
      await until(() => room.view().stepId !== step, 'Boşluk = Devam');
      ok(room.view().stepId !== step, 'kumanda: Boşluk Devam yaptı');
      continue;
    }
    if (ph === 'final-judge' && !room.view().final?.overridden) { try { room.finalOverride(true); } catch {} await sleep(150); continue; }
    if (ph === 'reveal' && room.numberStage === null && !q()?.social) { await sleep(200); continue; }
    try { room.advance(step); } catch {}
    await sleep(150);
  } else if (ph === 'final-board') {
    const f = room.view().final;
    if (f.picker === me && !tested.has('pick')) {
      tested.add('pick');
      await desk.locator('[data-final-board] button:not([disabled])').first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(await hint(desk), 'final kategori: tuş ipucu');
      await desk.keyboard.press('ArrowRight');
      await desk.keyboard.press('ArrowRight');
      await desk.keyboard.press('Enter');
      await until(() => room.phase !== 'final-board', 'ok + Enter ile kategori');
      ok(room.phase !== 'final-board', 'final kategorisi ok tuşları + Enter ile seçildi');
    } else {
      const cell = f.board.find((c: any) => c.available && !c.taken);
      try { room.finalPick(f.picker, cell.id); } catch {}
      await sleep(150);
    }
  } else if (ph === 'final-say') {
    const f = room.view().final;
    if (f.attempter === me && !tested.has('final-type')) {
      tested.add('final-type');
      const input = desk.locator('[data-type-answer] input');
      await input.waitFor({ timeout: 5000 });
      await input.click();
      const step = room.view().stepId;
      await desk.keyboard.type('a b');
      ok(room.view().stepId === step, 'yazarken Boşluk Devam yapmadı');
      await desk.keyboard.press('Enter');
      await until(() => room.phase !== 'final-say', 'final Enter');
      ok(room.phase !== 'final-say', 'final cevabı Enter ile gönderildi');
    } else {
      try { room.finalAnswer(f.attempter, 'x'); } catch {}
      await sleep(150);
    }
  } else await sleep(100);
}
ok(errors.length === 0, `tarayıcı hatası yok ${errors.slice(0, 2).join(' | ')}`);
for (const k of ['mcq', 'mcq-num', 'tf', 'tf-d', 'majority', 'number', 'space', 'pick', 'final-type']) ok(tested.has(k), `adım denendi: ${k}`);
await browser.close();
server.http.close();
console.log(fails.length ? `SORUNLAR (${fails.length}):\n- ${fails.join('\n- ')}` : '✓ klavye testi geçti');
process.exit(fails.length ? 1 : 0);
