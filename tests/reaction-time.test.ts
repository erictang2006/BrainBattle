import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { liveRooms, openDatabase } from '@brain/db';
import { compareReaction, reactionStats } from '@brain/games';
import { type LiveSnapshot, type ReactionAttempt, type ReactionSubmit } from '@brain/shared';
import { createLiveInput, liveCommand } from '@brain/shared/live';
import { LiveService } from '../apps/api/src/live-service.js';
import { GameService } from '../apps/api/src/service.js';
import { createApp } from '../apps/api/src/app.js';
import {
  startReaction,
  beginReaction,
  submitReaction,
  advanceReaction,
  REACTION_LATENCY_ALLOWANCE_MS,
  REACTION_RULES_VERSION,
} from '../apps/api/src/reaction-time.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let service: LiveService;
let ids: string[];
let now: number;
beforeAll(async () => {
  database = await openDatabase();
  ids = Array.from({ length: 9 }, () => randomUUID());
  const profiles = new GameService(database.db, 'http://localhost:3000');
  for (const id of ids) await profiles.profile(id);
});
beforeEach(() => {
  now = 1_800_000_000_000;
  service = new LiveService(database.db, () => now);
});
afterAll(async () => {
  await database.close();
});
const mine = (s: LiveSnapshot, id = ids[0]) => s.reaction!.players.find((p) => p.playerId === id)!;
const solo = (id = ids[0]) =>
  service.create(id, { format: 'reaction-time', solo: true, capacity: 1 });
async function start(count = 2) {
  const initial = await service.create(ids[0], {
    format: 'reaction-time',
    mode: count > 2 ? 'party' : 'duel',
    capacity: count,
  });
  for (const id of ids.slice(0, count)) {
    if (id !== ids[0]) await service.join(initial.code, id);
    await service.watch(initial.code, id, id);
    await service.command(initial.code, id, { action: 'ready', ready: true });
  }
  return service.command(initial.code, ids[0], { action: 'start' });
}
async function begin(code: string, id = ids[0]) {
  const s = await service.view(code, id);
  const p = mine(s, id);
  now = Math.max(now, p.nextAt ?? 0);
  return service.command(code, id, { action: 'reaction-start', attempt: p.completedAttempts + 1 });
}
async function attempt(
  code: string,
  ms: number | null,
  id = ids[0],
  outcome: ReactionSubmit['outcome'] = ms === null ? 'early' : 'reaction',
) {
  const s = await begin(code, id);
  const active = mine(s, id).active!;
  expect(active).toBeDefined();
  if (ms !== null) now += active.waitMs + ms;
  return service.command(code, id, {
    action: 'reaction-submit',
    attempt: active.attempt,
    token: active.token,
    submissionId: randomUUID(),
    outcome,
    reactionMs: ms,
  });
}
const samples = (values: number[]): ReactionAttempt[] =>
  values.map((milliseconds, i) => ({ attempt: i + 1, milliseconds, outcome: 'reaction' }));

it('averages exactly five durations, uses valid fastest taps, and compares exact totals before tie-breaks', () => {
  expect(reactionStats(samples([235, 241, 218, 252, 229]))).toEqual({
    totalMs: 1175,
    averageMs: 235,
    fastestMs: 218,
  });
  const penalties: ReactionAttempt[] = samples([200, 300]);
  penalties.push({ attempt: 3, milliseconds: 1000, outcome: 'early' });
  expect(reactionStats(penalties)).toEqual({ totalMs: 1500, averageMs: 500, fastestMs: 200 });
  expect(
    compareReaction(samples([200, 300, 300, 300, 300]), samples([250, 250, 300, 300, 300])),
  ).toBeLessThan(0);
  expect(
    compareReaction(samples([201, 300, 300, 300, 300]), samples([200, 301, 300, 300, 300])),
  ).toBeGreaterThan(0);
});

