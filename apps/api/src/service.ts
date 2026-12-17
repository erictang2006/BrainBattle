import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { attempts, guestEnrollments, lockGuestData, lockGuests, matches, profiles, readRows, rounds, type Database } from '@brain/db';
import { getGame } from '@brain/games';
import {
  DEFAULT_ROUNDS,
  GAME_ID,
  RULES_VERSION,
  presetAvatarId,
  type AttemptView,
  type MatchView,
  type RoundView,
} from '@brain/shared';

import { allocate } from './allocation-retries.js';
import { AppError, isUniqueViolation } from './errors.js';
import { acceptedDisplayName, visibleDisplayName } from './display-names.js';
import { pairAllowed, requireGuest, restricted, unavailable } from './moderation.js';
export { AppError } from './errors.js';
export { requireGuest as requireActiveGuest } from './moderation.js';

type Match = typeof matches.$inferSelect;
type Attempt = typeof attempts.$inferSelect;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const attemptView = (a: Attempt): AttemptView => ({
  score: a.score ?? 0,
  correct: a.correct ?? false,
  timedOut: a.timedOut ?? false,
});

export class GameService {
  constructor(
    private db: Database,
    private origin: string,
    private now = Date.now,
  ) {}
  async profile(id: string) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await requireGuest(tx, id);
      return this.ensureProfile(tx, id);
    });
  }
  // Returns the stored enrollment when another request or instance already committed this proof.
  async commitEnrollment(
    id: string,
    name: string | undefined,
    enrollment: typeof guestEnrollments.$inferInsert,
  ): Promise<{ created: true; profile: Awaited<ReturnType<GameService['profile']>> }
    | { created: false; enrollment: typeof guestEnrollments.$inferSelect }> {
    const existing = () => this.db.select().from(guestEnrollments)
      .where(eq(guestEnrollments.proofDigest, enrollment.proofDigest)).then(([row]) => row);
    const lost = Symbol('lost enrollment race');
    try {
      return await this.db.transaction(async (tx) => {
        await lockGuestData(tx);
        // A restriction deletes enrollments: do not insert one behind its back.
        await lockGuests(tx, [id], false);
        await requireGuest(tx, id);
        const profile = await this.ensureProfile(tx, id);
        if (name) await tx.update(profiles).set({ name }).where(eq(profiles.id, id));
        const [stored] = await tx.insert(guestEnrollments).values(enrollment)
          .onConflictDoNothing().returning({ proofDigest: guestEnrollments.proofDigest });
        // Roll back this attempt's profile too: its guest is unused when another enrollment won.
        if (!stored) throw lost;
        return { created: true as const, profile: name ? { ...profile, name } : profile };
      });
    } catch (error) {
      if (error !== lost) throw error;
      const winner = await existing();
      if (!winner) throw new AppError(503, 'Guest signup is busy. Please retry.');
      return { created: false, enrollment: winner };
    }
  }

  private async ensureProfile(tx: Tx, id: string) {
    let [profile] = await tx.select().from(profiles).where(eq(profiles.id, id));
    if (!profile) {
      await tx
        .insert(profiles)
        .values({
          id,
          name: `Player ${randomBytes(2).toString('hex').toUpperCase()}`,
          createdAt: this.now(),
        })
        .onConflictDoNothing();
      [profile] = await tx.select().from(profiles).where(eq(profiles.id, id));
    }
    if (profile.isMatchAlias) throw new AppError(401, 'Restore your guest profile first.');
    return { id: profile.id, name: visibleDisplayName(profile.name), avatarId: presetAvatarId(profile.avatarId) };
  }
  async rename(id: string, name: string, avatarId?: string) {
    const safe = acceptedDisplayName(name);
    if (!safe) throw new AppError(400, "Choose a respectful display name using 2–24 letters, numbers, spaces, underscores or hyphens.");
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await lockGuests(tx, [id], true);
      await requireGuest(tx, id);
      await tx.update(profiles).set({ name: safe, ...(avatarId ? { avatarId } : {}) })
        .where(eq(profiles.id, id));
      return this.ensureProfile(tx, id);
    });
  }
  async profileSummary(id: string) {
    // Preserve the all-mode gamesPlayed contract. Ghost play is a subset of
    // finished Friends matches, counted only after a settled ghost turn.
    const [result] = await readRows<{ played: number; friends: number; ghosts: number }>(this.db, sql`
      WITH mine AS (
        SELECT state, state->>'status' = 'completed' AND state->>'mode' IN ('duel','party') AS friends
        FROM live_rooms
        WHERE state->>'status' IN ('running','completed')
          AND state->'players' @> ${JSON.stringify([{ id }])}::jsonb
      )
      SELECT count(*) + (SELECT count(DISTINCT match_id) FROM attempts
          WHERE player_id = ${id} AND started_at IS NOT NULL) AS played,
        count(*) FILTER (WHERE friends) AS friends,
        count(*) FILTER (WHERE friends
          AND NOT (state->'players' @> ${JSON.stringify([{ id, forfeited: true }])}::jsonb)
          AND jsonb_path_exists(state,
            '$.*.players[*] ? (@.playerId == $player && @.ghost.rounds > 0)',
            jsonb_build_object('player', ${id}::text))) AS ghosts
      FROM mine
    `);
    return { gamesPlayed: Number(result.played), friendsCompleted: Number(result.friends),
      ghostGames: Number(result.ghosts) };
  }
  async list(playerId: string) {
    const rows = await readRows<{ id: string; mode: string; name: string | null; createdAt: number }>(this.db, sql`
      WITH recent AS (
        (SELECT id, mode, created_at, guest_id AS other FROM matches WHERE host_id = ${playerId}
         ORDER BY created_at DESC, id DESC LIMIT 8)
        UNION ALL
        (SELECT id, mode, created_at, host_id AS other FROM matches WHERE guest_id = ${playerId}
         AND host_id <> ${playerId} ORDER BY created_at DESC, id DESC LIMIT 8)
      )
      SELECT recent.id, mode, recent.created_at AS "createdAt", name
      FROM recent LEFT JOIN profiles ON other = profiles.id
      ORDER BY recent.created_at DESC, recent.id DESC LIMIT 8
    `);
    return rows.map(({ name, ...match }) => ({
      ...match, createdAt: Number(match.createdAt), opponent: name ? visibleDisplayName(name) : null,
    }));
  }
  async create(
    playerId: string,
    mode: 'solo' | 'challenge',
    rulesVersion: number = RULES_VERSION,
    roundCount: number = DEFAULT_ROUNDS,
    key?: string,
  ) {
    if (![5, 10].includes(roundCount)) throw new AppError(400, 'Choose five or ten rounds.');
    rulesVersion = roundCount === 10 ? 4 : rulesVersion;
    const id = await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // Creates state a restriction must see: wait for any block or restriction of this guest.
      await lockGuests(tx, [playerId], false);
      await requireGuest(tx, playerId);
      return allocate(tx, playerId, key, `match:create:${mode}:${rulesVersion}:${roundCount}`, this.now(),
        () => this.insertMatch(tx, playerId, mode, rulesVersion, roundCount));
    });
    return this.view(id, playerId);
  }
  private async insertMatch(tx: Tx, playerId: string, mode: 'solo' | 'challenge', rulesVersion: number, count: number) {
    const id = randomUUID();
    const now = this.now();
    await tx.insert(matches).values({
      id, hostId: playerId, mode, gameId: GAME_ID, rulesVersion,
      inviteToken: mode === 'challenge' ? randomBytes(24).toString('hex') : null,
      createdAt: now, expiresAt: now + 48 * 60 * 60 * 1000,
    });
    await tx.insert(rounds).values(Array.from({ length: count }, (_, i) => ({
      matchId: id, number: i + 1, seed: randomBytes(32).toString('hex'),
    })));
    return id;
  }
  async invitation(token: string, viewer?: string) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      const [match] = await tx.select().from(matches).where(eq(matches.inviteToken, token));
      if (!match || await restricted(tx, match.hostId) || (viewer && !await pairAllowed(tx, viewer, [match.hostId, ...(match.guestId ? [match.guestId] : [])])))
        throw new AppError(404, 'Challenge not found.');
      const [host] = await tx.select().from(profiles).where(eq(profiles.id, match.hostId));
      return {
        hostName: viewer && this.now() < match.expiresAt &&
          (!match.guestId || [match.guestId, match.hostId].includes(viewer)) ? visibleDisplayName(host.name) : 'Player',
        claimed: match.guestId !== null,
        expired: this.now() >= match.expiresAt,
        rounds: (await tx.select().from(rounds).where(eq(rounds.matchId, match.id))).length,
      };
    });
  }
  async claim(token: string, playerId: string) {
    const id = await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // Pairs the caller with the host: wait for any block or restriction of the caller.
      await lockGuests(tx, [playerId], false);
      await requireGuest(tx, playerId);
      const [match] = await tx
        .select()
        .from(matches)
        .where(eq(matches.inviteToken, token))
        .for('update');
      if (!match) throw new AppError(404, 'Challenge not found.');
      if (await restricted(tx, match.hostId) || !await pairAllowed(tx, playerId, [match.hostId, ...(match.guestId ? [match.guestId] : [])])) throw unavailable();
      if (match.hostId === playerId || match.guestId === playerId) return match.id;
      if (match.expiresAt <= this.now()) throw new AppError(410, 'This challenge has expired.');
      if (match.guestId) throw new AppError(409, 'Someone has already accepted this challenge.');
      await tx.update(matches).set({ guestId: playerId }).where(eq(matches.id, match.id));
      return match.id;
    });
    return this.view(id, playerId);
  }
  private async authorized<T>(
    id: string,
    playerId: string,
    work: (tx: Tx, match: Match) => Promise<T>,
    createsGuestState = false,
  ) {
    return this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // Only a rematch creates state (a new challenge) that a restriction must see.
      if (createsGuestState) await lockGuests(tx, [playerId], false);
      await requireGuest(tx, playerId);
      const [match] = await tx.select().from(matches).where(eq(matches.id, id)).for('update');
      if (!match || (match.hostId !== playerId && match.guestId !== playerId))
        throw new AppError(404, 'Match not found.');
      await tx
        .update(attempts)
        .set({ submittedAt: this.now(), score: 0, correct: false, timedOut: true })
        .where(
          and(
            eq(attempts.matchId, id),
            isNull(attempts.submittedAt),
            lte(attempts.deadline, this.now()),
          ),
        );
      return work(tx, match);
    });
  }
  async view(id: string, playerId: string) {
    return this.authorized(id, playerId, (tx, match) => this.project(tx, match, playerId));
  }
  async start(id: string, playerId: string, number: number) {
    return this.authorized(id, playerId, async (tx, match) => {
      const [stored] = await tx
        .select()
        .from(rounds)
        .where(and(eq(rounds.matchId, id), eq(rounds.number, number)));
      if (!stored) throw new AppError(404, 'Round not found.');
      const [existing] = await tx
        .select()
        .from(attempts)
        .where(
          and(
            eq(attempts.matchId, id),
            eq(attempts.playerId, playerId),
            eq(attempts.round, number),
          ),
        );
      // Retrying start never extends a stored clock, even after finalization.
      if (existing) return this.project(tx, match, playerId);
      if (match.expiresAt <= this.now()) throw new AppError(410, 'This match has expired.');
      if (number > 1) {
        const [previous] = await tx
          .select()
          .from(attempts)
          .where(
            and(
              eq(attempts.matchId, id),
              eq(attempts.playerId, playerId),
              eq(attempts.round, number - 1),
            ),
          );
        if (previous?.submittedAt == null)
          throw new AppError(409, 'Finish the previous round first.');
        const feedbackMs = getGame(match.gameId, match.rulesVersion).rules(number - 1).feedbackMs;
        if (this.now() < previous.submittedAt + feedbackMs)
          throw new AppError(409, 'Take a moment to see your result.');
      }
      const rules = getGame(match.gameId, match.rulesVersion).rules(number);
      const startedAt = this.now();
      const displayUntil =
        rules.answerTimeLimit === false
          ? startedAt + rules.displayMs
          : Math.min(startedAt + rules.displayMs, match.expiresAt - rules.answerMs);
      if (displayUntil <= startedAt)
        throw new AppError(410, 'There is not enough time left to start this round.');
      await tx
        .insert(attempts)
        .values({
          matchId: id,
          playerId,
          round: number,
          startedAt,
          displayUntil,
          deadline: rules.answerTimeLimit === false ? null : displayUntil + rules.answerMs,
        })
        .onConflictDoNothing();
      return this.project(tx, match, playerId);
    });
  }
  async submit(
    id: string,
    playerId: string,
    number: number,
    answer: number | null,
    submissionId: string,
  ) {
    return this.authorized(id, playerId, async (tx, match) => {
      const [attempt] = await tx
        .select()
        .from(attempts)
        .where(
          and(
            eq(attempts.matchId, id),
            eq(attempts.playerId, playerId),
            eq(attempts.round, number),
          ),
        );
      if (!attempt) throw new AppError(409, 'Start the round first.');
      if (attempt.submittedAt !== null) return this.project(tx, match, playerId);
      if (this.now() < attempt.displayUntil)
        throw new AppError(409, 'Wait until the puzzle is hidden.');
      const [used] = await tx
        .select()
        .from(attempts)
        .where(and(eq(attempts.playerId, playerId), eq(attempts.submissionId, submissionId)));
      if (used) throw new AppError(409, 'This submission ID was already used in another round.');
      const [round] = await tx
        .select()
        .from(rounds)
        .where(and(eq(rounds.matchId, id), eq(rounds.number, number)));
      const game = getGame(match.gameId, match.rulesVersion);
      const rules = game.rules(number);
      const expected = game.generate(round.seed, number).answer;
      const elapsed = this.now() - attempt.displayUntil;
      // A concurrent request in another match can claim this submission ID after the check above.
      // The unique index rejects it, which is a client conflict and not a server failure.
      await tx
        .update(attempts)
        .set({
          answer,
          submissionId,
          submittedAt: this.now(),
          score: game.score(expected, answer, elapsed, number),
          correct:
            answer === expected && (rules.answerTimeLimit === false || elapsed < rules.answerMs),
          timedOut: rules.answerTimeLimit !== false && elapsed >= rules.answerMs,
        })
        .where(
          and(
            eq(attempts.matchId, id),
            eq(attempts.playerId, playerId),
            eq(attempts.round, number),
            isNull(attempts.submittedAt),
          ),
        )
        .catch((error: unknown) => {
          if (isUniqueViolation(error))
            throw new AppError(409, 'This submission ID was already used in another round.');
          throw error;
        });
      return this.project(tx, match, playerId);
    });
  }
  async rematch(id: string, playerId: string, key?: string) {
    const next = await this.authorized(id, playerId, async (tx, match) => {
      const old = await this.project(tx, match, playerId);
      if (old.opponent && (!await pairAllowed(tx, playerId, [old.opponent.id]) || await restricted(tx, old.opponent.id)))
        throw unavailable();
      if (!old.yoursComplete) throw new AppError(409, 'Finish your rounds before a rematch.');
      return allocate(tx, playerId, key, `match:rematch:${id}`, this.now(),
        () => this.insertMatch(tx, playerId, old.mode, old.rounds.length === 10 ? 4 : RULES_VERSION, old.rounds.length));
    }, true);
    return this.view(next, playerId);
  }
  private async project(tx: Tx, match: Match, playerId: string): Promise<MatchView> {
    const all = await tx.select().from(attempts).where(eq(attempts.matchId, match.id));
    const storedRounds = await tx.select().from(rounds).where(eq(rounds.matchId, match.id));
    const otherId = match.hostId === playerId ? match.guestId : match.hostId;
    const [you] = await tx
      .select({ id: profiles.id, name: profiles.name, avatarId: profiles.avatarId })
      .from(profiles)
      .where(eq(profiles.id, playerId));
    const [other] = otherId
      ? await tx
          .select({ id: profiles.id, name: profiles.name, avatarId: profiles.avatarId, alias: profiles.isMatchAlias })
          .from(profiles)
          .where(eq(profiles.id, otherId))
      : [];
    const now = this.now();
    const roundViews: RoundView[] = [];
    for (let number = 1; number <= storedRounds.length; number++) {
      const mine = all.find((a) => a.playerId === playerId && a.round === number);
      const theirs = all.find((a) => a.playerId === otherId && a.round === number);
      const done = mine?.submittedAt != null;
      const finalized = done && (match.mode === 'solo' || theirs?.submittedAt != null);
      const state = done
        ? 'done'
        : mine
          ? now < mine.displayUntil
            ? 'display'
            : 'answer'
          : number === 1 || roundViews[number - 2].state === 'done'
            ? 'ready'
            : 'locked';
      const rules = getGame(match.gameId, match.rulesVersion).rules(number);
      const view: RoundView = { number, state, finalized, rules };
      if (done && mine?.submittedAt != null)
        view.feedbackUntil = mine.submittedAt + rules.feedbackMs;
      if (mine) {
        view.displayUntil = mine.displayUntil;
        if (mine.deadline !== null) view.deadline = mine.deadline;
      }
      if (state === 'display') {
        const round = storedRounds.find(round => round.number === number)!;
        view.puzzle = getGame(match.gameId, match.rulesVersion).generate(round.seed, number).puzzle;
      }
      if (done) view.attempt = attemptView(mine!);
      if (finalized) {
        const storedRound = storedRounds.find((round) => round.number === number)!;
        const generated = getGame(match.gameId, match.rulesVersion).generate(
          storedRound.seed,
          number,
        );
        // A challenge uses the same puzzle for both players. Reveal once both are locked.
        view.reveal = {
          puzzle: generated.puzzle,
          correctAnswer: generated.answer,
          submittedAnswer: mine!.answer ?? null,
        };
      }
      if (finalized && theirs) view.opponent = attemptView(theirs);
      roundViews.push(view);
    }
    const yoursComplete = roundViews.every((r) => r.state === 'done');
    const complete = roundViews.every((r) => r.finalized);
    const total = roundViews.reduce((sum, r) => sum + (r.attempt?.score ?? 0), 0);
    const result: MatchView = {
      id: match.id,
      mode: match.mode as MatchView['mode'],
      gameId: GAME_ID,
      rulesVersion: match.rulesVersion,
      you: { ...you, name: visibleDisplayName(you.name), avatarId: presetAvatarId(you.avatarId) },
      opponent: other ? {
        id: other.id, name: visibleDisplayName(other.name), avatarId: presetAvatarId(other.avatarId),
        ...(other.alias ? { matchAlias: true as const } : {}),
      } : null,
      rounds: roundViews,
      expiresAt: match.expiresAt,
      complete,
      yoursComplete,
      total,
      serverNow: now,
    };
    if (match.hostId === playerId && match.inviteToken && now < match.expiresAt)
      result.inviteUrl = `${this.origin}/invite/${match.inviteToken}`;
    if (complete && match.mode === 'challenge') {
      const opponentTotal = roundViews.reduce((sum, r) => sum + (r.opponent?.score ?? 0), 0);
      result.opponentTotal = opponentTotal;
      result.winner =
        total === opponentTotal ? 'draw' : total > opponentTotal ? playerId : otherId!;
    }
    return result;
  }
}
