import { randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  attempts,
  guestEnrollments,
  guestRestrictions,
  isGuestDeleted,
  liveRooms,
  lockGuestData,
  lockGuests,
  matches,
  moderationActions,
  playerBlocks,
  playerReports,
  profiles,
  rounds,
  type Database,
  type Transaction,
} from '@brain/db';
import { z } from 'zod';
import { AppError } from './errors.js';
import { retireAvatarRecords } from './avatar-records.js';
import { visibleDisplayName } from './display-names.js';
import type { LiveService } from './live-service.js';

export const interactionInput = z
  .object({
    targetId: z.uuid(),
    contextId: z.uuid(),
    contextKind: z.enum(['room', 'match']),
  })
  .strict();
export const reportInput = interactionInput.extend({
  category: z.enum(['name', 'abuse', 'disruption', 'other', 'avatar']),
});
type Interaction = z.infer<typeof interactionInput>;
type Report = z.infer<typeof reportInput>;

export function unavailable() {
  return new AppError(
    409,
    'This multiplayer session is unavailable. Return home or try a different session.',
  );
}

export async function requireGuest(
  db: Database | Transaction,
  id: string,
  allowRestricted = false,
) {
  if (await isGuestDeleted(db, id))
    throw new AppError(401, 'This guest account was deleted.', 'guest_terminal');
  if (!allowRestricted && (await restricted(db, id)))
    throw new AppError(
      403,
      'This guest account is restricted. Contact support for help.',
      'guest_restricted',
    );
}

export async function restricted(db: Database | Transaction, id: string) {
  const [row] = await db.select().from(guestRestrictions).where(eq(guestRestrictions.guestId, id));
  return !!row;
}

export async function pairAllowed(db: Database | Transaction, id: string, others: string[]) {
  const peers = others.filter((other) => other !== id);
  if (!peers.length) return true;
  const [row] = await db
    .select()
    .from(playerBlocks)
    .where(
      or(
        and(eq(playerBlocks.blockerId, id), inArray(playerBlocks.blockedId, peers)),
        and(eq(playerBlocks.blockedId, id), inArray(playerBlocks.blockerId, peers)),
      ),
    )
    .limit(1);
  return !row;
}

async function verifyInteraction(tx: Transaction, actor: string, interaction: Interaction) {
  const { targetId, contextId, contextKind } = interaction;
  if (actor === targetId) throw new AppError(400, 'Choose another player.');
  const [target] = await tx.select().from(profiles).where(eq(profiles.id, targetId));
  if (!target || target.isMatchAlias) throw unavailable();
  if (contextKind === 'match') {
    const [row] = await tx.select().from(matches).where(eq(matches.id, contextId));
    if (
      !row ||
      ![row.hostId, row.guestId].includes(actor) ||
      ![row.hostId, row.guestId].includes(targetId)
    )
      throw unavailable();
    return target.name;
  }
  const [row] = await tx.select().from(liveRooms).where(eq(liveRooms.id, contextId));
  const players = (row?.state as { players?: { id: string; name: string }[] } | undefined)?.players;
  const participant = players?.find((p) => p.id === targetId);
  if (!participant || !players?.some((p) => p.id === actor)) throw unavailable();
  return participant.name;
}

// Settle only the departing side. Preserving the opponent's rounds lets them finish independently.
async function settleChallenges(
  tx: Transaction,
  actor: string,
  other: string | undefined,
  now: number,
) {
  const own = or(eq(matches.hostId, actor), eq(matches.guestId, actor));
  const peer = other ? or(eq(matches.hostId, other), eq(matches.guestId, other)) : undefined;
  // Row locks: a concurrent claim or round write cannot be overwritten with a stale copy.
  const shared = await tx
    .select()
    .from(matches)
    .where(and(own, peer, eq(matches.mode, 'challenge')))
    .orderBy(matches.id)
    .for('update');
  for (const match of shared) {
    await tx.update(matches).set({ inviteToken: null }).where(eq(matches.id, match.id));
    const played = await tx
      .select({ number: rounds.number })
      .from(rounds)
      .where(eq(rounds.matchId, match.id));
    if (!played.length) continue;
    await tx
      .insert(attempts)
      .values(
        played.map(({ number }) => ({
          playerId: actor,
          matchId: match.id,
          round: number,
          startedAt: now,
          displayUntil: now,
          submittedAt: now,
          score: 0,
          correct: false,
          timedOut: true,
        })),
      )
      .onConflictDoNothing();
    await tx
      .update(attempts)
      .set({ submittedAt: now, score: 0, correct: false, timedOut: true })
      .where(
        and(
          eq(attempts.matchId, match.id),
          eq(attempts.playerId, actor),
          isNull(attempts.submittedAt),
        ),
      );
  }
}

