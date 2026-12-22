// Turlu oyun ekran görüntüleri: host (1440×900) ve telefon (390×844).
// YALNIZCA test kategorileri (TEST_MODE bankası) kullanılır; gerçek soru metni kareye girmez.
// Kullanım: npm run build:client && PORT=3100 npx tsx scripts/screenshots-rounds.ts [çıktı-klasörü]
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { GAME_TIMINGS, findRoot } from '../server/config.js';
import { nullStats } from '../server/game/stats.js';

const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'screens-rounds'));
mkdirSync(out, { recursive: true });
const PASSWORD = 'shot';
const PORT = Number(process.env.PORT ?? 3100);

const server = createServer({
  config: { port: PORT, hostPassword: PASSWORD, publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null },
  stats: nullStats,
  // Geçişleri script yapar: reveal/sıralama/final kararları çekim için bekler (gerçek zamanlamalar ekranda görünmez)
  timings: { ...GAME_TIMINGS, revealMs: 120_000, leaderboardMs: 120_000, numberRevealMs: 120_000, roundIntroMs: 120_000, finalJudgeMs: 120_000, finalRevealMs: 120_000, finalTieMs: 120_000 },
});
await new Promise<void>((r) => server.http.listen(PORT, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
console.log(`sunucu ${url}`);

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const specCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const host = await desk.newPage();
const phone = await phoneCtx.newPage();
const spectator = await specCtx.newPage();
const shots: string[] = [];
const shot = async (p: Page, name: string, wait = 900) => {
  await sleep(wait);
  await p.screenshot({ path: join(out, `${name}.png`) });
  shots.push(name);
  console.log('📸', name);
};

// ---- host girişi + oda
await host.goto(`${url}/host`);
await host.fill('input[type=password]', PASSWORD);
await host.click('button:has-text("Giriş yap")');
await host.click('button:has-text("Oda aç")');
await host.waitForSelector('text=Oda kodu');
const code = (await host.locator('header', { hasText: /Oda\s+\d{4}/ }).first().innerText()).match(/Oda\s+(\d{4})/)?.[1];
if (!code) throw new Error('oda kodu okunamadı');
const room = () => server.manager.get(code) as any;
const cookie = (await desk.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
const ctl: Socket = connect(url, { transports: ['websocket'], forceNew: true, extraHeaders: { cookie } });
await new Promise<void>((r) => ctl.on('connect', () => r()));
const emit = (s: Socket, ev: string, ...args: unknown[]) => new Promise<any>((r) => (s.emit as any)(ev, ...args, r));
await emit(ctl, 'host:watch', { code });
const next = () => emit(ctl, 'host:next');
const waitPhase = async (phase: string | string[], timeout = 20000) => {
  const want = Array.isArray(phase) ? phase : [phase];
  const t0 = Date.now();
  while (!want.includes(room().phase)) {
    if (Date.now() - t0 > timeout) throw new Error(`faz bekleniyordu: ${want}, şu an ${room().phase}`);
    await sleep(40);
  }
};

// ---- oyuncular: telefon (Noel Baba), seyirci telefonu (Ece) ve socket botları
await phone.goto(`${url}/?code=${code}`);
await phone.fill('input[autocomplete=nickname]', 'Noel Baba');
await phone.click('button:has-text("Katıl")');
await phone.waitForSelector('text=Hazırsın');
await spectator.goto(`${url}/?code=${code}`);
await spectator.fill('input[autocomplete=nickname]', 'Ece');
await spectator.click('button:has-text("Katıl")');
await spectator.waitForSelector('text=Hazırsın');
const names = ['Ayşe', 'Bora', 'Cem', 'Deniz'];
const bots: { name: string; s: Socket; id: string }[] = [];
for (const n of names) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  const j = await emit(s, 'player:join', { code, nickname: n });
  const bot = { name: n, s, id: j.playerId as string };
  bots.push(bot);
  s.on('state', (v: any) => {
    if (v.phase !== 'question') return;
    const q = room().questions[v.question.index];
    if (q.number) {
      if (v.me.guess !== null && v.me.guess !== undefined) return;
      // Tam isabet yok: cevabın %3–25 uzağı
      const f = 1 + (Math.random() < 0.5 ? -1 : 1) * (0.03 + Math.random() * 0.22);
      const value = q.number.kind === 'year' ? Math.round(q.number.answer + (Math.random() < 0.5 ? -1 : 1) * (2 + Math.floor(Math.random() * 30))) : Math.round(q.number.answer * f);
      setTimeout(() => s.emit('player:guess', { index: v.question.index, value }, () => {}), 1500 + Math.random() * 2500);
    } else if (v.me.answered === null) {
      const n = q.public.options.length;
      const choice = Math.random() < 0.35 ? q.answerIndex : (q.answerIndex + 1 + Math.floor(Math.random() * (n - 1))) % n;
      setTimeout(() => s.emit('player:answer', { index: v.question.index, choice }, () => {}), 1500 + Math.random() * 2500);
    }
  });
}
const ece = () => [...room()['players'].values()].find((p: any) => p.nickname === 'Ece');

// ---- lobi: turlu oyun, test kategorileri
await sleep(1200);
await host.click('button:has-text("🧪 Test")'); // 1. tur (Klasik) test kategorisi → diğer turlar da test havuzuna geçer
await sleep(300);
// Gerçek bankada Eğlenceli/Sayı/Final henüz oynanamıyorsa varsayılan akışta yoktur: test havuzunda eklenir
for (const kind of ['Eğlenceli', 'Sayı tahmini', 'Final']) {
  const has = room().settings.rounds.some((r: any) => ({ Eğlenceli: 'fun', 'Sayı tahmini': 'number', Final: 'final' })[kind] === r.kind);
  if (!has) {
    await host.click(`button:has-text("+ ${kind}")`);
    await sleep(250);
  }
}
await host.click('[role=button][aria-pressed]:has-text("Klasik")');
await host.click('[aria-label="1. tur soru sayısı"] button:has-text("5")');
await host.click('[aria-label="3. tur soru sayısı"] button:has-text("3")');
await sleep(600);
const rs = room().settings.rounds;
console.log('turlar:', rs.map((r: any) => `${r.kind}:${r.count}:${r.categories.join('+')}`).join(' · '));
if (!rs.every((r: any) => r.categories.every((c: string) => c.startsWith('test-')))) throw new Error('test kategorileri seçilmedi');
await shot(host, '01-host-lobi-tur-kurulumu', 900);
// 2. turu (Eğlenceli) seç: kendi kategori ağacı ve ayarları
await host.click('[role=button][aria-pressed]:has-text("Eğlenceli")');
await shot(host, '02-host-lobi-eglenceli-tur', 700);

// ---- başlat → tur girişi
await host.click('button:has-text("Başlat")');
await waitPhase('round');
await shot(host, '03-host-tur-girisi', 1600);
await shot(phone, '04-telefon-tur-girisi', 0);

const tapChoice = async (p: Page, choice: number) => {
  await p.locator('button[aria-label*=": "]').nth(choice).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
};
const tapKeys = async (p: Page, digits: string) => {
  for (const d of digits) {
    await p.locator(`button[aria-label="${d}"]`).dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
    await sleep(70);
  }
};
const ecePlays = async (q: any) => {
  // Seyirci telefonu da normal oyuncu: cevabı script verir
  const id = ece().id;
  try {
    if (q.number) room().guess(id, q.public.index, Math.round(q.number.answer * 1.4) + 7);
    else room().answer(id, q.public.index, (q.answerIndex + 1) % q.public.options.length);
  } catch {
    /* zaten cevapladı */
  }
};

// ---- normal turlar ve sayı tahmini
const want = new Set(['image', 'lyric', 'keypad', 'number-reveal', 'exact']);
let roundEndShot = false;
for (let guard = 0; guard < 600; guard++) {
  const ph = room().phase;
  if (ph === 'round') {
    if (room().plan[room().roundIdx].setting.kind === 'final') break;
    await next();
    continue;
  }
  if (ph === 'leaderboard') {
    const v = room().view();
    if (v.roundEnd && v.finalists && !roundEndShot) {
      // Finalden önce: iki finalistin puanını eşitle (beraberlik ekranı için) ve Noel Baba'yı finale al
      const players = [...room()['players'].values()] as any[];
      const nb = players.find((p) => p.nickname === 'Noel Baba');
      const ay = players.find((p) => p.nickname === 'Ayşe');
      for (const p of players) p.score = p === nb || p === ay ? 12000 : Math.min(p.score, 9000);
      nb.correct = 12;
      ay.correct = 11;
      room()['recomputeRanks'](false);
      room()['broadcast']();
      await shot(host, '13-host-genel-siralama-finalistler', 1400);
      roundEndShot = true;
    }
    await next();
    continue;
  }
  if (ph === 'golden' || ph === 'countdown') {
    await next();
    await sleep(150);
    continue;
  }
  if (ph === 'reading') {
    const q = room().questions[room().index];
    if (q.number && want.has('keypad')) {
      await sleep(400);
      await next();
      continue;
    }
    await next();
    continue;
  }
  if (ph === 'question') {
    const q = room().questions[room().index];
    const type = q.public.type;
    if (type === 'image' && want.has('image')) {
      await phone.waitForSelector('button:not([disabled])[aria-label*=": "]');
      await shot(host, '05-host-fotograf-sorusu', 1200);
      await shot(phone, '06-telefon-fotograf-sorusu', 0);
      want.delete('image');
    } else if (type === 'lyric' && want.has('lyric')) {
      await phone.waitForSelector('button:not([disabled])[aria-label*=": "]');
      await shot(host, '07-host-sarki-sozu-sorusu', 1200);
      await shot(phone, '08-telefon-sarki-sozu-sorusu', 0);
      want.delete('lyric');
    }
    await ecePlays(q);
    if (q.number) {
      await phone.waitForSelector('[data-keypad-display]');
      if (want.has('keypad')) {
        await tapKeys(phone, String(q.number.answer + (q.number.kind === 'year' ? 3 : 1234)));
        await shot(phone, '09-telefon-sayi-tus-takimi', 300);
        want.delete('keypad');
        await phone.locator('button[aria-label="Onayla"]').dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
        await waitPhase('reveal', 15000);
        await shot(host, '10-host-sayi-dogrusu-reveal', 4200);
        await shot(phone, '11-telefon-sayi-reveal', 0);
        want.delete('number-reveal');
      } else if (want.has('exact')) {
        await tapKeys(phone, String(q.number.answer));
        await phone.locator('button[aria-label="Onayla"]').dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
        await waitPhase('reveal', 15000);
        await shot(host, '12a-host-tam-isabet', 4600);
        await shot(phone, '12b-telefon-tam-isabet', 0);
        want.delete('exact');
      } else {
        await tapKeys(phone, '1');
        await phone.locator('button[aria-label="Onayla"]').dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
        await waitPhase('reveal', 15000);
      }
    } else {
      await phone.waitForSelector('button:not([disabled])[aria-label*=": "]');
      await tapChoice(phone, q.answerIndex);
      await waitPhase('reveal', 15000);
    }
    continue;
  }
  if (ph === 'reveal') {
    await next();
    continue;
  }
  await sleep(50);
}
if (want.size) console.warn(`⚠ çekilemeyen kareler: ${[...want].join(', ')}`);

// ---- final
await waitPhase('round');
await shot(host, '14-host-final-girisi', 1800);
await next();
await waitPhase('final-board');
const F = () => room().view().final;
const ay = bots.find((b) => b.name === 'Ayşe')!;
const nbId = () => ([...room()['players'].values()] as any[]).find((p) => p.nickname === 'Noel Baba').id;
const answerText = () => room()['final'].q.answer as string;
const botAnswer = (text: string) => emit(ay.s, 'player:final-answer', { text });
const phoneType = async (text: string, submit = true) => {
  await phone.waitForSelector('[data-type-answer] input');
  await phone.fill('[data-type-answer] input', text);
  if (submit) await phone.click('[data-type-answer] button[type=submit]');
};
if (F().picker !== nbId()) throw new Error('lider Noel Baba değil');

// Tur 1: Noel Baba seçer (telefondan), "SÖYLE" ekranı, yazma ekranı, doğru → +1000
await shot(host, '15-host-final-tahtasi', 1200);
await shot(phone, '16-telefon-final-tahtasi-secen', 0);
await shot(spectator, '17-telefon-final-seyirci', 0);
await phone.locator('[data-final-board] button:not([disabled])').nth(0).click();
await waitPhase('final-say');
await shot(host, '18-host-final-soyle', 1300);
await phone.waitForSelector('[data-type-answer] input');
await phoneType(answerText().slice(0, Math.max(3, answerText().length - 3)), false);
await shot(phone, '19-telefon-final-yazma', 300);
await phoneType(answerText());
await waitPhase('final-judge');
await shot(host, '20-host-final-cevap-dogru', 2600);
await next(); // → reveal
await next(); // → tahta

// Tur 2: Ayşe seçer, ilk denemede bilir → +1000
await waitPhase('final-board');
await shot(host, '21-host-final-tahtasi-kategori-dustu', 1300);
await emit(ay.s, 'player:final-pick', { category: F().board.find((c: any) => !c.taken && c.available).id });
await waitPhase('final-say');
await botAnswer(answerText());
await next();
await next();

// Tur 3: Noel Baba seçer; kimse bilemez. 2. denemede kutular, 3.'de 1 harf, 4.'de 2 harf (ilk harf hâlâ kapalı)
await waitPhase('final-board');
await phone.locator('[data-final-board] button:not([disabled])').nth(0).click();
await waitPhase('final-say');
await phoneType('Yanlış cevap');
await waitPhase('final-judge');
await shot(host, '22-host-final-cevap-yanlis', 2600);
await next();
await waitPhase('final-say');
await botAnswer(answerText().slice(0, -1)); // yazım hatası → otomatik yanlış
await waitPhase('final-judge');
await next();
await waitPhase('final-say');
await shot(host, '23-host-final-bir-harf-acildi', 1400);
await shot(phone, '24-telefon-final-harf-acildi-yazma', 0);
await phoneType('yine yanlış');
await waitPhase('final-judge');
await next();
await waitPhase('final-say');
await shot(host, '25-host-final-iki-harf-acildi', 1400);
await shot(spectator, '26-telefon-seyirci-ipucu', 0);
await botAnswer('bilmiyorum');
await waitPhase('final-judge');
await next();
await waitPhase('final-reveal');
await shot(host, '26b-host-final-kimse-bilemedi', 1800);
await next();

// Tur 4: Ayşe seçer; dört deneme de host tarafından reddedilir (sözlü yanlış) → 1000–1000 beraberlik
await waitPhase('final-board');
await emit(ay.s, 'player:final-pick', { category: F().board.find((c: any) => !c.taken && c.available).id });
for (let a = 0; a < 4; a++) {
  await waitPhase('final-say');
  await emit(ctl, 'host:final-override', { accept: false });
  await waitPhase('final-judge');
  await next();
}
await waitPhase('final-reveal');
await next();
await waitPhase('final-tie');
await shot(host, '27-host-berabere', 2600);
await shot(phone, '28-telefon-berabere', 0);
await next();
await waitPhase('podium');
await shot(host, '29-host-podyum', 2800);
await shot(phone, '30-telefon-podyum', 0);

ctl.disconnect();
bots.forEach((b) => b.s.disconnect());
await browser.close();
await server.close();
console.log(`✓ ${shots.length} kare · ${out}`);
process.exit(0);
