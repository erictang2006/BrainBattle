import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { liveRooms, openDatabase } from '@brain/db';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { LiveService } from '../apps/api/src/live-service.js';
import { GameService } from '../apps/api/src/service.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let live: LiveService;
let now: number;
let clock: () => number;
const ids = Array.from({ length: 4 }, () => randomUUID());

beforeAll(async () => {
  database = await openDatabase();
  const guests = new GameService(database.db, 'http://localhost:3000');
  for (const id of ids) await guests.profile(id);
});
beforeEach(async () => {
  await database.db.delete(liveRooms);
  now = 1_803_000_000_000;
  clock = () => now;
  live = new LiveService(database.db, () => clock());
});
afterAll(async () => { await database?.close(); });

const persisted = async (code: string) =>
  (await database.db.select().from(liveRooms).where(eq(liveRooms.code, code)))[0];

async function lobby(host: string, guest: string, hostSocket: string) {
  const { code, expiresAt } = await live.create(host, { format: 'number-memory', mode: 'duel', capacity: 2 });
  await live.join(code, guest);
  await live.watch(code, host, hostSocket);
  await live.watch(code, guest, guest);
  return { code, expiresAt };
}

it('retries a failed disconnect and transfers the host at the original grace deadline', async () => {
  const [host, guest, other] = ids;
  const first = await lobby(host, guest, 'host');
  const second = await lobby(host, other, 'host');
  const disconnectedAt = now;
  const writes = vi.spyOn(database.db, 'transaction')
    .mockRejectedValueOnce(new Error('Transient room transaction failure'));
  try {
    await live.disconnect('host');
    expect((await persisted(first.code)).nextWakeAt).toBe(first.expiresAt);
    expect((await persisted(second.code)).nextWakeAt).toBe(disconnectedAt + 20_000);
    expect(writes).toHaveBeenCalledTimes(2);
    now += 999;
    await live.tick();
    expect(writes).toHaveBeenCalledTimes(2);
    now++;
    await live.tick();
    expect((await persisted(first.code)).nextWakeAt).toBe(disconnectedAt + 20_000);
    now = disconnectedAt + 19_999;
    await live.tick();
    expect((await persisted(first.code)).state).toMatchObject({ hostId: host });
    now++;
    await live.tick();
    expect((await persisted(first.code)).state).toMatchObject({ hostId: guest });
    expect((await persisted(second.code)).state).toMatchObject({ hostId: other });
  } finally { writes.mockRestore(); }
});

it('deduplicates disconnect retries and honors a reconnect before retrying', async () => {
  const [host, guest] = ids;
  const room = await lobby(host, guest, 'host');
  const writes = vi.spyOn(database.db, 'transaction')
    .mockRejectedValueOnce(new Error('Transient room transaction failure'));
  try {
    await live.disconnect('host');
    await live.disconnect('host');
    expect(writes).toHaveBeenCalledTimes(1);
    await live.watch(room.code, host, 'replacement');
    now += 20_000;
    await live.tick();
    expect((await persisted(room.code)).state).toMatchObject({ hostId: host });
    expect((await persisted(room.code)).nextWakeAt).toBe(room.expiresAt);
  } finally { writes.mockRestore(); }
});

it('stops retrying a room that was deleted while waiting', async () => {
  const room = await lobby(ids[0], ids[1], 'host');
  const writes = vi.spyOn(database.db, 'transaction')
    .mockRejectedValueOnce(new Error('Transient room transaction failure'));
  try {
    await live.disconnect('host');
    await database.db.delete(liveRooms).where(eq(liveRooms.code, room.code));
    now += 1000;
    await live.tick();
    expect(writes).toHaveBeenCalledTimes(2);
    now += 60_000;
    await live.tick();
    expect(writes).toHaveBeenCalledTimes(2);
  } finally { writes.mockRestore(); }
});

it('backs off and caps disconnect-only room writes during a sustained failure', async () => {
  const room = await lobby(ids[0], ids[1], 'host');
  const writes = vi.spyOn(database.db, 'transaction').mockRejectedValue(new Error('Room writes unavailable'));
  try {
    await live.disconnect('host');
    for (const delay of [1000, 2000, 4000, 8000, 16_000]) {
      now += delay - 1;
      expect(await live.tick()).toMatchObject({ processed: 0 });
      now++;
      expect(await live.tick()).toMatchObject({ processed: 1, failed: 1 });
    }
    now += 60_000;
    expect(await live.tick()).toMatchObject({ processed: 0 });
    expect(writes).toHaveBeenCalledTimes(6);
    expect((await persisted(room.code)).nextWakeAt).toBe(room.expiresAt);
  } finally { writes.mockRestore(); }
});

it('keeps a deadline crossed during mutation and advances without a player request', async () => {
  const { code, expiresAt } = await lobby(ids[0], ids[1], 'host');
  let reads = 0;
  clock = () => ++reads <= 2 ? expiresAt - 1 : expiresAt;
  await live.tickRoom(code);
  expect((await persisted(code))).toMatchObject({ nextWakeAt: expiresAt, state: { status: 'lobby' } });
  clock = () => expiresAt;
  await live.tick();
  expect((await persisted(code))).toMatchObject({ nextWakeAt: null, state: { status: 'closed' } });
});

it('preserves a failed due timestamp, advances other rooms and settles each deadline once', async () => {
  const first = await lobby(ids[0], ids[1], 'first');
  const second = await lobby(ids[2], ids[3], 'second');
  expect(first.expiresAt).toBe(second.expiresAt);
  const writes = vi.spyOn(database.db, 'transaction')
    .mockRejectedValueOnce(new Error('Transient room transaction failure'));
  try {
    now = first.expiresAt;
    expect(await live.tick()).toMatchObject({ processed: 2, failed: 1 });
    const affected = await Promise.all([persisted(first.code), persisted(second.code)]);
    const delayed = affected.find(row => row.nextWakeAt !== null)!;
    expect(delayed).toMatchObject({ nextWakeAt: now, state: { status: 'lobby' } });
    expect(affected.find(row => row.nextWakeAt === null)?.state).toMatchObject({ status: 'closed' });
    now += 999;
    expect(await live.tick()).toMatchObject({ processed: 0 });
    now++;
    expect(await live.tick()).toMatchObject({ processed: 1, failed: 0 });
    const closed = await Promise.all([persisted(first.code), persisted(second.code)]);
    for (const row of closed) expect(row).toMatchObject({ nextWakeAt: null, state: { status: 'closed' } });
    now += 5000;
    expect(await live.tick()).toMatchObject({ processed: 0 });
    expect(await Promise.all([persisted(first.code), persisted(second.code)])).toEqual(closed);
  } finally { writes.mockRestore(); }
});
