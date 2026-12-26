// HTTP + Socket.IO uygulaması. Testler createServer()'ı doğrudan kullanır.
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import QRCode from 'qrcode';
import { Server, type Socket } from 'socket.io';
import {
  ERROR_TEXT,
  type Ack,
  type ClientToServerEvents,
  type ErrorCode,
  type ServerToClientEvents,
} from '../shared/protocol.js';
import { FailureLock, LoginLimiter, safeEqual } from './auth.js';
import { HostProfiles, hostKey, validPin } from './hostProfiles.js';
import {
  GAME_TIMINGS,
  HOST_COOKIE,
  HOST_COOKIE_MAX_AGE_S,
  LOGIN_RATE_LIMIT,
  ROOM_SWEEP_INTERVAL_MS,
  type AppConfig,
  type GameTimings,
} from './config.js';
import { isTestCategory, loadQuestionBank, type QuestionBank } from './game/questionBank.js';
import { loadSocialContent } from './game/social.js';
import { RoomError, realClock, type Clock, type RoomSink } from './game/room.js';
import { RoomManager } from './game/roomManager.js';
import { JsonlStats, nullStats, type StatsSink } from './game/stats.js';

interface SocketData {
  hostRoom?: string;
  playerId?: string;
  playerRoom?: string;
}

type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type QSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface ServerOptions {
  config: AppConfig;
  clock?: Clock;
  timings?: GameTimings;
  bank?: QuestionBank;
  serveClient?: boolean;
  /** Soru istatistikleri (varsayılan: config.statsFile'a JSONL). */
  stats?: StatsSink;
  /** Duvar saati (rate limit penceresi için; testlerde enjekte edilir). */
  now?: () => number;
  /** Simülasyon ve testler bellek içi profiller kullanabilir. */
  profiles?: HostProfiles;
  recordGames?: boolean;
}

export interface QuizServer {
  http: HttpServer;
  io: IO;
  manager: RoomManager;
  bank: QuestionBank;
  close(): Promise<void>;
}

const fail = (code: ErrorCode) => ({ ok: false as const, error: code, message: ERROR_TEXT[code] });

/** Tüm socket handler'larını sarar: ack yoksa yutar, RoomError'ı düzgün koda çevirir. */
function guard<T>(ack: unknown, fn: () => Ack<T>): void {
  const reply = typeof ack === 'function' ? (ack as (r: Ack<T>) => void) : () => {};
  try {
    reply(fn());
  } catch (e) {
    if (e instanceof RoomError) reply(fail(e.code));
    else {
      console.error('[quizmas] handler hatası', e);
      reply(fail('bad_request'));
    }
  }
}

