import { writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { PhotoAvatars, supabaseAvatarStorage } from './photo-avatars.js';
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
            z.enum(['resolve', 'dismiss', 'reset-name', 'restrict', 'reverse', 'remove-avatar']),
            z.enum(['reviewed', 'insufficient-evidence', 'policy-violation', 'appeal']),
          ])
          .parse([report, action, reason])
      : undefined;
  const photoQueue = command === 'avatar-queue' && report === undefined;
  const photoPreview = command === 'avatar-preview' && report && action && !reason;
  const photoDecision = command === 'avatar-decide' && report && (action === 'approve' || action === 'reject')
    && reason === '--apply' && !confirm;
  if (!review && !decision && !photoQueue && !photoPreview && !photoDecision)
    throw new Error('Use review, decide, avatar-queue, avatar-preview, or avatar-decide.');
  const database = await openDatabase({
    url,
    tls: { caFile: process.env.BRAIN_MODERATION_DATABASE_CA_FILE },
    migrate: false,
  });
  try {
    const moderation = new ModerationService(database.db, new LiveService(database.db));
    if (photoQueue || photoPreview || photoDecision) {
      const storageURL = process.env.SUPABASE_URL;
      const storageKey = process.env.SUPABASE_AUTH_ADMIN_KEY;
      const storage = storageURL && storageKey && new URL(storageURL).origin === storageURL &&
        new URL(storageURL).protocol === 'https:'
        ? supabaseAvatarStorage(createClient(storageURL, storageKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { fetch: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) }) },
        })) : undefined;
      const photos = new PhotoAvatars(database.db, storage, false);
      if (photoQueue) console.log(JSON.stringify(await photos.review(), null, 2));
      else if (photoPreview) {
        const bytes = await photos.reviewPhoto(z.uuid().parse(report));
        await writeFile(action!, bytes, { mode: 0o600, flag: 'wx' });
        console.log('Private preview written.');
      } else {
        await photos.decide(z.uuid().parse(report), operator, action === 'approve');
        console.log('Avatar moderation action recorded.');
      }
    } else if (decision) {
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
