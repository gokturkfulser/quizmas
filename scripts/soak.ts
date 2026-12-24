import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { HostView, PlayerView } from '../shared/protocol.js';
import { ROOM_IDLE_TTL_MS } from '../server/config.js';
import { dockerMetrics } from './docker-metrics.js';
import { emit, LoadTarget, nextView, ok, sleep, type Client } from './load-client.js';

function milliseconds(key: string, fallback: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 100 || value > 2 ** 31 - 1) throw new Error(`Invalid ${key}`);
  return value;
}
const durationMs = milliseconds('SOAK_DURATION_MS', 3 * 60 * 60_000);
const lobbyIdleMs = milliseconds('SOAK_LOBBY_IDLE_MS', 30 * 60_000);
const leaderboardIdleMs = milliseconds('SOAK_LEADERBOARD_IDLE_MS', 15 * 60_000);
const sampleEveryMs = milliseconds('SOAK_SAMPLE_MS', 60_000);
const container = process.env.SOAK_CONTAINER ?? 'quizmas-soak';
const invite = process.env.HOST_PASSWORD;
if (!invite) throw new Error('Set HOST_PASSWORD to the local test host invite');
if (Math.max(lobbyIdleMs, leaderboardIdleMs) >= ROOM_IDLE_TTL_MS) throw new Error('Planned idle periods must be shorter than the room TTL');
const target = new LoadTarget(process.env.BASE ?? 'http://127.0.0.1:3311');
const logPath = resolve(process.env.SOAK_LOG ?? '.data/soak.log');
mkdirSync(dirname(logPath), { recursive: true });
const run = new Date().toISOString();
const log = (type: string, data: object = {}) => appendFileSync(logPath, JSON.stringify({ time: new Date().toISOString(), run, type, ...data }) + '\n');

let disconnectCount = 0, sampleErrors = 0, samples = 0, leaderboards = 0;
let firstMB: number | undefined, lastMB: number | undefined, peakMB = 0, peakCPU = 0;
let code: string | undefined, view: HostView | undefined, closed = false;
const abort = new AbortController();
let ended = false;
let failure: string | undefined;
const start = performance.now();
const end = start + durationMs;
const clock = setTimeout(() => { ended = true; abort.abort(); }, durationMs);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { failure = `Interrupted: ${sig}`; abort.abort(); });
const delay = (ms: number) => sleep(ms, undefined, { signal: abort.signal });

function events(s: Client, role: string, onState: (v: HostView | PlayerView) => void) {
  s.on('state', onState);
  s.on('disconnect', reason => {
    if (abort.signal.aborted) return;
    disconnectCount++;
    log('disconnect', { code, role, reason, phase: view?.phase, stepId: view?.stepId });
  });
  s.on('closed', () => {
    closed = true;
    log('closed', { code, role, phase: view?.phase });
  });
}

async function sample() {
  try {
    const { memoryMB, cpuPercent } = await dockerMetrics(container);
    firstMB ??= memoryMB;
    lastMB = memoryMB;
    peakMB = Math.max(peakMB, memoryMB);
    peakCPU = Math.max(peakCPU, cpuPercent);
    samples++;
    log('sample', { container, code, phase: view?.phase, stepId: view?.stepId, memoryMB, cpuPercent, disconnectCount });
  } catch (e) {
    sampleErrors++;
    log('sample-error', { container, message: e instanceof Error ? e.message : 'Docker stats failed' });
  }
}

log('start', { container, base: target.base, durationMs, lobbyIdleMs, leaderboardIdleMs, sampleEveryMs, ttlMs: ROOM_IDLE_TTL_MS });
const monitor = (async () => {
  for (let due = start; !abort.signal.aborted; due += sampleEveryMs) {
    await delay(Math.max(0, due - performance.now()));
    await sample();
  }
})().catch(e => { if (!abort.signal.aborted) { failure = String(e); abort.abort(); } });

