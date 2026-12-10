import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, inArray, lte, sql } from 'drizzle-orm';
import { liveRooms, lockGuestData, lockGuests, matches, moderationActions, photoAvatars, profiles, type Database } from '@brain/db';
import type { SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { allocate } from './allocation-retries.js';
import { retireAvatarRecords } from './avatar-records.js';
import { AppError } from './errors.js';
import { pairAllowed, requireGuest, restricted } from './moderation.js';

export const avatarMaxBytes = 64 * 1024;
export const avatarBucket = 'avatars';
const dimensions = 256;
const leaseMs = 60_000;
const uploadGraceMs = 120_000;
type Context = { kind: 'room' | 'match'; id: string };
type Row = typeof photoAvatars.$inferSelect;
export interface AvatarStorage {
  put(id: string, jpeg: Buffer): Promise<void>;
  get(id: string): Promise<Buffer | undefined>;
  remove(id: string): Promise<void>;
}

export function supabaseAvatarStorage(client: SupabaseClient): AvatarStorage {
  const bucket = client.storage.from(avatarBucket);
  const path = (id: string) => `v1/${id}.jpg`;
  return {
    async put(id, jpeg) {
      const { error } = await bucket.upload(path(id), jpeg, {
        upsert: false, contentType: 'image/jpeg', cacheControl: '0',
      });
      if (error) throw new Error('Avatar storage write failed.');
    },
    async get(id) {
      const { data, error } = await bucket.download(path(id));
      if (error) {
        if (('status' in error && error.status === 404) ||
            ('statusCode' in error && Number(error.statusCode) === 404)) return;
        throw new Error('Avatar storage read failed.');
      }
      if (!data.size || data.size > avatarMaxBytes) return;
      return Buffer.from(await data.arrayBuffer());
    },
    async remove(id) {
      const { error } = await bucket.remove([path(id)]);
      if (error) throw new Error('Avatar storage delete failed.');
    },
  };
}

/** Walk the JPEG framing, skipping segment data and stuffed scan bytes. */
function singleJpeg(data: Buffer) {
  if (data[0] !== 0xff || data[1] !== 0xd8) return false;
  let scan = false;
  for (let i = 2; i < data.length;) {
    if (data[i++] !== 0xff) {
      if (!scan) return false;
      continue;
    }
    while (data[i] === 0xff) i++;
    const marker = data[i++];
    if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) return i === data.length;
    if (marker === 0xd8 || i + 1 >= data.length) return false;
    const size = data.readUInt16BE(i);
    if (size < 2 || i + size > data.length) return false;
    // MPO embeds additional images and is not a static avatar format.
    if (marker === 0xe2 && data.subarray(i + 2, i + 6).equals(Buffer.from('MPF\0'))) return false;
    scan = marker === 0xda;
    i += size;
  }
  return false;
}

export async function normalizeAvatar(data: Buffer) {
  if (data.length > avatarMaxBytes || !singleJpeg(data))
    throw new AppError(400, 'Choose a single JPEG avatar up to 64 KB.');
  const image = sharp(data, { failOn: 'warning', limitInputPixels: dimensions * dimensions });
  try {
    const info = await image.metadata();
    if (info.format !== 'jpeg' || info.width !== dimensions || info.height !== dimensions ||
        (info.pages ?? 1) !== 1) throw new Error('Unsupported image geometry');
    const pixels = await image.autoOrient().toColourspace('srgb').removeAlpha().raw().toBuffer();
    for (const quality of [84, 74, 64, 52]) {
      const normalized = await sharp(pixels, { raw: { width: dimensions, height: dimensions, channels: 3 } })
        .jpeg({ quality }).toBuffer();
      if (normalized.length <= 60 * 1024) return normalized;
    }
  } catch {
    throw new AppError(400, 'The photo must be a readable 256 × 256 JPEG.');
  }
  throw new AppError(400, 'The photo could not be compressed to the avatar size limit.');
}

export class PhotoAvatars {
  constructor(private db: Database, private storage: AvatarStorage | undefined,
    readonly enabled: boolean, private now = Date.now, private capacity = 2000) {}

  private available() {
    if (!this.enabled || !this.storage) throw new AppError(503, 'Photo avatars are unavailable.');
    return this.storage;
  }

