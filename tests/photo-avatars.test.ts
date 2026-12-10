import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { openDatabase, photoAvatars, profiles } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
import { ModerationService } from '../apps/api/src/moderation.js';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';
import { avatarMaxBytes, normalizeAvatar, PhotoAvatars, type AvatarStorage } from '../apps/api/src/photo-avatars.js';

async function jpeg(background = '#b46854', dimensions = 256) {
  return sharp({ create: { width: dimensions, height: dimensions, channels: 3, background } })
    .jpeg().toBuffer();
}

it('normalizes only single 256-square JPEGs and strips GPS, orientation and profile metadata', async () => {
  const original = await sharp(await jpeg()).withExif({
    IFD0: { Orientation: '6' }, IFD3: { GPSLatitude: '11/1 0/1 0/1', GPSLatitudeRef: 'N' },
  }).jpeg().toBuffer();
  expect((await sharp(original).metadata()).exif).toBeDefined();
  const cleaned = await normalizeAvatar(original);
  const metadata = await sharp(cleaned).metadata();
  expect(metadata).toMatchObject({ width: 256, height: 256, format: 'jpeg' });
  expect(metadata.exif).toBeUndefined();
  expect(metadata.orientation).toBeUndefined();
  expect(cleaned.length).toBeLessThan(avatarMaxBytes);
  for (const malformed of [
    Buffer.alloc(avatarMaxBytes + 1), original.subarray(0, -12),
    Buffer.concat([original, original]), await jpeg('#ffffff', 4096),
    await sharp(original).png().toBuffer(), Buffer.from([255, 216, 255, 217]),
  ]) await expect(normalizeAvatar(malformed)).rejects.toMatchObject({ statusCode: 400 });
});

class TestStorage implements AvatarStorage {
  readonly photos = new Map<string, Buffer>();
  failedDeletes = 0;
  failUploadAfterWrite = false;
  puts = 0;
  async put(id: string, data: Buffer) {
    expect(this.photos.has(id)).toBe(false);
    this.photos.set(id, data);
    this.puts++;
    if (this.failUploadAfterWrite) throw new Error('Lost acknowledgement');
  }
  async get(id: string) { return this.photos.get(id); }
  async remove(id: string) {
    if (this.failedDeletes > 0) { this.failedDeletes--; throw new Error('Unavailable'); }
    this.photos.delete(id);
  }
}

async function fixture() {
  const database = await openDatabase();
  const storage = new TestStorage();
  let now = 1_815_000_000_000;
  const { app, live } = await createApp({ db: database.db, secret: randomUUID(), origin: 'http://localhost:3000',
    avatarPhotosEnabled: true, avatarStorage: storage, avatarCapacity: 3, now: () => now });
  const photos = new PhotoAvatars(database.db, storage, true, () => now, 3);
  const guest = async () => {
    const reply = await app.inject({ method: 'POST', url: '/api/native/session',
      payload: { signupProof: randomUUID(), name: 'Avatar tester' } });
    expect(reply.statusCode).toBe(200);
    return { id: reply.json().id as string, headers: { authorization: `Bearer ${reply.headers['x-brain-session']}` } };
  };
  return { database, storage, app, live, photos, guest, tick: (ms: number) => { now += ms; },
    close: async () => { await app.close(); await database.close(); } };
}

