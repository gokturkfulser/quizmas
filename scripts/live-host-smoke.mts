// Canlı host hesabı duman testi. Davet şifresi stdin'den gelir, hiçbir yere yazılmaz.
// Kullanım: ssh vps 'cat /opt/quizmas/secrets/host_password.txt' | npx tsx scripts/live-host-smoke.mts <adım>
// Adımlar: register (test hesabı açar), login <pin> (girişi dener)
const BASE = process.env.BASE ?? 'https://quizmas.gokturkfulser.com';
const NAME = 'Deploy Test';
const step = process.argv[2];

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const post = (path: string, body: unknown, cookie = '') =>
  fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const ok = (label: string, cond: boolean) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) process.exitCode = 1;
};

if (step === 'register') {
  const invite = await readStdin();
  ok('yanlış davet şifresi 401', (await post('/api/host/register', { name: NAME, pin: '7314', pinRepeat: '7314', invite: 'yanlis-davet' })).status === 401);
  const r = await post('/api/host/register', { name: NAME, pin: '7314', pinRepeat: '7314', invite });
  ok(`test hesabı açıldı (${r.status})`, r.status === 200);
  const c = cookieOf(r);
  const me = await fetch(`${BASE}/api/host/me`, { headers: { cookie: c ?? '' } }).then((x) => x.json() as Promise<{ name?: string }>);
  ok('oturum çerezi tanınıyor', me.name === NAME);
  ok('ad + PIN girişi 200', (await post('/api/host/login', { name: NAME, pin: '7314' })).status === 200);
  ok('yanlış PIN 401', (await post('/api/host/login', { name: NAME, pin: '1593' })).status === 401);
  const old = await fetch(`${BASE}/api/host/me`, { headers: { cookie: c ?? '' } });
  ok('eski şifre tek başına oda açtırmıyor (çerezsiz /me profil vermez)', !((await fetch(`${BASE}/api/host/me`).then((x) => x.json())) as { ok?: boolean }).ok && old.ok);
  if (process.env.KEEP_COOKIE) (await import('node:fs')).writeFileSync(process.env.KEEP_COOKIE, c ?? '');
} else if (step === 'login') {
  const pin = process.argv[3] ?? '';
  const r = await post('/api/host/login', { name: NAME, pin });
  ok(`PIN ${pin.length} hane ile giriş: ${r.status}`, r.status === Number(process.argv[4] ?? 200));
} else {
  console.error('adım: register | login <pin> <beklenen>');
  process.exit(2);
}
