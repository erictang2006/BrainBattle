import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { liveRooms, openDatabase, soloRuns } from '@brain/db';
import { objectIdentity, oddPuzzle, quickMathQuestion } from '@brain/games';
import type { LiveAck, LiveCommand, LiveSnapshot } from '@brain/shared/live';
import type { SoloSummary } from '@brain/shared';
import { LiveService } from '../apps/api/src/live-service.js';
import { eq, inArray, sql } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let origin: string;
let now = 1_820_000_000_000;
const capability = 10; // Native Solo transport, including when the Friends client advertises 12.
const formats = {
  'counting-boxes': { experienceVersion: 7 },
  'visual-memory': { experienceVersion: 10 },
  'number-memory': { experienceVersion: 7 },
  'object-memory': { experienceVersion: 10 },
  'reaction-time': {},
  'odd-one-out': { experienceVersion: 10, oddRoundCount: 5 },
  'quick-math': {},
} as const;
type Format = keyof typeof formats;

beforeAll(async () => {
  database = await openDatabase();
  server = await createApp({ db: database.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  origin = await server.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await server?.app.close();
  await database?.close();
});

async function guest() {
  const enrolled = await server.app.inject({ method: 'POST', url: '/api/native/session' });
  expect(enrolled.statusCode).toBe(200);
  const headers = { authorization: 'Bearer ' + enrolled.headers['x-brain-session'],
    'x-brain-live-experience': String(capability) };
  return { id: enrolled.json<{ id: string }>().id, headers };
}
type Guest = Awaited<ReturnType<typeof guest>>;
function request(actor: Guest, path: string, payload?: object) {
  return server.app.inject({ method: payload ? 'POST' : 'GET', url: '/api/' + path, headers: actor.headers, payload });
}
const roomPath = (code: string) => 'live/rooms/' + code;
async function connect(actor: Guest) {
  const socket = io(origin, { transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: actor.headers });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}
const ask = (socket: Socket, event: string, payload: object) =>
  socket.timeout(3000).emitWithAck(event, payload) as Promise<LiveAck>;
function snapshot(ack: LiveAck) {
  if (!ack.ok || !ack.state) throw new Error('Expected authenticated Solo snapshot');
  return ack.state;
}

async function play(format: Format, initial: LiveSnapshot, at: (ms?: number) => Promise<LiveSnapshot>,
  send: (command: LiveCommand) => Promise<LiveSnapshot>) {
  const matchNumber = initial.matchNumber;
  switch (format) {
    case 'counting-boxes': {
      expect(initial.round!.puzzle).toBeUndefined();
      const first = (await at(initial.round!.startsAt)).round!;
      const answer = first.puzzle!.cubes.length;
      expect(answer).toBeGreaterThan(0);
      const submit = (round: number, answer: number) =>
        send({ action: 'submit', matchNumber, round, answer, submissionId: randomUUID() });
      const recall = await at(first.displayUntil);
      expect(recall.round!.puzzle).toBeUndefined();
      const good = await submit(1, answer);
      expect(good.round!.results![0]).toMatchObject({ correct: true, submittedAnswer: answer });
      expect(good.survival!.players[0]).toMatchObject({ completedLevel: 1, eliminated: false });
      // Counting Boxes has an instructional reveal and a local Next Level button.
      await at(good.survival!.reviewUntil!);
      const next = await send({ action: 'next-ready', matchNumber, level: 1 });
      expect(next.round!.number).toBe(2);
      await at(next.round!.displayUntil);
      const done = await submit(2, 0);
      expect(done.round!.results![0]).toMatchObject({ correct: false, submittedAnswer: 0 });
      expect(done.survival!.players[0].eliminated).toBe(true);
      return { bestLevel: 1 };
    }
    case 'visual-memory': {
      expect(initial.memory!.players[0].highlighted).toBeUndefined();
      const study = async (state: LiveSnapshot) => {
        const displayed = (await at(state.memory!.players[0].startsAt)).memory!.players[0];
        expect(displayed.phase).toBe('display');
        expect(displayed.highlighted).toHaveLength(displayed.targetCount);
        const recall = (await at(displayed.displayUntil)).memory!.players[0];
        expect(recall.highlighted).toBeUndefined();
        return displayed;
      };
      const first = await study(initial);
      const tap = (p: typeof first, tiles: number[]) =>
        send({ action: 'memory-taps', matchNumber, level: p.level, attempt: p.attempt, tiles });
      let state = await tap(first, first.highlighted!);
      expect(state.memory!.players[0]).toMatchObject({ phase: 'cleared', completedLevel: 1 });
      for (const lives of [2, 1, 0]) {
        state = await at(state.memory!.players[0].nextAt!);
        const p = await study(state);
        expect(p.level).toBe(2);
        const wrong = Array.from({ length: p.gridSize ** 2 }, (_, i) => i).filter(i => !p.highlighted!.includes(i)).slice(0, 3);
        state = await tap(p, wrong);
        expect(state.memory!.players[0]).toMatchObject({ lives, wrong, lifeLossReason: 'mistakes' });
      }
      return { bestLevel: 2 };
    }
    case 'number-memory': {
      expect(initial.numberMemory!.players[0].number).toBeUndefined();
      const study = async (state: LiveSnapshot) => {
        const p = (await at(state.numberMemory!.players[0].startsAt)).numberMemory!.players[0];
        expect(p.number).toHaveLength(p.level);
        expect((await at(p.displayUntil)).numberMemory!.players[0].number).toBeUndefined();
        return p;
      };
      const submit = (level: number, answer: string) => send({
        action: 'number-submit', matchNumber, level, answer, submissionId: randomUUID(),
      });
      const first = await study(initial);
      const good = await submit(1, first.number!);
      expect(good.numberMemory!.players[0]).toMatchObject({ phase: 'cleared', completedLevel: 1 });
      const second = await study(await at(good.numberMemory!.players[0].nextAt!));
      expect(second.level).toBe(2);
      const wrong = second.number! + '0';
      const done = await submit(2, wrong);
      expect(done.numberMemory!.players[0]).toMatchObject({ finishReason: 'incorrect', submittedAnswer: wrong,
        correctNumber: second.number, completedLevel: 1 });
      return { bestLevel: 1 };
    }
    case 'object-memory': {
      expect(initial.objectMemory!.you).toBeUndefined();
      let game = initial.objectMemory!;
      const study = async () => {
        const collection = (await at(game.memorizeAt)).objectMemory!.you!.collection!;
        expect(collection.length).toBeGreaterThan(0);
        game = (await at(game.recognizeAt)).objectMemory!;
        expect(game.you!.collection).toBeUndefined();
        return new Set(collection.map(objectIdentity));
      };
      const answer = async (collection: Set<string>, wrong: boolean, lives: number) => {
        const turn = game.you!.turn!;
        const seen = collection.has(objectIdentity(turn.object));
        const reply = await send({ action: 'object-memory-submit', matchNumber: matchNumber!,
          level: game.level, index: turn.index, seen: wrong ? !seen : seen });
        expect(reply.objectMemory!.you!.feedback).toMatchObject({ correct: !wrong, index: turn.index });
        expect(reply.objectMemory!.players[0].lives).toBe(lives);
        game = (await at(reply.objectMemory!.you!.feedback!.until)).objectMemory!;
      };
      const first = await study();
      const firstCount = game.questionCount;
      for (let i = 0; i < firstCount; i++) await answer(first, false, 3);
      expect(game.phase).toBe('review');
      game = (await at(game.reviewUntil!)).objectMemory!;
      expect(game.level).toBe(2);
      const second = await study();
      for (const lives of [2, 1, 0]) await answer(second, true, lives);
      expect(game.phase).toBe('finished');
      return { bestLevel: 2, bestCorrect: firstCount };
    }
    case 'reaction-time': {
      let player = initial.reaction!.players[0];
      expect(player.active).toBeUndefined();
      for (let attempt = 1; attempt <= 5; attempt++) {
        await at(player.nextAt);
        const armed = await send({ action: 'reaction-start', matchNumber, attempt });
        const active = armed.reaction!.players[0].active!;
        expect(active.waitMs).toBeGreaterThan(0);
        const early = attempt === 2;
        if (!early) await at(now + active.waitMs + 200);
        const next = await send({ action: 'reaction-submit', matchNumber, attempt, token: active.token,
          submissionId: randomUUID(), outcome: early ? 'early' : 'reaction', reactionMs: early ? null : 200 });
        player = next.reaction!.players[0];
        expect(player.attempts!.at(-1)).toMatchObject({ outcome: early ? 'early' : 'reaction',
          milliseconds: early ? 1000 : 200 });
      }
      expect(player).toMatchObject({ phase: 'finished', completedAttempts: 5, fastestMs: 200, averageMs: 360 });
      return { bestAverageMs: 360 };
    }
    case 'odd-one-out': {
      let state = initial;
      expect(state.odd!.puzzle).toBeUndefined();
      for (let round = 1; round <= 5; round++) {
        state = await at(state.odd!.startsAt);
        expect(state.odd!.puzzle!.tiles.length).toBeGreaterThan(0);
        const [{ state: stored }] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, state.code));
        const { seed, level } = (stored as { odd: { seed: string; level: number } }).odd;
        const { answer, puzzle } = oddPuzzle(seed, round, level);
        const correct = round !== 2;
        state = await send({ action: 'odd-submit', matchNumber, round, submissionId: randomUUID(),
          tile: correct ? answer : (answer + 1) % puzzle.tiles.length });
        expect(state.odd!.reveal!.results[0]).toMatchObject({ correct });
        expect(state.odd!.players[0].lives).toBe(round === 1 ? 3 : 2);
        if (round < 5) {
          state = await at(state.odd!.nextAt!);
          expect(state.odd!.round).toBe(round + 1);
        }
      }
      expect(state.odd!.players[0]).toMatchObject({ correct: 4, level: 4 });
      return { bestScoresByRounds: { 5: state.odd!.players[0].score } };
    }
    case 'quick-math': {
      expect(initial.quickMath!.you).toBeUndefined();
      let game = (await at(initial.quickMath!.startsAt)).quickMath!;
      for (const wrong of [false, true]) {
        const question = game.you!.question!;
        const [{ state }] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, initial.code));
        const { seed } = (state as { quickMath: { seed: string } }).quickMath;
        const { correctOption } = quickMathQuestion(seed, question.index);
        game = (await send({ action: 'quick-math-submit', matchNumber: matchNumber!, questionIndex: question.index,
          option: wrong ? (correctOption + 1) % question.options.length : correctOption })).quickMath!;
        expect(game.you!.receipt).toMatchObject({ index: question.index, correctOption });
        if (wrong) game = (await at(game.you!.receipt!.lockedUntil!)).quickMath!;
        expect(game.you!.question!.index).toBe(question.index + 1);
      }
      const finished = (await at(game.endsAt)).quickMath!;
      expect(finished.you).toBeUndefined();
      expect(finished.players[0]).toMatchObject({ correct: 1, incorrect: 1 });
      return { bestScore: 1 };
    }
  }
}

