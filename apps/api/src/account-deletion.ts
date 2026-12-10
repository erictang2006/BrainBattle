import { randomUUID } from 'node:crypto';
import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import {
  attempts,
  guestDeletions,
  guestDigest,
  liveRooms,
  lockGuestData,
  matches,
  profiles,
  rounds,
  type Database,
  type Transaction,
} from '@brain/db';
import { AppError } from './service.js';
import { retireAvatarRecords, retireRestoredAvatars } from './avatar-records.js';
import { LiveService } from './live-service.js';
import { z } from 'zod';

type Deletion = typeof guestDeletions.$inferSelect;
type DeleteUser = (id: string) => Promise<void>;
const retryDelay = 60_000;
const digestFormat = z.string().regex(/^[0-9a-f]{64}$/);
export const deletionLedger = z
  .object({
    version: z.literal(1),
    entries: z.array(
      z.object({ guestDigest: digestFormat, receiptDigest: digestFormat.nullable() }).strict(),
    ),
  })
  .strict();
type LedgerEntry = z.infer<typeof deletionLedger>['entries'][number];

const uuidFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// One text parameter per array keeps statements valid for any number of matches;
// expanding each ID into its own placeholder would hit the 65,535-parameter limit.
function uuids(values: string[]) {
  for (const value of values) if (!uuidFormat.test(value)) throw new Error('Expected a UUID.');
  return sql`${`{${values.join(',')}}`}::uuid[]`;
}

/**
 * Removes the guest from asynchronous matches with a fixed number of statements,
 * however many matches they played. Per match, the rules are unchanged:
 * - no surviving opponent (pending invite, or an earlier deletion's alias): the
 *   match, its rounds and attempts, and that alias profile are deleted;
 * - otherwise the survivor becomes host and a fresh per-match alias takes the
 *   guest's slot with one settled attempt per round, keeping only the score of an
 *   already-submitted answer (no raw answer, submission ID or timing).
 */
async function scrubMatches(tx: Transaction, id: string) {
  const shared = await tx
    .select({ id: matches.id, hostId: matches.hostId, guestId: matches.guestId })
    .from(matches)
    .where(or(eq(matches.hostId, id), eq(matches.guestId, id)));
  const opponentOf = (match: (typeof shared)[number]) =>
    match.hostId === id ? match.guestId : match.hostId;
  const opponentIds = [...new Set(shared.map(opponentOf).filter((value) => value !== null))];
  const opponents = new Map(
    opponentIds.length
      ? (
          await tx
            .select({ id: profiles.id, isMatchAlias: profiles.isMatchAlias })
            .from(profiles)
            .where(sql`${profiles.id} = ANY(${uuids(opponentIds)})`)
        ).map((row) => [row.id, row])
      : [],
  );
  const dropped: string[] = [];
  const staleAliases: string[] = [];
  const kept: { match: string; survivor: string; alias: string }[] = [];
  for (const match of shared) {
    const opponent = opponentOf(match);
    const remaining = opponent ? opponents.get(opponent) : undefined;
    if (!remaining || remaining.isMatchAlias) {
      dropped.push(match.id);
      if (remaining) staleAliases.push(remaining.id);
    } else kept.push({ match: match.id, survivor: remaining.id, alias: randomUUID() });
  }

  if (dropped.length) {
    // Children first: none of these foreign keys cascade.
    await tx.delete(attempts).where(sql`${attempts.matchId} = ANY(${uuids(dropped)})`);
    await tx.delete(rounds).where(sql`${rounds.matchId} = ANY(${uuids(dropped)})`);
    await tx.delete(matches).where(sql`${matches.id} = ANY(${uuids(dropped)})`);
    if (staleAliases.length)
      await tx.delete(profiles).where(sql`${profiles.id} = ANY(${uuids(staleAliases)})`);
  }

  if (kept.length) {
    const keptMatches = uuids(kept.map((entry) => entry.match));
    const keptAliases = uuids(kept.map((entry) => entry.alias));
    const keptSurvivors = uuids(kept.map((entry) => entry.survivor));
    await tx.execute(sql`
      INSERT INTO ${profiles} (id, name, created_at, is_match_alias)
      SELECT alias, 'Deleted player', 0, true FROM unnest(${keptAliases}) AS alias`);
    // Preserve the surviving guest's match and allow new rounds under the original rules.
    // The other side is settled, with historical scores and no raw answer, UUID or timing.
    // Must read the guest's attempts before they are deleted below.
    await tx.execute(sql`
      INSERT INTO ${attempts}
        (match_id, round, player_id, started_at, display_until, submitted_at, score, correct, timed_out)
      SELECT r.match_id, r.number, k.alias, 0, 0, 0,
        COALESCE(p.score, 0), COALESCE(p.correct, false), COALESCE(p.timed_out, true)
      FROM unnest(${keptMatches}, ${keptAliases}) AS k(match_id, alias)
      JOIN ${rounds} r ON r.match_id = k.match_id
      LEFT JOIN ${attempts} p ON p.match_id = r.match_id AND p.round = r.number
        AND p.player_id = ${id}::uuid AND p.submitted_at IS NOT NULL`);
    await tx
      .delete(attempts)
      .where(and(sql`${attempts.matchId} = ANY(${keptMatches})`, eq(attempts.playerId, id)));
    await tx.execute(sql`
      UPDATE ${matches} AS m SET host_id = k.survivor, guest_id = k.alias, invite_token = NULL
      FROM unnest(${keptMatches}, ${keptSurvivors}, ${keptAliases}) AS k(match_id, survivor, alias)
      WHERE m.id = k.match_id`);
  }
  await tx.delete(profiles).where(eq(profiles.id, id));
}

