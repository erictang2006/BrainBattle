import { randomUUID } from 'node:crypto';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  attempts,
  guestDigest,
  liveRooms,
  matches,
  openDatabase,
  profiles,
  readRows,
  rounds,
} from '@brain/db';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';
import { guestRoomLookup, LiveService, rematchLinkLookup } from '../apps/api/src/live-service.js';

// Where a guest ID can live in live_rooms.state, and how each is found:
// - Roster-covered (indexed by live_rooms_safety_members on state->'players'):
//   players[], and everything derived from the roster: hostId of a member,
//   mixed.stage (players, hostId, sub-states), round/history/survival results,
//   survival ready/inactive, progressionGate.ready, and per-game players in
//   memory, numberMemory, reaction, odd, quickMath and objectMemory. Departed,
//   safety-exited and forfeited players stay on the roster.
// - Not roster-covered: hostId after the last player leaves or safety-exits a
//   lobby (players: []), after a v3-v5 rematch drops a forfeited host, or a
//   legacy/transient host that is no longer on a non-empty roster.
// - rematchCode holds a room code, not an ID, but a removed room's code must be
//   cleared from rooms that never contained the guest.
// account deletion finds rooms through the roster index (0010) OR live_rooms_host and
// clears rematch links through live_rooms_rematch_code (0014); only backup restore
// still casts every room to text. These tests pin the observable result.
let now = 1_900_000_000_000;
let db: Awaited<ReturnType<typeof openDatabase>>;
let live: LiveService;
let deletion: AccountDeletion;

beforeAll(async () => {
  db = await openDatabase();
  live = new LiveService(db.db, () => now);
  deletion = new AccountDeletion(
    db.db,
    live,
    async () => {},
    () => now,
  );
});
afterAll(async () => {
  await db?.close();
});

async function profile(name = 'Player', isMatchAlias = false) {
  const id = randomUUID();
  await db.db.insert(profiles).values({ id, name, createdAt: now, isMatchAlias });
  return id;
}

/** Every stored row that could still carry the guest's identifier. */
async function residue(id: string) {
  const rooms = await db.db
    .select()
    .from(liveRooms)
    .where(sql`strpos(${liveRooms.state}::text, ${id}) > 0`);
  const owned = await db.db
    .select()
    .from(matches)
    .where(or(eq(matches.hostId, id), eq(matches.guestId, id)));
  const answers = await db.db.select().from(attempts).where(eq(attempts.playerId, id));
  const rows = await db.db.select().from(profiles).where(eq(profiles.id, id));
  return {
    rooms: rooms.map((row) => row.code),
    matches: owned.length,
    attempts: answers.length,
    profiles: rows.length,
  };
}
const clean = { rooms: [], matches: 0, attempts: 0, profiles: 0 };

async function stateOf(code: string) {
  const [row] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, code));
  return row?.state as
    { hostId: string; players: { id: string }[]; status: string; rematchCode?: string } | undefined;
}

it('scrubs a lobby the guest left as its last player, where only hostId still names them', async () => {
  now += 60_000;
  const leaver = await profile('Leaver');
  const exited = await profile('Exited');
  const left = await live.create(leaver, { experienceVersion: 5 });
  await live.command(left.code, leaver, { action: 'leave', matchNumber: 1 });
  const safety = await live.create(exited, { experienceVersion: 5 });
  await db.db.transaction((tx) => live.exitForSafety(tx, exited));
  // Precondition: these are the non-roster references the indexed lookup cannot see.
  for (const [code, id] of [
    [left.code, leaver],
    [safety.code, exited],
  ] as const)
    expect(await stateOf(code)).toMatchObject({ status: 'closed', hostId: id, players: [] });

  for (const id of [leaver, exited]) {
    await deletion.begin(id, randomUUID());
    expect(await residue(id)).toEqual(clean);
  }
});

it('scrubs a legacy room whose host is no longer on a non-empty roster', async () => {
  now += 60_000;
  const removed = await profile('Removed');
  const survivor = await profile('Survivor');
  const room = await live.create(survivor, { experienceVersion: 5 });
  await db.db
    .update(liveRooms)
    .set({ state: sql`jsonb_set(${liveRooms.state}, '{hostId}', to_jsonb(${removed}::text))` })
    .where(eq(liveRooms.code, room.code));

  const { rooms: changed } = await deletion.begin(removed, randomUUID());
  expect(changed).toContain(room.code);
  expect(await residue(removed)).toEqual(clean);
  expect(await stateOf(room.code)).toMatchObject({ hostId: survivor, players: [{ id: survivor }] });
});

it('scrubs a guest whose sole reference is a lobby removal', async () => {
  const host = await profile('Host');
  const removed = await profile('Removed');
  const room = await live.create(host, { experienceVersion: 5 });
  await live.join(room.code, removed, 5);
  await live.command(room.code, host, { action: 'kick-player', targetId: removed, matchNumber: 1 }, 5);
  expect(await stateOf(room.code)).toMatchObject({ players: [{ id: host }], kickedPlayers: [removed] });
  expect((await deletion.begin(removed, randomUUID())).rooms).toContain(room.code);
  expect(await residue(removed)).toEqual(clean);
  expect(await stateOf(room.code)).toMatchObject({ players: [{ id: host }], kickedPlayers: [] });
});

