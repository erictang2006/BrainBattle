import { config } from 'dotenv';
import { resolve } from 'node:path';
import { databaseEnvironment, openDatabase, projectRoot } from '@brain/db';
import { createApp, validateAppConfiguration } from './app.js';
config({ path: `${projectRoot}.env` });
const { production, url, directory, tls } = databaseEnvironment(process.env);
const appOptions = {
  secret: process.env.SESSION_SECRET ?? 'local-development-only-change-before-deploying',
  origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  production,
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseKey: process.env.SUPABASE_ANON_KEY,
  logger: true,
};
validateAppConfiguration(appOptions);
const database = await openDatabase({ url, tls, directory: resolve(projectRoot, directory) });
const { app } = await createApp({ ...appOptions, db: database.db });
await app.listen({ port: Number(process.env.PORT ?? 4000), host: process.env.HOST ?? '127.0.0.1' });
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    await app.close();
    await database.close();
    process.exit(0);
  });