it.each(Object.keys(formats) as Format[])('runs the complete %s Solo lifecycle through native HTTP and sockets', async format => {
  const actor = await guest();
  const created = await request(actor, format + '/solo', formats[format]);
  expect(created.statusCode).toBe(200);
  const initial = created.json<LiveSnapshot>();
  expect(initial).toMatchObject({ mode: 'solo', format, capacity: 1, status: 'running' });
  const expectSolo = (state: LiveSnapshot) => {
    expect(state.players.map(p => p.id)).toEqual([actor.id]);
    expect(state.players[0].ready).toBe(false);
    expect(state.progressionMode).toBeUndefined();
    expect(state.progressionGate).toBeUndefined();
    expect(state.standings[0].ghostPoints).toBeUndefined();
  };
  expectSolo(initial);
  expect((await request(actor, 'solo/active')).json()).toEqual({ room: { code: initial.code, format } });
  expect((await request(actor, 'solo/summary')).json()).toEqual({ totalRuns: 0, games: [], recent: [] });
  let socket = await connect(actor);
  const watch = (code: string) => ask(socket, 'room:watch', { code });
  const at = async (ms = now, code = initial.code) => {
    expect(ms).toBeGreaterThanOrEqual(now);
    now = ms;
    const reply = await request(actor, roomPath(code));
    expect(reply.statusCode).toBe(200);
    const state = reply.json<LiveSnapshot>();
    expectSolo(state);
    return state;
  };
  const send = async (command: LiveCommand) => {
    const ack = await ask(socket, 'room:command', { code: initial.code, command });
    expect(ack).toMatchObject({ ok: true });
    return ack.ok && ack.state ? ack.state : at();
  };
  try {
    const before = snapshot(await watch(initial.code));
    expectSolo(before);
    socket.disconnect();
    socket = await connect(actor);
    expect(snapshot(await watch(initial.code))).toMatchObject({ code: before.code, mode: 'solo' });

    const expectedBest = await play(format, before, at, send);
    const final = await at();
    expect(final.status).toBe('completed');
    expect(final.standings[0].rank).toBe(1);
    const history = (await request(actor, format + '/history')).json();
    expect(history).toMatchObject({ ...expectedBest, games: [
      expect.objectContaining({ code: final.code, completed: true, mode: 'solo' }),
    ] });
    // The finished run is recorded once in solo_runs and summarized with the same best.
    const { bestScoresByRounds, ...bests } = expectedBest as Record<string, unknown> & { bestScoresByRounds?: Record<number, number> };
    const summary = (await request(actor, 'solo/summary')).json<SoloSummary>();
    expect(summary).toMatchObject({ totalRuns: 1, games: [{ format, runs: 1, lastPlayedAt: now,
      ...bests, ...(bestScoresByRounds && { bestScore: bestScoresByRounds[5] }) }],
    recent: [{ code: final.code, format, completedAt: now, roundCount: format === 'odd-one-out' ? 5 : null }] });
    expect(await database.db.select().from(soloRuns).where(eq(soloRuns.guestId, actor.id))).toHaveLength(1);
    expect((await request(actor, 'solo/active')).json()).toEqual({ room: null });

    const command = { action: 'rematch', matchNumber: final.matchNumber } as const;
    const replay = await send(command);
    const code = replay.rematchCode!;
    expect(code).toBeDefined();
    expect(code).not.toBe(final.code);
    expect((await send(command)).rematchCode).toBe(code);
    const [saved] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, code));
    // Untimed Reaction Time wakes on Begin. All other games have a scheduled initial phase.
    if (format !== 'reaction-time') {
      expect(saved.nextWakeAt).toBeGreaterThan(now);
      expect(saved.nextWakeAt).toBeLessThan(now + 10_000);
    }
    const fresh = snapshot(await watch(code)); // A Solo replay already belongs to its creator.
    expect(fresh).toMatchObject({ code, format, mode: 'solo', capacity: 1, status: 'running' });
    expectSolo(fresh);
    expect(fresh.standings[0].totalScore).toBe(0);
    if (format === 'odd-one-out') expect(fresh.odd!.roundCount).toBe(5);
    const leave = await request(actor, roomPath(code) + '/command', { action: 'leave', matchNumber: fresh.matchNumber });
    expect(leave.statusCode).toBe(200);
    expect((await at(now, final.code)).status).toBe('completed');
    // A run the player left is not a finished run: it adds nothing to the record.
    expect((await request(actor, 'solo/summary')).json<SoloSummary>().totalRuns).toBe(1);
    expect((await request(actor, 'solo/active')).json()).toEqual({ room: null });
  } finally { socket.disconnect(); }
});

