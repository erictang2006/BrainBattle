import { and, eq, sql } from 'drizzle-orm';
import { allocationRetries, type Database, type Transaction } from '@brain/db';
import { AppError } from './errors.js';

const retryWindowMs = 60 * 60 * 1000;

/** Caller holds the guest-data fence. Save the allocation and retry record together. */
export async function allocate(
  tx: Transaction,
  guestId: string,
  requestKey: string | undefined,
  fingerprint: string,
  now: number,
  create: () => Promise<string>,
) {
  if (!requestKey) return create();
  await tx.execute(sql`select pg_advisory_xact_lock(184052, hashtext(${guestId}))`);
  const filter = and(eq(allocationRetries.guestId, guestId), eq(allocationRetries.requestKey, requestKey));
  const [previous] = await tx.select().from(allocationRetries).where(filter).for('update');
  if (previous && previous.expiresAt > now) {
    if (previous.fingerprint !== fingerprint)
      throw new AppError(409, 'This retry key belongs to another request.');
    return previous.resource;
  }
  const resource = await create();
  const entry = { guestId, requestKey, fingerprint, resource, expiresAt: now + retryWindowMs };
  await tx.insert(allocationRetries).values(entry).onConflictDoUpdate({
    target: [allocationRetries.guestId, allocationRetries.requestKey],
    set: { resource, fingerprint, expiresAt: entry.expiresAt },
  });
  return resource;
}

export async function pruneAllocationRetries(db: Database, now: number) {
  await db.execute(sql`WITH expired AS (
    SELECT guest_id, request_key FROM allocation_retries WHERE expires_at <= ${now}
    ORDER BY expires_at, guest_id, request_key LIMIT 100 FOR UPDATE SKIP LOCKED
  ) DELETE FROM allocation_retries AS retry USING expired
    WHERE retry.guest_id = expired.guest_id AND retry.request_key = expired.request_key`);
}
