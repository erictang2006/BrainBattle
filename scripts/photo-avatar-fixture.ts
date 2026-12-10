import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { z } from 'zod';
import { createApp } from '../apps/api/src/app.js';
import { PhotoAvatars, type AvatarStorage } from '../apps/api/src/photo-avatars.js';

// Disposable Simulator fixture. It does not load the repository environment.
const objects = new Map<string, Buffer>();
const storage: AvatarStorage = {
  async put(id, data) {
    if (objects.has(id)) throw new Error('Object already exists.');
    objects.set(id, data);
  },
  async get(id) { return objects.get(id); },
  async remove(id) { objects.delete(id); },
};
const database = await openDatabase();
const service = new PhotoAvatars(database.db, storage, true);
const { app } = await createApp({ db: database.db, secret: randomBytes(32).toString('hex'),
  origin: 'http://127.0.0.1:4028', avatarStorage: storage, avatarPhotosEnabled: true });
await app.listen({ host: '127.0.0.1', port: 4028 });
process.stdout.write('Disposable Avatars API :4028. Enter queue, approve UUID, or reject UUID.\n');
const commands = createInterface({ input: process.stdin });
commands.on('line', async (line) => {
  const [action, id, unexpected] = line.trim().split(/\s+/);
  try {
    if (action === 'queue' && !id) console.log(await service.review());
    else if ((action === 'approve' || action === 'reject') && !unexpected) {
      await service.decide(z.uuid().parse(id), 'local-fixture-reviewer', action === 'approve');
      console.log('Recorded the disposable moderation decision.');
    } else {
      console.log('Enter queue, approve UUID, or reject UUID.');
    }
  } catch { console.error('The local moderation command could not be completed.'); }
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  commands.close();
  await app.close();
  await database.close();
});
