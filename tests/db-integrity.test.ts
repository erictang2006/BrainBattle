import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { guestEnrollments, openDatabase, requiredMigration } from '@brain/db';
import { AppError, isUniqueViolation } from '../apps/api/src/errors.js';
import { GameService } from '../apps/api/src/service.js';
import { GuestEnrollment } from '../apps/api/src/guest-enrollment.js';

const dropped = [
  'live_rooms_running_code', 'live_rooms_housekeeping_order', 'matches_host', 'matches_guest',
  'matches_guest_deletion_host', 'matches_guest_deletion_guest',
];
const kept = ['matches_host_recency', 'matches_guest_recency', 'live_rooms_due', 'live_rooms_history_recency', 'attempts_player_matches'];
const files = [
  '0001_initial', '0002_live_rooms', '0003_untimed_answers', '0004_ten_rounds', '0005_avatars',
  '0006_private_tables', '0007_running_room_index', '0008_room_housekeeping_index', '0009_guest_deletions',
  '0010_guest_safety', '0011_room_deadlines_and_allocations', '0012_photo_avatars',
];

let db: Awaited<ReturnType<typeof openDatabase>>;
let now = 1_810_000_000_000;
beforeAll(async () => { db = await openDatabase(); });
afterAll(async () => { await db?.close(); });

const rows = async (query: ReturnType<typeof sql>) => (await db.db.execute(query)).rows as Record<string, unknown>[];
async function expectRejected(work: Promise<unknown>, pattern: RegExp | string) {
  const error = await work.then(() => undefined, (e: unknown) => e);
  const messages: string[] = [];
  for (let e: any = error; e && messages.length < 4; e = e.cause) messages.push(String(e.message));
  expect(error, 'expected the statement to be rejected').toBeDefined();
  expect(messages.join(' | ')).toMatch(pattern);
}
async function seedMatch(playerId: string, matchId = randomUUID()) {
  await db.db.execute(sql`INSERT INTO profiles (id, name, created_at) VALUES (${playerId}, 'Integrity', 1) ON CONFLICT DO NOTHING`);
  await db.db.execute(sql`INSERT INTO matches (id, host_id, mode, game_id, rules_version, expires_at, created_at)
    VALUES (${matchId}, ${playerId}, 'solo', 'counting-boxes', 4, 9, 1)`);
  await db.db.execute(sql`INSERT INTO rounds (match_id, number, seed) VALUES (${matchId}, 1, 's'), (${matchId}, 2, 's')`);
  return matchId;
}

