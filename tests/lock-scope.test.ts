import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { lockGuestData, lockGuests, openDatabase, readRows, type Database, type Transaction } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';
import { ModerationService } from '../apps/api/src/moderation.js';
import { PhotoAvatars, type AvatarStorage } from '../apps/api/src/photo-avatars.js';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';

// Guest-triggered safety writes must not take the global exclusive fence: a waiting
// exclusive request queues every gameplay write behind it. These tests record the
// advisory locks each operation holds at commit and check its behavior is unchanged.

let db: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
const origin = 'http://localhost:3000';
let now = 1_802_000_000_000;
beforeAll(async () => {
  db = await openDatabase();
  server = await createApp({ db: db.db, secret: randomUUID(), origin, now: () => now });
});
afterAll(async () => {
  await server.app.close();
  await db.close();
});

let address = 0;
async function guest() {
  const response = await server.app.inject({ method: 'POST', url: '/api/native/session',
    remoteAddress: `198.51.100.${++address}` });
  expect(response.statusCode).toBe(200);
  return {
    id: response.json().id as string,
    headers: { authorization: `Bearer ${response.headers['x-brain-session']}` },
  };
}
type Guest = Awaited<ReturnType<typeof guest>>;
const request = (user: Guest, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
  server.app.inject({ method, url: `/api/${path}`, headers: user.headers, payload });

type Lock = { class: string; key: string; mode: string };
const heldLocks = (tx: Transaction) => readRows<Lock>(tx, sql`
  select classid::text as class, objid::text as key, mode from pg_locks
  where locktype = 'advisory' and granted and (pid = pg_backend_pid() or pid is null) -- PGlite reports no pid
  order by classid, objid, mode`);
// pg_locks reports the second advisory key as an unsigned oid.
async function guestKey(id: string) {
  const [row] = await readRows<{ key: string }>(db.db,
    sql`select ((hashtext(${id}::text)::bigint + 4294967296) % 4294967296)::text as key`);
  return row.key;
}

// A database whose transactions record the advisory locks held just before commit.
function recording() {
  const seen: Lock[][] = [];
  const probe = new Proxy(db.db, {
    get(target, property, receiver) {
      if (property !== 'transaction') return Reflect.get(target, property, receiver);
      return (work: (tx: Transaction) => Promise<unknown>, config?: unknown) =>
        target.transaction(async (tx) => {
          try {
            return await work(tx);
          } finally {
            // Also on failure: the rollback runs after this read, so the locks are still held.
            seen.push(await heldLocks(tx));
          }
        }, config as never);
    },
  }) as Database;
  return { probe, seen, last: () => seen.at(-1)! };
}
const fence = (mode: 'ShareLock' | 'ExclusiveLock') => ({ class: '184051', key: '1', mode });
async function guestLocks(ids: string[], mode = 'ExclusiveLock') {
  return Promise.all(ids.map(async (id) => ({ class: '184053', key: await guestKey(id), mode })));
}
function expectScoped(locks: Lock[], exclusiveGuests: Lock[]) {
  expect(locks).toContainEqual(fence('ShareLock'));
  expect(locks).not.toContainEqual(fence('ExclusiveLock'));
  for (const lock of exclusiveGuests) expect(locks).toContainEqual(lock);
}

class MemoryStorage implements AvatarStorage {
  photos = new Map<string, Buffer>();
  async put(id: string, jpeg: Buffer) { this.photos.set(id, jpeg); }
  async get(id: string) { return this.photos.get(id); }
  async remove(id: string) { this.photos.delete(id); }
}

it('takes per-guest locks once each in key order under the shared fence', async () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const locks = await db.db.transaction(async (tx) => {
    await lockGuestData(tx);
    await lockGuests(tx, [b, a, b], true);
    await lockGuests(tx, [], true);
    return heldLocks(tx);
  });
  expect(locks).toEqual(expect.arrayContaining([fence('ShareLock'), ...await guestLocks([a, b])]));
  expect(locks.filter((lock) => lock.class === '184053')).toHaveLength(2);
  const shared = await db.db.transaction(async (tx) => {
    await lockGuestData(tx);
    await lockGuests(tx, [a], false);
    return heldLocks(tx);
  });
  expect(shared).toContainEqual((await guestLocks([a], 'ShareLock'))[0]);
});

