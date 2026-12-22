// Turlu oyun ekran görüntüleri: host (1440×900) ve telefon (390×844).
// YALNIZCA test kategorileri (TEST_MODE bankası) kullanılır; gerçek soru metni kareye girmez.
// Puanlara dokunulmaz: 1. oyun 4 turu kesintisiz oynar (final puanları taşınır). Beraberlik ekranı için
// aynı odada 2. bir oyun oynanır: iki finalist sayı turunda aynı tam isabetleri yapıp finale eşit girer.
// Kullanım: npm run build:client && PORT=3100 npx tsx scripts/screenshots-rounds.ts [çıktı-klasörü]
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { io as connect, type Socket } from 'socket.io-client';
import { createServer } from '../server/app.js';
import { findRoot } from '../server/config.js';
import { nullStats } from '../server/game/stats.js';

const root = findRoot();
const out = resolve(process.argv[2] ?? join(root, 'artifacts', 'screens-rounds'));
mkdirSync(out, { recursive: true });
const PASSWORD = 'shot';
const PORT = Number(process.env.PORT ?? 3100);

const server = createServer({
  config: { port: PORT, hostPassword: PASSWORD, publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || null, transports: ['websocket'], production: true, root, testMode: true, statsFile: null },
  stats: nullStats,
  // Soru dışındaki ekranlar çekim boyunca bir sonraki komutu bekler.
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
const watched = await emit(ctl, 'host:watch', { code });
if (!watched.ok) throw new Error(watched.message);
const next = async () => {
  const v = room().view();
  const ack = await emit(ctl, 'host:next', { stepId: v.stepId });
  if (!ack.ok) throw new Error(`host:next (${v.phase}): ${ack.message}`);
};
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
let tieMode = false;
const bots: { name: string; s: Socket; id: string }[] = [];
for (const n of names) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  await new Promise<void>((r) => s.on('connect', () => r()));
  const j = await emit(s, 'player:join', { code, nickname: n });
  const bot = { name: n, s, id: j.playerId as string };
  bots.push(bot);
  s.on('state', (v: any) => {
    if (v.phase !== 'question' || tieMode) return;
    const q = room().questions[v.question.index];
    if (q.number) {
      if (v.me.guess !== null && v.me.guess !== undefined) return;
      // Tam isabet yok: cevabın %3–25 uzağı
      const f = 1 + (Math.random() < 0.5 ? -1 : 1) * (n === 'Ayşe' ? 0.03 : 0.03 + Math.random() * 0.22);
      const value = q.number.kind === 'year' ? Math.round(q.number.answer + (Math.random() < 0.5 ? -1 : 1) * (2 + Math.floor(Math.random() * 30))) : Math.round(q.number.answer * f);
      setTimeout(() => s.emit('player:guess', { index: v.question.index, value }, () => {}), 1500 + Math.random() * 2500);
    } else if (v.me.answered === null) {
      const n = q.public.options.length;
      const choice = Math.random() < (n === 'Ayşe' ? 0.9 : 0.35) ? q.answerIndex : (q.answerIndex + 1 + Math.floor(Math.random() * (n - 1))) % n;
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

// Noel Baba'ya lobi oyuncu çipinden kumandayı ver; iki cihazda da sahiplik görünmeli.
const remoteBar = phone.locator('[data-remote-bar]');
const ownerBadge = host.locator('[data-remote-owner]');
const chip = host.locator('li').filter({ has: host.getByText('Noel Baba', { exact: true }) });
await chip.getByRole('button', { name: 'Kumandayı ver', exact: true }).click();
await ownerBadge.waitFor({ state: 'visible' });
if (!(await ownerBadge.innerText()).includes('Noel Baba')) throw new Error('host yanlış kumanda sahibini gösteriyor');
if (room().view().remote?.nickname !== 'Noel Baba') throw new Error('kumanda sunucuda verilmedi');
await remoteBar.waitFor({ state: 'visible' });
await spectator.locator('[data-remote-bar]').waitFor({ state: 'hidden' });
await shot(host, '32-host-lobi-kumanda-verildi', 500);

// ---- başlat → tur girişi
await host.click('button:has-text("Başlat")');
await waitPhase('round');
if (room().questions.some((q: any) => !q.id.startsWith('test-'))) throw new Error('test dışı soru seçildi');
await shot(host, '03-host-tur-girisi', 1600);
await shot(phone, '04-telefon-tur-girisi', 0);
await host.locator('body').click({ position: { x: 3, y: 3 } });
await host.keyboard.press('ArrowRight');
await waitPhase('countdown');
await host.getByText('Hazır ol · Devam ile soruyu aç', { exact: true }).waitFor();
await host.keyboard.press('Space');
await waitPhase('reading');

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
  // Seyirci telefonu da normal oyuncu (her 4 sorudan birini bilir, finale kalmaz): cevabı script verir
  const id = ece().id;
  try {
    if (q.number) room().guess(id, q.public.index, Math.round(q.number.answer * 1.4) + 7);
    else room().answer(id, q.public.index, q.public.index % 4 === 0 ? q.answerIndex : (q.answerIndex + 1) % q.public.options.length);
  } catch {
    /* zaten cevapladı */
  }
};

// ---- normal turlar ve sayı tahmini
const want = new Set(['image', 'lyric', 'keypad', 'number-reveal', 'exact']);
let roundEndShot = false;
let preFinal: Record<string, number> = {};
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
      // Final öncesi genel sıralama: puanlar olduğu gibi (değiştirilmez); finale taşınan puanlar kayda alınır
      preFinal = Object.fromEntries(([...room()['players'].values()] as any[]).map((p) => [p.id, p.score]));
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
    if (q.public.index === 0) {
      const finish = remoteBar.getByRole('button', { name: 'Süreyi bitir' });
      await finish.waitFor();
      await shot(phone, '33-telefon-kumanda-soru', 350);
      await tapChoice(phone, q.answerIndex);
      await ecePlays(q);
      await finish.click();
      await waitPhase('reveal');
      await shot(phone, '34-telefon-kumanda-reveal', 850);
      await shot(host, '35-host-kumanda-rozeti', 0);
      await remoteBar.getByRole('button', { name: /Devam/ }).click();
      await waitPhase('leaderboard');
      continue;
    }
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
const players = () => [...room()['players'].values()] as any[];
const nbId = () => players().find((p) => p.nickname === 'Noel Baba').id;
const answerText = () => room()['final'].q.answer as string;
const phoneType = async (text: string, submit = true) => {
  await phone.waitForSelector('[data-type-answer] input');
  await phone.fill('[data-type-answer] input', text);
  if (submit) await phone.click('[data-type-answer] button[type=submit]');
};
// Rakip finalist (bot ya da Ece): hamleleri sunucu API'siyle (socket olayıyla aynı yol)
const oppId = () => F().finalists.map((f: any) => f.id).find((id: string) => id !== nbId());
const oppPick = () => room().finalPick(oppId(), F().board.find((c: any) => !c.taken && c.available).id);
const oppAnswer = (text: string) => room().finalAnswer(oppId(), text);
const assertCarried = (label: string) => {
  for (const f of F().finalists) if (f.score !== preFinal[f.id]) throw new Error(`${label}: ${f.nickname} finale ${f.score} ile girdi, tur sonu ${preFinal[f.id]}`);
  for (const p of players()) if (!F().finalists.some((f: any) => f.id === p.id) && p.score !== preFinal[p.id]) throw new Error(`${label}: seyirci ${p.nickname} puanı değişti`);
};
if (!F().finalists.some((f: any) => f.id === nbId())) throw new Error('Noel Baba finalde değil');
if (F().finalists.some((f: any) => f.nickname === 'Ece')) throw new Error('seyirci Ece finale kaldı; tekrar çalıştır');
if (F().picker !== nbId()) throw new Error('lider Noel Baba değil');
assertCarried('final başı');
console.log('finalistler:', F().finalists.map((f: any) => `${f.nickname} ${f.score}`).join(' · '), '· seyirci Ece', preFinal[players().find((p) => p.nickname === 'Ece').id]);

// Tur 1: Noel Baba seçer (telefondan), "SÖYLE" ekranı (Kabul/Reddet soluk), yazma ekranı, doğru → +1000
await shot(host, '15-host-final-tahtasi', 1200);
await shot(phone, '16-telefon-final-tahtasi-secen', 0);
await shot(spectator, '17-telefon-final-seyirci', 0);
await phone.locator('[data-final-board] button:not([disabled])').nth(0).click();
await waitPhase('final-say');
await shot(host, '18-host-final-soyle-butonlar-soluk', 1300);
await phone.waitForSelector('[data-type-answer] input');
await phoneType(answerText().slice(0, Math.max(3, answerText().length - 3)), false);
await shot(phone, '19-telefon-final-yazma', 300);
await phoneType(answerText());
await waitPhase('final-judge');
await shot(host, '20-host-final-cevap-dogru-butonlar-normal', 2600);
await next(); // → reveal
await next(); // → tahta

// Tur 2: rakip seçer, ilk denemede bilir → +1000
await waitPhase('final-board');
await shot(host, '21-host-final-tahtasi-kategori-dustu', 1300);
oppPick();
await waitPhase('final-say');
oppAnswer(answerText());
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
oppAnswer(answerText().slice(0, -1)); // yazım hatası → otomatik yanlış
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
oppAnswer('bilmiyorum');
await waitPhase('final-judge');
await next();
await waitPhase('final-reveal');
await shot(host, '26b-host-final-kimse-bilemedi', 1800);
await next();

// Tur 4: rakip seçer; telefonu "kapanmış" gibi cevap gelmez → host Reddet'e basar, iki adımlı onay ister
await waitPhase('final-board');
oppPick();
await waitPhase('final-say');
await sleep(900);
await host.click('button[data-override=reject]');
await shot(host, '31-host-override-iki-adimli-onay', 500);
await host.click('button[data-override=reject][data-armed]');
await waitPhase('final-judge');
await next();
for (let a = 1; a < 4; a++) {
  await waitPhase('final-say');
  if (F().attempter === nbId()) await phoneType('bilmiyorum');
  else oppAnswer('bilmiyorum');
  await waitPhase('final-judge');
  await next();
}
await waitPhase(['final-reveal', 'final-tie', 'podium']);
if (room().phase === 'final-reveal') await next();
if (room().phase === 'final-tie') await next();
await waitPhase('podium');
await shot(host, '29-host-podyum', 2800);
await shot(phone, '30-telefon-podyum', 0);

// ---- 2. oyun (aynı oda, "Lobiye dön"): beraberlik. Klasik turda kimse cevap vermez; sayı turunda yalnızca
// Noel Baba ve Ayşe aynı tam isabetleri yapar → finale eşit puanla girerler, finalde birer kez bilirler.
tieMode = true;
await emit(ctl, 'host:again', { restart: false });
await waitPhase('lobby');
const set = await emit(ctl, 'host:settings', {
  mode: 'rounds',
  rounds: [
    { kind: 'classic', count: 5, categories: ['test-sorulari'], preset: 'balanced', golden: false },
    { kind: 'number', count: 3, categories: [], preset: 'balanced', golden: false },
    { kind: 'final', count: 4, categories: [], preset: 'balanced', golden: false },
  ],
});
if (!set.ok) throw new Error(`2. oyun ayarı: ${set.message}`);
await emit(ctl, 'host:start');
const ayId = () => players().find((p) => p.nickname === 'Ayşe').id;
let tieShot = false;
for (let guard = 0; guard < 300 && !['final-board', 'podium'].includes(room().phase); guard++) {
  const ph = room().phase;
  if (ph === 'question') {
    const q = room().questions[room().index];
    if (q.number) {
      room().guess(ayId(), q.public.index, q.number.answer);
      if (!tieShot) {
        await phone.waitForSelector('[data-keypad-display]');
        await tapKeys(phone, String(q.number.answer));
        await phone.locator('button[aria-label="Onayla"]').dispatchEvent('pointerdown', { pointerType: 'touch', button: 0 });
        await sleep(500);
        await next(); // diğerleri cevap vermez: süreyi bitir
        await waitPhase('reveal', 15000);
        await shot(phone, '12c-telefon-tam-isabet-ortak-kazanan', 1200);
        tieShot = true;
        continue;
      }
      room().guess(nbId(), q.public.index, q.number.answer);
    }
    if (room().phase === 'question') await next();
    continue;
  }
  await next();
  await sleep(60);
}
await waitPhase('final-board');
const [s1, s2] = F().finalists.map((f: any) => f.score);
console.log('2. oyun finalistleri:', F().finalists.map((f: any) => `${f.nickname} ${f.score}`).join(' · '));
if (s1 !== s2) throw new Error('2. oyunda finalistler eşit girmedi');
for (let t = 0; t < 4; t++) {
  await waitPhase('final-board');
  room().finalPick(F().picker, F().board.find((c: any) => !c.taken && c.available).id);
  await waitPhase('final-say');
  if (t < 2) room().finalAnswer(F().attempter, answerText());
  else
    for (let a = 0; a < 4; a++) {
      await waitPhase('final-say');
      room().finalAnswer(F().attempter, 'bilmiyorum');
      await waitPhase('final-judge');
      if (a < 3) await next();
    }
  await waitPhase('final-judge');
  await next();
  await waitPhase(['final-reveal', 'final-tie']);
  if (room().phase === 'final-reveal') await next();
}
await waitPhase('final-tie');
await shot(host, '27-host-berabere', 2600);
await shot(phone, '28-telefon-berabere', 0);
await next();
await waitPhase('podium');
await shot(host, '29b-host-podyum-berabere', 2800);

ctl.disconnect();
bots.forEach((b) => b.s.disconnect());
await browser.close();
await server.close();
console.log(`✓ ${shots.length} kare · ${out}`);
process.exit(0);
