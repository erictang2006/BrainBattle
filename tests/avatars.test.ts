import { expect, it } from 'vitest';
import { openDatabase, profiles, readRows } from '@brain/db';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../apps/api/src/app.js';
import { randomUUID } from 'node:crypto';
import { avatarIds, profileInput } from '@brain/shared';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';
it('preserves guest identity, defaults old profiles, validates both collections and refreshes room decoration', async () => {
  const db = await openDatabase();
  try {
    const game = new GameService(db.db, 'http://localhost:3000');
    const live = new LiveService(db.db);
    const id = randomUUID();
    expect((await game.profile(id)).avatarId).toBe('fox');
    const room = await live.create(id);
    for (const avatarId of avatarIds) {
      const input = profileInput.parse({ name: 'Same Guest', avatarId });
      const updated = await game.rename(id, input.name, input.avatarId);
      expect(updated).toMatchObject({ id, name: 'Same Guest', avatarId });
      expect((await live.view(room.code, id)).players[0].avatarId).toBe(avatarId);
    }
    expect((await game.rename(id, 'Renamed')).avatarId).toBe('controller');
    expect(profileInput.safeParse({ name: 'Guest', avatarId: '../../secret' }).success).toBe(false);
    expect(await game.profileSummary(id)).toEqual({ gamesPlayed: 0, friendsCompleted: 0, ghostGames: 0 });
  } finally {
    await db.close();
  }
});
it('persists both profile fields through an actual database restart and projects them into async results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-avatar-'));
  let db = await openDatabase({ directory: join(directory, 'postgres') });
  const id = randomUUID();
  try {
    let game = new GameService(db.db, 'http://localhost:3000');
    await game.profile(id);
    await game.rename(id, 'Saved Guest', 'planet');
    const match = await game.create(id, 'solo');
    await game.start(match.id, id, 1);
    await db.close();
    db = await openDatabase({ directory: join(directory, 'postgres') });
    game = new GameService(db.db, 'http://localhost:3000');
    expect(await game.profile(id)).toMatchObject({ id, name: 'Saved Guest', avatarId: 'planet' });
    expect((await game.view(match.id, id)).you.avatarId).toBe('planet');
    expect(await game.profileSummary(id)).toEqual({ gamesPlayed: 1, friendsCompleted: 0, ghostGames: 0 });
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('falls back from legacy values while keeping recognized presets visible to other players', async () => {
  const database = await openDatabase();
  try {
    const game = new GameService(database.db, 'http://localhost:3000');
    const live = new LiveService(database.db);
    const [host, guest] = [randomUUID(), randomUUID()];
    await game.profile(host);
    await game.profile(guest);
    await game.rename(guest, 'Preset guest', 'owl');
    const room = await live.create(host);
    await live.join(room.code, guest);
    expect((await live.view(room.code, host)).players.find(p => p.id === guest)?.avatarId).toBe('owl');

    const legacyId = randomUUID();
    await database.db.update(profiles).set({ avatarId: legacyId }).where(eq(profiles.id, guest));
    expect(await game.profile(guest)).toMatchObject({ id: guest, name: 'Preset guest', avatarId: 'fox' });
    expect((await live.view(room.code, host)).players.find(p => p.id === guest)?.avatarId).toBe('fox');
    const match = await game.create(guest, 'solo');
    expect(match.you.avatarId).toBe('fox');
    expect(await game.rename(guest, 'Preset guest', 'owl')).toMatchObject({ id: guest, avatarId: 'owl' });
    expect((await live.view(room.code, host)).players.find(p => p.id === guest)?.avatarId).toBe('owl');
  } finally {
    await database.close();
  }
});

it('keeps the native preset profile contract and retires all image endpoints', async () => {
  const database = await openDatabase();
  const { app } = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID() });
  try {
    const enrolled = await app.inject({ method: 'POST', url: '/api/native/session' });
    expect(enrolled.statusCode).toBe(200);
    const guest = enrolled.json();
    const headers = { authorization: `Bearer ${enrolled.headers['x-brain-session']}`, 'x-brain-live-experience': '10' };
    const save = await app.inject({ method: 'PATCH', url: '/api/profile', headers,
      payload: { name: 'Preset guest', avatarId: 'moon', usePreset: true } });
    expect(save.statusCode).toBe(200);
    expect(save.json()).toEqual({ id: guest.id, name: 'Preset guest', avatarId: 'moon' });
    const restore = await app.inject({ url: '/api/native/session', headers });
    expect(restore.json()).toEqual(save.json());
    const room = await app.inject({ method: 'POST', url: '/api/live/rooms', headers,
      payload: { experienceVersion: 10 } });
    expect(room.statusCode).toBe(200);
    expect(room.json().players[0]).toMatchObject({ id: guest.id, avatarId: 'moon' });

    for (const [method, path] of [
      ['GET', '/api/profile/avatar'], ['DELETE', '/api/profile/avatar'],
      ['PUT', '/api/profile/avatar'], ['GET', `/api/profile/avatar/${guest.id}`],
    ] as const) {
      expect((await app.inject({ method, url: path, headers,
        ...(method === 'PUT' ? { headers: { ...headers, 'content-type': 'image/jpeg' },
          payload: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) } : {}),
      })).statusCode).toBe(404);
    }
    const invalid = await app.inject({ method: 'PATCH', url: '/api/profile', headers,
      payload: { name: 'Preset guest', avatarId: 'https://example.invalid/avatar.jpg' } });
    expect(invalid.statusCode).toBe(400);
  } finally {
    await app.close();
    await database.close();
  }
});