it('gates pending and approved bytes by ownership, membership, version, and blocking', async () => {
  const f = await fixture();
  try {
    const [owner, participant, stranger] = await Promise.all([f.guest(), f.guest(), f.guest()]);
    const room = await f.live.create(owner.id, { format: 'counting-boxes' });
    await f.live.join(room.code, participant.id);
    const context = `?kind=room&id=${room.id}`;
    const path = `/api/profile/avatar/${owner.id}`;
    const key = randomUUID();
    const photo = await jpeg();
    const write = (payload: Buffer, id = key, headers = owner.headers) => f.app.inject({
      method: 'PUT', url: '/api/profile/avatar', payload,
      headers: { ...headers, 'content-type': 'image/jpeg', 'idempotency-key': id },
    });
    expect((await write(photo, key, { authorization: '' })).statusCode).toBe(401);
    expect((await write(photo)).json()).toMatchObject({ pending: true, approved: false });
    expect((await write(photo)).json()).toMatchObject({ pending: true });
    expect(f.storage.puts).toBe(1);
    expect((await write(await jpeg('#111111'))).statusCode).toBe(409);
    expect((await f.app.inject({ url: path, headers: owner.headers })).statusCode).toBe(404);
    const [pending] = await f.photos.review();
    await f.photos.decide(pending.id, 'local-reviewer', true);

    for (const [actor, query, expected] of [
      [owner, '', 200], [participant, context, 200], [participant, '', 404],
      [stranger, context, 404], [participant, '?kind=room&id=' + randomUUID(), 404],
    ] as const) {
      const reply = await f.app.inject({ url: path + query, headers: actor.headers });
      expect(reply.statusCode).toBe(expected);
      if (expected === 200) expect(reply.headers['content-type']).toBe('image/jpeg');
    }
    const read = await f.app.inject({ url: path + context, headers: participant.headers });
    expect(read.headers['cache-control']).toBe('private, no-store');
    const cachedHeaders = { ...participant.headers, 'if-none-match': String(read.headers.etag) };
    expect((await f.app.inject({ url: path + context, headers: cachedHeaders })).statusCode).toBe(304);
    const interaction = { targetId: owner.id, contextId: room.id, contextKind: 'room' };
    expect((await f.app.inject({ method: 'POST', url: '/api/safety/reports', headers: participant.headers,
      payload: { ...interaction, category: 'avatar' } })).statusCode).toBe(200);
    expect((await f.app.inject({ method: 'POST', url: '/api/safety/blocks', headers: participant.headers,
      payload: interaction })).statusCode).toBe(200);
    expect((await f.app.inject({ url: path + context, headers: cachedHeaders })).statusCode).toBe(404);
    const oldClient = await f.app.inject({ url: '/api/native/session', headers: owner.headers });
    expect(oldClient.json()).toMatchObject({ avatarId: 'fox' });
    expect(oldClient.body).not.toContain(pending.id);
    expect(JSON.stringify(await f.live.view(room.code, owner.id))).not.toContain(pending.id);
  } finally { await f.close(); }
});

it('keeps an approved photo through review, cleans rejected replacements, and finishes deletion only after Storage', async () => {
  const f = await fixture();
  try {
    const owner = await f.guest();
    await f.photos.upload(owner.id, randomUUID(), await jpeg());
    const [first] = await f.photos.review();
    await f.photos.decide(first.id, 'reviewer', true);
    await f.photos.upload(owner.id, randomUUID(), await jpeg('#1122ee'));
    const [rejected] = await f.photos.review();
    expect(await f.photos.revision(owner.id, owner.id)).toBe(first.id);
    await f.photos.decide(rejected.id, 'reviewer', false);
    expect(await f.photos.status(owner.id)).toMatchObject({ approved: true, pending: false, rejected: true });
    await f.photos.cleanup();
    expect(f.storage.photos.has(rejected.id)).toBe(false);

    await f.photos.upload(owner.id, randomUUID(), await jpeg('#224411'));
    const [replacement] = await f.photos.review();
    await f.photos.decide(replacement.id, 'reviewer', true);
    await f.photos.cleanup();
    expect(f.storage.photos.has(first.id)).toBe(false);
    const oldTag = { ...owner.headers, 'if-none-match': `"${first.id}"` };
    expect((await f.app.inject({ url: `/api/profile/avatar/${owner.id}`, headers: oldTag })).headers.etag).toBe(`"${replacement.id}"`);

    f.storage.failedDeletes = 1;
    const receipt = randomUUID();
    const remove = () => f.app.inject({ method: 'DELETE', url: '/api/profile', headers: owner.headers, payload: { receipt } });
    expect((await remove()).json()).toEqual({ status: 'pending' });
    expect(f.storage.photos.has(replacement.id)).toBe(true);
    expect((await f.app.inject({ url: `/api/profile/avatar/${owner.id}`, headers: owner.headers })).statusCode).toBe(401);
    f.tick(60_001);
    expect((await remove()).json()).toEqual({ status: 'deleted' });
    expect(f.storage.photos.size).toBe(0);
    expect(await f.database.db.select().from(photoAvatars)).toHaveLength(0);
  } finally { await f.close(); }
});

