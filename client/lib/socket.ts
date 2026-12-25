import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientToServerEvents, JoinOk, ServerToClientEvents } from '../../shared/protocol.js';

export type QSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Önce websocket denenir; sunucu SOCKET_TRANSPORTS ile polling'e izin veriyorsa
 * websocket başarısız olduğunda polling'e düşülür.
 */
export function createSocket(): QSocket {
  return io({
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnection: true,
    reconnectionDelay: 400,
    reconnectionDelayMax: 3000,
    timeout: 8000,
    withCredentials: true,
  });
}

/** ack'li emit'i Promise'e çevirir; zaman aşımında bağlantı hatası döner. */
export function call<T = object>(socket: QSocket, event: string, ...args: unknown[]): Promise<Ack<T>> {
  const unavailable = { ok: false, error: 'bad_request', message: 'Sunucuya ulaşılamadı. Bağlantını kontrol et.' } as const;
  // Socket.IO would buffer these commands and replay them before the new
  // connection has restored its room/identity, possibly on the wrong step.
  if (!socket?.connected) return Promise.resolve(unavailable);
  return new Promise((resolve) => {
    (socket.timeout(6000) as any).emit(event, ...args, (err: unknown, res: Ack<T>) => {
      resolve(err ? unavailable : res);
    });
  });
}

/** A transport can reconnect even when the first room-resume ACK is lost. */
export async function restorePlayer(socket: QSocket, session: { code: string; token: string }, signal: AbortSignal): Promise<Ack<JoinOk> | undefined> {
  while (!signal.aborted && socket.connected) {
    const reply = await call<JoinOk>(socket, 'player:resume', session);
    if (signal.aborted) return;
    if (reply.ok || reply.error === 'invalid_token' || reply.error === 'room_not_found') return reply;
    await new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, 2000);
      signal.addEventListener('abort', finish, { once: true });
    });
  }
}
