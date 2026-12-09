import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { allocationRetries, liveRooms, openDatabase, type Database } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
import { LiveService } from '../apps/api/src/live-service.js';

let db: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let now = 1_804_000_000_000;
beforeAll(async () => {
  db = await openDatabase();
  server = await createApp({ db: db.db, now: () => now, secret: randomUUID(), origin: 'http://localhost:3000' });
});
afterAll(async () => {
  await server?.app.close();
  await db?.close();
});

async function guest() {
  const profile = await server.app.inject({ method: 'POST', url: '/api/native/session' });
  return {
    id: profile.json().id as string,
    authorization: `Bearer ${profile.headers['x-brain-session']}`,
  };
}

async function started(format: 'reaction-time' | 'counting-boxes' | 'visual-memory', version: 6 | 7) {
  const a = await guest(), b = await guest();
  const live = server.live;
  const room = await live.create(a.id, { format, experienceVersion: version });
  await live.join(room.code, b.id, version);
  for (const p of [a, b]) {
    await live.watch(room.code, p.id, p.id);
    await live.command(room.code, p.id, { action: 'ready', matchNumber: 1, ready: true });
  }
  return { a, b, room: await live.command(room.code, a.id, { action: 'start', matchNumber: 1 }) };
}

it('gates v7 geometry and patterns and preserves v6 prepare payloads', async () => {
  const older = await started('counting-boxes', 6);
  expect(older.room.round?.puzzle).toBeDefined();
  const fresh = await started('counting-boxes', 7);
  expect(fresh.room.round?.puzzle).toBeUndefined();
  const visual = await started('visual-memory', 7);
  expect(visual.room.memory?.players.every(p => !p.highlighted)).toBe(true);
  now = fresh.room.round!.startsAt - 1;
  const outsider = await guest();
  await expect(server.live.view(fresh.room.code, outsider.id)).rejects.toThrow('member');
  expect((await server.live.view(fresh.room.code, fresh.b.id)).round?.puzzle).toBeUndefined();
  now += 1;
  await server.live.tick();
  const released = await server.live.view(fresh.room.code, fresh.b.id);
  expect(released.round?.puzzle).toBeDefined();
  expect(released.round?.reveal).toBeUndefined();
  expect(JSON.stringify(released)).not.toMatch(/"seed"/);
  const tiles = (await server.live.view(visual.room.code, visual.a.id)).memory!.players;
  expect(tiles[0].highlighted).toBeDefined();
  expect(tiles[1].highlighted).toBeUndefined();
});

it('hides every timestamp that predicts a v7 reaction cue and releases the same authorization at green', async () => {
  const { a, b, room } = await started('reaction-time', 7);
  const own = room.reaction!.players[0].active!;
  expect(own).toEqual({ attempt: 1, token: expect.any(String), waitMs: 0, remoteCue: true });
  expect(room.reaction!.players[1].active).toBeUndefined();
  const [stored] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, room.code));
  const privateRoom = stored.state as { reaction: { players: { active: { greenAt: number } }[] } };
  const green = privateRoom.reaction.players[0].active.greenAt;
  now = green - 1;
  expect((await server.live.view(room.code, a.id)).reaction!.players[0].active).toEqual(own);
  const delivered: number[] = [];
  const restarted = new LiveService(db.db, () => now);
  restarted.onChanged = state => {
    const p = restarted.forPlayer(state, a.id).reaction?.players[0];
    if (state.code === room.code && p?.active?.greenAt !== undefined) delivered.push(p.active.greenAt);
  };
  now = green;
  await restarted.tick();
  expect(delivered).toEqual([green]);
  const projected = await restarted.view(room.code, b.id);
  expect(projected.reaction!.players[0].active).toBeUndefined();
  expect(projected.reaction!.players[1].active).toMatchObject({ greenAt: green, remoteCue: true });
});

