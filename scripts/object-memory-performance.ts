/** Local Socket.IO load with three simultaneous eight-player Object Memory runs and disposable PGlite. */
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import { openDatabase } from '@brain/db';
import { OBJECT_MEMORY_EXPERIENCE, type LiveAck, type LiveSnapshot, type ObjectMemoryUpdate } from '@brain/shared';
import { createApp } from '../apps/api/src/app.js';

type Runner = {
  id: string;
  study: Map<number, Set<string>>;
  deliveryLag: number[];
  client: Socket;
  snapshot?: LiveSnapshot;
  revision: number;
  acceptedLatency: number[];
  failed: number;
  full: number;
  compact: number;
  fullBytes: number;
  compactBytes: number;
};

const db = await openDatabase();
const server = await createApp({ db: db.db, secret: randomUUID(), origin: 'http://localhost:3000' });
const url = await server.app.listen({ host: '127.0.0.1', port: 0 });
const clients: Socket[] = [];
const originalTick = server.live.tick.bind(server.live);
let peakLag = 0, scheduled = 0, schedulerMs = 0, scheduledFailures = 0;
server.live.tick = async () => {
  const start = performance.now();
  const result = await originalTick();
  schedulerMs += performance.now() - start;
  peakLag = Math.max(peakLag, result.lagMs);
  scheduled += result.processed;
  scheduledFailures += result.failed;
  return result;
};

async function connect(rtt: number): Promise<Runner> {
  const enrolled = await server.app.inject({ method: 'POST', url: '/api/native/session',
    payload: { signupProof: randomUUID(), name: 'Load player' } });
  if (enrolled.statusCode !== 200) throw new Error(`Fixture enrollment failed: ${enrolled.statusCode}`);
  const client = io(url, { transports: ['websocket'], forceNew: true, reconnection: false,
    extraHeaders: { authorization: `Bearer ${enrolled.headers['x-brain-session']}`,
      'x-brain-live-experience': String(OBJECT_MEMORY_EXPERIENCE) } });
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.once('connect', resolve); client.once('connect_error', reject);
  });
  const runner: Runner = { study: new Map(), deliveryLag: [], id: enrolled.json().id, client, revision: -1, acceptedLatency: [], failed: 0,
    full: 0, compact: 0, fullBytes: 0, compactBytes: 0 };
  client.on('room:state', (state: LiveSnapshot) => {
    runner.full++;
    runner.fullBytes += Buffer.byteLength(JSON.stringify(state));
    setTimeout(() => {
      if (state.revision >= runner.revision) {
        const game = state.objectMemory;
        if (game?.you?.collection && !runner.study.has(game.level)) {
          runner.study.set(game.level, new Set(game.you.collection.map(objectKey)));
          runner.deliveryLag.push(Math.max(0, Date.now() - game.memorizeAt));
        }
        runner.snapshot = state;
        runner.revision = state.revision;
      }
    }, rtt / 2);
  });
  client.on('room:object-memory', (update: ObjectMemoryUpdate) => {
    runner.compact++;
    runner.compactBytes += Buffer.byteLength(JSON.stringify(update));
    setTimeout(() => accept(runner, update), rtt / 2);
  });
  return runner;
}

function accept(runner: Runner, update: ObjectMemoryUpdate) {
  if (!runner.snapshot || update.revision < runner.revision || runner.snapshot.status === 'completed') return;
  runner.revision = update.revision;
  runner.snapshot = { ...runner.snapshot, ...update };
}

async function prepare(rtt: number) {
  const runners = await Promise.all(Array.from({ length: 8 }, () => connect(rtt)));
  const state = await server.live.create(runners[0].id, { format: 'object-memory', experienceVersion: 9 });
  for (const runner of runners) {
    if (runner !== runners[0]) await server.live.join(state.code, runner.id, 9);
    const watch = await runner.client.timeout(3000).emitWithAck('room:watch', { code: state.code }) as LiveAck;
    if (!watch.ok || !watch.state) throw new Error('Fixture watch failed');
    runner.snapshot = watch.state;
    await server.live.command(state.code, runner.id, { action: 'ready', matchNumber: 1, ready: true });
  }
  return { rtt, runners, code: state.code };
}