it('preserves the 0012 journal and historical reports while safely retiring the old schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'brain-retired-avatar-'));
  const [target, reporter, context, report, image] = Array.from({ length: 5 }, () => randomUUID());
  const migrations = new URL('../packages/db/migrations/', import.meta.url);
  async function withOldDatabase(work: (database: PGlite) => Promise<void>) {
    const client = new PGlite(join(dir, 'postgres'));
    try { await work(client); }
    finally { await client.close(); }
  }

  try {
    await withOldDatabase(async database => {
      await database.exec('create table brain_migrations (version integer primary key, applied_at timestamptz not null default now())');
      for (const file of (await readdir(migrations)).filter(name => /^00(0[1-9]|1[0-2])_/.test(name)).sort()) {
        await database.exec(await readFile(new URL(file, migrations), 'utf8'));
        await database.query('insert into brain_migrations(version) values ($1)', [Number(file.slice(0, 4))]);
      }
      await database.query(`insert into profiles(id, name, created_at, avatar_id, photo_avatar_id)
        values ($1, 'Preset holder', 31, 'panda', $3), ($2, 'Reporter', 30, 'cat', null)`, [target, reporter, image]);
      await database.query(`insert into photo_avatars(id, owner_id, state, created_at, retry_at)
        values ($1, $2, 'approved', 1, 0)`, [image, target]);
      await database.query(`insert into player_reports
        (id, reporter_id, target_id, context_id, context_kind, category, evidence_avatar_id, created_at)
        values ($1, $2, $3, $4, 'room', 'avatar', $5, 1)`, [report, reporter, target, context, image]);
      await database.query(`insert into moderation_actions
        (id, target_id, report_id, operator_label, action, reason, created_at, avatar_id)
        values ($1, $2, $3, 'local-fixture', 'remove-avatar', 'reviewed', 2, $4)`, [randomUUID(), target, report, image]);
    });
    await expect(openDatabase({ directory: join(dir, 'postgres') })).rejects.toThrow('must be reconciled');
    await withOldDatabase(async database => {
      expect((await database.query('select max(version) as version from brain_migrations')).rows).toEqual([{ version: 12 }]);
      expect((await database.query('select id from photo_avatars')).rows).toEqual([{ id: image }]);
      // Reconcile the disposable fixture's legacy inventory before upgrading its schema.
      await database.query('update profiles set photo_avatar_id = null where id = $1', [target]);
      await database.query('delete from photo_avatars where id = $1', [image]);
    });
    const upgraded = await openDatabase({ directory: join(dir, 'postgres') });
    try {
      expect(await readRows(upgraded.db, sql`select version from brain_migrations where version >= 12 order by version`))
        .toEqual([{ version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }]);
      expect(await readRows(upgraded.db, sql`select to_regclass('public.photo_avatars') as legacy`)).toEqual([{ legacy: null }]);
      expect(await readRows(upgraded.db, sql`select column_name from information_schema.columns
        where table_schema = 'public' and (
          (table_name = 'profiles' and column_name in ('photo_avatar_id', 'photo_rejected_at')) or
          (table_name = 'player_reports' and column_name = 'evidence_avatar_id') or
          (table_name = 'moderation_actions' and column_name = 'avatar_id'))`)).toEqual([]);
      expect(await new GameService(upgraded.db, 'http://localhost:3000').profile(target))
        .toMatchObject({ id: target, name: 'Preset holder', avatarId: 'panda' });
      expect(await readRows(upgraded.db, sql`select id, category from player_reports`))
        .toEqual([{ id: report, category: 'avatar' }]);
      expect(await readRows(upgraded.db, sql`select report_id, action from moderation_actions`))
        .toEqual([{ report_id: report, action: 'remove-avatar' }]);
    } finally {
      await upgraded.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
