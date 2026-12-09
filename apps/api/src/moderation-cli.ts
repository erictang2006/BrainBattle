import { openDatabase } from '@brain/db';
import { z } from 'zod';
import { AppError } from './errors.js';
import { LiveService } from './live-service.js';
import { ModerationService } from './moderation.js';

async function main() {
  const [command, report, action, reason, confirm, extra] = process.argv.slice(2);
  const operator = z
    .string()
    .regex(/^[a-zA-Z0-9_-]{2,40}$/)
    .parse(process.env.BRAIN_MODERATION_OPERATOR);
  const url = process.env.BRAIN_MODERATION_DATABASE_URL;
  if (!url) throw new Error('A dedicated operator database connection is required.');
  const review = command === 'review' && report === undefined;
  const decision =
    command === 'decide' && confirm === '--apply' && extra === undefined
      ? z
          .tuple([
            z.uuid(),
            z.enum(['resolve', 'dismiss', 'reset-name', 'restrict', 'reverse']),
            z.enum(['reviewed', 'insufficient-evidence', 'policy-violation', 'appeal']),
          ])
          .parse([report, action, reason])
      : undefined;
  if (!review && !decision)
    throw new Error('Use review or decide REPORT_ID ACTION REASON --apply.');
  const database = await openDatabase({
    url,
    tls: { caFile: process.env.BRAIN_MODERATION_DATABASE_CA_FILE },
    migrate: false,
  });
  try {
    const moderation = new ModerationService(database.db, new LiveService(database.db));
    if (decision) {
      const [id, outcome, why] = decision;
      await moderation.decide(id, operator, outcome, why);
      console.log('Moderation action recorded.');
    } else {
      // Private operator output. Reporter identifiers are excluded. JSON encodes unsafe control characters.
      console.log(JSON.stringify(await moderation.review(), null, 2));
    }
  } finally {
    await database.close();
  }
}

main().catch((error) => {
  // Connection failures may include credentials. Avoid logging the underlying driver error.
  console.error(
    error instanceof AppError
      ? error.message
      : 'Moderation command failed. Check the documented arguments, role and database configuration.',
  );
  process.exitCode = 1;
});