it('keeps Solo private and independent of the open Friends lobby limit', async () => {
  const [owner, outsider] = await Promise.all([guest(), guest()]);
  for (let i = 0; i < 5; i++)
    expect((await request(owner, 'live/rooms', { experienceVersion: 10 })).statusCode).toBe(200);
  expect((await request(owner, 'live/rooms', { experienceVersion: 10 })).statusCode).toBe(429);
  const created = await request(owner, 'object-memory/solo', formats['object-memory']);
  expect(created.statusCode).toBe(200);
  expect((await request(outsider, 'solo/active')).json()).toEqual({ room: null });
  expect((await request(outsider, 'solo/summary')).json()).toEqual({ totalRuns: 0, games: [], recent: [] });
  const path = roomPath(created.json<LiveSnapshot>().code);
  expect((await request(outsider, path)).statusCode).toBe(403);
  expect((await request(outsider, path + '/join', { experienceVersion: 10 })).statusCode).toBe(404);
});

it('accepts the HTTP answer routes the app uses for Odd One Out and Reaction Time at the Solo version', async () => {
  // The native app posts these two games' commands over HTTP rather than Socket.IO. They must work at
  // the Solo capability (10): a pre-Ghost API answers any newer version with client_update_required.
  const actor = await guest();
  const command = (code: string, payload: object) => request(actor, roomPath(code) + '/command', payload);

  const odd = (await request(actor, 'odd-one-out/solo', formats['odd-one-out'])).json<LiveSnapshot>();
  now = odd.odd!.startsAt;
  const oddRoom = (await request(actor, roomPath(odd.code))).json<LiveSnapshot>();
  const answered = await command(odd.code, { action: 'odd-submit', matchNumber: oddRoom.matchNumber, round: 1,
    tile: 0, submissionId: randomUUID() });
  expect(answered.statusCode).toBe(200);
  expect(answered.json<LiveSnapshot>().odd!.reveal!.results).toHaveLength(1);

  const reaction = (await request(actor, 'reaction-time/solo', formats['reaction-time'])).json<LiveSnapshot>();
  now = reaction.reaction!.players[0].nextAt!;
  const armed = await command(reaction.code, { action: 'reaction-start', matchNumber: reaction.matchNumber, attempt: 1 });
  expect(armed.statusCode).toBe(200);
  expect(armed.json<LiveSnapshot>().reaction!.players[0].active).toBeDefined();
});