export function createServer(opts: ServerOptions): QuizServer {
  const { config } = opts;
  const clock = opts.clock ?? realClock;
  const bank = opts.bank ?? loadQuestionBank(join(config.root, 'data'), { testMode: config.testMode });
  // Sosyal turların soru içeriği (oyuncu cevapları değil; onlar yalnızca oda belleğinde durur)
  bank.social ??= loadSocialContent(join(config.root, 'data'));
  const profiles = opts.profiles ?? new HostProfiles(config.profilesFile, opts.now);
  const stats = opts.recordGames === false ? nullStats : opts.stats ?? (config.statsFile ? new JsonlStats(config.statsFile) : nullStats);
  const app = express();
  app.disable('x-powered-by');
  // Yalnızca özel ağdaki proxy'lere güven (Docker ağı, localhost); X-Forwarded-For istemci tarafından sahtelenemesin
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(express.json({ limit: '4kb' }));

  const http = createHttpServer(app);
  const io: IO = new Server(http, {
    transports: config.transports,
    maxHttpBufferSize: 8 * 1024,
    pingInterval: 10_000,
    pingTimeout: 8_000,
    serveClient: false,
  });

  const makeSink = (code: string): RoomSink => ({
    shown: (id) => {
      const room = manager.get(code);
      const keys = new Set<string>();
      if (room?.hostKey) keys.add(room.hostKey);
      for (const sid of io.sockets.adapter.rooms.get(`r:${code}`) ?? []) {
        const socket = io.sockets.sockets.get(sid);
        const profile = socket && socketProfile(socket);
        if (profile) keys.add(profile.key);
      }
      recordSeen(code, id, keys);
    },
    toHost: (event: string, payload: unknown) => io.to(`h:${code}`).emit(event as 'state', payload as never),
    toPlayers: (event: string, payload: unknown) => io.to(`r:${code}`).emit(event as 'roster', payload as never),
    toPlayer: (id: string, event: string, payload?: unknown) =>
      payload === undefined ? io.to(`p:${id}`).emit(event as 'kicked') : io.to(`p:${id}`).emit(event as 'state', payload as never),
  });

  const manager = new RoomManager(
    bank,
    makeSink,
    clock,
    opts.timings ?? GAME_TIMINGS,
    Math.random,
    (code) => {
      io.to(`h:${code}`).to(`r:${code}`).emit('closed');
      io.in(`h:${code}`).socketsLeave(`h:${code}`);
      io.in(`r:${code}`).socketsLeave(`r:${code}`);
    },
    stats,
    (key) => profiles.history(key),
    (key) => ({ get: () => profiles.lastFinal(key), set: (ids) => { try { profiles.setLastFinal(key, ids); } catch (e) { console.warn('[quizmas] son final kaydedilemedi:', (e as Error).message); } } }),
  );

  const recordSeen = (code: string, id: string | undefined, keys: Iterable<string>) => {
    if (!id || opts.recordGames === false || manager.get(code)?.settings.recordGame === false || isTestCategory(bank, bank.byId.get(id)?.category ?? '')) return;
    try { profiles.record(keys, id, new Date(opts.now?.() ?? Date.now()).toISOString()); }
    catch (e) { console.warn('[quizmas] soru geçmişi kaydedilemedi:', (e as Error).message); }
  };

  // ------------------------------------------------------------ HTTP

  const profileFor = (req: express.Request) => profiles.authenticate(req.headers.cookie);
  const limiter = new LoginLimiter(LOGIN_RATE_LIMIT.attempts, LOGIN_RATE_LIMIT.windowMs, opts.now);
  const nameLimiter = new LoginLimiter(LOGIN_RATE_LIMIT.attempts, LOGIN_RATE_LIMIT.windowMs, opts.now);
  // PIN kaba kuvvetine karşı: ad+IP başına 5 hatada katlanan kilit; ad başına (tüm IP'ler) 50 hatada katlanan kilit
  const pinLock = new FailureLock(5, 15 * 60_000, opts.now);
  const pinLockGlobal = new FailureLock(50, 60 * 60_000, opts.now);
  const clientIp = (req: express.Request): string => {
    const h = config.clientIpHeader ? req.get(config.clientIpHeader) : undefined;
    return (h?.split(',')[0]?.trim() || req.ip || 'unknown').slice(0, 64);
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: manager.size });
  });

  const checkRate = (req: express.Request, res: express.Response, action: string, key: string) => {
    const ip = limiter.attempt(`${action}:${clientIp(req)}`);
    // Ad sınırı IP ile birlikte tutulur: başkası yanlış denemelerle sahibinin girişini kilitleyemez
    const name = ip.allowed && key ? nameLimiter.attempt(action === 'login' ? `${action}:${key}:${clientIp(req)}` : `${action}:${key}`) : ip;
    const lock = action === 'login' && key ? Math.max(pinLock.locked(`${key}:${clientIp(req)}`), pinLockGlobal.locked(key)) : 0;
    const wait = !ip.allowed ? ip.retryAfterMs : !name.allowed ? name.retryAfterMs : lock;
    if (wait > 0) {
      const sec = Math.ceil(wait / 1000);
      res.status(429).set('Retry-After', String(sec)).json({ ok: false, message: `Çok fazla deneme. ${sec} sn sonra tekrar dene.` });
      return false;
    }
    return true;
  };
  const badCredentials = (res: express.Response) => res.status(401).json({ ok: false, message: 'Host adı veya PIN yanlış.' });
  const joinOrigin = (req: express.Request) => config.publicUrl ?? `${req.protocol}://${req.get('host')}`;
  const session = (req: express.Request, res: express.Response, key: string) => {
    res.cookie(HOST_COOKIE, profiles.issue(key, req.headers.cookie), {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || (config.publicUrl?.startsWith('https://') ?? false),
      maxAge: HOST_COOKIE_MAX_AGE_S * 1000,
      path: '/',
    });
    res.json({ ok: true, name: profiles.profile(key)!.name, joinOrigin: joinOrigin(req) });
  };

  app.post('/api/host/register', (req, res) => {
    const { name, pin, pinRepeat, invite } = req.body ?? {};
    const key = hostKey(name);
    if (!checkRate(req, res, 'register', key)) return;
    if (typeof invite !== 'string' || !safeEqual(invite, config.hostPassword)) {
      res.status(401).json({ ok: false, message: 'Davet şifresi yanlış.' });
      return;
    }
    const result = profiles.register(name, pin, pinRepeat);
    if (result === 'taken') { res.status(409).json({ ok: false, message: 'Bu host adı zaten kullanılıyor.' }); return; }
    if (result === 'name') { res.status(400).json({ ok: false, message: 'Geçerli bir host adı gir (en fazla 32 karakter, harf veya rakam içermeli).' }); return; }
    if (result === 'pin') { res.status(400).json({ ok: false, message: 'PIN’ler aynı olmalı. 4–6 rakam kullan; tekrar ve basit diziler kabul edilmez.' }); return; }
    session(req, res, key);
  });

  app.post('/api/host/quick', (req, res) => {
    const key = hostKey(req.body?.name);
    if (!checkRate(req, res, 'login', key)) return;
    const ok = profiles.quick(req.body?.name);
    if (!ok) { res.status(400).json({ ok: false, message: 'Geçerli bir host adı gir (en fazla 32 karakter, harf veya rakam içermeli).' }); return; }
    session(req, res, ok);
  });

  app.post('/api/host/login', (req, res) => {
    const key = hostKey(req.body?.name);
    if (!checkRate(req, res, 'login', key)) return;
    if (!profiles.verify(key, req.body?.pin)) {
      if (key) {
        pinLock.fail(`${key}:${clientIp(req)}`);
        pinLockGlobal.fail(key);
      }
      badCredentials(res);
      return;
    }
    pinLock.success(`${key}:${clientIp(req)}`);
    session(req, res, key);
  });

  app.post('/api/host/logout', (req, res) => {
    profiles.revoke(req.headers.cookie);
    res.clearCookie(HOST_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.post('/api/host/pin', (req, res) => {
    const profile = profileFor(req);
    if (!profile) { res.status(401).json({ ok: false }); return; }
    if (!checkRate(req, res, 'pin', profile.key)) return;
    if (!profiles.verify(profile.key, req.body?.oldPin)) { badCredentials(res); return; }
    if (!validPin(req.body?.pin) || req.body.pin !== req.body.pinRepeat) {
      res.status(400).json({ ok: false, message: 'Yeni PIN’ler aynı olmalı: 4–6 rakam, tekrar veya basit dizi yok.' });
      return;
    }
    profiles.resetPin(profile.key, req.body.pin, req.headers.cookie);
    res.json({ ok: true });
  });

  app.post('/api/host/history/reset', (req, res) => {
    const profile = profileFor(req);
    if (!profile) { res.status(401).json({ ok: false }); return; }
    profiles.clearHistory(profile.key);
    res.json({ ok: true });
  });

  app.get('/api/host/me', (req, res) => {
    const profile = profileFor(req);
    res.set('Cache-Control', 'no-store').json(profile ? { ok: true, name: profile.name, joinOrigin: joinOrigin(req) } : { ok: false });
  });

  app.get('/api/categories', (req, res) => {
    const profile = profileFor(req);
    if (!profile) { res.status(401).json({ ok: false }); return; }
    const seen = profiles.history(profile.key);
    const counts = (id: string) => {
      const questions = bank.byCategory.get(id) ?? [];
      const unseen = questions.filter((q) => !seen.has(q.id));
      return {
        unseen: unseen.length,
        mediumHard: questions.filter((q) => q.difficulty !== 'easy').length,
        unseenMediumHard: unseen.filter((q) => q.difficulty !== 'easy').length,
        numberUnseen: (bank.numbers?.get(id) ?? []).filter((q) => !seen.has(q.id)).length,
      };
    };
    const categories = bank.categories.map((c) => ({ ...c, ...(c.parent ? counts(c.id) : bank.categories.filter((x) => x.parent === c.id).map((x) => counts(x.id)).reduce((a, b) => ({
      unseen: a.unseen + b.unseen, mediumHard: a.mediumHard + b.mediumHard,
      unseenMediumHard: a.unseenMediumHard + b.unseenMediumHard, numberUnseen: a.numberUnseen + b.numberUnseen,
    }), { unseen: 0, mediumHard: 0, unseenMediumHard: 0, numberUnseen: 0 })) }));
    res.set('Cache-Control', 'no-store').json({ ok: true, categories });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const room = manager.get(req.params.code);
    res.json(room ? { ok: true, phase: room.phase } : { ok: false });
  });

  app.get('/api/rooms/:code/qr.svg', async (req, res) => {
    const profile = profileFor(req);
    if (!profile) {
      res.status(401).end();
      return;
    }
    const room = manager.get(req.params.code);
    if (!room || room.hostKey !== profile.key) {
      res.status(404).end();
      return;
    }
    const svg = await QRCode.toString(`${joinOrigin(req)}/?code=${room.code}`, {
      type: 'svg',
      margin: 0,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b1030', light: '#ffffff' },
    });
    res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false });
  });

  if (opts.serveClient !== false) {
    const clientDir = join(config.root, 'dist', 'client');
    if (existsSync(clientDir)) {
      app.use('/assets', express.static(join(clientDir, 'assets'), { immutable: true, maxAge: '1y' }));
      // Bayraklar: yalnızca kullanılanlar build'e kopyalanır; olmayan bayrak 404 (SPA'ya düşmesin)
      app.use('/flags', express.static(join(clientDir, 'flags'), { maxAge: '7d', fallthrough: false }));
      // Soru görselleri: build'de üretilen /images/<içerik-hash>.webp (değişmez); olmayan görsel 404
      app.use('/images', express.static(join(clientDir, 'images'), { immutable: true, maxAge: '30d', fallthrough: false }));
      app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
      // Tema (UI_THEME) sunucu tarafında <html data-theme> olarak yazılır: ilk boyamada doğru tema, ek istek yok
      const html = themedIndex(readFileSync(join(clientDir, 'index.html'), 'utf8'), config.uiTheme ?? 'classic');
      app.get(/^\/(?!socket\.io).*/, (_req, res) => {
        res.set('Cache-Control', 'no-cache').type('html').send(html);
      });
    }
  }

  // ------------------------------------------------------------ Socket.IO

  const socketProfile = (socket: QSocket) => profiles.authenticate(socket.handshake.headers.cookie);
  const requireHost = (socket: QSocket) => {
    const profile = socketProfile(socket);
    if (!profile) throw new RoomError('unauthorized');
    return profile;
  };

  const otherPlayerSockets = (playerId: string) => io.sockets.adapter.rooms.get(`p:${playerId}`)?.size ?? 0;

  const detachPlayer = (socket: QSocket) => {
    const { playerId, playerRoom } = socket.data;
    if (!playerId || !playerRoom) return;
    socket.leave(`p:${playerId}`);
    socket.leave(`r:${playerRoom}`);
    socket.data.playerId = undefined;
    socket.data.playerRoom = undefined;
    if (!otherPlayerSockets(playerId)) manager.get(playerRoom)?.setConnected(playerId, false);
  };

  const attachPlayer = (socket: QSocket, code: string, playerId: string) => {
    if (socket.data.playerId && socket.data.playerId !== playerId) detachPlayer(socket);
    socket.data.playerId = playerId;
    socket.data.playerRoom = code;
    socket.join([`p:${playerId}`, `r:${code}`]);
    const profile = socketProfile(socket);
    if (profile) recordSeen(code, manager.get(code)?.visibleQuestionId(), [profile.key]);
  };

  const hostRoom = (socket: QSocket) => {
    const { key } = requireHost(socket);
    const room = manager.get(socket.data.hostRoom);
    if (!room || room.hostKey !== key) throw new RoomError('room_not_found');
    return room;
  };

  const playerRoom = (socket: QSocket) => {
    const { playerId, playerRoom: code } = socket.data;
    const room = manager.get(code);
    if (!playerId || !room || !room.hasPlayer(playerId)) throw new RoomError('invalid_token');
    return { room, playerId };
  };

  io.on('connection', (socket: QSocket) => {
    socket.on('player:join', (p, ack) =>
      guard(ack, () => {
        const room = manager.get(p?.code);
        if (!room) throw new RoomError('room_not_found');
        const { player, view } = room.join(p?.nickname);
        attachPlayer(socket, room.code, player.id);
        return { ok: true, playerId: player.id, token: player.token, state: view };
      }),
    );

    socket.on('player:resume', (p, ack) =>
      guard(ack, () => {
        const room = manager.get(p?.code);
        if (!room) throw new RoomError('room_not_found');
        const { player, view } = room.resume(p?.token);
        attachPlayer(socket, room.code, player.id);
        socket.emit('roster', room.roster());
        return { ok: true, playerId: player.id, token: player.token, state: view };
      }),
    );

    socket.on('player:answer', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        room.answer(playerId, p?.index, p?.choice);
        return { ok: true };
      }),
    );

    socket.on('player:guess', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        room.guess(playerId, p?.index, p?.value);
        return { ok: true };
      }),
    );

    socket.on('player:final-pick', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        room.finalPick(playerId, p?.category);
        return { ok: true };
      }),
    );

    socket.on('player:final-answer', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        room.finalAnswer(playerId, p?.text);
        return { ok: true };
      }),
    );

    socket.on('player:leave', (ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        io.in(`p:${playerId}`).socketsLeave([`p:${playerId}`, `r:${room.code}`]);
        socket.data.playerId = undefined;
        room.leave(playerId);
        return { ok: true };
      }),
    );

    socket.on('host:create', (ack) =>
      guard(ack, () => {
        const { key } = requireHost(socket);
        const room = manager.create(key);
        if (socket.data.hostRoom) socket.leave(`h:${socket.data.hostRoom}`);
        socket.data.hostRoom = room.code;
        socket.join(`h:${room.code}`);
        return { ok: true, code: room.code, state: room.hostView(true) };
      }),
    );

    // Host sayfayı yenilediğinde aynı odaya yeniden bağlanır; oyun sunucuda devam etmiştir.
    socket.on('host:watch', (p, ack) =>
      guard(ack, () => {
        const { key } = requireHost(socket);
        const room = manager.get(p?.code);
        if (!room || room.hostKey !== key) throw new RoomError('room_not_found');
        if (socket.data.hostRoom) socket.leave(`h:${socket.data.hostRoom}`);
        socket.data.hostRoom = room.code;
        socket.join(`h:${room.code}`);
        room.touch();
        socket.emit('roster', room.roster());
        return { ok: true, code: room.code, state: room.hostView(true) };
      }),
    );

    socket.on('host:settings', (p, ack) =>
      guard(ack, () => ({ ok: true, settings: hostRoom(socket).updateSettings(p ?? {}) })),
    );
    socket.on('host:start', (ack) => guard(ack, () => (hostRoom(socket).start(), { ok: true })));
    socket.on('host:next', (p, ack) => guard(ack, () => (hostRoom(socket).advance(p?.stepId), { ok: true })));
    socket.on('host:remote', (p, ack) => guard(ack, () => (hostRoom(socket).assignRemote(p?.playerId), { ok: true })));
    socket.on('player:remote-next', (p, ack) => guard(ack, () => {
      const { room, playerId } = playerRoom(socket);
      room.advance(p?.stepId, playerId);
      return { ok: true };
    }));
    socket.on('player:remote-override', (p, ack) => guard(ack, () => {
      const { room, playerId } = playerRoom(socket);
      room.overrideAt(p?.stepId, p?.accept, playerId);
      return { ok: true };
    }));
    socket.on('host:close-answers', (p, ack) => guard(ack, () => (hostRoom(socket).closeAnswers(p?.stepId), { ok: true })));
    socket.on('host:end', (ack) => guard(ack, () => (hostRoom(socket).end(), { ok: true })));
    socket.on('host:final-pick', (p, ack) => guard(ack, () => (hostRoom(socket).finalPick('host', p?.category), { ok: true })));
    socket.on('host:final-override', (p, ack) => guard(ack, () => (hostRoom(socket).overrideAt(p?.stepId, p?.accept), { ok: true })));
    // restart=true: aynı ayarlarla hemen yeni oyun · false: lobiye dön (kategori/ayar değiştirilebilir)
    socket.on('host:again', (p, ack) =>
      guard(ack, () => {
        const room = hostRoom(socket);
        room.again();
        if (p?.restart) room.start();
        return { ok: true };
      }),
    );
    // Kim Yazdı?: kişisel cevaplar (içerik loglanmaz) ve "Bu cevabı geç"
    socket.on('player:whose-answer', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        room.whoseAnswer(playerId, p?.slot, p?.text);
        return { ok: true };
      }),
    );
    socket.on('player:whose-swap', (p, ack) =>
      guard(ack, () => {
        const { room, playerId } = playerRoom(socket);
        return { ok: true, text: room.whoseSwap(playerId, p?.slot) };
      }),
    );
    socket.on('host:skip-item', (p, ack) => guard(ack, () => (hostRoom(socket).skipItem(p?.stepId), { ok: true })));
    socket.on('player:remote-skip', (p, ack) => guard(ack, () => {
      const { room, playerId } = playerRoom(socket);
      room.skipItem(p?.stepId, playerId);
      return { ok: true };
    }));
    socket.on('host:kick', (p, ack) =>
      guard(ack, () => {
        const room = hostRoom(socket);
        const id = p?.playerId;
        if (typeof id !== 'string') throw new RoomError('bad_request');
        room.kick(id);
        io.in(`p:${id}`).socketsLeave([`p:${id}`, `r:${room.code}`]);
        return { ok: true };
      }),
    );

    socket.on('disconnect', () => detachPlayer(socket));
  });

  const sweep = setInterval(() => manager.sweep(), ROOM_SWEEP_INTERVAL_MS);
  sweep.unref();

  return {
    http,
    io,
    manager,
    bank,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(sweep);
        manager.disposeAll();
        io.close(() => resolve());
      }),
  };
}

/** index.html'e tema işaretini yazar (`<html ... data-theme="studio">`, theme-color dahil). */
export function themedIndex(html: string, theme: string): string {
  const color = theme === 'studio' ? '#1c110c' : '#080b22';
  return html
    .replace(/<html([^>]*?)(\sdata-theme="[^"]*")?>/, `<html$1 data-theme="${theme}">`)
    .replace(/(<meta name="theme-color" content=")[^"]*(")/, `$1${color}$2`);
}
