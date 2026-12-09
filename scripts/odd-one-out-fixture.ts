/** Isolated in-memory API; never loads .env or opens existing player data. */
import { openDatabase } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
const database = await openDatabase();
const { app } = await createApp({
  db: database.db,
  secret: 'isolated-odd-one-out-simulator-test-secret',
  origin: 'http://127.0.0.1:4021',
});
await app.listen({ host: '127.0.0.1', port: 4021 });
process.stdout.write('Isolated Odd One Out test API listening on 4021\n');
async function close() {
  await app.close();
  await database.close();
}
process.once('SIGTERM', () => {
  void close();
});
process.once('SIGINT', () => {
  void close();
});
