// Merkezi yapılandırma. Oyun zamanlamaları burada sabit olarak durur.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Soru ve sunum süreleri; sıralama, tur girişi ve final adımları elle ilerler. */
export interface GameTimings {
  answerGraceMs: number;
  countdownMs?: number;
  goldenMs?: number;
  revealMs?: number;
}

export const GAME_TIMINGS: Required<GameTimings> = {
  answerGraceMs: 400,
  countdownMs: 3_000,
  goldenMs: 2_000,
  revealMs: 5_000,
};

// ------------------------------------------------------------------ puanlama ayarları (kolay değişsin)
/** Final: 1. deneme FINAL_BASE, sonraki her deneme FINAL_STEP eksik (1000 / 900 / 800 / 700). */
export const FINAL_BASE = 1000;
export const FINAL_STEP = 100;
/** Sayı tahmini (kind=quantity): doğru cevabın ±%1'i tam isabet sayılır. year: tam yıl. */
export const NUMBER_EXACT_TOLERANCE = 0.01;
/** Sayı tahmini sorularında cevap süresi (tuş takımıyla yazmak zaman alır). Zor soruda +5 sn yine eklenir. */
export const NUMBER_DURATION_MS = 30_000;
/** Final kategorisi (tahta) sayısı. */
export const FINAL_BOARD_SIZE = 10;

export const ROOM_IDLE_TTL_MS = 3 * 60 * 60 * 1000;
export const ROOM_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
export const MAX_PLAYERS_PER_ROOM = 40;
export const HOST_COOKIE = 'qm_host';
/** Host girişi: IP başına dakikada en fazla 5 deneme, aşınca 429. */
export const LOGIN_RATE_LIMIT = { attempts: 5, windowMs: 60_000 };
export const HOST_COOKIE_MAX_AGE_S = 90 * 24 * 60 * 60;

export const hostProfilesFile = (root: string, production: boolean) =>
  production ? '/data/hosts.json' : join(root, '.data', 'hosts.json');

/** package.json'ı bularak repo kökünü çözer (dev: server/, prod: dist/node/server/). */
export function findRoot(start = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'package.json'))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error('package.json bulunamadı');
    dir = up;
  }
}

export type Transport = 'websocket' | 'polling';

export function parseTransports(raw: string | undefined): Transport[] {
  const list = (raw ?? 'websocket')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is Transport => s === 'websocket' || s === 'polling');
  return list.length ? [...new Set(list)] : ['websocket'];
}

export interface AppConfig {
  port: number;
  hostPassword: string;
  publicUrl: string | null;
  transports: Transport[];
  production: boolean;
  root: string;
  /** Gerçek istemci IP'sini taşıyan güvenilir başlık (Cloudflare arkasında `cf-connecting-ip`). Boşsa req.ip. */
  clientIpHeader?: string | null;
  /** TEST_MODE=true: "Test" kategorisi lobide görünür. Production'da varsayılan kapalı. */
  testMode?: boolean;
  /** Soru istatistiklerinin eklendiği JSONL dosyası; null = kapalı. */
  statsFile?: string | null;
  profilesFile?: string;
  /** UI_THEME: arayüz teması (yalnızca görünüm). Bilinmeyen değer → classic. */
  uiTheme?: UiTheme;
}

export const UI_THEMES = ['classic', 'studio'] as const;
export type UiTheme = (typeof UI_THEMES)[number];
export const parseUiTheme = (v: string | undefined): UiTheme => (UI_THEMES as readonly string[]).includes(v?.trim().toLowerCase() ?? '') ? (v!.trim().toLowerCase() as UiTheme) : 'classic';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const production = env.NODE_ENV === 'production';
  // Docker/Compose secret desteği: HOST_PASSWORD_FILE=/run/secrets/host_password
  let hostPassword = env.HOST_PASSWORD_FILE ? readFileSync(env.HOST_PASSWORD_FILE, 'utf8').trim() : (env.HOST_PASSWORD ?? '');
  if (!hostPassword) {
    if (production) throw new Error('HOST_PASSWORD veya HOST_PASSWORD_FILE tanımlı değil (production).');
    hostPassword = 'quizmas';
    console.warn('[quizmas] HOST_PASSWORD yok, geliştirme için "quizmas" kullanılıyor.');
  }
  return {
    port: Number(env.PORT) || 3000,
    hostPassword,
    publicUrl: env.PUBLIC_URL?.replace(/\/+$/, '') || null,
    transports: parseTransports(env.SOCKET_TRANSPORTS),
    clientIpHeader: env.CLIENT_IP_HEADER?.trim().toLowerCase() || null,
    testMode: /^(1|true|yes|on)$/i.test(env.TEST_MODE ?? ''),
    uiTheme: parseUiTheme(env.UI_THEME),
    // Production: /data (compose'da named volume). Geliştirme: repo içinde .data/ (gitignore'da). STATS_FILE= boş → kapalı.
    statsFile: env.STATS_FILE !== undefined ? env.STATS_FILE.trim() || null : production ? '/data/stats.jsonl' : join(findRoot(), '.data', 'stats.jsonl'),
    profilesFile: hostProfilesFile(findRoot(), production),
    production,
    root: findRoot(),
  };
}
