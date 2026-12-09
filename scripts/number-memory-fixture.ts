/** Isolated in-memory API for native Number Memory UI tests; never loads .env. */
import { openDatabase } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
const database = await openDatabase();
const { app } = await createApp({
  db: database.db,
  secret: 'isolated-number-memory-simulator-test-secret',
  origin: 'http://127.0.0.1:4017',
});
await app.listen({ host: '127.0.0.1', port: 4017 });
process.stdout.write('Isolated Number Memory test API listening on 4017\n');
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
