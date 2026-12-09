import { config } from 'dotenv';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { databaseEnvironment, openDatabase, projectRoot } from '@brain/db';
import { createApp, validateAppConfiguration } from './app.js';
import { AccountDeletion, deletionLedger } from './account-deletion.js';
import { LiveService } from './live-service.js';
config({ path: `${projectRoot}.env` });
const { production, url, directory, tls } = databaseEnvironment(process.env);
const appOptions = {
  secret: process.env.SESSION_SECRET ?? 'local-development-only-change-before-deploying',
  origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  production,
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_ANON_KEY,
  supabaseAdminKey: process.env.SUPABASE_AUTH_ADMIN_KEY,
  logger: true,
};
validateAppConfiguration(appOptions);
if (production && !appOptions.supabaseAdminKey)
  throw new Error('Production requires SUPABASE_AUTH_ADMIN_KEY for guest account deletion.');
const ledgerPath = process.env.GUEST_DELETION_RESTORE_LEDGER_FILE;
if (process.env.GUEST_DELETION_RESTORE_MODE === 'true' && !ledgerPath)
  throw new Error('Restore mode requires an authoritative guest deletion ledger.');
const ledger = ledgerPath ? await readFile(ledgerPath, 'utf8').then((source) => {
  const parsed = deletionLedger.safeParse(JSON.parse(source));
  if (!parsed.success) throw new Error('The guest deletion ledger is invalid.');
  return parsed.data;
}).catch(() => { throw new Error('The guest deletion ledger could not be loaded.'); }) : null;
const database = await openDatabase({ url, tls, directory: resolve(projectRoot, directory) });
if (ledger) {
  try {
    await new AccountDeletion(database.db, new LiveService(database.db), undefined).reconcile(ledger.entries);
  } catch {
    await database.close();
    throw new Error('Guest deletion reconciliation failed. The API was not started.');
  }
}
const { app } = await createApp({ ...appOptions, db: database.db });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: process.env.HOST ?? '127.0.0.1' });
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    await app.close();
    await database.close();
    process.exit(0);
  });
