import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import type { HostView, JoinOk, PlayerPublic, QuestionPublic, RankRow, RoundSetting } from '../shared/protocol.js';
import { finalPoints, scoreNumber } from '../server/game/final.js';
import { questionPoints, streakBonus } from '../server/game/scoring.js';
import { emit, LoadTarget, nextView, ok, sleep, type Client } from './load-client.js';
import { stressMetrics } from './stress-metrics.js';

const rounds: RoundSetting[] = [
  { kind: 'classic', count: 10, categories: ['test-sorulari'], golden: false, preset: 'balanced' },
  { kind: 'fun', count: 10, categories: ['test-eglence'], golden: true, preset: 'balanced' },
  { kind: 'number', count: 5, categories: [], golden: false, preset: 'balanced' },
  { kind: 'final', count: 4, categories: [], golden: false, preset: 'balanced' },
];
interface Bot { id: string; token: string; name: string; socket: Client; score: number; streak: number; resumes: number }
const watchdogMs = 42_000; // Covers a 35 s hard number question + grace; same-step broadcasts never reset it.

async function playRoom(number: number, base: string, invite: string, signal: AbortSignal) {
  const target = new LoadTarget(base);
  const bots: Bot[] = [];
  const started = performance.now();
  let code = '', label = 'setup';
  let phone: Promise<void> | undefined;
  const roomAbort = new AbortController();
  const lifetime = AbortSignal.any([signal, roomAbort.signal]);
  let phoneError: unknown;
  try {
    const cookie = await target.register(invite);
    const categories = await target.testCategories(cookie);
    let host = await target.socket(cookie);
    let roster: PlayerPublic[] = [];
    let hostClosed = false;
    const views = new Map<number, HostView>();
    const watch = (s: Client) => {
      s.on('state', v => views.set(v.stepId, v));
      s.on('roster', rows => { roster = rows; });
      s.on('closed', () => { hostClosed = true; });
    };
    watch(host);
    const created = ok(await emit(host, 'host:create'), 'create');
    code = created.code;
    await emit(host, 'host:settings', { mode: 'rounds', rounds, durationSec: 15, recordGame: false }).then(r => ok(r, 'settings'));
    await Promise.all(Array.from({ length: 15 }, async (_, i) => {
      const name = `Bot ${i + 1}`;
      const socket = await target.socket();
      const j = ok(await emit(socket, 'player:join', { code, nickname: name }), 'join');
      assert.equal(j.state.me.nickname, name);
      bots[i] = { id: j.playerId, token: j.token, name, socket, score: 0, streak: 0, resumes: 0 };
    }));
    const remote = bots[0]!, sleeper = bots[1]!, refresher = bots[2]!;
    ok(await emit(host, 'host:remote', { playerId: remote.id }), 'grant remote');
    const beforeDrop = (bot: Bot) => {
      const row = roster.find(r => r.id === bot.id);
      assert.equal(row?.nickname, bot.name, 'roster identity before drop');
      assert.equal(row?.score, bot.score, 'roster score before drop');
      return row.score;
    };
    const identity = (bot: Bot, j: JoinOk) => {
      assert.equal(j.playerId, bot.id, 'resume player ID');
      assert.equal(j.token, bot.token, 'resume token');
      assert.equal(j.state.me.id, bot.id, 'resume state ID');
      assert.equal(j.state.me.nickname, bot.name, 'resume nickname');
      assert.equal(j.state.me.score, bot.score, 'resume score');
    };
    async function restore(bot: Bot, freshSocket: boolean) {
      if (freshSocket) bot.socket = await target.socket();
      else {
        const s = bot.socket;
        s.connect();
        await nextView(() => s.connected || undefined, 'player reconnect', 5000, lifetime);
      }
      const j = ok(await emit(bot.socket, 'player:resume', { code, token: bot.token }), 'resume');
      // A score update can be in-flight while the phone wakes. Reconcile at the
      // next acknowledged step unless it is still the phase already processed.
      const latestProcessed = processed;
      if (j.state.stepId <= latestProcessed) identity(bot, j);
      else pending.push({ bot, join: j });
      bot.resumes++;
      return j;
    }
    const pending: { bot: Bot; join: JoinOk }[] = [];
    let processed = created.state.stepId;
    const verifyPending = () => {
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i]!;
        if (p.join.state.stepId <= processed) {
          identity(p.bot, p.join);
          pending.splice(i, 1);
        }
      }
    };
    const done = new Map<number, { q: QuestionPublic; sent: Map<string, number> }>();
    const revealCounts: Record<string, number> = {};
    const intros: string[] = [], finalTurns = new Set<number>();
    let lastPhase: HostView['phase'] = 'lobby';
    let randomDrops = 0, duplicateTaps = 0, hostDrops = 0, remoteDrops = 0, finalistDrops = 0;
    let phoneSeconds = 0, asleepAt = 0;
    const advance = async (v: HostView, by = remote) => {
      assert.equal(v.remote?.id, by.id, 'remote ownership');
      ok(await emit(by.socket, 'player:remote-next', { stepId: v.stepId }), 'remote next');
    };
    let operator = remote;
    ok(await emit(host, 'host:start'), 'start');
    for (;;) {
      const v = await nextView(() => {
        if (phoneError) throw phoneError;
        if (hostClosed) throw new Error('Room closed unexpectedly');
        return views.get(processed + 1);
      }, `${label} → step ${processed + 1}`, watchdogMs, lifetime);
      label = `${v.phase} #${v.stepId}`;
      switch (v.phase) {
        case 'round':
          intros.push(v.round.kind);
          if (v.round.kind === 'final') {
            const finalists = v.round.finalists ?? [];
            assert.equal(finalists.length, 2);
            for (const f of finalists) assert.equal(f.score, bots.find(b => b.id === f.id)?.score, 'final carry');
            if (finalists.some(f => f.id === operator.id)) {
              operator = bots.find(b => !finalists.some(f => f.id === b.id))!;
              ok(await emit(host, 'host:remote', { playerId: operator.id }), 'grant remote to spectator');
              await nextView(() => views.get(v.stepId)?.remote?.id === operator.id || undefined, 'remote handoff', 5000, lifetime);
            }
          }
          await advance(views.get(v.stepId)!, operator);
          break;
        case 'question': {
          const q = v.question;
          assert.ok(categories.has(q.category), 'non-test question rejected');
          const eligible = (b: Bot) => b.socket.connected && (!q.tiebreak || q.tiebreak.includes(b.id));
          if ([1, 4, 8, 12, 17, 21].includes(q.index)) {
            const pool = bots.slice(3).filter(eligible);
            const b = pool[randomInt(pool.length)]!;
            beforeDrop(b);
            b.socket.disconnect();
            await sleep(randomInt(150, 451), undefined, { signal: lifetime });
            await restore(b, false);
            randomDrops++;
          }
          const sent = new Map<string, number>();
          done.set(q.index, { q, sent });
          // Snapshot the active clients and issue all packets on this tick, before awaiting any ACK.
          await Promise.all(bots.filter(eligible).map(async (b, i) => {
            const value = q.type === 'number' ? (q.kind === 'year' ? 1900 : 0) + (i + 1) * (1 + q.index) : randomInt(q.options.length);
            const send = (x: number) => q.type === 'number'
              ? emit(b.socket, 'player:guess', { index: q.index, value: x })
              : emit(b.socket, 'player:answer', { index: q.index, choice: x });
            const first = send(value);
            const duplicate = i % 4 === 0 ? send(q.type === 'number' ? value + 1 : (value + 1) % q.options.length) : undefined;
            ok(await first, 'answer');
            sent.set(b.id, value);
            if (duplicate) {
              const second = await duplicate;
              assert.ok(!second.ok && second.error === 'already_answered', 'double tap was not rejected');
              duplicateTaps++;
            }
          }));
          break;
        }
        case 'reveal': {
          // Sayı açılışı: tahminler (cevap yok) → sayaç (puan) → sonuç; her adım Devam ile
          if (v.number && v.number.stage !== 'count') {
            if (v.number.stage === 'guesses') {
              assert.equal(lastPhase, 'question');
              assert.equal(v.number.answer, undefined, 'number answer leaked before count');
            }
            ok(await emit(host, 'host:next', { stepId: v.stepId }), 'number reveal next');
            break;
          }
          assert.equal(lastPhase, v.number ? 'reveal' : 'question');
          const played = done.get(v.index);
          assert.ok(played, 'reveal without a played question');
          const { q, sent } = played;
          if (q.type === 'number') {
            assert.ok(v.number, 'number reveal missing');
            assert.equal(v.number.guesses.length, sent.size, 'number answer count');
            for (const g of v.number.guesses) assert.equal(g.value, sent.get(g.id), 'first guess must win');
            const n = scoreNumber([...sent].map(([id, value]) => ({ id, value })), v.number.answer, v.number.kind, q.difficulty);
            assert.equal(v.number.points, q.tiebreak ? 0 : n.points);
            if (!q.tiebreak) for (const b of bots) if (n.winners.includes(b.id)) b.score += n.points;
          } else {
            const counts = q.options.map((_, i) => [...sent.values()].filter(value => value === i).length);
            assert.deepEqual(v.counts, counts, 'first tap counts');
            for (const b of bots) {
              const correct = sent.get(b.id) === v.answerIndex;
              b.streak = correct ? b.streak + 1 : 0;
              b.score += questionPoints(correct, q.difficulty, q.golden, q.type) + (correct ? streakBonus(b.streak) : 0);
            }
          }
          if (!q.tiebreak) {
            assert.ok(q.round);
            revealCounts[q.round.kind] = (revealCounts[q.round.kind] ?? 0) + 1;
          }
          if (v.number) ok(await emit(host, 'host:next', { stepId: v.stepId }), 'number count next');
          break;
        }
        case 'leaderboard': {
          assert.equal(lastPhase, 'reveal');
          // Scoring doesn't emit a roster event; watch returns the current roster.
          ok(await emit(host, 'host:watch', { code }), 'leaderboard snapshot');
          for (const b of bots) beforeDrop(b);
          if (v.index === 3) {
            await phone;
            const score = beforeDrop(sleeper);
            assert.equal((await restore(sleeper, true)).state.me.score, score, 'phone sleep changed score');
            phoneSeconds = (performance.now() - asleepAt) / 1000;
          }
          if (v.index === 0) {
            beforeDrop(sleeper);
            target.close(sleeper.socket);
            asleepAt = performance.now();
            phone = sleep(30_000, undefined, { signal: lifetime }).catch(e => { if (!lifetime.aborted) phoneError = e; });
            const score = beforeDrop(refresher);
            target.close(refresher.socket);
            assert.equal((await restore(refresher, true)).state.me.score, score, 'refresh changed score');
          }
          if (v.index === 1) {
            const score = beforeDrop(remote);
            remote.socket.disconnect();
            await nextView(() => roster.some(r => r.id === remote.id && !r.connected) || undefined, 'remote offline', 5000, lifetime);
            ok(await emit(host, 'host:next', { stepId: v.stepId }), 'host fallback');
            await sleep(650, undefined, { signal: lifetime });
            const back = await restore(remote, false);
            assert.equal(back.state.me.score, score);
            assert.equal(back.state.remote?.id, remote.id);
            remoteDrops++;
          } else if (v.index === 2) {
            target.close(host);
            await advance(v);
            await sleep(750, undefined, { signal: lifetime });
            host = await target.socket(cookie);
            watch(host);
            const re = ok(await emit(host, 'host:watch', { code }), 'host restore');
            assert.equal(re.code, code);
            assert.equal(re.state.stepId, v.stepId + 1, 'remote must advance while host is offline');
            views.set(re.state.stepId, re.state);
            hostDrops++;
          } else await advance(v, operator);
          break;
        }
        case 'final-board': {
          const cell = v.final.board.find(c => c.available && !c.taken);
          assert.ok(cell && categories.has(cell.id), 'non-test final category rejected');
          const picker = bots.find(b => b.id === v.final.picker)!;
          ok(await emit(picker.socket, 'player:final-pick', { category: cell.id }), 'final pick');
          break;
        }
        case 'final-say': {
          const attempter = bots.find(b => b.id === v.final.attempter)!;
          if (v.final.turn === 0 && v.final.attempt === 0) {
            const score = beforeDrop(attempter);
            attempter.socket.disconnect();
            await nextView(() => roster.some(r => r.id === attempter.id && !r.connected) || undefined, 'finalist offline', 5000, lifetime);
            await sleep(1200, undefined, { signal: lifetime });
            const back = await restore(attempter, false);
            assert.equal(back.state.stepId, v.stepId, 'final attempt survived disconnect');
            assert.equal(back.state.me.score, score);
            finalistDrops++;
          }
          ok(await emit(attempter.socket, 'player:final-answer', { text: 'stress bot response' }), 'final answer');
          break;
        }
        case 'final-judge':
          if (!v.final.overridden) {
            // Exercise all four attempts in the first turn, and award points in every turn.
            ok(await emit(operator.socket, 'player:remote-override', { stepId: v.stepId, accept: v.final.turn !== 0 || v.final.attempt === 3 }), 'final override');
          } else await advance(v, operator);
          break;
        case 'final-reveal': {
          const { winner, attempt, gained, turn } = v.final;
          assert.ok(!finalTurns.has(turn) && winner === v.final.attempter && gained === finalPoints(attempt), 'final award');
          bots.find(b => b.id === winner)!.score += gained;
          finalTurns.add(turn);
          await advance(v, operator);
          break;
        }
        case 'final-tie': await advance(v, operator); break;
        case 'golden': case 'countdown': break;
        case 'podium': {
          await phone;
          if (phoneError) throw phoneError;
          assert.deepEqual(intros, ['classic', 'fun', 'number', 'final']);
          assert.deepEqual(revealCounts, { classic: 10, fun: 10, number: 5 });
          assert.equal(finalTurns.size, 4);
          assert.equal(v.ranking.length, 15);
          assert.equal(randomDrops, 6);
          assert.ok(duplicateTaps > 0 && phoneSeconds >= 30 && hostDrops === 1 && remoteDrops === 1 && finalistDrops === 1);
          processed = v.stepId;
          verifyPending();
          for (const b of bots) {
            const row: RankRow | undefined = v.ranking.find(r => r.id === b.id);
            assert.equal(row?.nickname, b.name);
            assert.equal(row?.score, b.score, 'podium score');
          }
          // Refresh all remaining players at the podium, guaranteeing an actual
          // identity-and-score round trip for each of the 15 bots.
          await Promise.all(bots.filter(b => !b.resumes).map(async b => {
            target.close(b.socket);
            await restore(b, true);
          }));
          console.log(JSON.stringify({ scenario: 'stress', room: number, code, bots: bots.length, rounds: intros, revealCounts, finalTurns: finalTurns.size, steps: processed, randomDrops, duplicateTaps, hostDrops, remoteDrops, finalistDrops, phoneSeconds, identityChecks: bots.reduce((n, b) => n + b.resumes, 0), elapsedSeconds: (performance.now() - started) / 1000, verdict: 'pass' }));
          return;
        }
        case 'lobby': throw new Error('Unexpected return to lobby');
      }
      lastPhase = v.phase;
      processed = v.stepId;
      verifyPending();
      views.delete(processed);
    }
  } catch (error) {
    throw new Error(`Room ${number} (${code || 'unassigned'}) ${label}: ${error instanceof Error ? error.message : 'unknown error'}`);
  } finally {
    roomAbort.abort();
    target.dispose();
    await phone;
  }
}

const rooms = Number(process.env.STRESS_ROOMS ?? 1);
const invite = process.env.HOST_PASSWORD;
if (!Number.isInteger(rooms) || rooms < 1 || rooms > 3 || !invite) throw new Error('Set HOST_PASSWORD and STRESS_ROOMS=1–3');
const base = process.env.BASE ?? 'http://127.0.0.1:3310';
const abort = new AbortController();
const stopMetrics = process.env.STRESS_CONTAINER ? stressMetrics(process.env.STRESS_CONTAINER, process.env.STRESS_METRICS_LOG ?? '.data/stress-metrics.log') : undefined;
const runs = await Promise.allSettled(Array.from({ length: rooms }, (_, i) => playRoom(i + 1, base, invite, abort.signal).catch(e => { abort.abort(e); throw e; })));
const errors = new Set(runs.flatMap(r => r.status === 'rejected' ? [String(r.reason)] : []));
if (errors.size) {
  for (const error of errors) console.error(error);
  process.exitCode = 1;
} else console.log(`Stress passed: ${rooms} room(s), 15 bots each`);
await stopMetrics?.();