it('applies on a fresh database, journals the latest version, drops unused indexes and keeps the recency indexes', async () => {
  expect(requiredMigration).toBe(14);
  expect((await rows(sql`SELECT max(version)::int AS v, count(*)::int AS n FROM brain_migrations`))[0]).toEqual({ v: 14, n: 14 });
  const present = (await rows(sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).map((r) => r.indexname);
  for (const name of dropped) expect(present).not.toContain(name);
  for (const name of [...kept, 'live_rooms_code_key', 'attempt_submission_id']) expect(present).toContain(name);
  const journal = (await rows(sql`SELECT relrowsecurity FROM pg_class WHERE relname = 'brain_migrations'`))[0];
  expect(journal.relrowsecurity).toBe(true);
});

it('0014 adds the live-room host and rematch-link lookups used by account deletion', async () => {
  const defs = Object.fromEntries((await rows(sql`SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'live_rooms'`)).map((r) => [r.indexname, String(r.indexdef)]));
  expect(defs.live_rooms_host).toContain("btree (((state ->> 'hostId'::text)))");
  expect(defs.live_rooms_rematch_code).toMatch(/btree \(\(\(state ->> 'rematchCode'::text\)\)\) WHERE \(state \? 'rematchCode'::text\)$/);
  expect(defs.live_rooms_safety_members).toContain("state -> 'players'");
});

it('upgrades a database already at 0012 and keeps existing player data, even inconsistent legacy rows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-integrity-'));
  const path = join(directory, 'postgres');
  const legacy = new PGlite(path);
  const [p, m] = [randomUUID(), randomUUID()];
  try {
    await legacy.exec('CREATE TABLE brain_migrations(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const [index, file] of files.entries()) {
      await legacy.exec(await readFile(new URL(`../packages/db/migrations/${file}.sql`, import.meta.url), 'utf8'));
      await legacy.query('INSERT INTO brain_migrations(version) VALUES ($1)', [index + 1]);
    }
    await legacy.query("INSERT INTO profiles(id,name,created_at) VALUES ($1,'Legacy Player',1)", [p]);
    await legacy.query("INSERT INTO matches(id,host_id,mode,game_id,rules_version,expires_at,created_at) VALUES ($1,$2,'solo','g',1,9,1)", [m, p]);
    await legacy.query("INSERT INTO rounds(match_id,number,seed) VALUES ($1,1,'s'),($1,2,'s')", [m]);
    // Pre-existing rows that the new CHECK would reject must not block the upgrade.
    await legacy.query('INSERT INTO attempts(match_id,round,player_id,started_at,display_until,deadline,submitted_at) VALUES ($1,1,$2,1,1,2,5)', [m, p]);
    await legacy.query("INSERT INTO player_reports(id,reporter_id,target_id,context_id,context_kind,category,created_at) VALUES ($1,$2,$3,$4,'match','avatar',1)",
      [randomUUID(), p, p === m ? randomUUID() : (await (async () => { const o = randomUUID(); await legacy.query("INSERT INTO profiles(id,name,created_at) VALUES ($1,'Other',1)", [o]); return o; })()), m]);
  } finally {
    await legacy.close();
  }
  const upgraded = await openDatabase({ directory: path });
  try {
    const q = async (query: ReturnType<typeof sql>) => (await upgraded.db.execute(query)).rows as Record<string, unknown>[];
    expect((await q(sql`SELECT version FROM brain_migrations ORDER BY version DESC LIMIT 1`))[0]).toEqual({ version: 14 });
    expect(await q(sql`SELECT name FROM profiles WHERE id = ${p}`)).toEqual([{ name: 'Legacy Player' }]);
    expect(await q(sql`SELECT submitted_at::int AS s, score FROM attempts WHERE match_id = ${m}`)).toEqual([{ s: 5, score: null }]);
    expect((await q(sql`SELECT count(*)::int AS n FROM player_reports`))[0]).toEqual({ n: 1 });
    const present = (await q(sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)).map((r) => r.indexname);
    for (const name of dropped) expect(present).not.toContain(name);
    for (const name of kept) expect(present).toContain(name);
    expect(await q(sql`SELECT convalidated FROM pg_constraint WHERE conname IN ('attempts_settled_together','player_reports_avatar_evidence')`))
      .toEqual([{ convalidated: false }, { convalidated: false }]);
  } finally {
    await upgraded.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('rejects a partly settled attempt, and any change to a settled attempt', async () => {
  const player = randomUUID();
  const match = await seedMatch(player);
  await expectRejected(db.db.execute(sql`INSERT INTO attempts(match_id,round,player_id,started_at,display_until,deadline,submitted_at)
    VALUES (${match},1,${player},1,1,2,5)`), /attempts_settled_together/);
  await db.db.execute(sql`INSERT INTO attempts(match_id,round,player_id,started_at,display_until,deadline) VALUES (${match},1,${player},1,1,2)`);
  // Settling an open attempt is the normal path.
  await db.db.execute(sql`UPDATE attempts SET answer = 3, submitted_at = 5, score = 100, correct = true, timed_out = false
    WHERE match_id = ${match} AND round = 1 AND player_id = ${player}`);
  for (const change of [sql`submitted_at = 6`, sql`score = 1`, sql`answer = 4`, sql`correct = false`, sql`timed_out = true`, sql`answer = NULL`]) {
    await expectRejected(db.db.execute(sql`UPDATE attempts SET ${change} WHERE match_id = ${match} AND round = 1`), /settled attempt cannot be changed/);
  }
  // Unrelated no-op writes and deletion (account deletion) still work.
  await db.db.execute(sql`UPDATE attempts SET score = score WHERE match_id = ${match}`);
  await db.db.execute(sql`DELETE FROM attempts WHERE match_id = ${match}`);
  expect(await rows(sql`SELECT 1 FROM attempts WHERE match_id = ${match}`)).toEqual([]);
});

it('requires evidence on new avatar reports only', async () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const match = await seedMatch(a);
  await db.db.execute(sql`INSERT INTO profiles (id, name, created_at) VALUES (${b}, 'Target', 1)`);
  const report = (category: string, evidence: string | null) => db.db.execute(sql`
    INSERT INTO player_reports (id, reporter_id, target_id, context_id, context_kind, category, evidence_avatar_id, created_at)
    VALUES (${randomUUID()}, ${a}, ${b}, ${match}, 'match', ${category}, ${evidence}, 1)`);
  await expectRejected(report('avatar', null), /player_reports_avatar_evidence/);
  await report('avatar', randomUUID());
  await report('abuse', null);
});