it('bounds scheduler passes across idle sessions and reads stable history without per-room mutations', async () => {
  const player = await guest();
  const active = await server.live.create(player.id, { format: 'number-memory', solo: true, experienceVersion: 7 });
  const [sample] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, active.code));
  const oldRows = Array.from({ length: 80 }, (_, index) => {
    const state = structuredClone(sample.state) as {
      code: string; id: string; status: string; numberMemory: { players: Record<string, unknown>[] };
    };
    state.code = `test-${index}`; state.id = randomUUID(); state.status = 'completed';
    state.numberMemory.players[0].completedLevel = index === 0 ? 18 : 2;
    return { code: state.code, id: state.id, state, updatedAt: index, nextWakeAt: null };
  });
  await db.db.insert(liveRooms).values(oldRows);
  const restarted = new LiveService(db.db, () => now);
  const published: string[] = [];
  restarted.onChanged = state => published.push(state.code);
  now = active.numberMemory!.players[0].startsAt;
  await restarted.tick();
  const displayed = await restarted.view(active.code, player.id);
  now = displayed.numberMemory!.players[0].displayUntil;
  await restarted.tick();
  const [idle] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, active.code));
  expect(idle.nextWakeAt).toBeNull();
  published.length = 0;
  const history = await restarted.numberHistory(player.id);
  expect(history.games).toHaveLength(20);
  expect(history.bestLevel).toBe(18);
  expect(published).toEqual([]);
  const [after] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, active.code));
  expect(after).toEqual(idle);
  const dueLobbies = oldRows.slice(0, 55).map((row, index) => {
    const code = 'due-' + index;
    const id = randomUUID();
    return { code, id, updatedAt: now, nextWakeAt: now,
      state: { ...row.state, code, id, status: 'lobby', expiresAt: now } };
  });
  await db.db.insert(liveRooms).values(dueLobbies);
  expect((await restarted.tick()).processed).toBe(50);
  expect((await restarted.tick()).processed).toBeGreaterThanOrEqual(5);
  expect(await db.db.select().from(liveRooms).where(eq(liveRooms.code, 'due-0')))
    .toMatchObject([{ state: { status: 'closed' }, nextWakeAt: null }]);
});

it('serializes client allocation keys, persists retries across service recreation, and rejects a changed operation', async () => {
  const a = await guest();
  const key = randomUUID();
  const headers = { authorization: a.authorization, 'idempotency-key': key };
  const create = (path: string, payload: object) => server.app.inject({ method: 'POST', url: path, headers, payload });
  const results = await Promise.all(Array.from({ length: 4 }, () => create('/api/matches', { mode: 'solo' })));
  expect(results.every(r => r.statusCode === 200)).toBe(true);
  const ids = new Set(results.map(r => r.json().id));
  expect(ids.size).toBe(1);
  const repeated = await create('/api/matches', { mode: 'solo' });
  expect(ids.has(repeated.json().id)).toBe(true);
  expect((await create('/api/matches', { mode: 'challenge' })).statusCode).toBe(409);
  expect((await create('/api/live/rooms', { experienceVersion: 7 })).statusCode).toBe(409);
  const roomKey = randomUUID();
  const aRoom = await server.live.create(a.id, { format: 'visual-memory', experienceVersion: 7 }, roomKey);
  const anotherProcess = new LiveService(db.db, () => now);
  const sameRoom = await anotherProcess.create(a.id, { format: 'visual-memory', experienceVersion: 7 }, roomKey);
  expect(sameRoom.code).toBe(aRoom.code);
  expect(await db.db.select().from(allocationRetries).where(eq(allocationRetries.guestId, a.id))).toHaveLength(2);
});

it('returns readiness without database diagnostics and reports an unavailable database as 503', async () => {
  expect((await server.app.inject({ url: '/api/ready' })).json()).toEqual({ ok: true });
  const db = { execute: () => Promise.reject(new Error('disposable-sensitive-marker')) } as unknown as Database;
  const unavailable = await createApp({ db, secret: randomUUID(), origin: 'http://localhost:3000' });
  try {
    const ready = await unavailable.app.inject({ url: '/api/ready' });
    expect(ready.statusCode).toBe(503);
    expect(ready.json()).toEqual({ ok: false });
    expect((await unavailable.app.inject({ url: '/api/health' })).statusCode).toBe(200);
  } finally {
    await unavailable.app.close();
  }
});
