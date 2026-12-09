/** Native redesign regression APIs. In-memory only; never loads .env or player data. */
import { openDatabase } from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
const ports = [4000, 4016, 4017, 4018, 4020];
const running = [];
for (const port of ports) {
  const database = await openDatabase();
  const { app } = await createApp({
    db: database.db,
    secret: `isolated-ui-redesign-test-secret-${port}`,
    origin: `http://127.0.0.1:${port}`,
  });
  await app.listen({ host: '127.0.0.1', port });
  running.push({ app, database });
}
process.stdout.write(`Isolated native test APIs: ${ports.join(', ')}\n`);
async function close() {
  for (const { app, database } of running) {
    await app.close();
    await database.close();
  }
}
process.on('SIGTERM', () => { void close(); });
process.on('SIGINT', () => { void close(); });