it('backfills the same Solo records from rooms completed before migration 0016', async () => {
  // Runs after the lifecycle cases above, which completed one recorded run per Solo game.
  const strip = ({ completedAt: _, ...run }: typeof soloRuns.$inferSelect) => run;
  const recorded = await database.db.select().from(soloRuns).orderBy(soloRuns.roomId);
  expect(new Set(recorded.map(run => run.format)).size).toBe(7);
  await database.db.delete(soloRuns);
  const client = (database.db as unknown as { $client: { exec(query: string): Promise<unknown> } }).$client;
  await client.exec(await readFile(new URL('../packages/db/migrations/0016_solo_runs.sql', import.meta.url), 'utf8'));
  const backfilled = await database.db.select().from(soloRuns).orderBy(soloRuns.roomId);
  expect(backfilled.map(strip)).toEqual(recorded.map(strip));
  // Replaying the migration is a no-op.
  await client.exec(await readFile(new URL('../packages/db/migrations/0016_solo_runs.sql', import.meta.url), 'utf8'));
  expect(await database.db.select().from(soloRuns)).toHaveLength(recorded.length);
});

it('backfills malformed legacy Solo rooms without aborting the migration', async () => {
  const { id: guestId } = await guest();
  const room = (code: string, state: object) => ({ id: randomUUID(), code, updatedAt: now, nextWakeAt: null,
    state: { mode: 'solo', status: 'completed', code, ...state } });
  const fractional = room('LEGQM1', { hostId: guestId, quickMath: { players: [{ playerId: guestId, correct: 3.6, incorrect: 'x' }] } });
  const badHost = room('LEGQM2', { hostId: 'not-a-uuid', quickMath: { players: [{ playerId: 'not-a-uuid', correct: 1 }] } });
  const scalar = room('LEGQM3', { hostId: guestId, odd: { players: 7 } });
  const timedOut = room('LEGRT1', { hostId: guestId, reaction: { players: [{ playerId: guestId, finishReason: 'deadline',
    attempts: [{ milliseconds: 300 }] }] } });
  const overflow = room('LEGQM4', { hostId: guestId, quickMath: { players: [{ playerId: guestId, correct: 2147483648 }] } });
  const badTime = room('LEGRT2', { hostId: guestId, reaction: { players: [{ playerId: guestId, finishReason: 'complete',
    attempts: Array(5).fill({ milliseconds: 1e100 }) }] } });
  const badRounds = room('LEGOD1', { hostId: guestId, odd: { roundCount: 5.4, players: [{ playerId: guestId, score: 4 }] } });
  const wrongRoster = room('LEGQM5', { hostId: guestId, players: [{ id: randomUUID() }],
    quickMath: { players: [{ playerId: guestId, correct: 99 }] } });
  const rooms = [fractional, badHost, scalar, timedOut, overflow, badTime, badRounds, wrongRoster];
  await database.db.insert(liveRooms).values(rooms);
  const client = (database.db as unknown as { $client: { exec(query: string): Promise<unknown> } }).$client;
  await client.exec(await readFile(new URL('../packages/db/migrations/0016_solo_runs.sql', import.meta.url), 'utf8'));
  const legacy = await database.db.select().from(soloRuns).where(inArray(soloRuns.code, rooms.map(r => r.code)));
  expect(legacy).toEqual([expect.objectContaining({ code: 'LEGQM1', score: 4, correct: 4, incorrect: null })]);
  await database.db.delete(liveRooms).where(inArray(liveRooms.code, rooms.map(r => r.code)));
});

