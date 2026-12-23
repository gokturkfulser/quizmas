// HTTP + Socket.IO uygulaması. Testler createServer()'ı doğrudan kullanır.
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { existsSync } from 'node:fs';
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
import { LoginLimiter, hostToken, isHostCookie, safeEqual } from './auth.js';
import {
  GAME_TIMINGS,
  HOST_COOKIE,
  HOST_COOKIE_MAX_AGE_S,
  LOGIN_RATE_LIMIT,
  ROOM_SWEEP_INTERVAL_MS,
  type AppConfig,
  type GameTimings,
} from './config.js';
import { loadQuestionBank, type QuestionBank } from './game/questionBank.js';
import { RoomError, realClock, type Clock, type RoomSink } from './game/room.js';
import { RoomManager } from './game/roomManager.js';
import { JsonlStats, nullStats, type StatsSink } from './game/stats.js';

interface SocketData {
  isHost: boolean;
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
  const stats = opts.stats ?? (config.statsFile ? new JsonlStats(config.statsFile) : nullStats);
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
  );

  // ------------------------------------------------------------ HTTP

  const isHost = (req: express.Request) => isHostCookie(req.headers.cookie, config.hostPassword);
  const limiter = new LoginLimiter(LOGIN_RATE_LIMIT.attempts, LOGIN_RATE_LIMIT.windowMs, opts.now);
  const clientIp = (req: express.Request): string => {
    const h = config.clientIpHeader ? req.get(config.clientIpHeader) : undefined;
    return (h?.split(',')[0]?.trim() || req.ip || 'unknown').slice(0, 64);
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: manager.size });
  });

  app.post('/api/host/login', (req, res) => {
    const rate = limiter.attempt(clientIp(req));
    if (!rate.allowed) {
      const sec = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
      res.status(429).set('Retry-After', String(sec)).json({ ok: false, message: `Çok fazla deneme. ${sec} sn sonra tekrar dene.` });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!safeEqual(password, config.hostPassword)) {
      res.status(401).json({ ok: false, message: 'Şifre yanlış.' });
      return;
    }
    res.cookie(HOST_COOKIE, hostToken(config.hostPassword), {
      httpOnly: true,
      sameSite: 'lax',
      // Proxy X-Forwarded-Proto'yu iletmese de (ör. Traefik + tunnel) https yayında cookie Secure olsun
      secure: req.secure || (config.publicUrl?.startsWith('https://') ?? false),
      maxAge: HOST_COOKIE_MAX_AGE_S * 1000,
      path: '/',
    });
    res.json({ ok: true });
  });

  app.post('/api/host/logout', (_req, res) => {
    res.clearCookie(HOST_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  const joinOrigin = (req: express.Request) => config.publicUrl ?? `${req.protocol}://${req.get('host')}`;

  app.get('/api/host/me', (req, res) => {
    const ok = isHost(req);
    res.json(ok ? { ok, joinOrigin: joinOrigin(req) } : { ok });
  });

  app.get('/api/categories', (req, res) => {
    if (!isHost(req)) {
      res.status(401).json({ ok: false });
      return;
    }
    res.json({ ok: true, categories: bank.categories });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const room = manager.get(req.params.code);
    res.json(room ? { ok: true, phase: room.phase } : { ok: false });
  });

  app.get('/api/rooms/:code/qr.svg', async (req, res) => {
    if (!isHost(req)) {
      res.status(401).end();
      return;
    }
    const room = manager.get(req.params.code);
    if (!room) {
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
      app.get(/^\/(?!socket\.io).*/, (_req, res) => {
        res.set('Cache-Control', 'no-cache').sendFile(join(clientDir, 'index.html'));
      });
    }
  }

  // ------------------------------------------------------------ Socket.IO

  io.use((socket, next) => {
    socket.data.isHost = isHostCookie(socket.handshake.headers.cookie, config.hostPassword);
    next();
  });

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
  };

  const hostRoom = (socket: QSocket) => {
    if (!socket.data.isHost) throw new RoomError('unauthorized');
    const room = manager.get(socket.data.hostRoom);
    if (!room) throw new RoomError('room_not_found');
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
        if (!socket.data.isHost) throw new RoomError('unauthorized');
        if (socket.data.hostRoom) socket.leave(`h:${socket.data.hostRoom}`);
        const room = manager.create();
        socket.data.hostRoom = room.code;
        socket.join(`h:${room.code}`);
        return { ok: true, code: room.code, state: room.hostView(true) };
      }),
    );

    // Host sayfayı yenilediğinde aynı odaya yeniden bağlanır; oyun sunucuda devam etmiştir.
    socket.on('host:watch', (p, ack) =>
      guard(ack, () => {
        if (!socket.data.isHost) throw new RoomError('unauthorized');
        const room = manager.get(p?.code);
        if (!room) throw new RoomError('room_not_found');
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
