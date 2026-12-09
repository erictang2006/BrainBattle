import { expect, it } from 'vitest';
import { openDatabase } from '@brain/db';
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
    expect(await game.profileSummary(id)).toEqual({ gamesPlayed: 0 });
  } finally {
    await db.close();
  }
});
it('persists both profile fields through an actual database restart and projects them into async results', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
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
    expect(await game.profileSummary(id)).toEqual({ gamesPlayed: 1 });
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