it('clears a rematch link to a removed room even when the linking room never held the guest', async () => {
  now += 60_000;
  const removed = await profile('Removed');
  const survivor = await profile('Survivor');
  const previous = await live.create(survivor, { experienceVersion: 5 });
  const next = await live.create(removed, { experienceVersion: 5 });
  await db.db
    .update(liveRooms)
    .set({
      state: sql`jsonb_set(${liveRooms.state}, '{rematchCode}', to_jsonb(${next.code}::text))`,
    })
    .where(eq(liveRooms.code, previous.code));

  const { rooms: changed } = await deletion.begin(removed, randomUUID());
  expect(await stateOf(next.code)).toBeUndefined();
  expect(await stateOf(previous.code)).not.toHaveProperty('rematchCode');
  expect(changed).toContain(previous.code);
  expect(await residue(removed)).toEqual(clean);
});

it('scrubs a guest from lobbies, Solo and mixed rooms they still belong to', async () => {
  now += 60_000;
  const removed = await profile('Hidden Name');
  const survivor = await profile('Survivor');
  const hosted = await live.create(removed, { experienceVersion: 5 });
  await live.join(hosted.code, survivor, 5);
  const joined = await live.create(survivor, { format: 'mixed-battle', experienceVersion: 5 });
  await live.join(joined.code, removed, 5);
  const solo = await live.create(removed, {
    format: 'quick-math',
    solo: true,
    experienceVersion: 8,
  });

  await deletion.begin(removed, randomUUID());
  expect(await residue(removed)).toEqual(clean);
  expect(await stateOf(solo.code)).toBeUndefined();
  for (const code of [hosted.code, joined.code]) {
    const state = await stateOf(code);
    expect(state).toMatchObject({ hostId: survivor, players: [{ id: survivor }] });
    expect(JSON.stringify(state)).not.toContain('Hidden Name');
  }
});

it('scrubs many async matches in one pass with the same result as the per-match rules', async () => {
  now += 60_000;
  const removed = await profile('Removed');
  const survivor = await profile('Survivor');
  const match = async (hostId: string, guestId: string | null, roundCount: number) => {
    const id = randomUUID();
    await db.db.insert(matches).values({
      id,
      hostId,
      guestId,
      mode: 'challenge',
      gameId: 'counting-boxes',
      rulesVersion: 1,
      inviteToken: randomUUID(),
      expiresAt: now + 1,
      createdAt: now,
    });
    if (roundCount)
      await db.db.insert(rounds).values(
        Array.from({ length: roundCount }, (_, i) => ({
          matchId: id,
          number: i + 1,
          seed: randomUUID(),
        })),
      );
    return id;
  };
  const attempt = (
    matchId: string,
    round: number,
    playerId: string,
    submitted: boolean,
    score: number | null,
  ) =>
    db.db.insert(attempts).values({
      matchId,
      round,
      playerId,
      startedAt: now,
      displayUntil: now + 1,
      deadline: now + 2,
      submittedAt: submitted ? now + 1 : null,
      submissionId: randomUUID(),
      answer: 731,
      // Migration 0013 requires an open attempt to carry no score, verdict or timeout.
      ...(submitted
        ? { score, correct: true, timedOut: false }
        : { score: null, correct: null, timedOut: null }),
    });

  // Shared with a surviving guest: kept, the deleted side becomes a per-match alias.
  const shared: string[] = [];
  for (let i = 0; i < 24; i++) {
    const id = i % 2 ? await match(survivor, removed, 3) : await match(removed, survivor, 3);
    await attempt(id, 1, removed, true, 10 + i); // settled score survives
    await attempt(id, 2, removed, false, null); // an open attempt settles as a timeout
    for (const round of [1, 2, 3]) await attempt(id, round, survivor, true, round);
    shared.push(id);
  }
  // A match with no rounds yet still hands the slot to an alias.
  shared.push(await match(survivor, removed, 0));
  // Pending invites and matches against an earlier deletion's alias disappear entirely.
  const dropped: string[] = [];
  const aliasOpponents: string[] = [];
  for (let i = 0; i < 8; i++) {
    const pending = await match(removed, null, 1);
    await attempt(pending, 1, removed, true, 5);
    const alias = await profile('Deleted player', true);
    const settled = await match(i % 2 ? alias : removed, i % 2 ? removed : alias, 2);
    await attempt(settled, 1, alias, true, 1);
    await attempt(settled, 1, removed, true, 2);
    dropped.push(pending, settled);
    aliasOpponents.push(alias);
  }
  const survivorBefore = await db.db
    .select()
    .from(attempts)
    .where(and(inArray(attempts.matchId, shared), eq(attempts.playerId, survivor)));

  await deletion.begin(removed, randomUUID());

  expect(await residue(removed)).toEqual(clean);
  expect(await db.db.select().from(matches).where(inArray(matches.id, dropped))).toEqual([]);
  expect(await db.db.select().from(rounds).where(inArray(rounds.matchId, dropped))).toEqual([]);
  expect(await db.db.select().from(attempts).where(inArray(attempts.matchId, dropped))).toEqual([]);
  expect(await db.db.select().from(profiles).where(inArray(profiles.id, aliasOpponents))).toEqual(
    [],
  );

  const kept = await db.db.select().from(matches).where(inArray(matches.id, shared));
  expect(kept).toHaveLength(shared.length);
  const aliases = new Set(kept.map((row) => row.guestId!));
  expect(aliases.size).toBe(shared.length); // never correlated across matches
  for (const row of kept) expect(row).toMatchObject({ hostId: survivor, inviteToken: null });
  const aliasRows = await db.db
    .select()
    .from(profiles)
    .where(inArray(profiles.id, [...aliases]));
  expect(aliasRows).toHaveLength(shared.length);
  for (const row of aliasRows)
    expect(row).toMatchObject({ name: 'Deleted player', createdAt: 0, isMatchAlias: true });

  const after = await db.db.select().from(attempts).where(inArray(attempts.matchId, shared));
  expect(after.filter((row) => row.playerId === survivor)).toEqual(
    expect.arrayContaining(survivorBefore),
  );
  const anonymous = after.filter((row) => row.playerId !== survivor);
  expect(anonymous).toHaveLength(24 * 3);
  for (const row of anonymous) {
    const index = shared.indexOf(row.matchId);
    expect(row.playerId).toBe(kept.find((entry) => entry.id === row.matchId)!.guestId);
    expect(row).toEqual({
      matchId: row.matchId,
      round: row.round,
      playerId: row.playerId,
      startedAt: 0,
      displayUntil: 0,
      deadline: null,
      submittedAt: 0,
      submissionId: null,
      answer: null,
      ...(row.round === 1
        ? { score: 10 + index, correct: true, timedOut: false }
        : { score: 0, correct: false, timedOut: true }),
    });
  }
});