export class AccountDeletion {
  constructor(
    private db: Database,
    private live: LiveService,
    private deleteProviderUser: DeleteUser | undefined,
    private now = Date.now,
    private erasePhotos?: (ownerId: string) => Promise<boolean>,
  ) {}

  async receipt(value: string) {
    const [entry] = await this.db
      .select()
      .from(guestDeletions)
      .where(eq(guestDeletions.receiptDigest, guestDigest(value)));
    return entry;
  }
  async revokedSession(id: string) {
    const [entry] = await this.db
      .select()
      .from(guestDeletions)
      .where(eq(guestDeletions.guestDigest, guestDigest(id)));
    return entry;
  }

  async begin(id: string, receipt: string) {
    if (!this.deleteProviderUser)
      throw new AppError(503, 'Account deletion is temporarily unavailable. Please try again.');
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx, true);
      const digest = guestDigest(id);
      const receiptDigest = guestDigest(receipt);
      const [existing] = await tx
        .select()
        .from(guestDeletions)
        .where(eq(guestDeletions.guestDigest, digest));
      if (existing) {
        return { entry: existing, rooms: [] };
      }
      const [entry] = await tx
        .insert(guestDeletions)
        .values({
          guestDigest: digest,
          receiptDigest,
          pendingUserId: id,
          requestedAt: this.now(),
          nextAttemptAt: this.now(),
        })
        .onConflictDoNothing()
        .returning();
      if (!entry) throw new AppError(409, 'This deletion reference is already in use.');
      await retireAvatarRecords(tx, id, this.now());
      await scrubMatches(tx, id);
      const rooms = await this.live.scrubGuest(tx, id, 'indexed');
      return { entry, rooms };
    });
  }

  async process(entry: Deletion) {
    if (entry.completedAt !== null) return true;
    if (!this.deleteProviderUser || !entry.pendingUserId) return false;
    const now = this.now();
    // A lease bounds immediate retries. If a process dies after the upstream
    // call, the next worker may repeat the same idempotent hard-delete.
    const [claimed] = await this.db
      .update(guestDeletions)
      .set({ nextAttemptAt: now + retryDelay })
      .where(
        and(
          eq(guestDeletions.guestDigest, entry.guestDigest),
          isNull(guestDeletions.completedAt),
          lte(guestDeletions.nextAttemptAt, now),
        ),
      )
      .returning();
    if (!claimed) {
      const [current] = await this.db
        .select({ completedAt: guestDeletions.completedAt })
        .from(guestDeletions)
        .where(eq(guestDeletions.guestDigest, entry.guestDigest));
      return current?.completedAt != null;
    }
    try {
      if (this.erasePhotos && !(await this.erasePhotos(entry.pendingUserId))) return false;
      await this.deleteProviderUser(entry.pendingUserId);
    } catch {
      return false;
    }
    await this.db
      .update(guestDeletions)
      .set({ completedAt: this.now(), pendingUserId: null, nextAttemptAt: 0 })
      .where(eq(guestDeletions.guestDigest, entry.guestDigest));
    return true;
  }

  async retryPending() {
    if (!this.deleteProviderUser) return;
    const due = await this.db
      .select()
      .from(guestDeletions)
      .where(and(isNull(guestDeletions.completedAt), lte(guestDeletions.nextAttemptAt, this.now())))
      .orderBy(guestDeletions.nextAttemptAt)
      .limit(10);
    for (const entry of due) await this.process(entry);
  }

  // Run before opening a restored database to clients. The authoritative
  // ledger includes only deletions whose provider step has also completed.
  async reconcile(entries: LedgerEntry[]) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx, true);
      await retireRestoredAvatars(tx, this.now());
      const digests = new Set(entries.map((entry) => entry.guestDigest));
      const ids = new Set<string>();
      for (const { id } of await tx.select({ id: profiles.id }).from(profiles))
        if (digests.has(guestDigest(id))) ids.add(id);
      // A departed lobby host or legacy JSON reference can outlive a profile row.
      const referenced = await tx.selectDistinct({ id: sql<string>`m[1]` }).from(sql`
        ${liveRooms}, regexp_matches(${liveRooms.state}::text,
          '"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"', 'g') m
      `);
      for (const { id } of referenced) if (digests.has(guestDigest(id))) ids.add(id);

      for (const entry of entries)
        await tx
          .insert(guestDeletions)
          .values({
            ...entry,
            requestedAt: this.now(),
            nextAttemptAt: 0,
            completedAt: this.now(),
          })
          .onConflictDoUpdate({
            target: guestDeletions.guestDigest,
            set: {
              pendingUserId: null,
              nextAttemptAt: 0,
              completedAt: this.now(),
              receiptDigest: entry.receiptDigest,
            },
          });
      for (const id of ids) {
        await scrubMatches(tx, id);
        // Restore is the one path that keeps the full text scan: coverage over latency.
        await this.live.scrubGuest(tx, id, 'exhaustive');
      }
      return ids.size;
    });
  }
}
