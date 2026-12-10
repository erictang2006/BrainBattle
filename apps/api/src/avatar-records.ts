import { and, eq, ne, sql } from 'drizzle-orm';
import { photoAvatars, profiles, type Transaction } from '@brain/db';

export async function retireAvatarRecords(tx: Transaction, ownerId: string, now: number, onlyId?: string) {
  await tx.update(profiles).set({ photoAvatarId: null, photoRejectedAt: null })
    .where(and(eq(profiles.id, ownerId), onlyId ? eq(profiles.photoAvatarId, onlyId) : undefined));
  await tx.update(photoAvatars).set({
    state: 'delete',
    retryAt: sql`CASE WHEN ${photoAvatars.state} = 'uploading' THEN ${photoAvatars.retryAt} ELSE ${now} END`,
  }).where(and(eq(photoAvatars.ownerId, ownerId), ne(photoAvatars.state, 'delete'),
    onlyId ? eq(photoAvatars.id, onlyId) : undefined));
}

// A historical database snapshot cannot establish that its photos are still approved.
export async function retireRestoredAvatars(tx: Transaction, now: number) {
  await tx.update(profiles).set({ photoAvatarId: null, photoRejectedAt: null });
  await tx.update(photoAvatars).set({ state: 'delete', retryAt: now });
}
