import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientToServerEvents, ServerToClientEvents } from '../../shared/protocol';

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
  return new Promise((resolve) => {
    (socket.timeout(6000) as any).emit(event, ...args, (err: unknown, res: Ack<T>) => {
      if (err) resolve({ ok: false, error: 'bad_request', message: 'Sunucuya ulaşılamadı. Bağlantını kontrol et.' });
      else resolve(res);
    });
  });
}