it('locates rooms for account deletion without a text scan; only backup restore casts rooms', async () => {
  now += 60_000;
  const removed = await profile('Removed');
  const survivor = await profile('Survivor');
  const shared = await live.create(survivor, { experienceVersion: 5 });
  await live.join(shared.code, removed, 5);
  const abandoned = await live.create(removed, { experienceVersion: 5 });
  await live.command(abandoned.code, removed, { action: 'leave', matchNumber: 1 });
  const issued = vi.spyOn(PgDialect.prototype, 'sqlToQuery');
  const statements = () =>
    issued.mock.results.map((result) => (result.value as { sql: string }).sql);
  try {
    await deletion.begin(removed, randomUUID());
    const fromBegin = statements(); // before residue(), which itself scans as text
    expect(fromBegin.some((text) => text.includes(`->>'hostId' =`))).toBe(true);
    expect(fromBegin.some((text) => text.includes(`? 'rematchCode'`))).toBe(true);
    for (const text of fromBegin) expect(text).not.toMatch(/strpos|::text/);
    expect(await residue(removed)).toEqual(clean);

    // Sanity check that the spy sees the restore path's exhaustive scan.
    issued.mockClear();
    const restored = await profile('Restored');
    await live.create(restored, { experienceVersion: 5 });
    const ledger = [{ guestDigest: guestDigest(restored), receiptDigest: null }];
    expect(await new AccountDeletion(db.db, live, undefined, () => now).reconcile(ledger)).toBe(1);
    expect(statements().some((text) => text.includes('strpos'))).toBe(true);
    expect(await residue(restored)).toEqual(clean);
  } finally {
    issued.mockRestore();
  }
});

it('matches the index expressions exactly, so the planner can answer both lookups from indexes', async () => {
  const plan = (query: ReturnType<typeof sql>) =>
    db.db.transaction(async (tx) => {
      // Tiny test tables favour a sequential scan; disabling it shows whether an index applies at all.
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const rows = await readRows<Record<string, string>>(tx as never, sql`EXPLAIN ${query}`);
      return rows.map((row) => Object.values(row)[0]).join('\n');
    });
  const rooms = await plan(sql`SELECT id FROM ${liveRooms} WHERE ${guestRoomLookup(randomUUID())}`);
  expect(rooms).toContain('live_rooms_safety_members');
  expect(rooms).toContain('live_rooms_host');
  expect(rooms).toContain('live_rooms_kicked_players');
  expect(rooms).not.toContain('Seq Scan');
  const links = await plan(
    sql`SELECT id FROM ${liveRooms} WHERE ${rematchLinkLookup(['ABCDEF', 'GHJKLM'])}`,
  );
  expect(links).toContain('live_rooms_rematch_code');
  expect(links).not.toContain('Seq Scan');
});
