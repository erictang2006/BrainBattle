import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { asc, eq, inArray, lte } from 'drizzle-orm';
import { guestDigest, guestEnrollments, type Database } from '@brain/db';
import type { Profile } from '@brain/shared';
import { AppError } from './errors.js';
import { GameService } from './service.js';
import { requireGuest } from './moderation.js';

type GuestSession = { guestId?: string; localId?: string; access?: string; refresh?: string };
const ttl = 10 * 60_000;

export class GuestEnrollment {
  private readonly key: Buffer;
  private readonly unfinished = new Map<string, { session: GuestSession; until: number }>();
  private readonly pending = new Map<
    string,
    Promise<{ session: GuestSession; profile: Profile }>
  >();

  constructor(
    private db: Database,
    private games: GameService,
    secret: string,
    private now = Date.now,
    // Removes a provider user that lost an enrollment race and was never returned to a client.
    private discardProviderUser?: (id: string) => Promise<void>,
  ) {
    this.key = createHash('sha256')
      .update('brain-battle-guest-enrollment:')
      .update(secret)
      .digest();
  }

  private seal(session: GuestSession, digest: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(digest));
    return Buffer.concat([
      iv,
      cipher.update(JSON.stringify(session)),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString('base64url');
  }

  private open(value: string, digest: string): GuestSession {
    const sealed = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(0, 12));
    decipher.setAAD(Buffer.from(digest));
    decipher.setAuthTag(sealed.subarray(-16));
    return JSON.parse(
      Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]).toString(),
    );
  }

  start(
    proof: string,
    transport: 'native' | 'web',
    create: () => Promise<GuestSession>,
    name?: string,
  ) {
    const digest = guestDigest(`${transport}:${proof}`);
    const existing = this.pending.get(digest);
    if (existing) return existing;
    if (this.pending.size >= 64) throw new AppError(503, 'Guest signup is busy. Please retry.');
    const request = this.enroll(digest, create, name).finally(() => this.pending.delete(digest));
    this.pending.set(digest, request);
    return request;
  }

  private async enroll(digest: string, create: () => Promise<GuestSession>, name?: string) {
    const [previous] = await this.db
      .select()
      .from(guestEnrollments)
      .where(eq(guestEnrollments.proofDigest, digest));
    if (previous) {
      if (previous.expiresAt <= this.now())
        throw new AppError(401, 'This signup attempt expired.', 'guest_terminal');
      await requireGuest(this.db, previous.guestId);
      return {
        session: this.open(previous.sessionCiphertext, digest),
        profile: await this.games.profile(previous.guestId),
      };
    }
    const cached = this.unfinished.get(digest);
    if (this.unfinished.size >= 64 && !cached)
      throw new AppError(503, 'Guest signup is temporarily unavailable. Please retry.');
    const session = cached && cached.until > this.now() ? cached.session : await create();
    this.unfinished.set(digest, { session, until: cached?.until ?? this.now() + ttl });
    const id = session.guestId ?? session.localId!;
    const committed = await this.games.commitEnrollment(id, name, {
      proofDigest: digest,
      guestId: id,
      sessionCiphertext: this.seal(session, digest),
      expiresAt: this.now() + ttl,
    });
    this.unfinished.delete(digest);
    if (committed.created) return { profile: committed.profile, session };
    // Another instance committed this proof first. Return its session, and drop the user created here.
    const winner = committed.enrollment;
    if (winner.guestId !== id && this.discardProviderUser)
      // Best effort: the user was never returned to a client. Surface failures (without the id) so an
      // operator can notice orphaned anonymous provider users instead of losing them silently.
      await this.discardProviderUser(id).catch(() => {
        console.error('Could not remove a provider user created by a lost enrollment race');
      });
    if (winner.expiresAt <= this.now())
      throw new AppError(401, 'This signup attempt expired.', 'guest_terminal');
    await requireGuest(this.db, winner.guestId);
    return {
      session: this.open(winner.sessionCiphertext, digest),
      profile: await this.games.profile(winner.guestId),
    };
  }

  async prune() {
    for (const [key, cached] of this.unfinished)
      if (cached.until <= this.now()) this.unfinished.delete(key);
    const due = await this.db
      .select({ digest: guestEnrollments.proofDigest })
      .from(guestEnrollments)
      .where(lte(guestEnrollments.expiresAt, this.now()))
      .orderBy(asc(guestEnrollments.expiresAt))
      .limit(100);
    if (due.length)
      await this.db.delete(guestEnrollments).where(
        inArray(
          guestEnrollments.proofDigest,
          due.map(({ digest }) => digest),
        ),
      );
  }
}