it('ranks the reported early-tap example and preserves a one-millisecond difference across five attempts', async () => {
  const game = await start();
  for (const value of [200, 210, 190, 220, null]) await attempt(game.code, value, ids[0]);
  for (const value of [250, 240, 260, 250, 240]) await attempt(game.code, value, ids[1]);
  const final = await service.view(game.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(mine(final, ids[0])).toMatchObject({ averageMs: 364, fastestMs: 190 });
  expect(mine(final, ids[0]).attempts!.at(-1)).toMatchObject({ milliseconds: 1000, outcome: 'early' });
  expect(mine(final, ids[1])).toMatchObject({ averageMs: 248, fastestMs: 240 });
  expect(final.standings.map(row => [row.playerId, row.rank])).toEqual([[ids[0], 2], [ids[1], 1]]);
  expect((await service.reactionHistory(ids[0])).games.find(entry => entry.code === game.code))
    .toMatchObject({ averageMs: 364, rank: 2 });

  const faster = samples([250, 240, 260, 250, 240]);
  const slower = samples([250, 240, 260, 251, 240]);
  expect(reactionStats(slower).averageMs).toBe(248.2);
  expect(Math.round(reactionStats(slower).averageMs)).toBe(reactionStats(faster).averageMs);
  expect(compareReaction(faster, slower)).toBeLessThan(0);
  expect(compareReaction(faster, faster)).toBe(0);
  const penalties = samples([1000, 1000, 1000, 1000, 1000]).map((sample, i) => ({
    ...sample, outcome: (['early', 'timeout', 'interrupted', 'invalid', 'deadline'] as const)[i],
  }));
  expect(reactionStats(penalties)).toEqual({ averageMs: 1000, totalMs: 5000, fastestMs: null });
});

it('validates the contract and rejects forged scores, nonfinite durations, wrong counts and cross-field penalties', () => {
  expect(
    createLiveInput.parse({ format: 'reaction-time', mode: 'party', capacity: 8 }).format,
  ).toBe('reaction-time');
  for (const value of [-1, 5.1, 1001, Infinity, NaN])
    expect(
      liveCommand.safeParse({
        action: 'reaction-submit',
        attempt: 1,
        token: randomUUID(),
        submissionId: randomUUID(),
        outcome: 'reaction',
        reactionMs: value,
      }).success,
    ).toBe(false);
  expect(liveCommand.safeParse({ action: 'reaction-start', attempt: 6 }).success).toBe(false);
  expect(liveCommand.safeParse({ action: 'reaction-start', attempt: 1, score: 1 }).success).toBe(
    false,
  );
  expect(
    liveCommand.safeParse({
      action: 'reaction-submit',
      attempt: 1,
      token: randomUUID(),
      submissionId: randomUUID(),
      outcome: 'early',
      reactionMs: 100,
    }).success,
  ).toBe(false);
});

it('generates fresh cryptographic waits within 2–6 seconds and never replaces an active authorization', () => {
  const waits = new Set<number>();
  for (let i = 0; i < 100; i++) {
    const state = startReaction(['a'], 0, false);
    beginReaction(state, 'a', 1, 0);
    const active = { ...state.players[0].active! };
    expect(active.waitMs).toBeGreaterThanOrEqual(2000);
    expect(active.waitMs).toBeLessThanOrEqual(6000);
    waits.add(active.waitMs);
    beginReaction(state, 'a', 1, 9000);
    expect(state.players[0].active).toEqual(active);
  }
  expect(waits.size).toBeGreaterThan(50);
});

it('treats early taps, subhuman timings and impossible server elapsed times as scored penalties', () => {
  for (const [outcome, ms, elapsed] of [
    ['early', null, 0],
    ['reaction', 79, 7000],
    ['reaction', 250, 100],
    ['reaction', 1000, 7000],
  ] as const) {
    const state = startReaction(['a'], 0, false);
    beginReaction(state, 'a', 1, 0);
    submitReaction(
      state,
      'a',
      {
        action: 'reaction-submit',
        attempt: 1,
        token: state.players[0].active!.token,
        submissionId: randomUUID(),
        outcome,
        reactionMs: ms,
      },
      elapsed,
    );
    expect(state.players[0].attempts[0].milliseconds).toBe(1000);
    expect(state.players[0].attempts[0].outcome).toBe(outcome === 'early' ? 'early' : 'invalid');
  }
});

it('finishes solo after exactly five attempts including false starts and persists averages, history and records', async () => {
  const s = await solo();
  expect(s.lineup).toEqual([]);
  for (const ms of [235, 241, 218, 252, 229]) await attempt(s.code, ms);
  const final = await service.view(s.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(mine(final)).toMatchObject({
    completedAttempts: 5,
    averageMs: 235,
    fastestMs: 218,
    finishReason: 'complete',
  });
  const before = mine(final).attempts;
  await service.command(s.code, ids[0], { action: 'reaction-start', attempt: 5 });
  expect(mine(await service.view(s.code, ids[0])).attempts).toEqual(before);
  const history = await service.reactionHistory(ids[0]);
  expect(history.bestAverageMs).toBe(235);
  expect(history.games.find((g) => g.code === s.code)).toMatchObject({
    averageMs: 235,
    attempts: 5,
    completed: true,
  });
  const withFalse = await solo();
  for (const ms of [200, null, 300, null, 250]) await attempt(withFalse.code, ms);
  expect(mine(await service.view(withFalse.code, ids[0]))).toMatchObject({
    averageMs: 550,
    fastestMs: 200,
    completedAttempts: 5,
  });
  expect((await service.reactionHistory(ids[0])).bestAverageMs).toBe(235);
});

it('does not consume duplicates, skipped attempts, stale tokens or double taps and enforces a feedback interval', async () => {
  const s = await solo();
  await service.command(s.code, ids[0], { action: 'reaction-start', attempt: 2 });
  expect(mine(await service.view(s.code, ids[0])).active).toBeUndefined();
  const active = mine(await begin(s.code)).active!;
  const command: ReactionSubmit = {
    action: 'reaction-submit',
    attempt: 1,
    token: active.token,
    submissionId: randomUUID(),
    outcome: 'early',
    reactionMs: null,
  };
  await service.command(s.code, ids[0], { ...command, token: randomUUID() });
  expect(mine(await service.view(s.code, ids[0])).completedAttempts).toBe(0);
  await Promise.all([
    service.command(s.code, ids[0], command),
    service.command(s.code, ids[0], { ...command, submissionId: randomUUID() }),
  ]);
  await service.command(s.code, ids[0], { action: 'reaction-start', attempt: 2 });
  expect(mine(await service.view(s.code, ids[0]))).toMatchObject({
    completedAttempts: 1,
    phase: 'result',
  });
  const next = mine(await begin(s.code)).active!;
  expect(next.token).not.toBe(active.token);
  await service.command(s.code, ids[0], command);
  expect(mine(await service.view(s.code, ids[0])).completedAttempts).toBe(1);
});

it('ranks an independent duel by average and breaks equal averages by fastest valid reaction', async () => {
  const s = await start();
  for (const ms of [200, 300, 300, 300, 300]) await attempt(s.code, ms);
  expect((await service.view(s.code, ids[0])).status).toBe('running');
  const progress = mine(await service.view(s.code, ids[1]), ids[0]);
  expect(progress).toEqual({ playerId: ids[0], completedAttempts: 5, phase: 'finished' });
  for (const ms of [250, 250, 300, 300, 300]) await attempt(s.code, ms, ids[1]);
  const final = await service.view(s.code, ids[1]);
  expect(final.status).toBe('completed');
  expect(final.standings.map((s) => s.rank)).toEqual([1, 2]);
  expect(final.reaction!.players.map((p) => p.averageMs)).toEqual([280, 280]);
});

it('ranks eight-player parties with shared ties, penalties and forfeits, then creates one fresh rematch', async () => {
  const s = await start(8);
  // Start each player concurrently, then score early taps (no network-sensitive result ordering).
  for (const id of ids.slice(0, 8)) await begin(s.code, id);
  for (const id of ids.slice(0, 7))
    for (let i = 0; i < 5; i++) {
      let p = mine(await service.view(s.code, id), id);
      if (!p.active) p = mine(await begin(s.code, id), id);
      await service.command(s.code, id, {
        action: 'reaction-submit',
        attempt: i + 1,
        token: p.active!.token,
        submissionId: randomUUID(),
        outcome: 'early',
        reactionMs: null,
      });
    }
  await service.command(s.code, ids[7], { action: 'leave' });
  const final = await service.view(s.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(final.standings.map((s) => s.rank)).toEqual([1, 1, 1, 1, 1, 1, 1, 8]);
  expect(
    final.reaction!.players.every(
      (p) => p.averageMs === 1000 && p.fastestMs === null && p.completedAttempts === 5,
    ),
  ).toBe(true);
  const [a, b] = await Promise.all(
    ids.slice(0, 2).map((id) => service.command(s.code, id, { action: 'rematch' })),
  );
  expect(a.rematchCode).toBe(b.rematchCode);
  const rematch = await service.join(a.rematchCode!, ids[1]);
  expect(rematch).toMatchObject({
    format: 'reaction-time',
    mode: 'party',
    capacity: 8,
    status: 'lobby',
    rulesVersion: 1,
  });
  expect(rematch.reaction).toBeUndefined();
  expect(rematch.players.every((p) => !p.ready)).toBe(true);
});

it('applies active-attempt timeouts once, preserves clocks through restart, and fills all missing attempts at the deadline', async () => {
  const s = await start();
  const active = mine(await begin(s.code)).active!;
  now = active.expiresAt!;
  let room = await service.view(s.code, ids[0]);
  expect(mine(room)).toMatchObject({
    completedAttempts: 1,
    attempts: [{ outcome: 'timeout', milliseconds: 1000 }],
  });
  service = new LiveService(database.db, () => now);
  room = await service.view(s.code, ids[0]);
  expect(mine(room).completedAttempts).toBe(1);
  expect(room.reaction!.endsAt).toBe(s.reaction!.endsAt);
  now = s.reaction!.endsAt;
  await service.tick();
  room = await service.view(s.code, ids[0]);
  expect(room.status).toBe('completed');
  expect(
    room.reaction!.players.every(
      (p) => p.completedAttempts === 5 && p.averageMs === 1000 && p.finishReason === 'deadline',
    ),
  ).toBe(true);
});

it('keeps disconnects on their original deadline, records interruptions and never grants a free restart', async () => {
  const s = await start();
  const active = mine(await begin(s.code)).active!;
  await service.disconnect(ids[0]);
  const recovered = mine(await service.watch(s.code, ids[0], 'reconnected'));
  expect(recovered.active).toEqual(active);
  await service.command(s.code, ids[0], {
    action: 'reaction-submit',
    attempt: 1,
    token: active.token,
    submissionId: randomUUID(),
    outcome: 'interrupted',
    reactionMs: null,
  });
  expect(mine(await service.view(s.code, ids[0])).attempts![0]).toMatchObject({
    outcome: 'interrupted',
    milliseconds: 1000,
  });
  now = s.reaction!.endsAt;
  expect((await service.view(s.code, ids[0])).status).toBe('completed');
});

it('does not award a personal best for a partial or abandoned run', async () => {
  const s = await solo(ids[8]);
  await attempt(s.code, 200, ids[8]);
  expect((await service.reactionHistory(ids[8])).bestAverageMs).toBeNull();
  await service.command(s.code, ids[8], { action: 'leave' });
  expect((await service.reactionHistory(ids[8])).bestAverageMs).toBeNull();
  expect(mine(await service.view(s.code, ids[8]), ids[8]).completedAttempts).toBe(5);
});

it('authenticates native solo/history and room commands, isolates guests, rejects cross-game submissions and resets solo rematches', async () => {
  const { app } = await createApp({
    db: database.db,
    origin: 'http://localhost:3000',
    secret: 'reaction-test-secret-at-least-32-characters',
    now: () => now,
  });
  try {
    for (const path of ['/api/reaction-time/solo', '/api/reaction-time/history'])
      expect(
        (
          await app.inject({
            method: path.endsWith('solo') ? 'POST' : 'GET',
            url: path,
            ...(path.endsWith('solo') ? { payload: {} } : {}),
          })
        ).statusCode,
      ).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/native/session' });
    const headers = { authorization: `Bearer ${login.headers['x-brain-session']}` };
    const s = (
      await app.inject({ method: 'POST', url: '/api/reaction-time/solo', headers, payload: {} })
    ).json<LiveSnapshot>();
    const outsider = await app.inject({ method: 'POST', url: '/api/native/session' });
    const outsiderHeaders = { authorization: `Bearer ${outsider.headers['x-brain-session']}` };
    const url = `/api/live/rooms/${s.code}/command`;
    for (const path of [`/api/live/rooms/${s.code}`, `/api/live/rooms/${s.code}/join`, url]) {
      const result = await app.inject({
        method: path.endsWith('join') || path === url ? 'POST' : 'GET',
        url: path,
        headers: outsiderHeaders,
        ...(path === url ? { payload: { action: 'reaction-start', attempt: 1 } } : {}),
      });
      expect(result.statusCode).toBe(403);
    }
    for (const command of [
      { action: 'submit', round: 1, answer: 1, submissionId: randomUUID() },
      { action: 'number-submit', level: 1, answer: '1', submissionId: randomUUID() },
      { action: 'memory-retry', level: 1, attempt: 1 },
    ]) {
      expect(
        (await app.inject({ method: 'POST', url, headers, payload: command })).statusCode,
      ).toBe(409);
    }
    await app.inject({ method: 'POST', url, headers, payload: { action: 'leave' } });
    const rematch = (
      await app.inject({ method: 'POST', url, headers, payload: { action: 'rematch' } })
    ).json<LiveSnapshot>();
    const fresh = (
      await app.inject({ url: `/api/live/rooms/${rematch.rematchCode}`, headers })
    ).json<LiveSnapshot>();
    expect(fresh).toMatchObject({
      mode: 'solo',
      status: 'running',
      format: 'reaction-time',
      capacity: 1,
      reaction: { players: [{ completedAttempts: 0, phase: 'ready', attempts: [] }] },
    });
    expect(
      (await app.inject({ url: '/api/reaction-time/history', headers })).json().games,
    ).toHaveLength(2);
    expect(
      (await app.inject({ url: '/api/reaction-time/history', headers: outsiderHeaders })).json()
        .games,
    ).toEqual([]);
  } finally {
    await app.close();
  }
});

it('keeps authenticated socket broadcasts private through independent attempts and final rankings', async () => {
  const { io } = await import('socket.io-client');
  const server = await createApp({
    db: database.db,
    origin: 'http://localhost:3000',
    secret: 'reaction-socket-secret-at-least-32-characters',
    now: () => now,
  });
  const sockets: ReturnType<typeof io>[] = [];
  try {
    await server.app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(server.app.server.address() as { port: number }).port}`;
    const guests: { id: string; token: string }[] = [];
    for (let i = 0; i < 3; i++) {
      const login = await server.app.inject({ method: 'POST', url: '/api/native/session' });
      guests.push({ id: login.json().id, token: login.headers['x-brain-session'] as string });
    }
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/live/rooms',
      headers: { authorization: `Bearer ${guests[0].token}` },
      payload: { format: 'reaction-time', mode: 'party', capacity: 3 },
    });
    const code = created.json().code;
    const leaks: string[] = [];
    for (const [i, g] of guests.entries()) {
      if (i)
        await server.app.inject({
          method: 'POST',
          url: `/api/live/rooms/${code}/join`,
          headers: { authorization: `Bearer ${g.token}` },
          payload: {},
        });
      const socket = io(base, {
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { Authorization: `Bearer ${g.token}` },
      });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      socket.on('room:state', (s: LiveSnapshot) => {
        for (const p of s.reaction?.players ?? []) {
          if (
            p.playerId !== g.id &&
            (p.active ||
              (s.status !== 'completed' &&
                (p.attempts || p.averageMs !== undefined || p.fastestMs !== undefined)))
          )
            leaks.push(g.id);
        }
      });
      await socket.emitWithAck('room:watch', { code });
      await socket.emitWithAck('room:command', { code, command: { action: 'ready', ready: true } });
    }
    const ask = (i: number, command: unknown) =>
      sockets[i].emitWithAck('room:command', { code, command });
    expect((await ask(0, { action: 'start' })).ok).toBe(true);
    for (let i = 0; i < 3; i++)
      for (let a = 1; a <= 5; a++) {
        now += 600;
        const active = mine(
          (await ask(i, { action: 'reaction-start', attempt: a })).state,
          guests[i].id,
        ).active!;
        now += active.waitMs + 200 + i * 100;
        expect(
          (
            await ask(i, {
              action: 'reaction-submit',
              attempt: a,
              token: active.token,
              submissionId: randomUUID(),
              outcome: 'reaction',
              reactionMs: 200 + i * 100,
            })
          ).ok,
        ).toBe(true);
      }
    const final = (await sockets[0].emitWithAck('room:watch', { code })).state as LiveSnapshot;
    expect(final.status).toBe('completed');
    expect(final.standings.map((s) => s.rank)).toEqual([1, 2, 3]);
    expect(leaks).toEqual([]);
    const a = await ask(0, { action: 'rematch' }),
      b = await ask(1, { action: 'rematch' });
    expect(a.state.rematchCode).toBe(b.state.rematchCode);
  } finally {
    sockets.forEach((s) => s.disconnect());
    await server.app.close();
  }
});

it('never awards a sixth attempt during deadline recovery', () => {
  const state = startReaction(['a'], 0, false);
  beginReaction(state, 'a', 1, 0);
  advanceReaction(state, 120000);
  advanceReaction(state, 999999);
  expect(state.players[0].attempts).toHaveLength(5);
  expect(reactionStats(state.players[0].attempts).averageMs).toBe(1000);
});

const lateSubmit = (state: ReturnType<typeof startReaction>, id: string, reactionMs: number, at: number) => {
  const active = state.players.find((p) => p.playerId === id)!.active!;
  submitReaction(state, id, {
    action: 'reaction-submit', attempt: active.attempt, token: active.token,
    submissionId: randomUUID(), outcome: 'reaction', reactionMs,
  }, at);
  return state.players.find((p) => p.playerId === id)!.attempts.at(-1)!;
};

it('invalidates a new shared attempt whose server receipt trails green by more than the latency allowance', () => {
  const state = startReaction(['a', 'b'], 0, false, true, true, REACTION_RULES_VERSION);
  const green = state.players[0].active!.greenAt!;
  // A forged 80 ms claim submitted just before the 2 s expiry.
  expect(lateSubmit(state, 'a', 80, green + 1900)).toMatchObject({ outcome: 'invalid', milliseconds: 1000 });
  // Boundary: one millisecond beyond the allowance is rejected.
  expect(lateSubmit(state, 'b', 250, green + 250 + REACTION_LATENCY_ALLOWANCE_MS + 1).outcome).toBe('invalid');
});

it('accepts an honest shared tap delayed by a slow mobile network up to the allowance', () => {
  const state = startReaction(['a', 'b'], 0, false, true, true, REACTION_RULES_VERSION);
  const green = state.players[0].active!.greenAt!;
  expect(lateSubmit(state, 'a', 250, green + 250 + REACTION_LATENCY_ALLOWANCE_MS))
    .toEqual({ attempt: 1, milliseconds: 250, outcome: 'reaction' });
  expect(lateSubmit(state, 'b', 320, green + 320 + REACTION_LATENCY_ALLOWANCE_MS - 1).outcome).toBe('reaction');
});

it('keeps the saved validation for shared states created under the previous reaction rules', () => {
  for (const rulesVersion of [undefined, 1]) {
    const state = startReaction(['a', 'b'], 0, false, true, true, rulesVersion);
    expect(state).not.toHaveProperty('rulesVersion');
    const green = state.players[0].active!.greenAt!;
    expect(lateSubmit(state, 'a', 80, green + 1900)).toMatchObject({ outcome: 'reaction', milliseconds: 80 });
  }
});

it('leaves solo and independent attempts without a server green time unchanged', () => {
  const state = startReaction(['a'], 0, true, false, false, REACTION_RULES_VERSION);
  beginReaction(state, 'a', 1, 0);
  const wait = state.players[0].active!.waitMs;
  expect(lateSubmit(state, 'a', 80, wait + 15_000)).toMatchObject({ outcome: 'reaction', milliseconds: 80 });
});

async function sharedRoom(stripRules = false) {
  const created = await service.create(ids[0], { format: 'reaction-time', experienceVersion: 4 });
  await service.join(created.code, ids[1]);
  if (stripRules) {
    // Simulate a room persisted before reaction rules v2 existed.
    const [row] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, created.code));
    const { reactionRulesVersion: _removed, ...legacy } = row.state as Record<string, unknown>;
    expect(_removed).toBe(REACTION_RULES_VERSION);
    await database.db.update(liveRooms).set({ state: legacy }).where(eq(liveRooms.code, created.code));
  }
  for (const id of ids.slice(0, 2)) {
    await service.watch(created.code, id, id);
    await service.command(created.code, id, { action: 'ready', ready: true, matchNumber: 1 });
  }
  const started = await service.command(created.code, ids[0], { action: 'start', matchNumber: 1 });
  const active = mine(started).active!;
  expect(active.greenAt).toBeDefined();
  now = active.greenAt! + 1900;
  const after = await service.command(created.code, ids[0], {
    action: 'reaction-submit', matchNumber: 1, attempt: 1, token: active.token,
    submissionId: randomUUID(), outcome: 'reaction', reactionMs: 80,
  });
  return mine(after).attempts![0];
}

it('applies the latency rule to newly created Friends rooms and not to rooms saved before it', async () => {
  expect(await sharedRoom()).toMatchObject({ outcome: 'invalid', milliseconds: 1000 });
  expect(await sharedRoom(true)).toMatchObject({ outcome: 'reaction', milliseconds: 80 });
});
