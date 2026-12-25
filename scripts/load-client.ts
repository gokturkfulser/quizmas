import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import type { Ack, CategoryInfo, ClientToServerEvents, ServerToClientEvents } from '../shared/protocol.js';

export { sleep };
export type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
export type Event = keyof ClientToServerEvents;
type Args<E extends Event> = Parameters<ClientToServerEvents[E]> extends [...infer P, unknown] ? P : never;
type Result<E extends Event> = Parameters<ClientToServerEvents[E]> extends [...unknown[], (r: infer R) => void] ? R : never;

export function localBase(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('BASE must be a loopback HTTP(S) origin');
  }
  return url.origin;
}

export async function emit<E extends Event>(socket: Client, event: E, ...args: Args<E>): Promise<Result<E>> {
  if (!socket.connected) throw new Error(`${event}: socket disconnected`);
  const send = socket.timeout(5000).emitWithAck.bind(socket) as (name: string, ...payload: unknown[]) => Promise<Result<E>>;
  try { return await send(event, ...args); }
  catch { throw new Error(`${event}: acknowledgement timed out or socket disconnected`); }
}

export function ok<T>(reply: Ack<T>, label: string): { ok: true } & T {
  if (!reply.ok) throw new Error(`${label}: ${reply.error}`);
  return reply;
}

export class LoadTarget {
  private sockets = new Set<Client>();
  readonly base: string;
  constructor(base: string) { this.base = localBase(base); }

  async socket(cookie?: string): Promise<Client> {
    const s = io(this.base, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 5000, extraHeaders: cookie ? { cookie } : undefined, autoConnect: false });
    this.sockets.add(s);
    try {
      await new Promise<void>((resolve, reject) => {
        s.once('connect', resolve);
        s.once('connect_error', () => reject(new Error('Socket.IO connection failed')));
        s.connect();
      });
      return s;
    } catch (e) { this.close(s); throw e; }
  }

  close(s: Client) { this.sockets.delete(s); s.disconnect(); }
  dispose() { for (const s of this.sockets) this.close(s); }

  private request(path: string, init: RequestInit = {}) {
    return fetch(this.base + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
  }

  async register(invite: string): Promise<string> {
    const pin = '6835'; // Disposable local test account.
    const r = await this.request('/api/host/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite, name: `Load ${randomUUID().slice(0, 12)}`, pin, pinRepeat: pin }) });
    const cookie = r.headers.get('set-cookie')?.split(';')[0];
    if (!r.ok || !cookie?.startsWith('qm_host=')) throw new Error(`Test host registration failed (HTTP ${r.status})`);
    return cookie;
  }

  async testCategories(cookie: string): Promise<Set<string>> {
    const r = await this.request('/api/categories', { headers: { cookie } });
    if (!r.ok) throw new Error(`Categories unavailable (HTTP ${r.status})`);
    const { categories } = await r.json() as { categories: CategoryInfo[] };
    const ids = new Set(categories.filter(c => c.test).map(c => c.id));
    if (!ids.has('test-sorulari') || !ids.has('test-eglence')) throw new Error('Target must run with TEST_MODE=true');
    return ids;
  }
}

/** Wait for the next distinct view, even if it arrived before an acknowledgement. */
export async function nextView<T>(read: () => T | undefined, label: string, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  const until = performance.now() + timeoutMs;
  for (;;) {
    signal?.throwIfAborted();
    const view = read();
    if (view) return view;
    if (performance.now() >= until) throw new Error(`State watchdog: ${label}`);
    await sleep(20, undefined, { signal });
  }
}