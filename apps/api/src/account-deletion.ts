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

async function scrubMatches(tx: Transaction, id: string) {
  const shared = await tx
    .select()
    .from(matches)
    .where(or(eq(matches.hostId, id), eq(matches.guestId, id)));
  for (const match of shared) {
    const opponent = match.hostId === id ? match.guestId : match.hostId;
    const [remaining] = opponent
      ? await tx.select().from(profiles).where(eq(profiles.id, opponent))
      : [];
    if (!remaining || remaining.isMatchAlias) {
      await tx.delete(attempts).where(eq(attempts.matchId, match.id));
      await tx.delete(rounds).where(eq(rounds.matchId, match.id));
      await tx.delete(matches).where(eq(matches.id, match.id));
      if (remaining?.isMatchAlias) await tx.delete(profiles).where(eq(profiles.id, remaining.id));
      continue;
    }
    const alias = randomUUID();
    await tx
      .insert(profiles)
      .values({ id: alias, name: 'Deleted player', createdAt: 0, isMatchAlias: true });
    // Preserve the surviving guest's match and allow new rounds under the original rules.
    // The other side is settled, with historical scores and no raw answer, UUID or timing.
    const [privateAttempts, matchRounds] = await Promise.all([
      tx
        .select()
        .from(attempts)
        .where(and(eq(attempts.matchId, match.id), eq(attempts.playerId, id))),
      tx.select({ number: rounds.number }).from(rounds).where(eq(rounds.matchId, match.id)),
    ]);
    await tx.delete(attempts).where(and(eq(attempts.matchId, match.id), eq(attempts.playerId, id)));
    if (matchRounds.length)
      await tx.insert(attempts).values(
        matchRounds.map(({ number }) => {
          const previous = privateAttempts.find(
            (entry) => entry.round === number && entry.submittedAt !== null,
          );
          return {
            matchId: match.id,
            round: number,
            playerId: alias,
            startedAt: 0,
            displayUntil: 0,
            submittedAt: 0,
            score: previous?.score ?? 0,
            correct: previous?.correct ?? false,
            timedOut: previous?.timedOut ?? true,
          };
        }),
      );
    await tx
      .update(matches)
      .set({ hostId: remaining.id, guestId: alias, inviteToken: null })
      .where(eq(matches.id, match.id));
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
      const rooms = await this.live.scrubGuest(tx, id);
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
      if (this.erasePhotos && !await this.erasePhotos(entry.pendingUserId)) return false;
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
        await this.live.scrubGuest(tx, id);
      }
      return ids.size;
    });
  }
}