try {
  const cookie = await target.register(invite);
  const categories = await target.testCategories(cookie);
  let host = await target.socket(cookie);
  events(host, 'host', v => { view = v; });
  const created = ok(await emit(host, 'host:create'), 'create');
  code = created.code;
  view = created.state;
  ok(await emit(host, 'host:settings', { mode: 'single', categories: ['test-sorulari'], questionCount: 10, golden: false, durationSec: 15, recordGame: false }), 'settings');
  const bots = await Promise.all(Array.from({ length: 3 }, async (_, i) => {
    const name = `Soak bot ${i + 1}`;
    const socket = await target.socket();
    const joined = ok(await emit(socket, 'player:join', { code: created.code, nickname: name }), 'join');
    const bot = { name, socket, id: joined.playerId, token: joined.token, view: joined.state };
    events(socket, name, v => { if ('me' in v) bot.view = v; });
    return bot;
  }));
  log('room', { code, bots: bots.length, phase: 'lobby' });

  async function recover() {
    if (closed) throw new Error('Room closed before planned soak ended');
    if (!host.connected) {
      target.close(host);
      host = await target.socket(cookie);
      events(host, 'host', v => { view = v; });
      view = ok(await emit(host, 'host:watch', { code: created.code }), 'watch after disconnect').state;
      log('reconnect', { role: 'host', code: created.code });
    }
    await Promise.all(bots.filter(b => !b.socket.connected).map(async b => {
      target.close(b.socket);
      b.socket = await target.socket();
      events(b.socket, b.name, v => { if ('me' in v) b.view = v; });
      const resumed = ok(await emit(b.socket, 'player:resume', { code: created.code, token: b.token }), 'resume after disconnect');
      assert.equal(resumed.playerId, b.id);
      assert.equal(resumed.state.me.nickname, b.name);
      b.view = resumed.state;
      log('reconnect', { role: b.name, code: created.code });
    }));
  }

  async function idle(ms: number, expected: HostView) {
    // Real host activity (start/next/again) refreshes lastActivity; no fake
    // traffic is required. Probe transport locally without touching room TTL.
    const until = performance.now() + ms;
    while (performance.now() < until) {
      await delay(Math.max(0, Math.min(5000, until - performance.now())));
      await recover();
      assert.equal(view?.stepId, expected.stepId, 'idle room advanced unexpectedly');
    }
  }

  await idle(lobbyIdleMs, created.state);
  ok(await emit(host, 'host:start'), 'start');
  let last = created.state.stepId;
  while (!abort.signal.aborted) {
    const v: HostView = await nextView(() => {
      if (closed) throw new Error('Room closed before planned soak ended');
      return view && view.stepId > last ? view : undefined;
    }, `soak room after step ${last}`, 32_000, abort.signal);
    last = v.stepId;
    await recover();
    if (v.phase === 'question') {
      const q = v.question;
      assert.ok(categories.has(q.category), 'non-test question rejected');
      await Promise.all(bots.filter(b => b.view.phase !== 'question' || b.view.me.answered === null).map((b, i) =>
        emit(b.socket, 'player:answer', { index: q.index, choice: i % q.options.length }).then(r => ok(r, 'answer'))));
    } else if (v.phase === 'leaderboard') {
      leaderboards++;
      log('leaderboard-idle', { code, stepId: v.stepId, index: v.index });
      await idle(leaderboardIdleMs, v);
      ok(await emit(host, 'host:next', { stepId: v.stepId }), 'next');
    } else if (v.phase === 'podium') {
      ok(await emit(host, 'host:again', { restart: true }), 'again');
    }
  }
} catch (e) {
  if (!ended) failure ??= e instanceof Error ? e.message : 'Soak failed';
} finally {
  clearTimeout(clock);
  abort.abort();
  await monitor;
  await sample();
  target.dispose();
  const memoryGrowthMB = firstMB === undefined || lastMB === undefined ? null : Math.round((lastMB - firstMB) * 1000) / 1000;
  const verdict = { verdict: ended && !failure && !closed && samples >= 2 && !sampleErrors && leaderboards > 0 ? 'pass' : 'fail', elapsedSeconds: Math.min(performance.now(), end) / 1000 - start / 1000, memoryGrowthMB, disconnectCount, samples, sampleErrors, leaderboards, peakMemoryMB: peakMB, peakCPUPercent: peakCPU, code, ...(failure ? { failure } : {}) };
  log('verdict', verdict);
  console.log(JSON.stringify(verdict));
  if (verdict.verdict !== 'pass') process.exitCode = 1;
}