it('recovers a lost Storage write, enforces upload quota, and discards approval on restore', async () => {
  const f = await fixture();
  try {
    const owner = await f.guest();
    f.storage.failUploadAfterWrite = true;
    const retry = randomUUID();
    const photo = await jpeg();
    await expect(f.photos.upload(owner.id, retry, photo)).rejects.toMatchObject({ statusCode: 503 });
    await expect(f.photos.upload(owner.id, retry, photo)).rejects.toMatchObject({ publicCode: "avatar_upload_retired" });
    expect(f.storage.puts).toBe(1);
    expect(await f.photos.review()).toEqual([]);
    f.tick(120_001);
    await f.photos.cleanup();
    expect(f.storage.photos.size).toBe(0);
    f.storage.failUploadAfterWrite = false;
    const limited = new PhotoAvatars(f.database.db, f.storage, true, Date.now, 1);
    await limited.upload(owner.id, randomUUID(), photo);
    const [pending] = await limited.review();
    await limited.decide(pending.id, 'reviewer', true);
    const other = await f.guest();
    await expect(limited.upload(other.id, randomUUID(), photo)).rejects.toMatchObject({ statusCode: 503 });
    await new AccountDeletion(f.database.db, f.live, undefined).reconcile([]);
    const [profile] = await f.database.db.select().from(profiles).where(eq(profiles.id, owner.id));
    expect(profile.photoAvatarId).toBeNull();
    expect(await limited.revision(owner.id, owner.id)).toBeUndefined();
    await limited.cleanup();
    expect(f.storage.photos.size).toBe(0);
  } finally { await f.close(); }
});

it('removes only the image referenced by a report and lets a preset replace a custom photo atomically', async () => {
  const f = await fixture();
  try {
    const [owner, peer] = await Promise.all([f.guest(), f.guest()]);
    const room = await f.live.create(owner.id, { format: 'counting-boxes' });
    await f.live.join(room.code, peer.id);
    const moderation = new ModerationService(f.database.db, f.live);
    const interaction = { targetId: owner.id, contextId: room.id, contextKind: 'room', category: 'avatar' } as const;
    const save = async () => {
      await f.photos.upload(owner.id, randomUUID(), await jpeg());
      const [photo] = await f.photos.review();
      await f.photos.decide(photo.id, 'reviewer', true);
      return photo.id;
    };
    const first = await save();
    await moderation.report(peer.id, interaction);
    const [oldReport] = await moderation.review();
    expect(oldReport.evidenceAvatarId).toBe(first);
    const replacement = await save();
    await moderation.decide(oldReport.id, 'reviewer', 'remove-avatar', 'policy-violation');
    expect(await f.photos.revision(owner.id, owner.id)).toBe(replacement);
    await moderation.report(peer.id, interaction);
    const [newReport] = await moderation.review();
    expect(newReport.evidenceAvatarId).toBe(replacement);
    await moderation.decide(newReport.id, 'reviewer', 'remove-avatar', 'policy-violation');
    expect(await f.photos.revision(owner.id, owner.id)).toBeUndefined();
    await f.photos.cleanup();

    await save();
    const updated = await f.app.inject({ method: 'PATCH', url: '/api/profile', headers: owner.headers,
      payload: { name: 'Preset player', avatarId: 'owl', usePreset: true } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ avatarId: 'owl' });
    expect(await f.photos.revision(owner.id, owner.id)).toBeUndefined();
    await f.photos.cleanup();
    expect(f.storage.photos.size).toBe(0);
  } finally { await f.close(); }
});