  async status(ownerId: string) {
    const [profile] = await this.db.select().from(profiles).where(eq(profiles.id, ownerId));
    const [candidate] = await this.db.select({ id: photoAvatars.id }).from(photoAvatars)
      .where(and(eq(photoAvatars.ownerId, ownerId), inArray(photoAvatars.state, ['uploading', 'pending'])));
    return { enabled: this.enabled && !!this.storage, approved: !!profile?.photoAvatarId,
      pending: !!candidate, rejected: profile?.photoRejectedAt != null };
  }

  async upload(ownerId: string, key: string, input: Buffer) {
    const storage = this.available();
    const jpeg = await normalizeAvatar(input);
    const fingerprint = 'avatar:' + createHash('sha256').update(input).digest('hex');
    let created = false;
    const id = await this.db.transaction(async tx => {
      await lockGuestData(tx);
      await requireGuest(tx, ownerId);
      return allocate(tx, ownerId, key, fingerprint, this.now(), async () => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(184051, 5)`);
        const [candidate] = await tx.select({ id: photoAvatars.id }).from(photoAvatars)
          .where(and(eq(photoAvatars.ownerId, ownerId), inArray(photoAvatars.state, ['uploading', 'pending'])));
        if (candidate) throw new AppError(409, 'A photo is already awaiting review.');
        const [total] = await tx.select({ size: count() }).from(photoAvatars);
        if (total.size >= this.capacity) throw new AppError(503, 'Photo storage is full. Try again later.');
        const id = randomUUID();
        const now = this.now();
        await tx.insert(photoAvatars).values({ id, ownerId, state: 'uploading', createdAt: now, retryAt: now + uploadGraceMs });
        await tx.update(profiles).set({ photoRejectedAt: null }).where(eq(profiles.id, ownerId));
        created = true;
        return id;
      });
    });
    if (created) {
      try {
        await storage.put(id, jpeg);
        await this.db.transaction(async tx => {
          await lockGuestData(tx);
          await requireGuest(tx, ownerId);
          await tx.update(photoAvatars).set({ state: 'pending', retryAt: 0 })
            .where(and(eq(photoAvatars.id, id), eq(photoAvatars.state, 'uploading')));
        });
      } catch {
        await this.db.update(photoAvatars).set({ state: 'delete' })
          .where(and(eq(photoAvatars.id, id), eq(photoAvatars.state, 'uploading')));
        throw new AppError(503, 'The photo could not be saved. Check the review status before trying again.');
      }
    }
    const [accepted] = await this.db.select({ state: photoAvatars.state }).from(photoAvatars)
      .where(eq(photoAvatars.id, id));
    if (!accepted || accepted.state === 'delete') {
      throw new AppError(409, 'That upload is no longer active. Submit the photo again to start a new review.',
        'avatar_upload_retired');
    }
    return this.status(ownerId);
  }

  async clear(ownerId: string) {
    await this.db.transaction(async tx => {
      await lockGuestData(tx);
      // Serializes with a review of this owner's photo, which could otherwise re-approve it.
      await lockGuests(tx, [ownerId], true);
      await requireGuest(tx, ownerId);
      await retireAvatarRecords(tx, ownerId, this.now());
    });
    return this.status(ownerId);
  }

  async revision(actor: string, owner: string, context?: Context) {
    this.available();
    const [profile] = await this.db.select({ photo: profiles.photoAvatarId, alias: profiles.isMatchAlias })
      .from(profiles).where(eq(profiles.id, owner));
    if (!profile?.photo || profile.alias) return;
    if (actor !== owner) {
      if (!context || !await pairAllowed(this.db, actor, [owner]) || await restricted(this.db, owner)) return;
      if (context.kind === 'match') {
        const [match] = await this.db.select({ host: matches.hostId, guest: matches.guestId }).from(matches).where(eq(matches.id, context.id));
        if (!match || ![match.host, match.guest].includes(actor) || ![match.host, match.guest].includes(owner)) return;
      } else {
        const [room] = await this.db.select({ state: liveRooms.state }).from(liveRooms).where(eq(liveRooms.id, context.id));
        const state = room?.state as { status: string; players: { id: string; matchAlias?: boolean; departed?: boolean; safetyExited?: boolean }[] } | undefined;
        const member = (id: string) => state?.players.some(p => p.id === id && !p.matchAlias && !p.safetyExited && (!p.departed || state.status === 'completed'));
        if (!state || state.status === 'closed' || !member(actor) || !member(owner)) return;
      }
    }
    return profile.photo;
  }

  async bytes(id: string) {
    try { return await this.available().get(id); }
    catch { throw new AppError(503, 'The photo is temporarily unavailable.'); }
  }

  async review() {
    return this.db.select({ id: photoAvatars.id, createdAt: photoAvatars.createdAt })
      .from(photoAvatars).where(eq(photoAvatars.state, 'pending')).orderBy(photoAvatars.createdAt).limit(50);
  }

  async reviewPhoto(id: string) {
    const [row] = await this.db.select().from(photoAvatars)
      .where(and(eq(photoAvatars.id, id), inArray(photoAvatars.state, ['pending', 'approved'])));
    if (!row || !this.storage) throw new AppError(404, 'Photo unavailable.');
    const bytes = await this.storage.get(row.id);
    if (!bytes) throw new AppError(404, 'Photo unavailable.');
    return bytes;
  }

  async decide(id: string, operator: string, approve: boolean) {
    if (approve) await this.reviewPhoto(id);
    await this.db.transaction(async tx => {
      await lockGuestData(tx);
      // The owner never changes. Lock the owner before reading the state, so decisions on
      // the same photo, another photo of the owner, a clear or a preset rename serialize.
      const [owner] = await tx.select({ id: photoAvatars.ownerId }).from(photoAvatars).where(eq(photoAvatars.id, id));
      if (!owner) throw new AppError(409, 'That photo is no longer awaiting review.');
      await lockGuests(tx, [owner.id], true);
      const [row] = await tx.select().from(photoAvatars)
        .where(and(eq(photoAvatars.id, id), eq(photoAvatars.state, 'pending'))).for('update');
      if (!row) throw new AppError(409, 'That photo is no longer awaiting review.');
      if (approve) await requireGuest(tx, row.ownerId);
      const now = this.now();
      if (approve) {
        await tx.update(photoAvatars).set({ state: 'delete', retryAt: now })
          .where(and(eq(photoAvatars.ownerId, row.ownerId), eq(photoAvatars.state, 'approved')));
        await tx.update(photoAvatars).set({ state: 'approved' }).where(eq(photoAvatars.id, id));
      } else {
        await tx.update(photoAvatars).set({ state: 'delete', retryAt: now }).where(eq(photoAvatars.id, id));
      }
      await tx.update(profiles).set(approve ? { photoAvatarId: id, photoRejectedAt: null } : { photoRejectedAt: now })
        .where(eq(profiles.id, row.ownerId));
      await tx.insert(moderationActions).values({
        id: randomUUID(), targetId: row.ownerId, avatarId: id, operatorLabel: sql`current_user::text || '/' || ${operator}`,
        action: approve ? 'approve-avatar' : 'reject-avatar', reason: approve ? 'reviewed' : 'policy-violation', createdAt: now,
      });
    });
  }

  private async cleanupRows(rows: Row[]) {
    for (const row of rows) {
      const now = this.now();
      const [claimed] = await this.db.update(photoAvatars).set({ state: 'delete', retryAt: now + leaseMs })
        .where(and(eq(photoAvatars.id, row.id), inArray(photoAvatars.state, ['uploading', 'delete']),
          lte(photoAvatars.retryAt, now))).returning();
      if (!claimed || !this.storage) continue;
      try {
        await this.storage.remove(row.id);
        await this.db.delete(photoAvatars).where(eq(photoAvatars.id, row.id));
      } catch { /* Keep the durable cleanup record for the next lease. */ }
    }
  }

  async cleanup(ownerId?: string) {
    if (this.storage) {
      const rows = await this.db.select().from(photoAvatars)
        .where(and(inArray(photoAvatars.state, ['uploading', 'delete']), lte(photoAvatars.retryAt, this.now()),
          ownerId ? eq(photoAvatars.ownerId, ownerId) : undefined))
        .orderBy(photoAvatars.retryAt).limit(8);
      await this.cleanupRows(rows);
    }
    if (ownerId) {
      const [remaining] = await this.db.select({ id: photoAvatars.id }).from(photoAvatars)
        .where(eq(photoAvatars.ownerId, ownerId)).limit(1);
      return !remaining;
    }
    return true;
  }
}