it('maps a cross-match submission ID collision to 409 instead of 500', async () => {
  const service = new GameService(db.db, 'http://localhost', () => now);
  const player = randomUUID();
  await service.profile(player);
  const first = await service.create(player, 'solo');
  const other = await service.create(player, 'solo');
  const started = await service.start(first.id, player, 1);
  await service.start(other.id, player, 1);
  const submission = randomUUID();
  // Simulate a request in another match that claims the ID after the application's pre-check.
  await db.db.execute(sql.raw(`
    CREATE OR REPLACE FUNCTION race_claim() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE attempts SET submission_id = '${submission}'
        WHERE match_id = '${other.id}' AND player_id = '${player}' AND round = 1;
      RETURN NEW; END $$`));
  await db.db.execute(sql.raw(`
    CREATE TRIGGER race_claim BEFORE UPDATE ON attempts FOR EACH ROW
      WHEN (OLD.match_id = '${first.id}' AND OLD.submitted_at IS NULL) EXECUTE FUNCTION race_claim()`));
  now = started.rounds[0].displayUntil!;
  try {
    const error = await service.submit(first.id, player, 1, 0, submission).then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(409);
  } finally {
    await db.db.execute(sql`DROP TRIGGER race_claim ON attempts`);
  }
  // The failed submit rolled back, so the attempt is still open and can be retried with a fresh ID.
  expect((await service.submit(first.id, player, 1, 0, randomUUID())).rounds[0].attempt).toMatchObject({ timedOut: false });
});

it('recognises wrapped unique violations only', () => {
  expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true);
  expect(isUniqueViolation({ code: '23505' })).toBe(true);
  expect(isUniqueViolation({ code: '23503' })).toBe(false);
  expect(isUniqueViolation(new Error('x'))).toBe(false);
});

it('returns the stored enrollment when the proof was already committed', async () => {
  const service = new GameService(db.db, 'http://localhost', () => now);
  const [winner, loser] = [randomUUID(), randomUUID()];
  const enrollment = (guestId: string, ciphertext: string) =>
    ({ proofDigest: 'f'.repeat(64), guestId, sessionCiphertext: ciphertext, expiresAt: now + 1000 });
  const first = await service.commitEnrollment(winner, 'Winner', enrollment(winner, 'winner-session'));
  expect(first).toMatchObject({ created: true, profile: { id: winner, name: 'Winner' } });
  const second = await service.commitEnrollment(loser, 'Loser', enrollment(loser, 'loser-session'));
  expect(second).toMatchObject({ created: false, enrollment: { guestId: winner, sessionCiphertext: 'winner-session' } });
  expect(await rows(sql`SELECT count(*)::int AS n FROM guest_enrollments WHERE proof_digest = ${'f'.repeat(64)}`)).toEqual([{ n: 1 }]);
  // The losing attempt leaves no orphan profile behind.
  expect(await rows(sql`SELECT 1 FROM profiles WHERE id = ${loser}`)).toEqual([]);
  expect(guestEnrollments.proofDigest.name).toBe('proof_digest');
});

it('discards the provider user that lost a cross-instance enrollment race and serves the winner', async () => {
  const service = new GameService(db.db, 'http://localhost', () => now);
  const discarded: string[] = [];
  const secret = randomUUID();
  const enrollment = new GuestEnrollment(db.db, service, secret, () => now, async (id) => { discarded.push(id); });
  const other = new GuestEnrollment(db.db, service, secret, () => now);
  const proof = randomUUID();
  const [winnerId, loserId] = [randomUUID(), randomUUID()];
  // The other instance commits while this instance is still creating its provider user.
  const result = await enrollment.start(proof, 'native', async () => {
    await other.start(proof, 'native', async () => ({ localId: winnerId }), 'Winner');
    return { localId: loserId };
  }, 'Loser');
  expect(result.session).toEqual({ localId: winnerId });
  expect(result.profile).toMatchObject({ id: winnerId, name: 'Winner' });
  expect(discarded).toEqual([loserId]);
  expect(await rows(sql`SELECT 1 FROM profiles WHERE id = ${loserId}`)).toEqual([]);
});
