import { randomUUID } from 'node:crypto';
import { openDatabase, liveRooms } from '@brain/db';
import { getGame, objectIdentity, objectMemoryLevel } from '@brain/games';
import { PROGRESSION_EXPERIENCE as current, createLiveInput, type LiveCommand, type LiveSnapshot } from '@brain/shared/live';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { LiveService } from '../apps/api/src/live-service.js';
import type { BoxSurvival } from '../apps/api/src/box-survival.js';
import type { ObjectMemoryState } from '../apps/api/src/object-memory.js';
import { GameService } from '../apps/api/src/service.js';

let db: Awaited<ReturnType<typeof openDatabase>>;
let live: LiveService;
let now = 1_810_000_000_000;
const [host, guest, outsider] = Array.from({ length: 3 }, () => randomUUID());

beforeAll(async () => {
  db = await openDatabase();
  const profiles = new GameService(db.db, 'http://localhost:3000');
  for (const id of [host, guest, outsider]) await profiles.profile(id);
});
beforeEach(() => { live = new LiveService(db.db, () => now); });
afterAll(async () => db.close());

const command = (s: LiveSnapshot, id: string, input: LiveCommand) =>
  live.command(s.code, id, { ...input, matchNumber: s.matchNumber ?? 1 }, current);
const view = (s: LiveSnapshot, id = host) => live.view(s.code, id, false, current);

async function lobby(format: NonNullable<LiveSnapshot['format']>) {
  const room = await live.create(host, createLiveInput.parse({ format, experienceVersion: current }));
  await live.join(room.code, guest, current);
  for (const id of [host, guest]) await live.watch(room.code, id, id, current);
  return view(room);
}
async function start(room: LiveSnapshot) {
  for (const id of [host, guest]) await command(room, id, { action: 'ready', ready: true });
  return command(room, host, { action: 'start' });
}

async function settle(room: LiveSnapshot) {
  if (room.round) {
    const [{ state }] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, room.code));
    const { survival } = state as { survival: BoxSurvival };
    const answer = getGame('counting-boxes', 8).generate(survival.seed, 1).answer;
    now = room.round.displayUntil;
    for (const id of [host, guest]) {
      await command(room, id, { action: 'submit', round: 1, answer, submissionId: randomUUID() });
    }
  } else if (room.memory) {
    now = room.memory.startsAt;
    const first = (await view(room)).memory!.players[0];
    now = first.displayUntil;
    for (const id of [host, guest]) {
      await command(room, id, { action: 'memory-taps', level: 1, attempt: 1, tiles: first.highlighted! });
    }
  } else if (room.numberMemory) {
    now = room.numberMemory.players[0].startsAt;
    const first = (await view(room)).numberMemory!.players[0];
    now = first.displayUntil;
    for (const id of [host, guest]) {
      await command(room, id, { action: 'number-submit', level: 1, answer: first.number!, submissionId: randomUUID() });
    }
  } else if (room.odd) {
    now = room.odd.deadline;
  } else if (room.reaction) {
    now = room.reaction.players[0].nextAt!;
    now = (await view(room)).reaction!.players[0].active?.expiresAt ?? now + 12_000;
  } else if (room.objectMemory) {
    const [{ state }] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, room.code));
    const game = (state as { objectMemory: ObjectMemoryState }).objectMemory;
    const collection = objectMemoryLevel(game.seed, 1, false, game.rulesVersion).collection.map(objectIdentity);
    now = room.objectMemory.recognizeAt;
    for (let index = 1; index <= room.objectMemory.questionCount; index++) {
      for (const id of [host, guest]) {
        const turn = (await view(room, id)).objectMemory!.you!.turn!;
        expect(turn.index).toBe(index);
        await command(room, id, { action: 'object-memory-submit', matchNumber: 1, level: 1, index,
          seen: collection.includes(objectIdentity(turn.object)) });
      }
      const feedback = (await view(room)).objectMemory!.you!.feedback!;
      now = feedback.until;
    }
  }
  return view(room);
}
function nextAt(room: LiveSnapshot) {
  return room.nextAt ?? room.memory?.reveal?.nextAt ?? room.numberMemory?.reveal?.nextAt ??
    room.odd?.nextAt ?? room.reaction?.nextAt ?? room.objectMemory?.reviewUntil;
}
function expectNextRound(room: LiveSnapshot) {
  if (room.reaction) {
    expect(room.reaction.reveal).toBeUndefined();
    expect(room.reaction.players[0].completedAttempts).toBe(1);
  } else {
    expect(room.round?.number ?? room.memory?.level ?? room.numberMemory?.players[0].level ??
      room.odd?.round ?? room.objectMemory?.level).toBe(2);
  }
}
const games = ['counting-boxes', 'visual-memory', 'number-memory', 'odd-one-out', 'reaction-time', 'object-memory'] as const;

it.each(games)('%s advances automatically at its existing review boundary', async format => {
  const room = await lobby(format);
  expect(room.progressionMode).toBe(format === 'counting-boxes' ? 'ready' : 'automatic');
  await command(room, host, { action: 'set-progression', mode: 'automatic' });
  const settled = await settle(await start(room));
  expect(settled.progressionGate).toBeUndefined();
  expect(nextAt(settled)).toBeGreaterThan(now);
  if (format === 'visual-memory') expect(nextAt(settled)! - now).toBe(4000);
  now = nextAt(settled)! - 1;
  expect(await view(room)).toMatchObject({ status: 'running' });
  now++;
  expectNextRound(await view(room));
});