it('retains the exact completion time and retries a failed insert after a service restart', async () => {
  const actor = await guest();
  const run = (await request(actor, 'quick-math/solo', {})).json<LiveSnapshot>();
  const records = () => database.db.select().from(soloRuns).where(eq(soloRuns.guestId, actor.id));
  const finishedAt = run.quickMath!.endsAt;
  now = finishedAt;
  await database.db.execute(sql`ALTER TABLE solo_runs ADD CONSTRAINT simulate_failure CHECK (false) NOT VALID`);
  try {
    const response = (await request(actor, roomPath(run.code))).json<LiveSnapshot>();
    expect(response.status).toBe('completed');
    expect(response).not.toHaveProperty('pendingSolo');
    expect(await records()).toHaveLength(0);
  } finally {
    await database.db.execute(sql`ALTER TABLE solo_runs DROP CONSTRAINT simulate_failure`);
  }
  const [saved] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, run.code));
  expect(saved.nextWakeAt).toBe(finishedAt + 1000);
  const restarted = new LiveService(database.db, () => now);
  await restarted.tickRoom(run.code);
  expect(await records()).toHaveLength(0);
  now = saved.nextWakeAt!;
  await restarted.tick();
  await restarted.tickRoom(run.code);
  expect(await records()).toEqual([expect.objectContaining({ completedAt: finishedAt, code: run.code })]);
  const [settled] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, run.code));
  expect(settled.nextWakeAt).toBeNull();
  expect(settled.state).not.toHaveProperty('pendingSolo');
});