function objectKey(object: { category: string; color: number; detail: number }) {
  return `${object.category}:${object.color}:${object.detail}`;
}

async function play(runner: Runner, code: string, deadline: number, rtt: number) {
  let lastTurn = '';
  while (Date.now() < deadline && runner.snapshot?.status !== 'completed') {
    const game = runner.snapshot?.objectMemory;
    const question = game?.you?.turn;
    const key = game && question ? `${game.level}.${question.index}` : '';
    if (!game || !question || key === lastTurn || !runner.study.has(game.level)) {
      await wait(14);
      continue;
    }
    lastTurn = key;
    await wait(400 + question.index % 4 * 100);
    if (Date.now() >= deadline) break;
    const sent = performance.now();
    await wait(rtt / 2);
    const learned = runner.study.get(game.level)!.has(objectKey(question.object));
    const answer = game.level >= 2 ? !learned : learned;
    const reply = await runner.client.timeout(5000).emitWithAck('room:command', {
      code, command: { action: 'object-memory-submit', matchNumber: 1, level: game.level,
        index: question.index, seen: answer },
    }) as LiveAck;
    await wait(rtt / 2);
    if (reply.ok) {
      runner.acceptedLatency.push(performance.now() - sent);
      if (reply.objectMemoryUpdate) accept(runner, reply.objectMemoryUpdate);
    } else runner.failed++;
  }
}

const quantile = (data: number[], fraction: number) => {
  const sorted = data.toSorted((a, b) => a - b);
  return +(sorted[Math.floor((sorted.length - 1) * fraction)] ?? 0).toFixed(1);
};
const averageBytes = (bytes: number, count: number) => count ? Math.round(bytes / count) : 0;

try {
  const rooms = await Promise.all([0, 90, 220].map(prepare));
  const cpu = process.cpuUsage();
  const rssStart = process.memoryUsage().rss;
  const results = await Promise.all(rooms.map(async room => {
    const start = await server.live.command(room.code, room.runners[0].id, { action: 'start', matchNumber: 1 });
    const begin = start.objectMemory!.stageStartedAt;
    const deadline = begin + 55_000;
    await Promise.all(room.runners.map(r => play(r, room.code, deadline, room.rtt)));
    const final = await server.live.view(room.code, room.runners[0].id);
    if (final.status !== 'completed' || final.objectMemory?.stageStartedAt !== begin) throw new Error('Sprint did not finalize');
    const latencies = room.runners.flatMap(r => r.acceptedLatency);
    const total = final.objectMemory.players.reduce((sum, p) => sum + p.correct + p.incorrect, 0);
    const full = room.runners.reduce((sum, p) => sum + p.full, 0);
    const compact = room.runners.reduce((sum, p) => sum + p.compact, 0);
    return {
      addedRttMs: room.rtt, acceptedAnswers: total,
      studyArrivalP50Ms: quantile(room.runners.flatMap(r => r.deliveryLag), 0.5),
      studyArrivalP95Ms: quantile(room.runners.flatMap(r => r.deliveryLag), 0.95), rejectedOrLate: room.runners.reduce((sum, r) => sum + r.failed, 0),
      p50AckMs: quantile(latencies, 0.5), p95AckMs: quantile(latencies, 0.95),
      fullSocketMessages: full, compactSocketMessages: compact,
      fullAveragePayloadBytes: averageBytes(room.runners.reduce((sum, r) => sum + r.fullBytes, 0), full),
      compactAveragePayloadBytes: averageBytes(room.runners.reduce((sum, r) => sum + r.compactBytes, 0), compact),
    };
  }));
  const work = process.cpuUsage(cpu);
  console.log(JSON.stringify({
    platform: process.platform, node: process.version, rooms: results,
    scheduler: { processed: scheduled, peakLagMs: peakLag, elapsedMs: Math.round(schedulerMs), failures: scheduledFailures },
    cpuMs: Math.round((work.user + work.system) / 1000),
    rssStartMiB: Math.round(rssStart / 2 ** 20), rssEndMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
  }, null, 2));
} finally {
  for (const client of clients) client.disconnect();
  await server.app.close();
  await db.close();
}
