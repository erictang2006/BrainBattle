import { PGlite } from '@electric-sql/pglite';
import { drizzle as embeddedDrizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { drizzle as postgresDrizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { createHash } from 'node:crypto';
import { eq, sql, type SQL } from 'drizzle-orm';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { checkServerIdentity, type PeerCertificate } from 'node:tls';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';
import { lockDirectory } from './directory-lock.js';
export * from './schema.js';
export type Database = PgliteDatabase<typeof schema>;
export async function readRows<T extends Record<string, unknown>>(db: Database | Transaction, query: SQL): Promise<T[]> {
  const result = await db.execute<T>(query);
  // The direct driver returns a RowList and PGlite returns a result envelope.
  return (Array.isArray(result) ? result : result.rows) as T[];
}
export const requiredMigration = 16;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export function guestDigest(id: string) {
  return createHash('sha256').update(id.toLowerCase()).digest('hex');
}

export async function isGuestDeleted(db: Database | Transaction, id: string) {
  const [entry] = await db.select({ id: schema.guestDeletions.guestDigest })
    .from(schema.guestDeletions).where(eq(schema.guestDeletions.guestDigest, guestDigest(id)));
  return !!entry;
}

// Lock order. Every transaction acquires in this order, which rules out
// deadlocks between them:
//   1. The global guest-data fence (184051, 1), via lockGuestData. Every write
//      takes it shared. Only account deletion and the restore reconcile take it
//      exclusively, because they rewrite every reference to a guest and must
//      fence all writers. A waiting exclusive request queues every new shared
//      one, so nothing a guest can trigger at will may take it exclusively.
//   2. Per-guest locks (184053, hashtext(id)), via lockGuests, in ascending key
//      order. Safety and avatar-retirement writes take them exclusively for each
//      guest they change. A write that pairs its caller with other players
//      (room join, room rematch, challenge claim) takes its caller's key shared,
//      so it cannot interleave with a block or restriction of that caller.
//   3. Row locks on live_rooms and matches, in ascending id when a transaction
//      locks several rows of one table, matches before live_rooms.
// Allocation locks (184051, 5) and (184052, guest) come after steps 1 and 2 and are
// never held while waiting for a step 2 lock.
// Writes that create guest-owned state a restriction must see (room or challenge
// creation, challenge rematch, enrollment) also take their caller's key shared.

// Acquire before taking any row lock or reading data that a write may copy.
export async function lockGuestData(tx: Transaction, exclusive = false) {
  await tx.execute(exclusive
    ? sql`select pg_advisory_xact_lock(184051, 1)`
    : sql`select pg_advisory_xact_lock_shared(184051, 1)`);
}

/** Caller holds the shared guest-data fence. Hash collisions only add serialization. */
export async function lockGuests(tx: Transaction, ids: readonly string[], exclusive: boolean) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  // Sort by the lock key itself, not the ID, so colliding hashes keep one global order.
  const keys = unique.length === 1 ? [sql`hashtext(${unique[0]}::text)`] : (await readRows<{ key: number }>(tx, sql`
    select distinct hashtext(id) as key from (values ${sql.join(unique.map((id) => sql`(${id}::text)`), sql`, `)})
      as guest(id) order by key`)).map(({ key }) => sql`${Number(key)}::int4`);
  for (const key of keys)
    await tx.execute(exclusive
      ? sql`select pg_advisory_xact_lock(184053, ${key})`
      : sql`select pg_advisory_xact_lock_shared(184053, ${key})`);
}

export const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const journal =
  'CREATE TABLE IF NOT EXISTS brain_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())';
// Protect the journal in the same statement batch that creates it, so it is never exposed on first boot.
const protectJournal = `DO $$
DECLARE client_role text;
BEGIN
  ALTER TABLE brain_migrations ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON brain_migrations FROM PUBLIC;
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON public.brain_migrations FROM %I', client_role);
  END LOOP;
END $$`;
// A local prerelease build used version 13 for avatar retirement. Detect that
// schema shape and apply the missing integrity SQL without duplicating its journal row.
const needsIntegrityRepair = `SELECT
  to_regclass('public.photo_avatars') IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.attempts'::regclass AND conname = 'attempts_settled_together'
  ) AS needed`;
export function databaseEnvironment(env: NodeJS.ProcessEnv) {
  const production = env.NODE_ENV === 'production' || env.RENDER === 'true';
  if (production && !env.DATABASE_URL) throw new Error('Production requires DATABASE_URL.');
  return {
    production,
    url: env.DATABASE_URL,
    directory: env.PGLITE_DIRECTORY ?? '.data/brain-battle',
    tls: production ? { caFile: env.DATABASE_CA_FILE } : undefined,
  };
}

export async function openDatabase(options: { url?: string; directory?: string; tls?: { caFile?: string }; migrate?: boolean } = {}) {
  const migrations = options.migrate === false ? [] : await Promise.all(
    [
      '0001_initial.sql',
      '0002_live_rooms.sql',
      '0003_untimed_answers.sql',
      '0004_ten_rounds.sql',
      '0005_avatars.sql',
      '0006_private_tables.sql',
      '0007_running_room_index.sql',
      '0008_room_housekeeping_index.sql',
      '0009_guest_deletions.sql',
      '0010_guest_safety.sql',
      '0011_room_deadlines_and_allocations.sql',
      '0012_photo_avatars.sql',
      '0013_integrity_and_index_cleanup.sql',
      '0014_live_room_deletion_lookups.sql',
      '0015_retire_photo_avatars.sql',
      '0016_solo_runs.sql',
    ].map(async (file, index) => ({
      version: index + 1,
      sql: await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8'),
    })),
  );
  if (options.url) {
    const ca = options.tls?.caFile && await readFile(options.tls.caFile, 'utf8');
    let hostname: string | undefined;
    if (options.tls) {
      const address = URL.parse(options.url);
      if (!address?.hostname || !['postgres:', 'postgresql:'].includes(address.protocol))
        throw new Error('Verified database TLS requires a PostgreSQL URL with a hostname.');
      hostname = address.hostname.replace(/^\[|\]$/g, '');
    }
    const client = postgres(options.url, {
      max: 10,
      onnotice: () => {},
      prepare: false,
      connect_timeout: 8,
      ...(hostname && { ssl: {
        rejectUnauthorized: true,
        ...(ca && { ca }),
        // Verify the URL host even when the driver omits SNI for a numeric address.
        checkServerIdentity: (_servername: string, certificate: PeerCertificate) =>
          checkServerIdentity(hostname, certificate),
      } }),
    });
    // Drizzle's query builder is shared; both drivers use the same PostgreSQL schema and SQL.
    const db = postgresDrizzle(client, { schema }) as unknown as Database;
    try {
      if (options.migrate === false) return { db, close: () => client.end() };
      await client.begin(async (tx) => {
        await tx.unsafe(journal);
        await tx.unsafe(protectJournal);
        await tx.unsafe('LOCK TABLE brain_migrations IN EXCLUSIVE MODE');
        for (const migration of migrations) {
          const applied =
            await tx`SELECT version FROM brain_migrations WHERE version = ${migration.version}`;
          if (!applied.length) {
            await tx.unsafe(migration.sql);
            await tx`INSERT INTO brain_migrations (version) VALUES (${migration.version})`;
          } else if (migration.version === 13 && (await tx.unsafe(needsIntegrityRepair))[0]?.needed) {
            await tx.unsafe(migration.sql);
          }
        }
      });
      return { db, close: () => client.end() };
    } catch (error) {
      await client.end({ timeout: 1 });
      throw error;
    }
  }
  if (options.directory) await mkdir(dirname(options.directory), { recursive: true });
  const release = options.directory ? await lockDirectory(options.directory) : async () => {};
  const client = new PGlite(options.directory);
  try {
    await client.transaction(async (tx) => {
      await tx.exec(journal);
      await tx.exec(protectJournal);
      for (const migration of migrations) {
        const applied = await tx.query('SELECT version FROM brain_migrations WHERE version = $1', [
          migration.version,
        ]);
        if (!applied.rows.length) {
          await tx.exec(migration.sql);
          await tx.query('INSERT INTO brain_migrations (version) VALUES ($1)', [migration.version]);
        } else if (migration.version === 13 && (await tx.query<{ needed: boolean }>(needsIntegrityRepair)).rows[0]?.needed) {
          await tx.exec(migration.sql);
        }
      }
    });
    return {
      db: embeddedDrizzle(client, { schema }),
      close: async () => {
        try {
          await client.close();
        } finally {
          await release();
        }
      },
    };
  } catch (error) {
    await release();
    throw error;
  }
}
