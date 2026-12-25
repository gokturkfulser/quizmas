// npm run build && npx playwright install webkit && npx tsx scripts/iphone-test.ts
// UI_THEME is forwarded to loadConfig; all traffic and all questions are local test fixtures.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { devices, webkit, type Browser, type Locator, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { loadQuestionBank } from '../server/game/questionBank.js';
import type { RoundSetting } from '../shared/protocol.js';

// sosyal turlar (soon) TEST_MODE'da denenebilir; test içeriği kullanılır
process.env.TEST_MODE = 'true';
const names = ['iPhone SE', 'iPhone 15'] as const;
const types = ['emoji', 'flag', 'image', 'lyric', 'majority', 'mcq', 'number', 'tf', 'whose'];
const rounds: RoundSetting[] = [
  { kind: 'classic', count: 10, categories: ['test-sorulari'], preset: 'balanced', golden: false },
  { kind: 'fun', count: 15, categories: ['test-eglence'], preset: 'balanced', golden: true },
  // sosyal turlar (TEST_MODE'da "soon" turlar denenebilir; en az 4 oyuncu: telefon + 3 bot)
  { kind: 'whose', count: 5, categories: [], preset: 'balanced', golden: false },
  { kind: 'majority', count: 5, categories: [], preset: 'balanced', golden: false },
  { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
  { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
];
const config = { ...loadConfig({ ...process.env, UI_THEME: process.env.UI_THEME, NODE_ENV: 'production', HOST_PASSWORD: 'iphone-test', HOST_PASSWORD_FILE: undefined, TEST_MODE: 'true', PUBLIC_URL: undefined, SOCKET_TRANSPORTS: 'websocket', STATS_FILE: '' }), port: 0, profilesFile: undefined };
const bank = loadQuestionBank(join(config.root, 'data'), { testMode: true });
// Request every fixture type deterministically, without relying on a random draw for coverage.
const classic = bank.byCategory.get('test-sorulari')!;
bank.byCategory.set('test-sorulari', [
  ...(['mcq', 'tf', 'flag', 'emoji'] as const).flatMap((type) => classic.filter((q) => q.type === type).slice(0, 2)),
  ...classic.filter((q) => q.type === 'number'),
]);
const server = createServer({ config, bank, recordGames: false, timings: { answerGraceMs: 300, countdownMs: 650, goldenMs: 650, revealMs: 1100 } });
const ack = async <T extends object = object>(s: Socket, event: string, ...args: unknown[]): Promise<T> => {
  const r = await s.timeout(5000).emitWithAck(event, ...args);
  assert(r?.ok, `${event} rejected: ${r?.error ?? 'no ack'}`);
  return r as T;
};
async function until(condition: () => boolean, label: string) {
  for (let n = 0; n < 200; n++) {
    if (condition()) return;
    await sleep(50);
  }
  throw new Error(`Timed out: ${label}`);
}

const joinInputs = 'form input';
const finalForm = '[data-type-answer]';
const remote = '[data-remote-bar]';
const choiceButtons = 'button[aria-label*=": "]';
const keypad = '[data-keypad-display]';
const keyButtons = `${keypad} + div button`;
const banner = '[role=status][aria-hidden=false]';
const issues: string[] = [];

async function run(browser: Browser, url: string, cookie: string, name: typeof names[number]) {
  const out = join(config.root, 'artifacts', 'iphone', name === 'iPhone SE' ? 'iphone-se' : 'iphone-15');
  await mkdir(out, { recursive: true });
  const { defaultBrowserType, ...device } = devices[name];
  assert(defaultBrowserType === 'webkit' && device.isMobile && device.hasTouch);
  const context = await browser.newContext({ ...device, reducedMotion: 'reduce' });
  // Fail closed for non-loopback traffic. Route interception is limited to external URLs so
  // local WebSocket recovery and cache behaviour are unchanged.
  await context.route((u) => u.origin !== url, (route) => route.abort());
  await context.routeWebSocket((u) => u.host !== new URL(url).host, (ws) => ws.close());
  await context.addInitScript(() => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    let proto = Object.getPrototypeOf(navigator);
    while (proto) {
      Reflect.deleteProperty(proto, 'wakeLock');
      proto = Object.getPrototypeOf(proto);
    }
    if (navigator.wakeLock !== undefined) Object.defineProperty(navigator, 'wakeLock', { value: undefined });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const sockets: Socket[] = [];
  const errors: { phase: string; type: string; message: string; networkProbe: boolean }[] = [];
  const failures: string[] = [];
  const observations: Record<string, unknown> = {};
  const shots = new Set<string>();
  const seen = new Set<string>();
  const entered: string[] = [];
  let stage = 'join';
  let networkProbe = false;
  const check = (condition: unknown, message: string) => { if (!condition) failures.push(message); };
  page.on('pageerror', (e) => errors.push({ phase: stage, type: 'pageerror', message: e.message, networkProbe }));
  page.on('console', (m) => { if (m.type() === 'error') errors.push({ phase: stage, type: 'console', message: m.text(), networkProbe }); });
  const shot = async (label: string) => {
    if (shots.has(label)) return;
    await page.screenshot({ path: join(out, `${label}.png`), animations: 'disabled', timeout: 5000 });
    shots.add(label);
  };
  const socket = async (auth?: string) => {
    const s = connect(url, { forceNew: true, reconnection: false, transports: ['websocket'], timeout: 5000, extraHeaders: auth ? { cookie: auth } : undefined });
    sockets.push(s);
    await new Promise<void>((resolve, reject) => { s.once('connect', resolve); s.once('connect_error', reject); });
    return s;
  };
  const tap = (button: Locator) => button.tap();
  const measure = async (label: string, selector: string, axes: 'both' | 'width' = 'both') => {
    await page.locator(selector).first().waitFor();
    const sample = await page.evaluate(({ selector, axes }) => {
      const vv = visualViewport!;
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      document.body.append(probe);
      const css = getComputedStyle(probe);
      const safe = { t: parseFloat(css.paddingTop), r: parseFloat(css.paddingRight), b: parseFloat(css.paddingBottom), l: parseFloat(css.paddingLeft) };
      probe.remove();
      const bar = document.querySelector('[data-remote-bar]')?.firstElementChild;
      const barRect = bar?.getBoundingClientRect();
      return {
        viewport: { width: vv.width, height: vv.height, x: vv.offsetLeft, y: vv.offsetTop }, safe,
        // kaydırılan aday listesinde yalnız listenin görünen kısmındaki butonlar denetlenir (gerisine kaydırarak ulaşılır)
        boxes: Array.from(document.querySelectorAll(selector), (e) => e).filter((e) => {
          const sc = e.closest('[data-candidates]') as HTMLElement | null;
          if (!sc || sc.scrollHeight <= sc.clientHeight + 1) return true;
          const c = sc.getBoundingClientRect();
          const r = e.getBoundingClientRect();
          return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
        }).map((e) => {
          const r = e.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          const hit = document.elementFromPoint(x, y);
          const overlap = !!barRect && !bar?.contains(e) && r.bottom > barRect.top + 1 && r.top < barRect.bottom - 1 && r.right > barRect.left + 1 && r.left < barRect.right - 1;
          const h = r.width > 0 && r.left >= vv.offsetLeft + safe.l - 1 && r.right <= vv.offsetLeft + vv.width - safe.r + 1;
          const v = r.height > 0 && r.top >= vv.offsetTop + safe.t - 1 && r.bottom <= vv.offsetTop + vv.height - safe.b + 1;
          return { tag: e.tagName, label: e.getAttribute('aria-label')?.split(':')[0], x: r.x, y: r.y, width: r.width, height: r.height,
            font: parseFloat(getComputedStyle(e).fontSize), overflow: Math.max(0, e.scrollWidth - e.clientWidth), overlap,
            visible: h && (axes === 'width' || (v && !!hit && e.contains(hit))) };
        }),
      };
    }, { selector, axes });
    observations[label] = sample;
    check(sample.boxes.every((b) => b.visible && !b.overlap), `${label}: controls clipped, occluded or underneath the remote bar`);
    check(sample.boxes.every((b) => !['INPUT', 'TEXTAREA', 'SELECT'].includes(b.tag) || b.font >= 16), `${label}: a form control has font-size below 16px`);
    return sample;
  };
  const keyboard = async (label: string, input: Locator, controls: string) => {
    await input.focus();
    const { width, height } = page.viewportSize()!;
    try {
      // Native iOS keyboard is not available in Playwright. Resize the viewport; check before
      // tapping (Playwright would otherwise scroll the target into view and hide clipping).
      await page.setViewportSize({ width, height: Math.round(height * 0.55) });
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await measure(`${label}-keyboard`, controls);
      await shot(`${label}-keyboard`);
    } finally {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo(0, 0));
    }
  };

  try {
    const host = await socket(cookie);
    const { code } = await ack<{ code: string }>(host, 'host:create');
    const room = server.manager.get(code)!;
    const next = () => ack(host, 'host:next', { stepId: room.hostView().stepId });
    const roomPlayers = () => room.roster();
    const phoneName = 'iPhone Player';
    await ack(host, 'host:settings', { mode: 'rounds', rounds, durationSec: 30, recordGame: false });
    await page.goto(`${url}/?code=${code}`);
    assert(await page.evaluate(() => navigator.wakeLock === undefined), 'wakeLock was not removed before load');
    const nick = page.locator('input[autocomplete=nickname]');
    const codeInput = page.locator('input[autocomplete=one-time-code]');
    await nick.fill(phoneName);
    await measure('join-input-fonts', joinInputs, 'width');
    await shot('join');
    await keyboard('join-code', codeInput, 'input[autocomplete=one-time-code], form button[type=submit]');
    await keyboard('join-nickname', nick, 'input[autocomplete=nickname], form button[type=submit]');
    stage = 'join-submit';
    await tap(page.getByRole('button', { name: 'Katıl', exact: true }));
    stage = 'join-lobby';
    await page.getByRole('heading', { name: `Hazırsın, ${phoneName}!` }).waitFor();
    const id = roomPlayers().find((p) => p.nickname === phoneName)!.id;
    stage = 'lobby-remote';
    await ack(host, 'host:remote', { playerId: id });
    await page.locator(remote).waitFor();
    const safeRules = await page.evaluate(() => {
      const matches = { mainTop: false, mainBottom: false, remoteBottom: false };
      const main = document.querySelector('main')!;
      const bar = document.querySelector('[data-remote-bar]')!;
      const pending = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules));
      for (const r of pending) {
        if ('cssRules' in r) pending.push(...Array.from((r as CSSGroupingRule).cssRules));
        if (!(r instanceof CSSStyleRule)) continue;
        const top = r.style.getPropertyValue('padding-top').includes('env(safe-area-inset-top)');
        const bottom = r.style.getPropertyValue('padding-bottom').includes('env(safe-area-inset-bottom)');
        if (top && main.matches(r.selectorText)) matches.mainTop = true;
        if (bottom && main.matches(r.selectorText)) matches.mainBottom = true;
        if (bottom && bar.matches(r.selectorText)) matches.remoteBottom = true;
      }
      return { viewportFit: (document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '').includes('viewport-fit=cover'), ...matches };
    });
    observations.safeAreaRules = safeRules;
    check(Object.values(safeRules).every(Boolean), 'Missing viewport-fit=cover or top/bottom safe-area rules');
    await shot('lobby-remote');

    // Kim Yazdı? kişisel sorular: lobide form, klavye açıkken kaydet butonu görünür kalmalı
    stage = 'lobby-whose';
    const whoseForm = page.locator('[data-whose-form] form').first();
    await whoseForm.waitFor();
    const whoseInput = whoseForm.locator('input');
    await whoseInput.fill('Test telefon cevabı');
    const whoseControls = '[data-whose-form] form:first-of-type input, [data-whose-form] form:first-of-type button[type=submit]';
    await measure('whose-form-normal', whoseControls);
    await shot('lobby-whose');
    await keyboard('whose-answer', whoseInput, whoseControls);
    await tap(whoseForm.locator('button[type=submit]'));
    await until(() => !!room.playerView(id).me.whose?.prompts[0]?.answer, 'whose answer saved');

    const reconnect = async () => {
      stage = 'reconnect';
      const beforeScore = room.playerView(id).me.score;
      assert(beforeScore > 0, 'Reconnect should exercise a scored player');
      const session = () => page.evaluate(() => localStorage.getItem('quizmas.player'));
      const originalSession = await session();
      assert(originalSession);
      const playerSocket = () => [...server.io.sockets.sockets.values()].find((s) => s.data.playerId === id);
      const oldSocket = playerSocket()!;
      const visibility = (value: 'visible' | 'hidden') => page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value });
        Object.defineProperty(document, 'hidden', { configurable: true, value: value === 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      }, value);
      networkProbe = true;
      await visibility('hidden');
      await context.setOffline(true);
      // Offline mode alone does not reliably terminate an already-open WebSocket.
      oldSocket.conn.close();
      await page.locator(banner).waitFor();
      await until(() => roomPlayers().some((p) => p.id === id && !p.connected), 'phone disconnected');
      await shot('offline');
      await context.setOffline(false);
      await visibility('visible');
      await until(() => !!playerSocket() && playerSocket()!.id !== oldSocket.id && roomPlayers().some((p) => p.id === id && p.connected), 'same player attached on a new transport');
      await page.locator(banner).waitFor({ state: 'hidden' });
      await page.evaluate(() => { Reflect.deleteProperty(document, 'visibilityState'); Reflect.deleteProperty(document, 'hidden'); });
      networkProbe = false;
      assert.equal(await session(), originalSession, 'resume must retain the player session');
      assert.equal(roomPlayers().filter((p) => p.nickname === phoneName).length, 1);
      assert.equal(room.hostView().remote?.id, id);
      assert.equal(room.playerView(id).me.score, beforeScore);
      observations.reconnect = { disconnected: true, resumedSamePlayerAndToken: true, retainedScore: beforeScore };
      await shot('reconnected');
    };

    const bots = await Promise.all(['Bot One', 'Bot Two', 'Bot Three'].map(async (nickname) => {
      const sock = await socket();
      const joined = await ack<{ playerId: string }>(sock, 'player:join', { code, nickname });
      for (const slot of [0, 1]) await ack(sock, 'player:whose-answer', { slot, text: `Test ${nickname} ${slot + 1}` });
      return { sock, id: joined.playerId };
    }));
    stage = 'start';
    await ack(host, 'host:start');
    const planned = room['questions'];
    assert(planned.every((q) => q.id.startsWith('test-') || !!q.placeholder), 'Non-test question in plan');
    assert.deepEqual([...new Set(planned.map((q) => q.public.type))].sort(), types, 'Test plan must cover all question types');
    // A grouped 12-digit quantity plus the longest selected unit is the worst width case.
    const widestNumber = planned.filter((q) => q.number).sort((a, b) => {
      const width = (q: typeof a) => (q.number?.kind === 'quantity' ? 3 : 0) + (q.number?.unit?.length ?? 0);
      return width(b) - width(a);
    })[0];
    let typed = 0;
    let finalTurns = 0;
    let guard = 0;
    while (room.phase !== 'podium' && ++guard < 450) {
      const view = room.hostView();
      stage = view.phase;
      switch (view.phase) {
        case 'round': {
          entered.push(view.round.kind);
          const advance = page.locator(remote).getByRole('button');
          await advance.waitFor();
          await measure(`round-${view.round.kind}-safe-area`, `${remote} button`);
          await shot(`round-${view.round.kind}`);
          await next();
          break;
        }
        case 'countdown':
        case 'golden':
          if (!shots.has(view.phase)) {
            // Tema bağımsız: klasikte "Hazır ol · 3", stüdyoda "Hazır ol"; altın soru başlığı her iki temada
            const seen = await page
              .getByText(view.phase === 'countdown' ? /Hazır ol/ : /Altın soru|ALTIN SORU/)
              .first()
              .waitFor({ timeout: 2500 })
              .then(() => true, () => false);
            // Kısa test zamanlamalarında faz ekrana gelmeden geçebilir: geçtiyse hata sayılmaz
            if (seen) await shot(view.phase);
            else assert(room.hostView().stepId !== view.stepId, `${view.phase} ekranı görünmedi`);
          }
          await until(() => room.hostView().stepId !== view.stepId, `${view.phase} advance`);
          break;
        case 'question': {
          const q = room['questions'][view.question.index]!;
          const type = q.public.type;
          if (type === 'whose' || type === 'majority') {
            assert(q.id.startsWith('test-') || q.id.startsWith('whose-'), 'Non-test social question');
            const first = !seen.has(type);
            seen.add(type);
            const buttons = page.locator('.social-choices button');
            await buttons.first().waitFor();
            if (first) {
              await measure(`question-${type}-safe-area`, `.social-choices button, ${remote} button`);
              await shot(`question-${type}`);
            }
            await tap(buttons.first());
            await until(() => room.playerView(id).me.answered !== null || room.phase !== 'question', 'phone social choice received');
            const n = view.question.options.length;
            await Promise.all(bots.map((b, i) => b.sock.timeout(5000).emitWithAck('player:answer', { index: view.question.index, choice: (i + 1) % n }).catch(() => null)));
            if (room.phase === 'question') await ack(host, 'host:close-answers', { stepId: room.hostView().stepId });
            await until(() => room.phase === 'reveal', 'social reveal');
            if (!shots.has(`reveal-${type}`)) {
              await page.locator('[data-social-reveal]').waitFor();
              await shot(`reveal-${type}`);
            }
            // sosyal sonuç kendiliğinden geçmez: host Devam
            if (room.phase === 'reveal') await ack(host, 'host:next', { stepId: room.hostView().stepId });
            await until(() => room.phase !== 'reveal', 'social reveal advance');
            break;
          }
          assert(q.id.startsWith('test-'));
          const first = !seen.has(type);
          seen.add(type);
          const correct = q.number;
          if (correct) {
            const key = (label: string) => page.getByRole('button', { name: label, exact: true });
            await page.locator(keypad).waitFor();
            if (first) {
              await measure('keypad-controls', `${keypad}, ${keyButtons}, ${remote} button`, 'width');
              await measure('keypad-initial-viewport', `${keypad}, ${keyButtons}, ${remote} button`);
            }
            if (q === widestNumber) {
              for (const digit of '987654321012') await tap(key(digit));
              const display = await measure('keypad-max-digits', `${keypad} > span:first-child`, 'width');
              check(display.boxes[0]!.overflow <= 1, 'Keypad display truncates maximum-length guess');
              await shot('question-number-max');
              for (let i = 0; i < 12; i++) await tap(key('Sil'));
            }
            for (const digit of String(correct.answer)) await tap(key(digit));
            await shot('question-number');
            await tap(key('Onayla'));
            await until(() => room.playerView(id).me.guess === correct.answer, 'phone number guess received');
            await Promise.all(bots.map((b, i) => ack(b.sock, 'player:guess', { index: view.question.index, value: correct.answer + 100 * (i + 1) })));
          } else {
            const answers = page.locator(choiceButtons);
            await answers.first().waitFor();
            await measure(`question-${type}-${view.question.index + 1}-safe-area`, `${choiceButtons}, ${remote} button`);
            if (first) await shot(`question-${type}`);
            await tap(answers.nth(q.answerIndex));
            await until(() => room.playerView(id).me.answered === q.answerIndex, 'phone choice received');
            await Promise.all(bots.map((b, i) => ack(b.sock, 'player:answer', { index: view.question.index, choice: i === 0 ? q.answerIndex : (q.answerIndex + 1) % q.public.options.length })));
          }
          await until(() => room.phase === 'reveal', 'question reveal');
          if (correct) {
            // Sayı açılışı: tahminler (cevap yok) → Devam → sayaç/sonuç → Devam → sıralama
            await page.locator('[data-number-phone=wait]').waitFor();
            await shot('reveal-number-guesses');
            await measure('reveal-number-guesses', `[data-number-phone], ${remote} button`);
            await tap(page.locator(remote).getByRole('button'));
            await page.locator('[data-number-phone=result]').waitFor(); // reducedMotion: sonuç hareketsiz, hemen
            await measure('reveal-number-result', `[data-number-phone] > div, ${remote} button`);
            await shot('reveal-number');
            for (let k = 0; k < 3 && room.phase === 'reveal'; k++) await next();
            break;
          }
          if (!shots.has(`reveal-${type}`)) {
            await page.getByRole('heading', { name: 'Doğru!', exact: true }).waitFor();
            await shot(`reveal-${type}`);
          }
          await until(() => room.phase !== 'reveal', 'reveal advance');
          break;
        }
        case 'leaderboard':
          await page.getByText(/sonrası|genel sıralama/).first().waitFor();
          await shot(view.roundEnd ? `leaderboard-round-${view.round?.kind}` : 'leaderboard-question');
          if (view.index === 0) {
            await reconnect();
            await tap(page.locator(remote).getByRole('button'));
            await until(() => room.hostView().stepId !== view.stepId, 'remote advance after resume');
          } else await next();
          break;
        case 'final-board': {
          assert.equal(view.final.finalists.length, 2);
          assert(view.final.finalists.some((p) => p.id === id), 'Phone must be a finalist');
          assert(view.final.board.every((c) => c.id.startsWith('test-')), 'Non-test final board');
          finalTurns++;
          const board = page.locator('[data-final-board]');
          await board.waitFor();
          await shot('final-board');
          if (view.final.picker === id) {
            const category = board.locator('button:not([disabled])').first();
            await category.waitFor();
            await tap(category);
          }
          else await ack(bots.find((b) => b.id === view.final.picker)!.sock, 'player:final-pick', { category: view.final.board.find((c) => !c.taken && c.available)!.id });
          await until(() => room.phase === 'final-say', 'final category picked');
          break;
        }
        case 'final-say': {
          const q = room['final']!.q!;
          assert(q.id.startsWith('test-'), 'Non-test final question');
          if (view.final.attempter === id) {
            const input = page.locator(`${finalForm} input`);
            const submit = page.locator(`${finalForm} button[type=submit]`);
            await input.fill(q.answer);
            const controls = `${finalForm} input, ${finalForm} button[type=submit]`;
            await measure(`final-type-turn-${view.final.turn + 1}-normal`, controls);
            await shot('final-type');
            await keyboard(`final-type-turn-${view.final.turn + 1}`, input, controls);
            await tap(submit);
            typed++;
          } else {
            await ack(bots.find((b) => b.id === view.final.attempter)!.sock, 'player:final-answer', { text: q.answer });
          }
          await until(() => room.phase === 'final-judge', 'typed final answer received');
          assert(room['final']?.verdict, 'Typed final answer should be accepted');
          break;
        }
        case 'final-judge':
          await page.locator('[data-typed]').waitFor();
          await shot('final-judge');
          await next();
          break;
        case 'final-reveal':
          await page.getByText(/^Bildin!$| bildi$/).first().waitFor();
          await shot('final-reveal');
          await next();
          break;
        case 'final-tie':
          await page.locator('[data-tie]').waitFor();
          await shot('final-tie');
          await next();
          break;
        default:
          throw new Error(`Unexpected phase ${view.phase}`);
      }
    }
    assert.equal(room.phase, 'podium', 'Full game did not reach podium');
    assert(finalTurns === 4 && typed >= 1, 'Phone did not play the entire final and type an answer');
    assert.deepEqual(entered, ['classic', 'fun', 'whose', 'majority', 'number', 'final']);
    assert.deepEqual([...seen].sort(), types);
    await page.getByRole('heading', { name: /Şampiyon sensin|Ortak şampiyonsun|Podyumdasın/ }).waitFor();
    await shot('podium');
    observations.game = { rounds: entered, questionTypes: [...seen].sort(), finalTurns, typed, podium: true };
  } catch (error) {
    // Avoid dumping Playwright locators/DOM or question/answer text into CI logs.
    const message = error instanceof Error ? (error.name === 'AssertionError' ? error.message.replace(/\s+/g, ' ').slice(0, 300) : error.message.split('\n')[0]) : 'Unknown error';
    failures.push(`${stage}: ${message}`);
    await shot('failure').catch(() => {});
  } finally {
    // Only transport failures intentionally induced by the offline probe are expected.
    for (const e of errors) {
      // Safari, Android için bilerek bırakılan interactive-widget viewport anahtarını tanımaz: zararsız uyarı
      const expected = (e.networkProbe && e.type === 'console' && /WebSocket|network connection was lost|offline/i.test(e.message)) || (e.type === 'console' && /"interactive-widget" not recognized/.test(e.message));
      if (!expected) failures.push(`${e.phase}: ${e.type}: ${e.message}`);
    }
    await writeFile(join(out, 'report.json'), JSON.stringify({ device: name, viewport: device.viewport, theme: process.env.UI_THEME ?? null, observations, errors, failures, screenshots: [...shots] }, null, 2));
    console.log(`${name}: ${shots.size} screenshots; ${failures.length} failure(s)`);
    for (const failure of failures) issues.push(`${name}: ${failure}`);
    sockets.forEach((s) => s.disconnect());
    await context.close();
  }
}

let browser: Browser | undefined;
try {
  await new Promise<void>((resolve, reject) => {
    server.http.once('error', reject);
    server.http.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.http.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const login = await fetch(`${url}/api/host/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'iPhone Test Host', pin: '6835', pinRepeat: '6835', invite: config.hostPassword }) });
  assert(login.ok, `Test host registration failed: ${login.status}`);
  const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
  assert(cookie && cookie.startsWith('qm_host='));
  browser = await webkit.launch();
  // Windows WebKit's touch/focus simulation can interfere across simultaneous pages.
  for (const name of names) await run(browser, url, cookie, name);
} finally {
  await browser?.close();
  await server.close();
}
for (const issue of issues) console.error(issue);
if (issues.length) process.exitCode = 1;
