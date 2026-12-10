import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { databaseEnvironment, openDatabase, projectRoot, readRows, requiredMigration } from '@brain/db';
import { createApp, validateAppConfiguration } from './app.js';
import { AccountDeletion, deletionLedger } from './account-deletion.js';
import { LiveService } from './live-service.js';
config({ path: `${projectRoot}.env`, quiet: true });
const { production, url, directory, tls } = databaseEnvironment(process.env);
const appOptions = {
  secret: process.env.SESSION_SECRET ?? 'local-development-only-change-before-deploying',
  origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  production,
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_ANON_KEY,
  supabaseAdminKey: process.env.SUPABASE_AUTH_ADMIN_KEY,
  logger: true,
  avatarPhotosEnabled: process.env.BRAIN_AVATAR_PHOTOS_ENABLED === 'true',
  avatarCapacity: z.coerce.number().int().min(1).max(50_000)
    .parse(process.env.BRAIN_AVATAR_MAX_OBJECTS ?? '2000'),
  // Unset (the default) keeps forwarding headers untrusted. See docs/PRODUCTION_RUNBOOK.md.
  trustProxyHops: process.env.BRAIN_TRUST_PROXY_HOPS ? Number(process.env.BRAIN_TRUST_PROXY_HOPS) : undefined,
};
validateAppConfiguration(appOptions);
// The example/fallback secret is public in this repository. With local sessions on a non-loopback host,
// anyone on the network could sign a session cookie for any player ID they have seen in a room.
const listenHost = process.env.HOST ?? '127.0.0.1';
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(listenHost);
if (!production && !appOptions.supabaseUrl && !loopback && appOptions.secret.startsWith('local-development'))
  console.warn('WARNING: the API is reachable beyond this machine with the public example SESSION_SECRET. ' +
    'Use only on a trusted network, or set SESSION_SECRET to 32+ random characters.');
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
const externalMigrations = process.env.DATABASE_MIGRATIONS === 'external';
const database = await openDatabase({
  url, tls, directory: resolve(projectRoot, directory), migrate: !externalMigrations,
}).catch(() => { throw new Error('Database connection or migration failed. Check the endpoint, TLS, role and migration journal.'); });
if (externalMigrations) {
  try {
    const [journal] = await readRows<{ version: number; applied: number }>(database.db,
      sql`select max(version) as version, count(*)::int as applied from brain_migrations where version between 1 and ${requiredMigration}`);
    if (journal.version !== requiredMigration || journal.applied !== requiredMigration) throw new Error();
  } catch {
    await database.close();
    throw new Error('External database migrations are incomplete or the runtime role cannot read the journal.');
  }
}
if (ledger) {
  try {
    await new AccountDeletion(database.db, new LiveService(database.db), undefined).reconcile(ledger.entries);
  } catch {
    await database.close();
    throw new Error('Guest deletion reconciliation failed. The API was not started.');
  }
}
const { app } = await createApp({ ...appOptions, db: database.db });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: listenHost })
  .catch(async () => {
    await app.close();
    await database.close();
    throw new Error('API could not listen. Check the configured host and port.');
  });
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    let code = 0;
    try {
      await app.close();
    } catch {
      code = 1;
      app.log.error('API shutdown did not complete cleanly');
    }
    try {
      await database.close();
    } catch {
      code = 1;
    }
    process.exit(code);
  });