it.each(games)('%s holds the old round and starts one server-timed three-second countdown', async format => {
  const room = await lobby(format);
  await command(room, host, { action: 'set-progression', mode: 'ready' });
  const settled = await settle(await start(room));
  if (format === 'counting-boxes') {
    expect(settled.survival!.manualProgression).toBe(true);
    expect(settled.survival!.readyDeadline! - settled.survival!.reviewUntil!).toBe(30_000);
    now = settled.survival!.reviewUntil!;
    await command(room, host, { action: 'next-ready', level: 1 });
    await expect(command(room, host, { action: 'next-ready', level: 1 })).rejects.toThrow('already ready');
    expect((await view(room)).survival!.ready).toEqual([host]);
    await command(room, guest, { action: 'next-ready', level: 1 });
    expect((await view(room)).nextAt).toBe(now + 3000);
  } else {
    const gate = settled.progressionGate!;
    expect(gate.eligible).toEqual([host, guest]);
    expect(gate.countdownAt).toBeUndefined();
    const input = { action: 'progression-ready', matchNumber: 1, turn: gate.turn } as const;
    await expect(command(room, outsider, input)).rejects.toThrow('member');
    await expect(command(room, host, { ...input, turn: 'odd:99' })).rejects.toThrow('window');
    await command(room, host, input);
    await expect(command(room, host, input)).rejects.toThrow('already ready');
    expect((await view(room)).progressionGate!.ready).toEqual([host]);
    // A fresh service reads the same persistent barrier and cannot disclose the new stimulus.
    live = new LiveService(db.db, () => now);
    for (const id of [host, guest]) await live.watch(room.code, id, id, current);
    now = nextAt(settled)! + 1;
    const held = await view(room, guest);
    expect(held.progressionGate).toMatchObject({ turn: gate.turn, ready: [host] });
    expect(held.objectMemory?.you?.collection).toBeUndefined();
    expect(held.numberMemory?.reveal).toEqual(settled.numberMemory?.reveal);
    expect(held.memory?.players.every(p => p.highlighted === undefined) ?? true).toBe(true);
    expect(held.reaction?.players.every(p => p.active === undefined) ?? true).toBe(true);
    const ready = await command(room, guest, input);
    expect(ready.progressionGate!.countdownAt).toBe(now + 3000);
    await expect(command(room, host, input)).rejects.toThrow('window');
  }
  const cutoff = now + 3000;
  now = cutoff - 1;
  expect((await view(room)).progressionGate?.countdownAt ?? (await view(room)).nextAt).toBe(cutoff);
  now = cutoff;
  expectNextRound(await view(room));
});

it('locks configuration to the host and the lobby, preserves it on replay, and rejects old clients', async () => {
  const createOdd = { format: 'odd-one-out', oddRoundCount: 15 };
  expect(createLiveInput.safeParse({ ...createOdd, experienceVersion: 9 }).success).toBe(false);
  for (const experienceVersion of [10, current]) {
    const created = await live.create(host, createLiveInput.parse({ ...createOdd, experienceVersion }));
    expect(created.roundCount).toBe(15);
  }
  const room = await lobby('odd-one-out');
  await expect(live.join(room.code, outsider, 10)).rejects.toThrow('Update Brain Battle');
  await expect(live.watch(room.code, guest, 'old', 10)).rejects.toThrow('Update Brain Battle');
  await expect(command(room, guest, { action: 'set-progression', mode: 'ready' })).rejects.toThrow('host');
  await command(room, guest, { action: 'ready', ready: true });
  await command(room, host, { action: 'set-progression', mode: 'ready' });
  expect((await view(room, guest)).players.every(p => !p.ready)).toBe(true);
  await command(room, host, { action: 'odd-round-count', roundCount: 5 });
  const running = await start(room);
  await expect(command(running, host, { action: 'set-progression', mode: 'automatic' })).rejects.toThrow('lobby');
  await command(running, guest, { action: 'leave' });
  let state = running;
  while (state.status === 'running') {
    now = state.odd!.deadline;
    state = await view(room);
    if (state.status === 'running') {
      now = state.progressionGate!.deadline;
      state = await view(room);
      expect(state.progressionGate?.countdownAt).toBe(now + 3000);
      now += 3000;
      state = await view(room);
    }
  }
  const replay = await command(state, host, { action: 'rematch' });
  expect(replay).toMatchObject({ status: 'lobby', matchNumber: 2, progressionMode: 'ready', roundCount: 5 });
  await expect(live.command(room.code, host, { action: 'progression-ready', matchNumber: 1, turn: 'odd:1' }, current))
    .rejects.toThrow('match has changed');
});

it.each(['quick-math', 'mixed-battle'] as const)('%s has no manual progression', async format => {
  const room = await lobby(format);
  expect(room.progressionMode).toBeUndefined();
  await expect(command(room, host, { action: 'set-progression', mode: 'ready' })).rejects.toThrow('compatible');
  const running = await start(room);
  expect(running.progressionGate).toBeUndefined();
  expect(running.roundCount).toBe(format === 'mixed-battle' ? 7 : 1);
});
