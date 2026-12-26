// Canlı kontrol (TEST_MODE kapalıyken): lobide test kategorisi / uyarısı yok, test kategorisi isteği reddedilir,
// varsayılan ayarla oyun başlar (kayıt yazılmaz, hemen bitirilir). Soru oynatılmaz, soru metni yazdırılmaz.
// Kullanım: BASE=http://127.0.0.1:3399 HOST_PASSWORD=... SHOT=dosya.png npx tsx scripts/live-check.ts
import { chromium } from 'playwright';
import { emit, LoadTarget, sleep } from './load-client.js';

const base = process.env.BASE ?? 'http://127.0.0.1:3399';
const invite = process.env.HOST_PASSWORD;
if (!invite) throw new Error('HOST_PASSWORD gerekli');
const out: Record<string, unknown> = {};
const problems: string[] = [];
const target = new LoadTarget(base);
const cookie = await target.register(invite);
// 1) kategori listesi: test kategorisi yok
const cats = (await (await fetch(`${base}/api/categories`, { headers: { cookie } })).json()) as { categories: { id: string; test?: boolean }[] };
const tests = cats.categories.filter((c) => c.test || c.id.startsWith('test'));
out.testKategorisi = tests.length;
if (tests.length) problems.push('kategori listesinde test kategorisi var');
// 2) TV lobisi: test uyarısı ve test kategorisi görünmüyor; görüntü
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const [name, value] = cookie.split('=');
await ctx.addCookies([{ name: name!, value: value!, domain: new URL(base).hostname, path: '/' }]);
const page = await ctx.newPage();
await page.goto(`${base}/host`);
await page.getByAltText(/Katılım QR kodu/).waitFor({ timeout: 20_000 });
await sleep(1500);
const text = await page.evaluate(() => document.body.innerText);
out.lobiTestUyarisi = /TEST_MODE|Yalnızca deneme/i.test(text);
out.lobiTestKategorisi = /Test soruları|Test eğlence|Test final/i.test(text);
if (out.lobiTestUyarisi || out.lobiTestKategorisi) problems.push('lobide test izi var');
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await browser.close();
// 3) A odası: test kategorisi isteği reddedilir (hata ya da kategori ayıklanır, ayara girmez)
const hostA = await target.socket(cookie);
await emit(hostA, 'host:create');
const rej = (await emit(hostA, 'host:settings', { mode: 'rounds', rounds: [{ kind: 'classic', count: 5, categories: ['test-sorulari'], golden: false, preset: 'balanced' }] } as never)) as any;
const rej2 = (await emit(hostA, 'host:settings', { mode: 'single', categories: ['test-sorulari'] } as never)) as any;
const leaked = (r: any) => r.ok && JSON.stringify(r.settings ?? {}).includes('test-');
out.testIstegiReddedildi = !leaked(rej) && !leaked(rej2);
out.testIstegiYaniti = [rej.ok ? 'ayıklandı' : rej.message, rej2.ok ? 'ayıklandı' : rej2.message];
if (leaked(rej) || leaked(rej2)) problems.push('test kategorisi ayara girdi');
await emit(hostA, 'host:end');
hostA.close();
// 4) B odası: varsayılan ayarla oyun başlar (kayıt yazılmaz), hemen bitirilir
const host = await target.socket(cookie);
const created = (await emit(host, 'host:create')) as any;
const rec = (await emit(host, 'host:settings', { recordGame: false } as never)) as any;
const bot = await target.socket();
await emit(bot, 'player:join', { code: created.code, nickname: 'Kontrol' });
const st = (await emit(host, 'host:start')) as any;
out.varsayilanlaBasladi = !!st.ok;
if (!st.ok) problems.push('varsayılan ayarla başlamadı: ' + st.message);
await emit(host, 'host:end');
out.kayitKapali = !!rec.ok;
bot.close();
host.close();
console.log(JSON.stringify({ ...out, sorun: problems }));
process.exit(problems.length ? 1 : 0);