it('stops retrying a Solo record that still fails a day after the run finished', async () => {
  const actor = await guest();
  const run = (await request(actor, 'quick-math/solo', {})).json<LiveSnapshot>();
  const finishedAt = run.quickMath!.endsAt;
  now = finishedAt;
  const errors: unknown[] = [];
  const log = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.join(' ')); };
  await database.db.execute(sql`ALTER TABLE solo_runs ADD CONSTRAINT simulate_failure CHECK (false) NOT VALID`);
  try {
    expect((await request(actor, roomPath(run.code))).json<LiveSnapshot>().status).toBe('completed');
    const restarted = new LiveService(database.db, () => now);
    // A permanent failure retries with backoff, then gives up once the run is a day old.
    now = finishedAt + 86_400_000 + 1;
    await restarted.tickRoom(run.code);
  } finally {
    await database.db.execute(sql`ALTER TABLE solo_runs DROP CONSTRAINT simulate_failure`);
    console.error = log;
  }
  const [settled] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, run.code));
  expect(settled.state).not.toHaveProperty('pendingSolo');
  expect(settled.nextWakeAt).toBeNull();
  expect(await database.db.select().from(soloRuns).where(eq(soloRuns.guestId, actor.id))).toHaveLength(0);
  expect(errors.at(-1)).toBe('Solo run record dropped after retries: ' + run.code);
});

it('keeps Odd One Out legacy and each fixed length separate for the owner only', async () => {
  const actor = await guest();
  for (const [index, roundCount] of [null, 5, 10, 15, 20, 5].entries()) {
    const id = randomUUID();
    const code = 'ODD00' + index;
    await database.db.insert(liveRooms).values({ id, code, updatedAt: now, nextWakeAt: null, state: {} });
    await database.db.insert(soloRuns).values({ roomId: id, guestId: actor.id, code, format: 'odd-one-out',
      roundCount, score: 100 + index, completedAt: now++ });
  }
  const summary = (await request(actor, 'solo/summary')).json<SoloSummary>();
  expect(summary.totalRuns).toBe(6);
  expect(summary.games.map(g => [g.roundCount, g.bestScore, g.runs])).toEqual([
    [5, 105, 2], [20, 104, 1], [15, 103, 1], [10, 102, 1], [null, 100, 1],
  ]);
  expect((await request(await guest(), 'solo/summary')).json().totalRuns).toBe(0);
});

it('offers only the newest recent running Solo room, independent of Friends', async () => {
  const owner = await guest();
  const created = await request(owner, 'reaction-time/solo', {});
  now++;
  const next = await request(owner, 'number-memory/solo', formats['number-memory']);
  now++;
  await request(owner, 'live/rooms', { experienceVersion: 10 });
  const active = async () => (await request(owner, 'solo/active')).json().room;
  expect(await active()).toEqual({ code: next.json().code, format: 'number-memory' });
  await request(owner, roomPath(next.json().code) + '/command', { action: 'leave', matchNumber: 1 });
  expect(await active()).toEqual({ code: created.json().code, format: 'reaction-time' });
  now += 86_400_000;
  expect(await active()).toBeNull();
});
