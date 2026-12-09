import { afterEach, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import type { LiveSnapshot } from '@brain/shared';
import { createLiveInput } from '@brain/shared/live';
import { GameService } from '../apps/api/src/service.js';
import { LiveService, mixedBattlePoints } from '../apps/api/src/live-service.js';
let database: Awaited<ReturnType<typeof openDatabase>>;
let service: LiveService, now: number, ids: string[];
beforeEach(async () => {
  database = await openDatabase();
  now = 1_800_000_000_000;
  service = new LiveService(database.db, () => now);
  ids = Array.from({ length: 8 }, () => randomUUID());
  const profiles = new GameService(database.db, 'http://localhost:3000', () => now);
  for (const id of ids) await profiles.profile(id);
});
afterEach(async () => {
  await database.close();
});
async function start(count: number) {
  ids = ids.slice(0, count);
  const room = await service.create(ids[0], {
    format: 'mixed-battle',
    mode: count === 2 ? 'duel' : 'party',
    capacity: count,
  });
  for (const id of ids) {
    if (id !== ids[0]) await service.join(room.code, id);
    await service.watch(room.code, id, id);
    await service.command(room.code, id, { action: 'ready', ready: true });
  }
  return service.command(room.code, ids[0], { action: 'start' });
}
async function enter(state: LiveSnapshot) {
  now = state.mixed!.nextAt!;
  return service.view(state.code, ids[0]);
}
for (const count of [2, 3, 8])
  it(`completes all five games with ${count} players, equal game weighting and shared rematch`, async () => {
    expect(createLiveInput.parse({ format: 'mixed-battle' }).format).toBe('mixed-battle');
    let state = await start(count);
    const code = state.code;
    const secondStart = await service.command(code, ids[0], { action: 'start' });
    expect(secondStart.mixed!.nextAt).toBe(state.mixed!.nextAt);
    state = await enter(state);
    // Counting: only A answers correctly; duplicates cannot replace the scored answer.
    const answer = state.round!.puzzle!.cubes.length;
    now = state.round!.displayUntil + 100;
    await service.command(code, ids[0], {
      action: 'submit',
      round: 1,
      answer,
      submissionId: randomUUID(),
    });
    const hidden = await service.view(code, ids[1]);
    expect(hidden.round!.results).toBeUndefined();
    expect(hidden.standings.every((s) => s.totalScore === 0)).toBe(true);
    await service.command(code, ids[0], {
      action: 'submit',
      round: 1,
      answer: 0,
      submissionId: randomUUID(),
    });
    for (const id of ids.slice(1))
      state = await service.command(code, id, {
        action: 'submit',
        round: 1,
        answer: 0,
        submissionId: randomUUID(),
      });
    expect(state.mixed!.phase).toBe('intermission');
    expect(state.standings.find((s) => s.playerId === ids[0])!.totalScore).toBe(
      1 * 100 * (count - 1),
    );
    const immutable = state.mixed!.games;
    // A server restart restores the barrier and cumulative scores.
    service = new LiveService(database.db, () => now);
    expect((await service.view(code, ids[1])).mixed!.games).toEqual(immutable);
    state = await enter(state); // fresh intro, rather than consuming an unseen game
    expect(state.mixed!.phase).toBe('prepare');
    state = await enter(state);
    expect(state.mixed!.game).toBe('visual-memory');
    now = state.memory!.startsAt;
    state = await service.view(code, ids[0]);
    const tiles = state.memory!.players[0].highlighted!;
    expect((await service.view(code, ids[1])).memory!.players[0].highlighted).toBeUndefined();
    now = state.memory!.players[0].displayUntil;
    for (const tile of tiles)
      state = await service.command(code, ids[0], {
        action: 'memory-tap',
        level: 1,
        attempt: 1,
        tile,
      });
    now = state.memory!.endsAt!;
    state = await service.view(code, ids[0]);
    expect(state.mixed!.games).toHaveLength(2);
    expect(state.standings.find((s) => s.playerId === ids[0])!.totalScore).toBe(
      2 * 100 * (count - 1),
    );
    state = await enter(await enter(state));
    expect(state.mixed!.game).toBe('number-memory');
    now = state.numberMemory!.startsAt;
    state = await service.view(code, ids[0]);
    const digits = state.numberMemory!.players[0].number!;
    now = state.numberMemory!.players[0].displayUntil;
    await service.command(code, ids[0], {
      action: 'number-submit',
      level: 1,
      answer: digits,
      submissionId: randomUUID(),
    });
    for (const id of ids.slice(1))
      state = await service.command(code, id, {
        action: 'number-submit',
        level: 1,
        answer: digits === '0' ? '1' : '0',
        submissionId: randomUUID(),
      });
    expect(state.mixed!.phase).toBe('playing'); // early finishers cannot end another player's game
    now = state.numberMemory!.endsAt!;
    state = await service.view(code, ids[0]);
    expect(state.mixed!.games).toHaveLength(3);
    expect(state.standings.find((s) => s.playerId === ids[0])!.totalScore).toBe(
      3 * 100 * (count - 1),
    );
    state = await enter(await enter(state));
    expect(state.mixed!.game).toBe('reaction-time');
    // Submit five real authorized attempts; lower milliseconds win this game.
    for (let attempt = 1; attempt <= 5; attempt++) {
      const activeAttempts = [];
      for (const [index, id] of ids.entries()) {
        state = await service.command(code, id, { action: 'reaction-start', attempt });
        activeAttempts.push({
          id,
          reactionMs: 150 + index * 30,
          active: state.reaction!.players.find((p) => p.playerId === id)!.active!,
        });
      }
      now += Math.max(...activeAttempts.map((p) => p.active.waitMs + p.reactionMs));
      for (const { id, active, reactionMs } of activeAttempts)
        state = await service.command(code, id, {
          action: 'reaction-submit',
          attempt,
          token: active.token,
          submissionId: randomUUID(),
          outcome: 'reaction',
          reactionMs,
        });
      now += 600;
    }
    expect(state.mixed!.games).toHaveLength(4);
    expect(state.standings.find((s) => s.playerId === ids[0])!.totalScore).toBe(
      4 * 100 * (count - 1),
    );
    state = await enter(await enter(state));
    expect(state.mixed!.game).toBe('odd-one-out');
    for (let round = 1; round <= 5; round++) {
      now = state.odd!.startsAt + 100;
      state = await service.view(code, ids[0]);
      const tiles = state.odd!.puzzle!.tiles.map((t) => JSON.stringify(t));
      const tile = tiles.findIndex((t) => tiles.filter((v) => v === t).length === 1);
      for (const [index, id] of ids.entries())
        state = await service.command(code, id, {
          action: 'odd-submit',
          round,
          tile: index === 0 ? tile : (tile + 1) % tiles.length,
          submissionId: randomUUID(),
        });
      if (round < 5) {
        now = state.odd!.nextAt!;
        state = await service.view(code, ids[0]);
      }
    }
    expect(state.status).toBe('completed');
    expect(state.mixed!.games).toHaveLength(5);
    expect(state.standings.find((s) => s.playerId === ids[0])).toMatchObject({
      rank: 1,
      totalScore: 5 * 100 * (count - 1),
    });
    for (const id of ids) expect((await service.view(code, id)).standings).toEqual(state.standings);
    const rematches = await Promise.all(
      ids.map((id) => service.command(code, id, { action: 'rematch' })),
    );
    expect(new Set(rematches.map((s) => s.rematchCode)).size).toBe(1);
    const next = await service.join(rematches[0].rematchCode!, ids[1]);
    expect(next).toMatchObject({
      format: 'mixed-battle',
      rulesVersion: 1,
      status: 'lobby',
      capacity: count,
      roundCount: 5,
    });
    expect(next.mixed!.games).toHaveLength(0);
    expect((await service.view(code, ids[0])).standings).toEqual(state.standings);
  });
it('bounds disconnected waits, retains original deadlines, and carries forfeits into later games', async () => {
  let state = await enter(await start(3));
  const code = state.code;
  const deadline = state.round!.deadline!;
  await service.disconnect(ids[1]);
  now += 1000;
  await service.watch(code, ids[1], 'reconnected');
  expect((await service.view(code, ids[1])).round!.deadline).toBe(deadline);
  await service.command(code, ids[2], { action: 'leave' });
  now = deadline;
  state = await service.view(code, ids[0]);
  expect(state.mixed!.games[0].results.find((r) => r.playerId === ids[2])!.points).toBe(0);
  state = await enter(await enter(state));
  expect(state.memory!.players.find((p) => p.playerId === ids[2])!.finishReason).toBe('left');
  // Long server interruption starts the next game with a fresh preparation window.
  now = state.memory!.endsAt! + 500_000;
  state = await service.view(code, ids[0]);
  expect(state.mixed!.phase).toBe('intermission');
  state = await enter(state);
  expect(state.mixed!.phase).toBe('prepare');
  expect(state.mixed!.nextAt).toBeGreaterThan(now);
});
it('keeps competition ties equal through every timeout and records each game only once', async () => {
  let state = await start(3);
  for (let index = 0; index < 5; index++) {
    state = await enter(state);
    if (state.mixed!.phase === 'prepare') state = await enter(state);
    now += 500_000;
    state = await service.view(state.code, ids[0]);
    expect(state.mixed!.games).toHaveLength(index + 1);
    expect(state.standings.every((s) => s.rank === 1 && s.totalScore === (index + 1) * 200)).toBe(
      true,
    );
    const again = await service.view(state.code, ids[1]);
    expect(again.mixed!.games).toEqual(state.mixed!.games);
  }
  expect(state.status).toBe('completed');
});
it('restores a mixed game and its finalized leaderboard across actual database close/reopen', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'brain-mixed-persistence-'));
  let store = await openDatabase({ directory: join(directory, 'postgres') });
  try {
    const profiles = new GameService(store.db, 'http://localhost:3000', () => now);
    const roster = ids.slice(0, 2);
    for (const id of roster) await profiles.profile(id);
    let live = new LiveService(store.db, () => now);
    let state = await live.create(roster[0], { format: 'mixed-battle' });
    for (const id of roster) {
      if (id !== roster[0]) await live.join(state.code, id);
      await live.watch(state.code, id, id);
      await live.command(state.code, id, { action: 'ready', ready: true });
    }
    state = await live.command(state.code, roster[0], { action: 'start' });
    now = state.mixed!.nextAt!;
    state = await live.view(state.code, roster[0]);
    const round = state.round!;
    await store.close();
    store = await openDatabase({ directory: join(directory, 'postgres') });
    live = new LiveService(store.db, () => now);
    expect((await live.view(state.code, roster[1])).round).toEqual(round);
    now = round.displayUntil + 100;
    for (const id of roster)
      state = await live.command(state.code, id, {
        action: 'submit',
        round: 1,
        answer: round.puzzle!.cubes.length,
        submissionId: randomUUID(),
      });
    const nextAt = state.mixed!.nextAt;
    const scores = state.standings;
    await store.close();
    store = await openDatabase({ directory: join(directory, 'postgres') });
    live = new LiveService(store.db, () => now);
    const restored = await live.view(state.code, roster[0]);
    expect(restored.mixed!.nextAt).toBe(nextAt);
    expect(restored.standings).toEqual(scores);
    expect(restored.mixed!.games).toHaveLength(1);
  } finally {
    await store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('gives equal totals to equal placement sums without a rounding tiebreak', () => {
  // With eight players, normalized/rounded points gave these equal performances 4429 vs 4428.
  const left = [1, 1, 1, 1, 5];
  const right = [1, 1, 1, 2, 4];
  const total = (ranks: number[]) =>
    ranks.reduce((sum, rank) => sum + mixedBattlePoints(8, rank), 0);
  expect(total(left)).toBe(total(right));
  expect(total(left)).toBe(3100);
});