export class ModerationService {
  constructor(
    private db: Database,
    private live: LiveService,
    private now = Date.now,
  ) {}

  async report(actor: string, input: Report) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // Serializes this reporter's duplicate check and daily limit.
      await lockGuests(tx, [actor], true);
      await requireGuest(tx, actor);
      const evidence = await verifyInteraction(tx, actor, input);
      const [profile] = input.category === 'avatar'
        ? await tx.select({ photo: profiles.photoAvatarId }).from(profiles).where(eq(profiles.id, input.targetId))
        : [];
      if (input.category === 'avatar' && !profile?.photo)
        throw new AppError(409, 'This player no longer has a photo to report.');
      const previous = await tx
        .select({ id: playerReports.id })
        .from(playerReports)
        .where(
          and(
            eq(playerReports.reporterId, actor),
            eq(playerReports.targetId, input.targetId),
            eq(playerReports.contextId, input.contextId),
            eq(playerReports.contextKind, input.contextKind),
            eq(playerReports.category, input.category),
            profile?.photo ? eq(playerReports.evidenceAvatarId, profile.photo) : undefined,
          ),
        );
      if (previous.length) return { received: true };
      const recent = await tx
        .select({ id: playerReports.id })
        .from(playerReports)
        .where(
          and(
            eq(playerReports.reporterId, actor),
            gte(playerReports.createdAt, this.now() - 86_400_000),
          ),
        )
        .limit(10);
      if (recent.length === 10)
        throw new AppError(
          429,
          'Report limit reached. Please contact support for urgent concerns.',
        );
      await tx
        .insert(playerReports)
        .values({
          ...input,
          id: randomUUID(),
          reporterId: actor,
          createdAt: this.now(),
          evidenceAvatarId: profile?.photo,
          evidenceName: input.category === 'name' ? evidence.slice(0, 96) : null,
        })
        .onConflictDoNothing();
      return { received: true };
    });
  }

  async blocks(actor: string) {
    const rows = await this.db
      .select({ id: profiles.id, name: profiles.name })
      .from(playerBlocks)
      .innerJoin(profiles, eq(profiles.id, playerBlocks.blockedId))
      .where(eq(playerBlocks.blockerId, actor))
      .orderBy(playerBlocks.createdAt)
      .limit(200);
    return rows.map((row) => ({ ...row, name: visibleDisplayName(row.name) }));
  }

  async block(actor: string, input: Interaction) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await requireGuest(tx, actor);
      // Verify the interaction before locking, so a caller cannot use an arbitrary UUID to
      // stall that guest. A repeat of an existing block needs no lock and writes nothing.
      const [existing] = await tx.select({ id: playerBlocks.blockedId }).from(playerBlocks)
        .where(and(eq(playerBlocks.blockerId, actor), eq(playerBlocks.blockedId, input.targetId)));
      if (existing) return { rooms: [] };
      await verifyInteraction(tx, actor, input);
      // Both sides: a join, rematch or claim by either guest waits for the block to commit.
      // Everything below re-reads and re-verifies under the lock.
      await lockGuests(tx, [actor, input.targetId], true);
      await requireGuest(tx, actor);
      const own = await tx
        .select({ id: playerBlocks.blockedId })
        .from(playerBlocks)
        .where(eq(playerBlocks.blockerId, actor))
        .limit(200);
      if (own.some(({ id }) => id === input.targetId)) return { rooms: [] };
      if (own.length === 200)
        throw new AppError(429, 'Blocked Players is full. Unblock a player before adding another.');
      await verifyInteraction(tx, actor, input);
      await tx
        .insert(playerBlocks)
        .values({ blockerId: actor, blockedId: input.targetId, createdAt: this.now() });
      await settleChallenges(tx, actor, input.targetId, this.now());
      return { rooms: await this.live.exitForSafety(tx, actor, input.targetId) };
    });
  }

  async unblock(actor: string, target: string) {
    await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await lockGuests(tx, [actor], true);
      await requireGuest(tx, actor);
      await tx
        .delete(playerBlocks)
        .where(and(eq(playerBlocks.blockerId, actor), eq(playerBlocks.blockedId, target)));
    });
    return { unblocked: true };
  }

  async review() {
    return this.db
      .select({
        id: playerReports.id,
        targetId: playerReports.targetId,
        contextId: playerReports.contextId,
        contextKind: playerReports.contextKind,
        category: playerReports.category,
        evidenceName: playerReports.evidenceName,
        evidenceAvatarId: playerReports.evidenceAvatarId,
        createdAt: playerReports.createdAt,
      })
      .from(playerReports)
      .where(isNull(playerReports.decision))
      .orderBy(playerReports.createdAt)
      .limit(50);
  }

  async decide(
    reportId: string,
    operator: string,
    action: 'resolve' | 'dismiss' | 'reset-name' | 'restrict' | 'reverse' | 'remove-avatar',
    reason: 'reviewed' | 'insufficient-evidence' | 'policy-violation' | 'appeal',
  ) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // A report's target never changes. Lock it before reading the decision so two
      // operators deciding the same report, or any target action, serialize.
      const [subject] = await tx
        .select({ targetId: playerReports.targetId })
        .from(playerReports)
        .where(eq(playerReports.id, reportId));
      if (!subject) throw new AppError(404, 'Report not found.');
      await lockGuests(tx, [subject.targetId], true);
      const [report] = await tx
        .select({
          targetId: playerReports.targetId,
          decision: playerReports.decision,
          evidenceAvatarId: playerReports.evidenceAvatarId,
          databaseRole: sql<string>`current_user::text`,
        })
        .from(playerReports)
        .where(eq(playerReports.id, reportId));
      if (!report) throw new AppError(404, 'Report not found.');
      const target = report.targetId;
      if (report.decision && action !== 'reverse')
        throw new AppError(409, 'Report already reviewed.');
      if (action === 'reverse' && !(await restricted(tx, target)))
        throw new AppError(409, 'Guest is not restricted.');

      if (action === 'remove-avatar') {
        if (!report.evidenceAvatarId) throw new AppError(409, 'The report has no photo reference.');
        await retireAvatarRecords(tx, target, this.now(), report.evidenceAvatarId);
      }
      if (action === 'restrict') {
        await tx.insert(guestRestrictions).values({ guestId: target }).onConflictDoNothing();
        await tx.delete(guestEnrollments).where(eq(guestEnrollments.guestId, target));
        await settleChallenges(tx, target, undefined, this.now());
        await this.live.exitForSafety(tx, target);
      }
      if (action === 'reverse')
        await tx.delete(guestRestrictions).where(eq(guestRestrictions.guestId, target));
      if (action === 'reset-name') {
        await tx.update(profiles).set({ name: 'Player' }).where(eq(profiles.id, target));
        await this.live.resetStoredName(tx, target);
      }
      if (action !== 'reverse')
        await tx
          .update(playerReports)
          .set({
            decision: action === 'dismiss' ? 'dismissed' : 'resolved',
            evidenceName: null,
          })
          .where(eq(playerReports.id, reportId));
      await tx.insert(moderationActions).values({
        id: randomUUID(),
        targetId: target,
        reportId,
        avatarId: action === 'remove-avatar' ? report.evidenceAvatarId : null,
        operatorLabel: `${report.databaseRole}/${operator}`,
        action,
        reason,
        createdAt: this.now(),
      });
    });
  }
}
