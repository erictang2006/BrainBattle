import { config } from 'dotenv';
import { resolve } from 'node:path';
import { databaseEnvironment, openDatabase, projectRoot } from './index.js';
config({ path: `${projectRoot}.env` });
const { url, directory, tls } = databaseEnvironment(process.env);
const database = await openDatabase({
  url,
  tls,
  directory: resolve(projectRoot, directory),
});
await database.close();
console.log('All pending migrations applied.');
