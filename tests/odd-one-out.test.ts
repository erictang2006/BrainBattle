import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { oddPuzzle, oddRules, oddScore } from '@brain/games';
import { type LiveSnapshot } from '@brain/shared';
import { createLiveInput, liveCommand } from '@brain/shared/live';
import { startOdd, advanceOdd, submitOdd } from '../apps/api/src/odd-one-out.js';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';
import { createApp } from '../apps/api/src/app.js';
let database: Awaited<ReturnType<typeof openDatabase>>;
let service: LiveService, ids: string[], now: number;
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
const solo = (id = ids[0]) =>
  service.create(id, { format: 'odd-one-out', solo: true, capacity: 1 });
function answer(s: LiveSnapshot) {
  const tiles = s.odd!.puzzle!.tiles;
  const counts = new Map<string, number>();
  for (const t of tiles) {
    const key = JSON.stringify(t);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return tiles.findIndex((t) => counts.get(JSON.stringify(t)) === 1);
}
const tap = (s: LiveSnapshot, tile: number, id = ids[0]) =>
  service.command(s.code, id, {
    action: 'odd-submit',
    round: s.odd!.round,
    tile,
    submissionId: randomUUID(),
  });
async function visible(s: LiveSnapshot) {
  now = Math.max(now, s.odd!.startsAt);
  return service.view(s.code, ids[0]);
}
async function next(s: LiveSnapshot) {
  now = s.odd!.nextAt!;
  return visible(await service.view(s.code, ids[0]));
}
async function start(count = 2) {
  const room = await service.create(ids[0], {
    format: 'odd-one-out',
    mode: count === 2 ? 'duel' : 'party',
    capacity: count,
    roundCount: 10,
  });
  for (const id of ids.slice(0, count)) {
    if (id !== ids[0]) await service.join(room.code, id);
    await service.watch(room.code, id, id);
    await service.command(room.code, id, { action: 'ready', ready: true });
  }
  return visible(await service.command(room.code, ids[0], { action: 'start' }));
}
it('generates exactly one structurally different tile at every difficulty with deterministic reproducibility', () => {
  const families = new Set<string>();
  for (let level = 1; level <= 30; level++)
    for (let seed = 0; seed < 100; seed++) {
      const a = oddPuzzle(`seed-${seed}`, level, level);
      expect(a).toEqual(oddPuzzle(`seed-${seed}`, level, level));
      const { tiles, columns } = a.puzzle;
      expect(tiles).toHaveLength(columns ** 2);
      if (level <= 2)
        expect(
          tiles.every((t) =>
            ['circle', 'square', 'triangle', 'diamond', 'plus', 'cross'].includes(t.glyph),
          ),
        ).toBe(true);
      const odd = JSON.stringify(tiles[a.answer]);
      expect(tiles.filter((t) => JSON.stringify(t) === odd)).toHaveLength(1);
      expect(
        new Set(tiles.filter((_, i) => i !== a.answer).map((t) => JSON.stringify(t))).size,
      ).toBe(1);
      families.add(
        tiles
          .map((t) => t.glyph)
          .sort()
          .join(','),
      );
    }
  expect(families.size).toBeGreaterThan(15);
  expect([1, 3, 6, 11].map((l) => oddRules(l).columns)).toEqual([3, 4, 5, 6]);
  expect(oddRules(30).timeMs).toBe(4000);
  expect(() => oddRules(0)).toThrow();
});
it('rewards correctness before speed across five rounds and gives zero for misses', () => {
  expect(oddScore(false, 0, 10000)).toBe(0);
  expect(oddScore(true, 0, 10000)).toBe(1199);
  expect(oddScore(true, 9999, 10000)).toBe(1000);
  expect(oddScore(true, 1000, 10000)).toBeGreaterThan(oddScore(true, 2000, 10000));
  expect(5 * 1000).toBeGreaterThan(4 * 1199);
});
it('validates strict tile commands and never accepts a client score or elapsed time', () => {
  expect(createLiveInput.parse({ format: 'odd-one-out' }).format).toBe('odd-one-out');
  const command = { action: 'odd-submit', round: 1, tile: 0, submissionId: randomUUID() };
  expect(liveCommand.safeParse(command).success).toBe(true);
  for (const extra of [
    { tile: -1 },
    { tile: 36 },
    { round: 0 },
    { score: 99999 },
    { elapsedMs: 1 },
    { tile: 1.5 },
  ])
    expect(liveCommand.safeParse({ ...command, ...extra }).success).toBe(false);
});
it('broadcasts a revision at puzzle start without sending future puzzles or private generation material', async () => {
  const room = await solo();
  expect(room.odd!.puzzle).toBeUndefined();
  const seen: LiveSnapshot[] = [];
  service.onChanged = (s) => {
    seen.push(s);
  };
  now = room.odd!.startsAt;
  await service.tickRoom(room.code);
  expect(seen).toHaveLength(1);
  expect(seen[0].odd!.puzzle).toBeDefined();
  expect(seen[0].revision).toBeGreaterThan(room.revision);
  expect(JSON.stringify(seen[0])).not.toMatch(/seed|"answer"|submissionId/);
});
it('supports solo progression, incorrect reveals, three hearts, personal records, history and fresh replay', async () => {
  let s = await visible(await solo());
  expect(s.lineup).toEqual([]);
  now += 500;
  s = await tap(s, answer(s));
  expect(s.odd!.players[0]).toMatchObject({ correct: 1, score: 1189, lives: 3 });
  s = await next(s);
  expect(s.odd!.level).toBe(2);
  for (let i = 0; i < 3; i++) {
    const actual = answer(s);
    s = await tap(s, (actual + 1) % s.odd!.puzzle!.tiles.length);
    expect(s.odd!.reveal!.answer).toBe(actual);
    expect(s.odd!.reveal!.results[0]).toMatchObject({ correct: false, score: 0 });
    if (i < 2) {
      s = await next(s);
      expect(s.odd!.level).toBe(2);
    }
  }
  expect(s.status).toBe('completed');
  expect(s.odd!.players[0]).toMatchObject({ level: 2, lives: 0, correct: 1 });
  const h = await service.oddHistory(ids[0]);
  expect(h.bestScore).toBeGreaterThanOrEqual(1189);
  expect(h.games.find((g) => g.code === s.code)).toMatchObject({
    completed: true,
    level: 2,
    correct: 1,
  });
  const replay = await service.command(s.code, ids[0], { action: 'rematch' });
  const fresh = await service.view(replay.rematchCode!, ids[0]);
  expect(fresh).toMatchObject({
    format: 'odd-one-out',
    status: 'running',
    mode: 'solo',
    rulesVersion: 1,
  });
  expect(fresh.odd!.players[0]).toMatchObject({ score: 0, correct: 0, lives: 3, level: 1 });
  expect(fresh.odd!.startsAt).toBeGreaterThan(s.odd!.startsAt);
});
it('rejects early, out-of-grid and stale answers and serializes simultaneous duplicate taps', async () => {
  let s = await solo();
  await tap(s, 0);
  expect((await service.view(s.code, ids[0])).odd!.submitted).toEqual([]);
  s = await visible(s);
  await tap(s, 35);
  expect((await service.view(s.code, ids[0])).odd!.submitted).toEqual([]);
  const command = {
    action: 'odd-submit' as const,
    round: s.odd!.round,
    tile: answer(s),
    submissionId: randomUUID(),
  };
  await Promise.all([
    service.command(s.code, ids[0], command),
    service.command(s.code, ids[0], {
      ...command,
      tile: (answer(s) + 1) % 9,
      submissionId: randomUUID(),
    }),
  ]);
  s = await service.view(s.code, ids[0]);
  expect(s.odd!.reveal!.results).toHaveLength(1);
  expect(s.odd!.players[0].correct).toBe(1);
  s = await next(s);
  await service.command(s.code, ids[0], command);
  expect((await service.view(s.code, ids[0])).odd!.submitted).toEqual([]);
});
it('gives both duel players the identical puzzle and deadline, hides early outcomes, and ranks five rounds by total', async () => {
  let s = await start();
  expect(s.roundCount).toBe(5);
  expect(s.rulesVersion).toBe(1);
  for (let round = 1; round <= 5; round++) {
    const other = await service.view(s.code, ids[1]);
    expect(other.odd!.puzzle).toEqual(s.odd!.puzzle);
    expect(other.odd!.deadline).toBe(s.odd!.deadline);
    const actual = answer(s);
    now = s.odd!.startsAt + 400;
    await tap(s, actual);
    const pending = await service.view(s.code, ids[1]);
    expect(pending.odd!.reveal).toBeUndefined();
    expect(pending.odd!.players[0].correct).toBe(round - 1);
    expect(pending.standings[0].totalScore).toBe(s.standings[0].totalScore);
    now += 1200;
    s = await tap(s, actual, ids[1]);
    expect(s.odd!.reveal!.results[0].score).toBeGreaterThan(s.odd!.reveal!.results[1].score);
    if (round < 5) s = await next(s);
  }
  expect(s.status).toBe('completed');
  expect(s.standings.map((p) => p.rank)).toEqual([1, 2]);
});
it('runs eight-player Party rounds with correct, wrong, missed and forfeited answers, ties and shared rematches', async () => {
  let s = await start(8);
  await service.command(s.code, ids[7], { action: 'leave' });
  for (let round = 1; round <= 5; round++) {
    const actual = answer(s);
    now = s.odd!.startsAt + 1000;
    for (const id of ids.slice(0, 3)) await tap(s, actual, id);
    for (const id of ids.slice(3, 6)) await tap(s, (actual + 1) % s.odd!.puzzle!.tiles.length, id);
    expect((await service.view(s.code, ids[0])).odd!.reveal).toBeUndefined();
    now = s.odd!.deadline;
    s = await service.view(s.code, ids[0]);
    expect(s.odd!.reveal!.results.find((r) => r.playerId === ids[6])).toMatchObject({
      timedOut: true,
      score: 0,
    });
    if (round < 5) s = await next(s);
  }
  expect(s.status).toBe('completed');
  expect(s.standings.map((p) => p.rank)).toEqual([1, 1, 1, 4, 4, 4, 4, 8]);
  const [a, b] = await Promise.all(
    ids.slice(0, 2).map((id) => service.command(s.code, id, { action: 'rematch' })),
  );
  expect(a.rematchCode).toBe(b.rematchCode);
  const fresh = await service.join(a.rematchCode!, ids[1]);
  expect(fresh).toMatchObject({
    status: 'lobby',
    mode: 'party',
    capacity: 8,
    format: 'odd-one-out',
    rulesVersion: 1,
    roundCount: 5,
  });
  expect(fresh.odd).toBeUndefined();
});
it('keeps deadlines through disconnect/restart, rejects exact-deadline taps, and catches up unattended matches', async () => {
  let s = await start();
  const deadline = s.odd!.deadline;
  await service.disconnect(ids[1]);
  now += 1000;
  service = new LiveService(database.db, () => now);
  s = await service.watch(s.code, ids[1], 'reconnected');
  expect(s.odd!.deadline).toBe(deadline);
  now = deadline;
  s = await tap(s, answer(s));
  expect(s.odd!.reveal!.results.every((r) => r.timedOut && r.score === 0)).toBe(true);
  now += 1_000_000;
  s = await service.view(s.code, ids[0]);
  expect(s.status).toBe('completed');
  expect(s.odd!.round).toBe(5);
  expect(s.odd!.players.every((p) => p.score === 0)).toBe(true);
  const t = await solo(ids[8]);
  now += 1_000_000;
  const final = await service.view(t.code, ids[8]);
  expect(final.status).toBe('completed');
  expect(final.odd!.round).toBe(3);
  expect(final.odd!.players[0].lives).toBe(0);
});
it('caps a perfect solo run at level 30 and never scores or progresses twice', () => {
  const s = startOdd(['a'], 0, true);
  for (let i = 0; i < 30; i++) {
    const time = s.startsAt + 100;
    const a = oddPuzzle(s.seed, s.round, s.level).answer;
    submitOdd(
      s,
      'a',
      { action: 'odd-submit', round: s.round, tile: a, submissionId: randomUUID() },
      time,
    );
    advanceOdd(s, time);
    if (!s.finished) advanceOdd(s, s.nextAt!);
  }
  expect(s.finished).toBe(true);
  expect(s.players[0]).toMatchObject({ correct: 30, lives: 3, level: 30 });
  const copy = JSON.stringify(s);
  advanceOdd(s, 99999999);
  expect(JSON.stringify(s)).toBe(copy);
});
it('authenticates endpoints, isolates solo guests, rejects cross-game and forged commands, and records abandoned runs', async () => {
  const { app } = await createApp({
    db: database.db,
    origin: 'http://localhost:3000',
    secret: 'odd-one-out-isolated-api-secret-32-characters',
    now: () => now,
  });
  try {
    for (const path of ['solo', 'history'])
      expect(
        (
          await app.inject({
            method: path === 'solo' ? 'POST' : 'GET',
            url: `/api/odd-one-out/${path}`,
          })
        ).statusCode,
      ).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/native/session' });
    const headers = { authorization: `Bearer ${login.headers['x-brain-session']}` };
    const s = (
      await app.inject({ method: 'POST', url: '/api/odd-one-out/solo', headers, payload: {} })
    ).json<LiveSnapshot>();
    const outsider = await app.inject({ method: 'POST', url: '/api/native/session' });
    const outsiderHeaders = { authorization: `Bearer ${outsider.headers['x-brain-session']}` };
    expect(
      (await app.inject({ url: `/api/live/rooms/${s.code}`, headers: outsiderHeaders })).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/live/rooms/${s.code}/join`,
          headers: outsiderHeaders,
        })
      ).statusCode,
    ).toBe(403);
    const url = `/api/live/rooms/${s.code}/command`;
    for (const command of [
      { action: 'submit', round: 1, answer: 0, submissionId: randomUUID() },
      { action: 'number-submit', level: 1, answer: '0', submissionId: randomUUID() },
    ])
      expect(
        (await app.inject({ method: 'POST', url, headers, payload: command })).statusCode,
      ).toBe(409);
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers,
          payload: {
            action: 'odd-submit',
            round: 1,
            tile: 0,
            submissionId: randomUUID(),
            score: 5000,
          },
        })
      ).statusCode,
    ).toBe(400);
    await app.inject({ method: 'POST', url, headers, payload: { action: 'leave' } });
    const h = (await app.inject({ url: '/api/odd-one-out/history', headers })).json();
    expect(h).toMatchObject({ bestScore: 0, bestLevel: 0, games: [{ completed: true, score: 0 }] });
    expect(
      (await app.inject({ url: '/api/odd-one-out/history', headers: outsiderHeaders })).json()
        .games,
    ).toEqual([]);
  } finally {
    await app.close();
  }
});

it('lets a level-30 mistake consume one heart before the final correct puzzle and excludes abandoned bests', async () => {
  const state = startOdd(['a'], 0, true);
  state.level = 30;
  state.deadline = state.startsAt + oddRules(30).timeMs;
  let actual = oddPuzzle(state.seed, state.round, state.level).answer;
  submitOdd(
    state,
    'a',
    { action: 'odd-submit', round: 1, tile: (actual + 1) % 36, submissionId: randomUUID() },
    state.startsAt + 100,
  );
  advanceOdd(state, state.startsAt + 100);
  expect(state.finished).toBe(false);
  expect(state.players[0].lives).toBe(2);
  advanceOdd(state, state.nextAt!);
  actual = oddPuzzle(state.seed, state.round, state.level).answer;
  submitOdd(
    state,
    'a',
    { action: 'odd-submit', round: 2, tile: actual, submissionId: randomUUID() },
    state.startsAt + 100,
  );
  expect(advanceOdd(state, state.startsAt + 100)).toBe(true);
  const id = randomUUID();
  await new GameService(database.db, 'http://localhost:3000').profile(id);
  let room = await service.create(id, { format: 'odd-one-out', solo: true, capacity: 1 });
  now = room.odd!.startsAt + 100;
  room = await service.view(room.code, id);
  await tap(room, answer(room), id);
  await service.command(room.code, id, { action: 'leave' });
  const history = await service.oddHistory(id);
  expect(history.bestScore).toBe(0);
  expect(history.bestLevel).toBe(0);
  expect(history.games[0].score).toBeGreaterThan(1000);
});

it('validates v10 round selection and gives only the host authority to update an open Odd One Out lobby', async () => {
  const version = 10;
  const [host, guest, outsider] = ids;
  expect([5, 10, 15, 20].every(roundCount => liveCommand.safeParse({ action: 'odd-round-count', roundCount }).success)).toBe(true);
  for (const roundCount of [1, 6, 21, 10.5, '10']) {
    expect(liveCommand.safeParse({ action: 'odd-round-count', roundCount }).success).toBe(false);
    expect(createLiveInput.safeParse({ format: 'odd-one-out', experienceVersion: version, oddRoundCount: roundCount }).success).toBe(false);
  }
  expect(createLiveInput.safeParse({ format: 'odd-one-out', experienceVersion: 9, oddRoundCount: 20 }).success).toBe(false);
  const lobby = await service.create(host, { format: 'odd-one-out', experienceVersion: version });
  expect(lobby.roundCount).toBe(10);
  expect((await service.create(host, { format: 'odd-one-out', experienceVersion: 9 })).roundCount).toBe(5);
  await expect(service.join(lobby.code, guest, 9)).rejects.toMatchObject({ publicCode: 'client_update_required' });
  await service.join(lobby.code, guest, version);
  const change = { action: 'odd-round-count', roundCount: 20, matchNumber: 1 } as const;
  const command = (id: string, input: Parameters<LiveService['command']>[2]) => service.command(lobby.code, id, input, version);
  await expect(command(guest, change)).rejects.toMatchObject({ statusCode: 403 });
  await expect(command(outsider, change)).rejects.toMatchObject({ statusCode: 403 });
  for (const id of [host, guest]) {
    await service.watch(lobby.code, id, id, version);
    await command(id, { action: 'ready', ready: true, matchNumber: 1 });
  }
  const changed = await command(host, change);
  expect(changed.players.every(p => !p.ready)).toBe(true);
  expect((await service.view(lobby.code, guest, false, version)).roundCount).toBe(20);
  for (const id of [host, guest]) await command(id, { action: 'ready', ready: true, matchNumber: 1 });
  expect((await command(host, change)).players.every(p => p.ready)).toBe(true);
  let match = await command(host, { action: 'start', matchNumber: 1 });
  expect(match.odd?.roundCount).toBe(20);
  await expect(command(host, { ...change, roundCount: 15 })).rejects.toMatchObject({ statusCode: 409 });
  for (let round = 1; round <= 20; round++) {
    expect(match.odd?.round).toBe(round);
    now = match.odd!.deadline;
    match = await service.view(lobby.code, host);
    expect(match.status).toBe(round === 20 ? 'completed' : 'running');
    if (round < 20) {
      now = match.odd!.nextAt!;
      match = await service.view(lobby.code, host);
    }
  }
  const replay = await command(host, { action: 'rematch', matchNumber: 1 });
  expect(replay).toMatchObject({ code: lobby.code, status: 'lobby', roundCount: 20, matchNumber: 2 });
  await command(host, { action: 'select-game', format: 'mixed-battle', matchNumber: 2 });
  expect((await command(host, { action: 'select-game', format: 'odd-one-out', matchNumber: 2 })).roundCount).toBe(10);
});

it('finishes all four Solo formats at their selected limit and compares personal bests within each format', async () => {
  const id = ids[8];
  const version = 10;
  for (const rounds of [5, 10, 15, 20]) {
    let match = await service.create(id, { format: 'odd-one-out', solo: true, experienceVersion: version, oddRoundCount: rounds });
    for (let round = 1; round <= rounds; round++) {
      now = match.odd!.startsAt;
      match = await service.view(match.code, id);
      const tile = answer(match);
      // Four early errors keep the same Solo difficulty but cannot end a fixed format.
      match = await service.command(match.code, id, { action: 'odd-submit', matchNumber: 1,
        round, tile: round <= 4 ? (tile + 1) % match.odd!.puzzle!.tiles.length : tile, submissionId: randomUUID() }, version);
      expect(match.status).toBe(round === rounds ? 'completed' : 'running');
      if (round < rounds) {
        now = match.odd!.nextAt!;
        match = await service.view(match.code, id);
      }
    }
    expect(match.odd!.players[0].correct).toBe(rounds - 4);
    const replay = await service.command(match.code, id, { action: 'rematch', matchNumber: 1 }, version);
    expect((await service.view(replay.rematchCode!, id)).odd?.roundCount).toBe(rounds);
  }
  const history = await service.oddHistory(id);
  expect(history.bestScoresByRounds).toEqual({ 5: 1500, 10: 9000, 15: 16500, 20: 24000 });
  expect(history.games.filter(game => game.completed && game.roundCount !== undefined).map(game => game.roundCount).sort((a, b) => a! - b!)).toEqual([5, 10, 15, 20]);
});
