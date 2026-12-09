/** Isolated in-memory API for native Reaction Time tests; never loads .env. */
import { openDatabase } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
const database = await openDatabase();
const { app } = await createApp({
  db: database.db,
  secret: 'isolated-reaction-time-simulator-test-secret',
  origin: 'http://127.0.0.1:4018',
});
await app.listen({ host: '127.0.0.1', port: 4018 });
process.stdout.write('Isolated Reaction Time test API listening on 4018\n');
async function close() {
  await app.close();
  await database.close();
}
process.on('SIGTERM', () => {
  void close();
});
process.on('SIGINT', () => {
  void close();
});
