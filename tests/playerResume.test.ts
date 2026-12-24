import { afterEach, describe, expect, it, vi } from 'vitest';
import { restorePlayer, type QSocket } from '../client/lib/socket.js';

const session = { code: '1234', token: 'saved-token' };
const timedOut = new Error('ack timeout');
const resumed = { ok: true, playerId: 'same-player', token: session.token };

function mockTransport(...replies: [Error | null, unknown?][]) {
  const socket = {
    connected: true,
    timeout: () => socket,
    emit: vi.fn((_event, _session, ack) => ack(...replies.shift()!)),
  };
  return { socket: socket as unknown as QSocket, emit: socket.emit };
}

afterEach(() => vi.useRealTimers());

describe('restore player after reconnect', () => {
  it('retries a lost resume acknowledgement on the same connected transport', async () => {
    vi.useFakeTimers();
    const { socket, emit } = mockTransport([timedOut], [null, resumed]);
    const result = restorePlayer(socket, session, new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await result).toEqual(resumed);
    expect(emit.mock.calls.map(([event, payload]) => [event, payload])).toEqual([['player:resume', session], ['player:resume', session]]);
  });

  it('stops retrying when the connection attempt is cancelled', async () => {
    vi.useFakeTimers();
    const { socket, emit } = mockTransport([timedOut]);
    const controller = new AbortController();
    const result = restorePlayer(socket, session, controller.signal);
    await Promise.resolve();
    controller.abort();
    await vi.runAllTimersAsync();
    expect(await result).toBeUndefined();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('returns a terminal invalid token without retrying', async () => {
    const invalid = { ok: false, error: 'invalid_token', message: 'Expired' };
    const { socket, emit } = mockTransport([null, invalid]);
    expect(await restorePlayer(socket, session, new AbortController().signal)).toEqual(invalid);
    expect(emit).toHaveBeenCalledTimes(1);
  });
});