it('scopes report, block, unblock and operator actions to the guests involved and keeps them idempotent', async () => {
  const [actor, peer, bystander] = await Promise.all([guest(), guest(), guest()]);
  const { probe, last } = recording();
  const moderation = new ModerationService(probe, server.live, () => now);

  const party = await server.live.create(actor.id, { experienceVersion: 5 });
  await server.live.join(party.code, peer.id, 5);
  await server.live.join(party.code, bystander.id, 5);
  const unrelated = await server.live.create(bystander.id, { experienceVersion: 5 });
  await server.live.join(unrelated.code, actor.id, 5);

  const report = { targetId: peer.id, contextId: party.id, contextKind: 'room', category: 'abuse' } as const;
  await expect(moderation.report(actor.id, report)).resolves.toEqual({ received: true });
  expectScoped(last(), await guestLocks([actor.id]));
  await expect(moderation.report(actor.id, report)).resolves.toEqual({ received: true });
  expect((await moderation.review()).filter((item) => item.targetId === peer.id)).toHaveLength(1);

  const interaction = { targetId: peer.id, contextId: party.id, contextKind: 'room' } as const;
  // The pair is removed only where both are present, and the room is rewritten from
  // its locked current row, so the bystander's concurrent ready flag survives.
  const [blocked] = await Promise.all([
    moderation.block(actor.id, interaction),
    server.live.command(party.code, bystander.id, { action: 'ready', ready: true, matchNumber: 1 }),
  ]);
  expect(blocked.rooms).toEqual([party.code]);
  expectScoped(last(), await guestLocks([actor.id, peer.id]));
  const after = await server.live.view(party.code, peer.id);
  expect(after.players.map((p) => p.id).sort()).toEqual([peer.id, bystander.id].sort());
  expect(after.players.find((p) => p.id === bystander.id)?.ready).toBe(true);
  expect(after.hostId).not.toBe(actor.id);
  expect((await server.live.view(unrelated.code, actor.id)).players.map((p) => p.id)).toContain(actor.id);
  await expect(moderation.block(actor.id, interaction)).resolves.toEqual({ rooms: [] });
  await expect(server.live.join(party.code, actor.id, 5)).rejects.toMatchObject({ statusCode: 409 });

  await moderation.unblock(actor.id, peer.id);
  expectScoped(last(), await guestLocks([actor.id]));
  await moderation.unblock(actor.id, peer.id);
  expect((await request(actor, 'GET', 'safety/blocks')).json()).toEqual([]);

  const [pending] = (await moderation.review()).filter((item) => item.targetId === peer.id);
  await moderation.decide(pending.id, 'operator_fixture', 'reset-name', 'policy-violation');
  expectScoped(last(), await guestLocks([peer.id]));
  expect((await server.live.view(party.code, bystander.id)).players.find((p) => p.id === peer.id)?.name)
    .toBe('Player');
  await expect(moderation.decide(pending.id, 'operator_fixture', 'resolve', 'reviewed'))
    .rejects.toMatchObject({ statusCode: 409 });
  await expect(moderation.decide(randomUUID(), 'operator_fixture', 'resolve', 'reviewed'))
    .rejects.toMatchObject({ statusCode: 404 });
});

it('scopes avatar clear, review and preset rename to the owner while deletion still fences every writer', async () => {
  const owner = await guest();
  const storage = new MemoryStorage();
  const { probe, last } = recording();
  const photos = new PhotoAvatars(probe, storage, true, () => now, 10);
  const games = new GameService(probe, origin, () => now);
  const jpeg = Buffer.from(await (await import('sharp')).default({
    create: { width: 256, height: 256, channels: 3, background: '#335577' },
  }).jpeg().toBuffer());

  await photos.upload(owner.id, randomUUID(), jpeg);
  const [first] = await photos.review();
  await photos.decide(first.id, 'reviewer', true);
  expectScoped(last(), await guestLocks([owner.id]));
  await expect(photos.decide(first.id, 'reviewer', false)).rejects.toMatchObject({ statusCode: 409 });
  await expect(photos.decide(randomUUID(), 'reviewer', false)).rejects.toMatchObject({ statusCode: 409 });

  await photos.clear(owner.id);
  expectScoped(last(), await guestLocks([owner.id]));
  await expect(photos.clear(owner.id)).resolves.toMatchObject({ approved: false, pending: false });

  await photos.upload(owner.id, randomUUID(), jpeg);
  const [second] = await photos.review();
  await photos.decide(second.id, 'reviewer', true);
  await expect(games.rename(owner.id, 'Preset Owner', 'owl', true)).resolves.toMatchObject({ avatarId: 'owl' });
  expectScoped(last(), await guestLocks([owner.id]));
  expect(await photos.revision(owner.id, owner.id)).toBeUndefined();
  await games.rename(owner.id, 'Plain Owner');
  expect(last().filter((lock) => lock.class === '184053')).toEqual([]);

  const deletion = new AccountDeletion(probe, server.live, undefined, () => now);
  await deletion.reconcile([]);
  expect(last()).toContainEqual(fence('ExclusiveLock'));
});

it('makes guest-owned creations wait for a restriction or block of their guest', async () => {
  const [host, peer] = await Promise.all([guest(), guest()]);
  const { probe, seen, last } = recording();
  const live = new LiveService(probe, () => now);
  const games = new GameService(probe, origin, () => now);
  // The write is the first transaction of each call; a read-back view may follow it.
  const shared = async (id: string, write: Promise<unknown>) => {
    const first = seen.length;
    await write;
    expectScoped(seen[first], await guestLocks([id], 'ShareLock'));
  };

  await shared(host.id, live.create(host.id, { experienceVersion: 5 }));
  const challenge = await games.create(host.id, 'challenge');
  expectScoped(seen.at(-2)!, await guestLocks([host.id], 'ShareLock'));
  await shared(host.id, games.commitEnrollment(host.id, undefined, {
    proofDigest: randomUUID(), guestId: host.id, sessionCiphertext: 'fixture', expiresAt: now + 60_000,
  }));
  await shared(peer.id, games.claim(challenge.inviteUrl!.split('/').at(-1)!, peer.id));
  // Plain round reads and writes stay on the shared fence alone.
  await games.view(challenge.id, peer.id);
  expect(last().filter((lock) => lock.class === '184053')).toEqual([]);
});

it('verifies a block before locking the target, so an arbitrary UUID cannot stall that guest', async () => {
  const [actor, victim, peer] = await Promise.all([guest(), guest(), guest()]);
  const room = await server.live.create(actor.id, { experienceVersion: 5 });
  await server.live.join(room.code, peer.id, 5);
  const { probe, last } = recording();
  const moderation = new ModerationService(probe, server.live, () => now);
  await expect(moderation.block(actor.id, { targetId: victim.id, contextId: room.id, contextKind: 'room' }))
    .rejects.toMatchObject({ statusCode: 409 });
  expect(last().filter((lock) => lock.class === '184053')).toEqual([]);
  await moderation.block(actor.id, { targetId: peer.id, contextId: room.id, contextKind: 'room' });
  expectScoped(last(), await guestLocks([actor.id, peer.id]));
  // A repeat after the room is gone still succeeds without taking any guest lock.
  await expect(moderation.block(actor.id, { targetId: peer.id, contextId: randomUUID(), contextKind: 'room' }))
    .resolves.toEqual({ rooms: [] });
  expect(last().filter((lock) => lock.class === '184053')).toEqual([]);
});

it('limits preset renames and avatar clears per guest', async () => {
  const [owner, other] = await Promise.all([guest(), guest()]);
  const preset = (user: Guest) => request(user, 'PATCH', 'profile', { name: 'Preset Player', avatarId: 'owl', usePreset: true });
  const clear = (user: Guest) => request(user, 'DELETE', 'profile/avatar');
  // Rejected names never reach the locked write and are not charged.
  for (let i = 0; i < 12; i++)
    expect((await request(owner, 'PATCH', 'profile', { name: 'ＦＵＣＫ', usePreset: true })).statusCode).toBe(400);
  for (let i = 0; i < 10; i++) {
    expect((await preset(owner)).statusCode).toBe(200);
    expect((await clear(owner)).statusCode).toBe(200);
  }
  expect((await preset(owner)).statusCode).toBe(429);
  expect((await clear(owner)).json()).toMatchObject({ error: expect.stringContaining('Too many avatar changes') });
  // Plain renames and other guests are not charged against this budget.
  expect((await request(owner, 'PATCH', 'profile', { name: 'Plain Player' })).statusCode).toBe(200);
  expect((await preset(other)).statusCode).toBe(200);
  expect((await clear(other)).statusCode).toBe(200);
  now += 60_000;
  expect((await preset(owner)).statusCode).toBe(200);
  expect((await clear(owner)).statusCode).toBe(200);
});
