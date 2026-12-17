import { advanceBarrier, barrierView, defaultProgression, openBarrier, type ReadyBarrier } from './progression.js';
import { GHOST_EXPERIENCE, POLISH_EXPERIENCE, PROGRESSION_EXPERIENCE, type ProgressionMode } from '@brain/shared/live';
import { ghostPoints } from './ghost-mode.js';
import { OBJECT_MEMORY_EXPERIENCE, type ObjectMemoryHistory, type ObjectMemoryUpdate } from '@brain/shared';
import { advanceObjectMemory, leaveObjectMemory, objectMemoryPrivate, objectMemoryProgress, objectMemoryWakeTimes, startObjectMemory, submitObjectMemory, type ObjectMemoryState } from './object-memory.js';
import { allocate } from './allocation-retries.js';
import {
  startBoxes,
  advanceBoxes,
  submitBoxes,
  boxesRound,
  readyBoxes,
  type BoxSurvival,
} from './box-survival.js';
import { startOdd, advanceOdd, submitOdd, oddView, oddRank, type OddState } from './odd-one-out.js';
import { QUICK_MATH_EXPERIENCE, oddDefaultRounds, oddRoundCount, type OddHistory, type QuickMathHistory, type QuickMathUpdate, type SoloSummary } from '@brain/shared';
import { quickMathPlayer, quickMathProgress, startQuickMath, submitQuickMath, type QuickMathState } from './quick-math.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import { liveRooms, lockGuestData, lockGuests, profiles, readRows, soloRuns, type Database } from '@brain/db';
import {
  GAME_ID,
  RULES_VERSION,
  presetAvatarId,
  type LiveCommand,
  type LiveSnapshot,
  type LiveResult,
  type MemoryHistory,
  type NumberMemoryHistory,
  type MemoryUpdate,
  type ReactionHistory,
} from '@brain/shared';
import { getGame } from '@brain/games';
import { AppError, requireActiveGuest } from './service.js';
import { pairAllowed, restricted, unavailable } from './moderation.js';
import { visibleDisplayName } from './display-names.js';
import {
  advanceMemory,
  memoryView,
  retryMemory,
  startMemory,
  tapMemory,
  type MemoryState,
} from './visual-memory.js';

import {
  advanceNumberMemory,
  numberMemoryView,
  startNumberMemory,
  submitNumberMemory,
  type NumberState,
} from './number-memory.js';

import {
  startReaction,
  advanceReaction,
  anonymizeReaction,
  beginReaction,
  submitReaction,
  finishReaction,
  reactionView,
  reactionRank,
  REACTION_RULES_VERSION,
  type ReactionState,
} from './reaction-time.js';

type Player = { avatarId?: string; id: string; name: string; ready: boolean; forfeited: boolean; matchAlias?: true; safetyExited?: true; departed?: true };
type StoredResult = LiveResult & { submissionId: string | null };
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type History = { number: number; results: StoredResult[] };
type State = {
  experienceVersion?: LiveSnapshot['experienceVersion'];
  archived?: boolean;
  matchNumber?: number;
  survival?: BoxSurvival;
  progressionMode?: ProgressionMode;
  progressionGate?: ReadyBarrier;
  format?: LiveSnapshot['format'];
  memory?: MemoryState;
  numberMemory?: NumberState;
  reaction?: ReactionState;
  /** Set on every newly created room/match; absent rooms keep reaction rules v1. */
  reactionRulesVersion?: number;
  odd?: OddState;
  quickMath?: QuickMathState;
  objectMemory?: ObjectMemoryState;
  mixed?: {
    index: number;
    stage?: State;
    prepareUntil?: number;
    games: NonNullable<LiveSnapshot['mixed']>['games'];
  };
  version: 1;
  id: string;
  code: string;
  revision: number;
  rulesVersion: number;
  status: LiveSnapshot['status'];
  hostId: string;
  players: Player[];
  kickedPlayers?: string[];
  expiresAt: number;
  mode?: 'solo' | 'duel' | 'party';
  pendingSolo?: { completedAt: number; retryAt: number; delay: number };
  capacity?: number;
  roundCount?: number;
  history?: History[];
  nextAt?: number;
  rematchCode?: string;
  round?: {
    number?: number;
    seed: string;
    startsAt: number;
    displayUntil: number;
    deadline: number | null;
    results: StoredResult[];
  };
};
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const polishedRoom = (version?: number) => (version ?? 0) >= POLISH_EXPERIENCE;
const memoryTransition = (version?: number) => polishedRoom(version) ? 4000 : undefined;
const objectArtRules = (version?: number) => polishedRoom(version) ? 2 : 1;
const canKickPlayers = (state: State) =>
  state.status === 'lobby' && state.mode !== 'solo' && !state.archived && state.matchNumber !== undefined;
const abandonedRoomMs = 24 * 60 * 60 * 1000;
const roomUpdateBatch = 50;
const roomRetryBatch = 8;
const disconnectRetryLimit = 5;
type RoomRetry = { at: number; failures: number; presence: boolean; persistedDeadline: boolean };
/**
 * Unexpired lobbies one guest may host at once. A lobby outlives an app that was force-quit for
 * up to two hours, so this leaves room for a few abandoned lobbies beside the one in use while
 * still bounding each guest's open rooms independently of how fast they may create them.
 */
export const openLobbyLimit = 5;
/** Equal integer placement steps avoid introducing a rounding tiebreak across games. */
export function mixedBattlePoints(playerCount: number, rank: number) {
  return 100 * (playerCount - rank);
}
/**
 * Every room that can name a guest, in a form the planner can answer from indexes:
 * - roster: players[] and everything derived from it (results, sub-states, mixed stage, a member
 *   host), via live_rooms_safety_members on state->'players' (jsonb_path_ops, so only @>);
 * - host: a lobby keeps hostId after its last player leaves or safety-exits, and older rooms can
 *   name a host no longer on the roster, via live_rooms_host on state->>'hostId'.
 * - removals: a kicked guest can be absent from the roster, via live_rooms_kicked_players.
 * The expressions match the indexes in 0010, 0014 and 0015.
 */
export function guestRoomLookup(id: string) {
  return sql`(${liveRooms.state}->'players' @> ${JSON.stringify([{ id }])}::jsonb
    OR ${liveRooms.state}->>'hostId' = ${id}
    OR ${liveRooms.state}->'kickedPlayers' @> ${JSON.stringify([id])}::jsonb)`;
}
/** Rooms linking to rematch rooms that were removed; the `?` predicate selects the partial index. */
export function rematchLinkLookup(codes: string[]) {
  return and(sql`${liveRooms.state} ? 'rematchCode'`, inArray(sql`${liveRooms.state}->>'rematchCode'`, codes));
}
/** One locked aggregate per room; never serialize this private state to a client. */
export class LiveService {
  private presence = new Map<string, Map<string, Set<string>>>();
  private subscriptions = new Map<string, Map<string, string>>();
  private recoveryAvailable = new Set<string>();
  private offlineSince = new Map<string, number>();
  private roomRetries = new Map<string, RoomRetry>();
  private nextPresenceCleanup = 0;
  private objectMemoryStates = new WeakMap<LiveSnapshot, ObjectMemoryState>();
  private quickMathStates = new WeakMap<LiveSnapshot, QuickMathState>();
  private excludedViewers = new WeakMap<LiveSnapshot, Set<string>>();
  onPlayerRemoved: (code: string, playerId: string) => void = () => {};
  onWake: (deadline: number) => void = () => {};
  private memoryReceipts = new WeakMap<LiveSnapshot, { viewerId: string; sourceSocket?: string }>();
  onChanged: (state: LiveSnapshot, compact?: 'visual-memory' | 'quick-math' | 'object-memory') => void = () => {};
  constructor(
    private db: Database,
    private now: () => number = Date.now,
    private codeFactory: () => string = () =>
      [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join(''),
    private trace?: (name: string, elapsed: number) => void,
  ) {}
  async create(
    playerId: string,
    input: {
      roundCount?: number;
      oddRoundCount?: number;
      mode?: 'duel' | 'party';
      capacity?: number;
      rulesVersion?: number;
      format?: State['format'];
      solo?: boolean;
      experienceVersion?: LiveSnapshot['experienceVersion'];
    } = {},
    key?: string,
  ) {
    const format = input.format ?? 'counting-boxes';
    this.requireFormat(format, input.experienceVersion);
    if (input.oddRoundCount !== undefined &&
        (format !== 'odd-one-out' || !polishedRoom(input.experienceVersion) || !oddRoundCount.safeParse(input.oddRoundCount).success))
      throw new AppError(400, 'Choose 5, 10, 15, or 20 rounds in a compatible Odd One Out room.');
    const roundCount = format === 'mixed-battle' ? this.mixedFormats(input.experienceVersion).length
      : format === 'odd-one-out' ? polishedRoom(input.experienceVersion) ? (input.oddRoundCount ?? oddDefaultRounds) : 5
        : format === 'counting-boxes' ? (input.roundCount ?? 5) : 1;
    const rulesVersion = format === 'counting-boxes'
      ? input.roundCount === 10 ? 4 : (input.rulesVersion ?? RULES_VERSION)
      : 1;
    const code = await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      // Creates state a restriction must see: wait for any block or restriction of this guest.
      await lockGuests(tx, [playerId], false);
      await requireActiveGuest(tx, playerId);
      const [profile] = await tx.select().from(profiles).where(eq(profiles.id, playerId));
      if (!profile) throw new AppError(401, 'Restore your guest profile first.');
      // The slot check runs inside allocate's callback, so replaying a completed idempotent
      // request returns its room without being counted against the guest's open lobbies.
      return allocate(tx, playerId, key, `room:create:${JSON.stringify(input)}`, this.now(), async () => {
        if (!input.solo) await this.reserveLobby(tx, playerId);
        return (await this.insertRoom(
          tx,
          profile,
          roundCount,
          input.solo ? 'solo' : (input.experienceVersion ?? 0) >= 3 ? 'party' : (input.mode ?? 'duel'),
          input.solo ? 1 : (input.experienceVersion ?? 0) >= 3 ? 8 : input.capacity ?? (input.mode === 'party' ? 8 : 2),
          rulesVersion,
          format,
          (room) => {
            const version = input.experienceVersion;
            if (version) {
              room.experienceVersion = version;
              if (version >= 3) room.matchNumber = 1;
              if (version >= PROGRESSION_EXPERIENCE && !input.solo) room.progressionMode = defaultProgression(room.format);
              if (room.format === 'counting-boxes') room.rulesVersion = Math.min(version + 3, 8);
            }
            if (input.solo) this.startSolo(room, this.now(), polishedRoom(version) ? roundCount : undefined);
          },
        )).code;
      });
    });
    return this.view(code, playerId);
  }
  private startSolo(room: State, now: number, oddRounds?: number) {
    const ids = [room.players[0].id];
    const version = room.experienceVersion ?? 0;
    if (room.format === 'counting-boxes' && version)
      room.survival = startBoxes(ids, now, true, room.rulesVersion);
    else if (room.format === 'object-memory')
      room.objectMemory = startObjectMemory(ids, now, 'solo', objectArtRules(version));
    else if (room.format === 'quick-math') room.quickMath = startQuickMath(ids, now);
    else if (room.format === 'odd-one-out') room.odd = startOdd(ids, now, true, version >= 4, oddRounds);
    else if (room.format === 'reaction-time') room.reaction = startReaction(ids, now, true);
    else if (room.format === 'number-memory') room.numberMemory = startNumberMemory(ids, now, true, false, false, version >= 6);
    else room.memory = startMemory(ids, now, true, false, version >= 4, version >= 5, version >= 6, memoryTransition(version));
    room.status = 'running';
  }
  /**
   * Rejects a new lobby once the guest already hosts `openLobbyLimit` unexpired lobbies. Takes the
   * guest's allocation lock (the same key allocate() uses, so both nest in one transaction) to
   * make the count and the following insert atomic against concurrent creates by that guest.
   * Solo rooms start running and rooms that have started, closed or expired no longer count.
   */
  private async reserveLobby(tx: Transaction, hostId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(184052, hashtext(${hostId}))`);
    const open = await tx.select({ id: liveRooms.id }).from(liveRooms).where(and(
      sql`${liveRooms.state}->>'status' = 'lobby'`,
      sql`${liveRooms.state}->>'hostId' = ${hostId}`,
      sql`(${liveRooms.state}->>'expiresAt')::bigint > ${this.now()}`,
    )).limit(openLobbyLimit);
    if (open.length >= openLobbyLimit)
      throw new AppError(429, `You already have ${openLobbyLimit} open rooms. Leave one, or wait for an unused room to expire, before opening another.`);
  }
  private async insertRoom(
    db: Database | Transaction,
    profile: { id: string; name: string; avatarId?: string },
    roundCount: number,
    mode: 'solo' | 'duel' | 'party',
    capacity: number,
    rulesVersion: number = RULES_VERSION,
    format: NonNullable<State['format']> = 'counting-boxes',
    initialize?: (state: State) => void,
  ) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const state = this.newRoom(profile, roundCount, mode, capacity, rulesVersion, format);
      initialize?.(state);
      // ON CONFLICT keeps a rematch transaction usable after a code collision.
      const inserted = await db
        .insert(liveRooms)
        .values({ id: state.id, code: state.code, state, updatedAt: this.now(),
          nextWakeAt: this.nextWake(state, this.now()) })
        .onConflictDoNothing({ target: liveRooms.code })
        .returning({ id: liveRooms.id });
      if (inserted.length) return state;
    }
    throw new AppError(409, 'Could not reserve a room code. Please try again.');
  }
  private newRoom(
    profile: { id: string; name: string; avatarId?: string },
    roundCount: number,
    mode: 'solo' | 'duel' | 'party' = 'duel',
    capacity = 2,
    rulesVersion: number = RULES_VERSION,
    format: NonNullable<State['format']> = 'counting-boxes',
  ): State {
    const code = this.codeFactory();
    return {
      version: 1,
      format,
      id: randomUUID(),
      code,
      revision: 0,
      rulesVersion,
      roundCount,
      mode,
      capacity,
      status: 'lobby',
      hostId: profile.id,
      players: [
        {
          id: profile.id,
          name: profile.name,
          avatarId: profile.avatarId,
          ready: false,
          forfeited: false,
        },
      ],
      expiresAt: this.now() + 2 * 60 * 60 * 1000,
      history: [],
      reactionRulesVersion: REACTION_RULES_VERSION,
      ...(format === 'mixed-battle' ? { mixed: { index: 0, games: [] } } : {}),
    };
  }
  private startRound(state: State, number: number) {
    const rules = getGame(GAME_ID, state.rulesVersion).rules(number);
    const startsAt = this.now() + 4000;
    state.round = {
      number,
      seed: randomBytes(32).toString('hex'),
      startsAt,
      displayUntil: startsAt + rules.displayMs,
      deadline:
        rules.answerTimeLimit === false ? null : startsAt + rules.displayMs + rules.answerMs,
      results: state.players
        .filter((p) => p.forfeited)
        .map((p) => ({
          playerId: p.id,
          score: 0,
          correct: false,
          timedOut: false,
          forfeited: true,
          submissionId: null,
        })),
    };
    delete state.nextAt;
  }
  private winners(results: StoredResult[]) {
    const eligible = results.filter((r) => !r.forfeited);
    const best = Math.max(...eligible.map((r) => r.score));
    return eligible.filter((r) => r.score === best).map((r) => r.playerId);
  }
  private placement(state: State, results: StoredResult[], id: string) {
    const result = results.find((r) => r.playerId === id);
    if (!result || result.forfeited) return { placement: state.players.length, points: 0 };
    const placement = 1 + results.filter((r) => !r.forfeited && r.score > result.score).length;
    const winners = this.winners(results);
    return {
      placement,
      points:
        state.mode === 'party'
          ? state.players.length - placement
          : winners.length === 1 && winners[0] === id
            ? 1
            : 0,
    };
  }
  private requireRoomAccess(state: State, id: string) {
    if (state.kickedPlayers?.includes(id))
      throw new AppError(403, 'The host removed you from the room.', 'room_removed');
  }
  private member(state: State, id: string) {
    this.requireRoomAccess(state, id);
    const player = state.players.find((p) => p.id === id);
    if (!player) throw new AppError(403, 'You are not a member of this room.', 'room_membership_required');
    return player;
  }
  private forfeit(state: State, player: Player, now: number) {
    const id = player.id;
    player.forfeited = true;
    if (state.survival) {
      state.survival.players.find((p) => p.playerId === id)!.left = true;
      return;
    }
    if (state.objectMemory) {
      leaveObjectMemory(state.objectMemory, id);
      return;
    }
    if (state.quickMath) {
      const runner = state.quickMath.players.find(p => p.playerId === id)!;
      runner.left = true;
      delete runner.receipt;
      return;
    }
    if (state.odd) {
      state.odd.players.find((p) => p.playerId === id)!.left = true;
      return;
    }
    if (state.reaction) {
      finishReaction(
        state.reaction.players.find((p) => p.playerId === id)!,
        'left',
        now,
      );
      return;
    }
    if (state.numberMemory) {
      const p = state.numberMemory.players.find((p) => p.playerId === id)!;
      if (p.phase !== 'finished' || state.numberMemory.ghostMode) {
        p.phase = 'finished';
        p.finishReason = 'left';
        delete p.nextAt;
      }
      return;
    }
    if (state.memory) {
      const p = state.memory.players.find((p) => p.playerId === id)!;
      p.phase = 'finished';
      p.finishReason = 'left';
      delete p.nextAt;
      return;
    }
    if (!state.round?.results.some((r) => r.playerId === id))
      state.round?.results.push({
        playerId: id,
        score: 0,
        correct: false,
        timedOut: false,
        forfeited: true,
        submissionId: null,
      });
  }
  private scrubPlayer(state: State, id: string, now: number) {
    if (state.kickedPlayers) state.kickedPlayers = state.kickedPlayers.filter(playerId => playerId !== id);
    const player = state.players.find((p) => p.id === id);
    const remaining = state.players.filter((p) => p.id !== id && !p.matchAlias);
    if (state.hostId === id && remaining.length)
      state.hostId = (remaining.find((p) => !p.forfeited && this.connected(state.code, p.id)) ??
        remaining.find((p) => !p.forfeited) ?? remaining[0]).id;
    if (state.status === 'lobby') {
      state.players = state.players.filter((p) => p.id !== id);
      return;
    }
    if (player) {
      if (state.status === 'running') this.forfeit(state, player, now);
      player.matchAlias = true;
      player.name = 'Deleted player';
      delete player.avatarId;
    }
    if (state.progressionGate) state.progressionGate.ready = state.progressionGate.ready.filter(playerId => playerId !== id);
    const cubeResults = [
      ...state.history?.flatMap((round) => round.results) ?? [],
      ...state.round?.results ?? [],
      ...state.survival?.results ?? [],
    ];
    for (const result of cubeResults.filter((r) => r.playerId === id)) {
      delete result.submittedAnswer;
      if ('submissionId' in result) result.submissionId = null;
    }
    const survival = state.survival;
    if (survival?.ready) survival.ready = survival.ready.filter((guest) => guest !== id);
    const number = state.numberMemory?.players.find((p) => p.playerId === id);
    if (number) {
      delete number.submittedAnswer;
      delete number.submissionId;
    }
    const numberReveal = state.numberMemory?.reveal?.players.find((p) => p.playerId === id);
    if (numberReveal) numberReveal.answer = null;
    const memory = state.memory?.players.find((p) => p.playerId === id);
    if (memory) {
      memory.correct = [];
      memory.wrong = [];
      delete memory.highlighted;
    }
    const reaction = state.reaction?.players.find((p) => p.playerId === id);
    if (reaction) anonymizeReaction(reaction);
    const remembered = state.objectMemory?.players.find(p => p.playerId === id);
    if (remembered) delete remembered.feedback;
    const runner = state.quickMath?.players.find(p => p.playerId === id);
    if (runner) delete runner.receipt;
    const oddResults = [...state.odd?.history.flat() ?? [], ...state.odd?.results ?? []];
    for (const result of oddResults.filter((r) => r.playerId === id)) {
      result.tile = null;
      result.elapsedMs = 0;
    }
    if (state.mixed?.stage) this.scrubPlayer(state.mixed.stage, id, now);
  }

  /**
   * Called in the exclusive deletion transaction. 'indexed' (account deletion) finds rooms through
   * the roster and host indexes, so the global lock is held for time proportional to the guest's
   * rooms rather than to every room ever played. 'exhaustive' (backup restore only) also catches
   * unknown legacy references by casting every room to text.
   */
  async scrubGuest(tx: Transaction, id: string, lookup: 'indexed' | 'exhaustive' = 'indexed') {
    const rows = await tx.select().from(liveRooms).where(lookup === 'indexed'
      ? guestRoomLookup(id)
      : sql`strpos(${liveRooms.state}::text, ${JSON.stringify(id)}) > 0`);
    const changed: string[] = [];
    const removed: string[] = [];
    for (const row of rows) {
      const state = row.state as State;
      if (!state.players.some((p) => p.id !== id && !p.matchAlias)) {
        await tx.delete(liveRooms).where(eq(liveRooms.id, row.id));
        removed.push(row.code);
        continue;
      }
      this.scrubPlayer(state, id, this.now());
      // One alias per room/archive, shared by its internal stage and result references.
      const scrubbed = JSON.parse(JSON.stringify(state).replaceAll(JSON.stringify(id), JSON.stringify(randomUUID()))) as State;
      scrubbed.revision++;
      await tx.update(liveRooms).set({ state: scrubbed, nextWakeAt: scrubbed.status === 'running' ? 0 : row.nextWakeAt }).where(eq(liveRooms.id, row.id));
      changed.push(row.code);
    }
    if (removed.length) {
      const cleared = await tx.update(liveRooms).set({
        state: sql`(${liveRooms.state} - 'rematchCode') || jsonb_build_object('revision', (${liveRooms.state}->>'revision')::bigint + 1)`,
      }).where(rematchLinkLookup(removed)).returning({ code: liveRooms.code });
      changed.push(...cleared.map((row) => row.code));
    }
    return [...new Set(changed)];
  }

  // Callers rewrite these rows while gameplay continues, so lock them in id order (the
  // documented lock order) and re-read any row a concurrent mutation is changing.
  private async membershipRows(tx: Transaction, id: string, activeOnly: boolean) {
    const member = sql` ${liveRooms.state}->'players' @> ${JSON.stringify([{ id }])}::jsonb`;
    return tx.select().from(liveRooms).where(and(member,
      activeOnly ? sql`(${liveRooms.state}->>'status' IN ('lobby', 'running') OR
        (${liveRooms.state}->>'status' = 'completed' AND ${liveRooms.state}->>'archived' IS DISTINCT FROM 'true'))` : undefined))
      .orderBy(liveRooms.id).for('update');
  }

  // Caller holds the shared fence and the exclusive guest lock for `id`.
  async resetStoredName(tx: Transaction, id: string) {
    for (const row of await this.membershipRows(tx, id, false)) {
      const state = row.state as State;
      for (const roster of [state.players, state.mixed?.stage?.players ?? []]) {
        const player = roster.find((entry) => entry.id === id);
        if (player) player.name = 'Player';
      }
      state.revision++;
      await tx.update(liveRooms).set({ state }).where(eq(liveRooms.id, row.id));
    }
  }

  // Caller holds the shared fence and exclusive guest locks for `id` and `peer`, so no
  // join or rematch by either can add a room after this scan.
  async exitForSafety(tx: Transaction, id: string, peer?: string) {
    const codes: string[] = [];
    for (const row of await this.membershipRows(tx, id, true)) {
      const state = row.state as State;
      if (peer && !state.players.some((player) => player.id === peer)) continue;
      const player = state.players.find((entry) => entry.id === id)!;
      if (state.status === 'lobby') {
        state.players = state.players.filter((entry) => entry.id !== id);
        if (!state.players.length) state.status = 'closed';
      } else if (state.status === 'completed') {
        if (player.safetyExited) continue;
        // Settle future lobby eligibility without changing completed results.
        player.safetyExited = true;
      } else if (!player.safetyExited) {
        this.forfeit(state, player, this.now());
        player.safetyExited = true;
        const stage = state.mixed?.stage;
        const staged = stage?.players.find((entry) => entry.id === id);
        if (stage?.status === 'running' && staged) this.forfeit(stage, staged, this.now());
      }
      if (state.hostId === id) {
        const remaining = state.players.find((entry) => entry.id !== id && !entry.forfeited && !entry.safetyExited);
        if (remaining) state.hostId = remaining.id;
      }
      state.revision++;
      await tx.update(liveRooms).set({ state, updatedAt: this.now(), nextWakeAt: state.status === 'closed' ? null : 0 }).where(eq(liveRooms.id, row.id));
      codes.push(row.code);
    }
    return codes;
  }

  canWatch(snapshot: LiveSnapshot, id: string) {
    return snapshot.players.some((player) => player.id === id) &&
      !this.excludedViewers.get(snapshot)?.has(id);
  }

  private publicPlayers(state: State) {
    return state.players.map(({ id, name, avatarId, ready, forfeited, matchAlias, departed }) => ({
      id, name: visibleDisplayName(name), avatarId: presetAvatarId(avatarId), ready, forfeited,
      ...(matchAlias ? { matchAlias: true as const } : {}),
      ...(departed ? { departed: true as const } : {}),
      connected: this.connected(state.code, id),
    }));
  }

  async publishScrubbedRoom(code: string) {
    await this.mutate(code, () => {}, true);
  }
  forgetGuestPresence(id: string) {
    for (const [socketId, rooms] of this.subscriptions) {
      for (const [code, playerId] of rooms) {
        if (playerId === id) this.unwatch(code, id, socketId);
      }
    }
    for (const key of this.offlineSince.keys())
      if (key.endsWith(`:${id}`)) this.offlineSince.delete(key);
  }
  private connected(code: string, id: string) {
    return !!this.presence.get(code)?.get(id)?.size;
  }
  private advance(state: State, now = this.now()) {
    if (state.status === 'lobby' && now >= state.expiresAt) state.status = 'closed';
    if (state.status === 'lobby' && state.mode !== 'solo') {
      for (const player of state.players) {
        const key = `${state.code}:${player.id}`;
        if (this.connected(state.code, player.id)) this.offlineSince.delete(key);
        else if (!this.offlineSince.has(key)) this.offlineSince.set(key, now);
      }
      if (!((state.experienceVersion ?? 0) >= 6 && (state.matchNumber ?? 1) > 1) &&
        state.players.some((p) => this.connected(state.code, p.id))) {
        state.players = state.players.filter(
          (p) =>
            this.connected(state.code, p.id) ||
            now - (this.offlineSince.get(`${state.code}:${p.id}`) ?? now) < 30_000,
        );
        if (!state.players.some((p) => p.id === state.hostId)) state.hostId = state.players[0].id;
      }
    }
    if (state.status === 'lobby' && !this.connected(state.code, state.hostId)) {
      const key = `${state.code}:${state.hostId}`;
      if (!this.offlineSince.has(key)) this.offlineSince.set(key, now);
      if (now - this.offlineSince.get(key)! >= 20_000) {
        const next = state.players.find((p) => this.connected(state.code, p.id));
        if (next) state.hostId = next.id;
      }
    }
    if (state.status === 'running' || (state.status === 'completed' && (state.experienceVersion ?? 0) >= 3 && !state.archived)) {
      for (const p of state.players) {
        const key = `${state.code}:${p.id}`;
        if (this.connected(state.code, p.id)) this.offlineSince.delete(key);
        else if (!this.offlineSince.has(key)) this.offlineSince.set(key, now);
      }
    }
    if ((state.experienceVersion ?? 0) >= 3 && state.mode !== 'solo' && ['running', 'completed'].includes(state.status)) {
      const host = state.players.find(p => p.id === state.hostId);
      if (host?.forfeited || (!this.connected(state.code, state.hostId) &&
        now - (this.offlineSince.get(`${state.code}:${state.hostId}`) ?? now) >= 30000)) {
        const successor = state.players.find(p => !p.forfeited && !p.departed && this.connected(state.code, p.id));
        if (successor) state.hostId = successor.id;
      }
    }
    if (state.status === 'running' && state.survival) {
      if (advanceBoxes(state.survival, now)) state.status = 'completed';
      for (const id of state.survival.inactive ?? []) this.member(state, id).forfeited = true;
      return;
    }
    if (state.status === 'running' && state.mixed) {
      this.advanceMixed(state, now);
      return;
    }
    if (state.status === 'running' && (state.memory || state.numberMemory || state.odd || state.reaction || state.objectMemory)) {
      const progression = advanceBarrier(state, now);
      if (progression !== 'hold') this.advanceProgressionGame(state, now, progression === 'release');
      return;
    }
    if (state.status === 'running' && state.quickMath) {
      if (now >= state.quickMath.endsAt || state.quickMath.players.every(p => p.left)) {
        state.status = 'completed';
        for (const p of state.quickMath.players) delete p.receipt;
      }
      return;
    }
    if (state.status !== 'running' || !state.round) return;
    if (state.nextAt && now >= state.nextAt)
      this.startRound(state, (state.history?.length ?? 0) + 1);
    const round = state.round;
    if (round.deadline !== null && now >= round.deadline)
      for (const p of state.players) {
        if (!round.results.some((r) => r.playerId === p.id))
          round.results.push({
            playerId: p.id,
            score: 0,
            correct: false,
            timedOut: true,
            forfeited: p.forfeited,
            submissionId: null,
          });
      }
    if (
      round.results.length === state.players.length &&
      !state.history?.some((h) => h.number === (round.number ?? 1))
    ) {
      (state.history ??= []).push({ number: round.number ?? 1, results: round.results });
      if (state.history.length >= (state.roundCount ?? 1)) state.status = 'completed';
      else state.nextAt = now + 4000;
    }
  }
  private mixedGames = [
    'counting-boxes',
    'visual-memory',
    'number-memory',
    'reaction-time',
    'odd-one-out',
  ] as const;
  private advanceProgressionGame(state: State, now: number, prepared: boolean) {
    const completed = state.memory ? advanceMemory(state.memory, now)
      : state.numberMemory ? advanceNumberMemory(state.numberMemory, now, prepared)
      : state.reaction ? advanceReaction(state.reaction, now)
      : state.odd ? advanceOdd(state.odd, now, prepared)
      : state.objectMemory ? advanceObjectMemory(state.objectMemory, now) : false;
    if (completed) state.status = 'completed';
    else openBarrier(state, now);
  }

  private mixedFormats(version?: number): readonly NonNullable<State['format']>[] {
    if ((version ?? 0) >= OBJECT_MEMORY_EXPERIENCE) return [...this.mixedGames, 'quick-math', 'object-memory'];
    if ((version ?? 0) >= QUICK_MATH_EXPERIENCE) return [...this.mixedGames, 'quick-math'];
    return this.mixedGames;
  }
  private advanceMixed(state: State, now: number) {
    const formats = this.mixedFormats(state.experienceVersion);
    const mixed = state.mixed!;
    if (state.nextAt && now >= state.nextAt) {
      mixed.index++;
      delete mixed.stage;
      delete state.nextAt;
      mixed.prepareUntil = now + ((state.experienceVersion ?? 0) >= 4 ? 5000 : 2500);
    }
    if (!mixed.stage && now >= (mixed.prepareUntil ?? Infinity)) {
      const format = formats[mixed.index];
      const stage: State = {
        ...state,
        mixed: undefined,
        format,
        rulesVersion: format === 'quick-math' || format === 'object-memory' ? 1 : state.experienceVersion && format === 'counting-boxes' ? ((state.experienceVersion ?? 0) >= 5 ? 8 : (state.experienceVersion ?? 0) >= 4 ? 7 : (state.experienceVersion ?? 0) >= 3 ? 6 : 5) : 3,
        roundCount: format === 'odd-one-out' ? 5 : 1,
        history: [],
        players: state.players.map((p) => ({ ...p })),
      };
      const ids = stage.players.map((p) => p.id);
      if (format === 'counting-boxes') {
        this.startRound(stage, 1);
        if ((state.experienceVersion ?? 0) >= 4) {
          stage.round!.startsAt = now + 1000;
          stage.round!.displayUntil = stage.round!.startsAt + getGame(GAME_ID,stage.rulesVersion).rules(1).displayMs;
        }
        // A live-only cap keeps an absent answer from blocking the mixed match.
        stage.round!.deadline = stage.round!.displayUntil + 30_000;
      } else if (format === 'visual-memory') {
        stage.memory = startMemory(ids, now, false, (state.experienceVersion ?? 0) >= 3, (state.experienceVersion ?? 0) >= 4, (state.experienceVersion ?? 0) >= 5, (state.experienceVersion ?? 0) >= 6, memoryTransition(state.experienceVersion));
        stage.memory.endsAt = stage.memory.startsAt + 45_000;
      } else if (format === 'number-memory') {
        stage.numberMemory = startNumberMemory(ids, now, false, !!state.experienceVersion, (state.experienceVersion ?? 0) >= 4, (state.experienceVersion ?? 0) >= 6);
        stage.numberMemory.endsAt = stage.numberMemory.startsAt + 45_000;
      } else if (format === 'reaction-time') {
        stage.reaction = startReaction(ids, now, false, !!state.experienceVersion, (state.experienceVersion ?? 0) >= 4, state.reactionRulesVersion);
        stage.reaction.endsAt = now + 60_000;
      } else if (format === 'object-memory') {
        stage.objectMemory = startObjectMemory(ids, now, 'mixed', objectArtRules(state.experienceVersion));
      } else if (format === 'quick-math') {
        stage.quickMath = startQuickMath(ids, now);
      } else stage.odd = startOdd(ids, now, false, (state.experienceVersion ?? 0) >= 4);
      mixed.stage = stage;
      delete mixed.prepareUntil;
    }
    const stage = mixed.stage;
    if (!stage) return;
    // Departures carry across every game; finalized scores stay immutable.
    for (const p of stage.players.filter((p) => p.forfeited)) {
      const memory = stage.memory?.players.find((x) => x.playerId === p.id);
      const number = stage.numberMemory?.players.find((x) => x.playerId === p.id);
      if (memory) {
        memory.phase = 'finished';
        memory.finishReason = 'left';
      }
      if (number) {
        number.phase = 'finished';
        number.finishReason = 'left';
      }
      const reaction = stage.reaction?.players.find((x) => x.playerId === p.id);
      if (reaction && !reaction.finishReason) finishReaction(reaction, 'left', now);
      const odd = stage.odd?.players.find((x) => x.playerId === p.id);
      if (odd) odd.left = true;
      if (stage.objectMemory) leaveObjectMemory(stage.objectMemory, p.id);
      const runner = stage.quickMath?.players.find(x => x.playerId === p.id);
      if (runner) {
        runner.left = true;
        delete runner.receipt;
      }
    }
    this.advance(stage, now);
    if (stage.status === 'completed' && mixed.games.length === mixed.index) {
      const standings = this.publicState(stage).standings;
      mixed.games.push({
        game: formats[mixed.index],
        results: standings.map((s) => ({
          playerId: s.playerId,
          rank: s.rank,
          points: state.players.find((p) => p.id === s.playerId)!.forfeited
            ? 0
            : mixedBattlePoints(state.players.length, s.rank),
        })),
      });
      if (mixed.games.length === formats.length) state.status = 'completed';
      else {
        const cubeMs = stage.format === 'counting-boxes' && (state.experienceVersion ?? 0) >= 4
          ? Math.min(3500,Math.max(1200,stage.round!.results.length ? getGame(GAME_ID,stage.rulesVersion).generate(stage.round!.seed,1).answer * 100 : 1200)) + 5000 : 8000;
        state.nextAt = now + ((state.experienceVersion ?? 0) >= 3 && stage.format === 'counting-boxes' ? cubeMs : 4000);
      }
    }
  }
  private mixedSnapshot(state: State): LiveSnapshot {
    const mixed = state.mixed!;
    const formats = this.mixedFormats(state.experienceVersion);
    const base = this.publicState(
      mixed.stage ?? { ...state, mixed: undefined, format: 'counting-boxes', roundCount: 1 },
    );
    const standings = state.players.map((p) => {
      const total = mixed.games.reduce(
        (sum, g) => sum + (g.results.find((r) => r.playerId === p.id)?.points ?? 0),
        0,
      );
      return {
        playerId: p.id,
        points: total,
        totalScore: total,
        roundWins: mixed.games.filter((g) => g.results.find((r) => r.playerId === p.id)?.rank === 1)
          .length,
        rank: 1,
      };
    });
    for (const s of standings)
      s.rank = state.players.find((p) => p.id === s.playerId)!.forfeited
        ? state.players.length
        : 1 +
          standings.filter(
            (o) =>
              !state.players.find((p) => p.id === o.playerId)!.forfeited &&
              o.totalScore > s.totalScore,
          ).length;
    const snapshot: LiveSnapshot = {
      ...base,
      format: 'mixed-battle',
      canKickPlayers: canKickPlayers(state) ? true : undefined,
      rulesVersion: state.rulesVersion,
      status: state.status,
      revision: state.revision,
      hostId: state.hostId,
      roundCount: formats.length,
      rematchCode: state.rematchCode,
      nextAt: state.nextAt ?? mixed.prepareUntil,
      standings,
      players: this.publicPlayers(state),
      mixed: {
        index: mixed.index + 1,
        total: formats.length,
        game: formats[mixed.index],
        phase:
          state.status === 'completed'
            ? 'completed'
            : state.nextAt
              ? 'intermission'
              : mixed.stage
                ? 'playing'
                : 'prepare',
        nextAt: state.nextAt ?? mixed.prepareUntil,
        games: mixed.games,
      },
    };
    const quickMath = this.quickMathStates.get(base);
    if (quickMath) this.quickMathStates.set(snapshot, quickMath);
    const objectMemory = this.objectMemoryStates.get(base);
    if (objectMemory) this.objectMemoryStates.set(snapshot, objectMemory);
    return snapshot;
  }
  private nextWake(state: State, updatedAt: number, now = this.now()): number | null {
    const deadlines: number[] = [];
    const add = (...values: (number | null | undefined)[]) => {
      for (const value of values) if (value != null && value > now) deadlines.push(value);
    };
    if (state.status === 'lobby') add(state.expiresAt);
    if (this.presence.has(state.code) && !state.archived && state.status !== 'closed') {
      for (const p of state.players) {
        const since = this.offlineSince.get(`${state.code}:${p.id}`);
        if (since !== undefined) {
          if (state.status === 'lobby' && state.hostId === p.id) add(since + 20_000);
          add(since + 30_000);
        }
      }
    }
    if (state.status === 'running') {
      const stage = state.mixed?.stage ?? state;
      const { round, survival, memory, numberMemory, reaction, odd, quickMath, objectMemory } = stage;
      add(state.nextAt, state.mixed?.prepareUntil);
      if (state.progressionGate) {
        add(state.progressionGate.countdownAt ?? state.progressionGate.deadline, state.memory?.endsAt,
          state.numberMemory?.endsAt, state.reaction?.endsAt, state.objectMemory?.endsAt);
        return deadlines.length ? Math.min(...deadlines) : null;
      }
      if (stage.status === 'running' && !state.nextAt) {
        if (round) {
          add(round.startsAt, round.deadline, stage.nextAt);
          if (this.abandonedCandidate(state)) {
            const end = updatedAt + abandonedRoomMs;
            deadlines.push(end > now ? end : now);
          }
        }
        if (survival)
          add(survival.startsAt, survival.deadline, survival.nextAt, survival.readyDeadline,
            survival.reviewUntil, survival.endsAt);
        if (memory?.reveal) add(memory.reveal.nextAt);
        else if (memory) {
          add(memory.deadline, memory.endsAt);
          for (const p of memory.players) {
            if (p.phase === 'prepare') add(p.startsAt);
            if (p.phase === 'display') add(p.displayUntil);
            if (!memory.shared && (p.phase === 'cleared' || p.phase === 'lifeLost')) add(p.nextAt);
          }
        }
        if (numberMemory?.reveal) add(numberMemory.reveal.nextAt);
        else if (numberMemory) {
          add(numberMemory.endsAt);
          for (const p of numberMemory.players) {
            if (p.phase === 'prepare') add(p.startsAt);
            if (p.phase === 'display') add(p.displayUntil);
            if (p.phase === 'recall') add(p.answerDeadline);
            if (p.phase === 'cleared') add(p.nextAt);
          }
        }
        if (reaction) {
          add(reaction.endsAt, reaction.sharedNextAt);
          for (const p of reaction.players) add(p.active?.greenAt, p.active?.expiresAt);
        }
        if (odd) add(odd.nextAt ?? (odd.visible ? odd.deadline : odd.startsAt));
        if (objectMemory) add(...objectMemoryWakeTimes(objectMemory));
        if (quickMath) {
          add(quickMath.startsAt, quickMath.endsAt);
          for (const runner of quickMath.players) add(runner.receipt?.lockedUntil);
        }
      }
    }
    return deadlines.length ? Math.min(...deadlines) : null;
  }
  private abandonedCandidate(state: State) {
    return state.status === 'running' && !state.mixed && state.round?.deadline === null &&
      !state.nextAt && !this.presence.has(state.code);
  }
  private async mutate(
    code: string,
    operation: (state: State, tx: Transaction) => Promise<void> | void,
    force = false,
    viewerId?: string,
    answerFormat?: 'quick-math' | 'object-memory',
    profileMemory = false,
    sourceSocket?: string,
    pairsViewer = false,
    afterCommit?: () => void,
  ) {
    let changed = false;
    let recoveryChanged = false;
    let due = false;
    let compact: 'visual-memory' | 'quick-math' | 'object-memory' | undefined;
    let wakeAt: number | null = null;
    const trace = profileMemory ? this.trace : undefined;
    let mark = trace ? performance.now() : 0;
    function lap(name: string) {
      if (!trace) return;
      const now = performance.now();
      trace(name, now - mark);
      mark = now;
    }
    const snapshot = await this.db.transaction(async (tx) => {
      lap('transaction-entry');
      await lockGuestData(tx);
      // A write that can pair the viewer with other players waits for a block or
      // restriction of the viewer, which would not find this room before it commits.
      if (viewerId && pairsViewer) await lockGuests(tx, [viewerId], false);
      if (viewerId) await requireActiveGuest(tx, viewerId);
      lap('guest-fence-and-auth');
      const [row] = await tx.select().from(liveRooms).where(eq(liveRooms.code, code)).for('update');
      lap('room-row-select-for-update');
      if (!row) throw new AppError(404, 'Room not found.');
      const state = row.state as State;
      const before = JSON.stringify(state);
      const hostBefore = state.hostId;
      const mathBefore = state.quickMath ?? state.mixed?.stage?.quickMath;
      const cooldownWake = mathBefore?.players.some(p => p.receipt?.lockedUntil === row.nextWakeAt) === true;
      const objectBefore = state.objectMemory ?? state.mixed?.stage?.objectMemory;
      const answeringObjects = objectBefore?.phase === 'recognition';
      const objectRelease = answeringObjects &&
        objectBefore.players.some(p => p.feedback?.until === row.nextWakeAt);
      const objectLevelBefore = objectBefore?.level;
      const objectGhostsBefore = objectBefore?.ghostMode
        ? objectBefore.players.filter(p => p.ghost).length : undefined;
      const privateTap = profileMemory && viewerId && state.status === 'running' && state.memory &&
        !state.mixed && (state.experienceVersion ?? 0) >= PROGRESSION_EXPERIENCE;
      const previousTilePlayer = privateTap ? state.memory?.players.find(p => p.playerId === viewerId) : undefined;
      const recall = previousTilePlayer?.phase === 'recall' ||
        (previousTilePlayer?.phase === 'cleared' && previousTilePlayer.ghost) ? {
        level: previousTilePlayer.level, attempt: previousTilePlayer.attempt,
        ghost: previousTilePlayer.ghost !== undefined,
      } : undefined;
      const rosterBefore = answerFormat || recall ? JSON.stringify(state.players) : undefined;
      const currentProfiles = viewerId && !recall ? await tx
        .select()
        .from(profiles)
        .where(
          inArray(
            profiles.id,
            state.players.map((p) => p.id),
          ),
        ) : [];
      for (const player of state.players) {
        const profile = currentProfiles.find((p) => p.id === player.id);
        if (profile) {
          player.name = profile.name;
          player.avatarId = profile.avatarId;
        }
      }

      lap('roster-and-before-state');
      const statusBefore = state.status;
      if (this.abandonedCandidate(state) && row.updatedAt <= this.now() - abandonedRoomMs)
        state.status = 'closed';
      this.advance(state);
      await operation(state, tx);
      // Capture the clock that the final advance() uses so nextWake() cannot drop a deadline
      // that falls between this advance and a later clock read (the room would never wake).
      const advancedAt = this.now();
      this.advance(state, advancedAt);
      lap('engine-and-command');
      changed = JSON.stringify(state) !== before;
      due = row.nextWakeAt !== null && row.nextWakeAt <= advancedAt;
      const updatedAt = changed ? this.now() : row.updatedAt;
      wakeAt = this.nextWake(state, updatedAt, advancedAt);
      // Persist a failed write and its deadline alongside the authoritative room.
      // The existing bounded scheduler picks it up even after a process restart.
      const pending = state.pendingSolo;
      if (state.mode === 'solo' && state.status === 'completed' &&
          (statusBefore !== 'completed' || (pending && pending.retryAt <= advancedAt))) {
        const completedAt = pending?.completedAt ?? updatedAt;
        const run = soloRun(state, row.id, completedAt);
        if (run) {
          try {
            await tx.transaction(savepoint => savepoint.insert(soloRuns).values(run)
              .onConflictDoNothing({ target: soloRuns.roomId }));
            delete state.pendingSolo;
          } catch {
            // A failure that outlasts a day of backoff is permanent (for example a constraint the
            // run can never satisfy): stop waking the room for it.
            if (advancedAt - completedAt > abandonedRoomMs) {
              delete state.pendingSolo;
              console.error('Solo run record dropped after retries: ' + state.code);
            } else {
              const delay = Math.min(300_000, (pending?.delay ?? 500) * 2);
              state.pendingSolo = { completedAt, retryAt: advancedAt + delay, delay };
              console.error('Solo run record deferred: ' + state.code);
            }
          }
        }
      }
      if (state.pendingSolo) wakeAt = Math.min(wakeAt ?? Infinity, state.pendingSolo.retryAt);
      if (changed || due || wakeAt !== row.nextWakeAt) {
        // Revisions also order a phase-only projection, such as a cue release.
        if (changed || due) state.revision++;
        await tx.update(liveRooms).set({ state, updatedAt, nextWakeAt: wakeAt }).where(eq(liveRooms.id, row.id));
      }
      lap('serialize-and-persist');
      const projected = this.publicState(state);
      const rosterUnchanged = hostBefore === state.hostId && rosterBefore === JSON.stringify(state.players);
      const scoreOnly = answerFormat === 'quick-math' && (!due || cooldownWake) && rosterUnchanged;
      const cooldownReleaseOnly = due && cooldownWake && !changed;
      if (!force && state.status === 'running') {
        const current = recall ? projected.memory?.players.find(p => p.playerId === viewerId) : undefined;
        const privateFeedback = current?.phase === 'recall' ||
          (recall?.ghost && current?.phase === 'cleared' && !projected.memory?.reveal);
        if (viewerId && recall && current && privateFeedback && current.level === recall.level &&
            current.attempt === recall.attempt && !due && rosterUnchanged && !projected.progressionGate) {
          compact = 'visual-memory';
          this.memoryReceipts.set(projected, { viewerId, sourceSocket });
        } else if (projected.quickMath && (scoreOnly || cooldownReleaseOnly)) compact = 'quick-math';
        else if (answeringObjects && projected.objectMemory?.phase === 'recognition' &&
          projected.objectMemory.level === objectLevelBefore &&
          (objectGhostsBefore === undefined || objectGhostsBefore === objectBefore.players.filter(p => p.ghost).length) &&
          ((answerFormat === 'object-memory' && !due && rosterUnchanged) ||
            (due && objectRelease && !changed))) compact = 'object-memory';
      }
      if (state.status === 'running')
        this.excludedViewers.set(projected, new Set(state.players.filter((p) => p.safetyExited || p.departed).map((p) => p.id)));
      const recoverable = this.presence.has(code) && projected.canContinueWithoutOffline === true;
      recoveryChanged = this.recoveryAvailable.has(code) !== recoverable;
      if (recoverable) this.recoveryAvailable.add(code);
      else this.recoveryAvailable.delete(code);
      lap('snapshot-projection');
      return projected;
    });
    lap('transaction-commit');
    afterCommit?.();
    if (wakeAt !== null) this.onWake(wakeAt);
    if (recoveryChanged && compact === 'visual-memory') {
      this.memoryReceipts.delete(snapshot);
      compact = undefined;
    }
    if (force || changed || due || recoveryChanged) this.onChanged(snapshot, compact);
    const result = this.forPlayer(snapshot, viewerId);
    const audience = this.memoryReceipts.get(snapshot);
    if (audience) this.memoryReceipts.set(result, audience);
    return result;
  }
  async view(code: string, playerId: string, force = false, experienceVersion?: number,
    onAuthorized?: (revision: number) => Promise<void> | void) {
    return this.mutate(
      code,
      (state) => {
        const member = this.member(state, playerId);
        this.requireExperience(state, experienceVersion);
        if (state.status === 'running' && (member.safetyExited || member.departed)) throw unavailable();
        return onAuthorized?.(state.revision);
      },
      force,
      playerId,
    );
  }
  async join(code: string, playerId: string, experienceVersion?: number) {
    return this.mutate(
      code,
      async (state, tx) => {
        this.requireRoomAccess(state, playerId);
        const [profile] = await tx.select().from(profiles).where(eq(profiles.id, playerId));
        if (!profile) throw new AppError(401, 'Restore your guest profile first.');
        if (
          state.experienceVersion === 2 &&
          experienceVersion === 0 &&
          !['visual-memory', 'odd-one-out'].includes(state.format ?? '')
        )
          throw new AppError(409, 'Update Brain Battle to join this room.');
        if ((state.experienceVersion ?? 0) >= 3 && (state.experienceVersion ?? 0) < QUICK_MATH_EXPERIENCE &&
            experienceVersion !== undefined && experienceVersion < state.experienceVersion!)
          throw new AppError(409, 'Update Brain Battle to join this room.');
        this.requireExperience(state, experienceVersion);
        const member = state.players.find((p) => p.id === playerId);
        if (member) {
          if (state.status === 'running' && (member.safetyExited || member.departed)) throw unavailable();
          return;
        }
        if (!await pairAllowed(tx, playerId, state.players.map((p) => p.id))) throw unavailable();
        if (state.mode === 'solo') throw new AppError(403, 'Solo games are private.');
        if (state.status === 'closed')
          throw new AppError(410, 'This room has expired or closed. Ask for a new code.');
        if (state.status !== 'lobby')
          throw new AppError(409, 'This room has already started. Ask for a new room code.');
        if (state.players.length >= (state.capacity ?? 2))
          throw new AppError(409, 'This room is full.');
        state.players.push({
          id: profile.id,
          name: profile.name,
          avatarId: profile.avatarId,
          ready: false,
          forfeited: false,
        });
      },
      false,
      playerId,
      undefined,
      false,
      undefined,
      true, // pairsViewer
    );
  }
  private requireExperience(state: State, experienceVersion?: number) {
    if ((state.experienceVersion ?? 0) >= QUICK_MATH_EXPERIENCE &&
        experienceVersion !== undefined && experienceVersion < state.experienceVersion!)
      throw new AppError(409, 'Update Brain Battle to join this room.', 'client_update_required');
  }
  private requireFormat(format: State['format'], experienceVersion?: number) {
    if (format === 'object-memory' && (experienceVersion ?? 0) < OBJECT_MEMORY_EXPERIENCE)
      throw new AppError(409, 'Create a compatible room to play Object Memory.', 'client_update_required');
    if (format === 'quick-math' && (experienceVersion ?? 0) < QUICK_MATH_EXPERIENCE)
      throw new AppError(409, 'Create a compatible room to play Quick Math.', 'client_update_required');
  }
  private selectFormat(state: State, format: NonNullable<State['format']>) {
    this.requireFormat(format, state.experienceVersion);
    if (state.format === format) return;
    state.format = format;
    if ((state.experienceVersion ?? 0) >= PROGRESSION_EXPERIENCE) state.progressionMode = defaultProgression(format);
    state.rulesVersion = format === 'counting-boxes' ? Math.min((state.experienceVersion ?? 3) + 3, 8) : 1;
    state.roundCount = format === 'mixed-battle' ? this.mixedFormats(state.experienceVersion).length
      : format === 'odd-one-out' ? (polishedRoom(state.experienceVersion) ? oddDefaultRounds : 5) : 1;
    delete state.mixed;
    if (format === 'mixed-battle') state.mixed = { index: 0, games: [] };
    for (const player of state.players) player.ready = false;
  }
  async command(code: string, id: string, command: LiveCommand, experienceVersion?: number, sourceSocket?: string) {
    return this.mutate(
      code,
      async (outer, tx) => {
        const membership = this.member(outer, id);
        this.requireExperience(outer, experienceVersion);
        if (outer.status === 'running' && membership.safetyExited) throw unavailable();
        if (membership.departed && command.action !== 'leave') throw unavailable();
        if (command.action === 'rematch') {
          const peers = outer.players.filter((p) => !p.matchAlias && p.id !== id &&
            ((outer.experienceVersion ?? 0) < 3 || (!p.safetyExited && !p.departed)));
          if (membership.safetyExited || !await pairAllowed(tx, id, peers.map((p) => p.id))) throw unavailable();
          for (const peer of peers) if (await restricted(tx, peer.id)) throw unavailable();
        }
        if ((outer.experienceVersion ?? 0) >= 3 && !outer.archived && command.matchNumber !== outer.matchNumber)
          throw new AppError(409, 'This match has changed. Refresh the room and try again.');
        if (command.action === 'kick-player') {
          if (!canKickPlayers(outer) || command.matchNumber !== outer.matchNumber)
            throw new AppError(409, 'Players can only be removed from the current lobby.');
          if (outer.hostId !== id || membership.forfeited || membership.safetyExited)
            throw new AppError(403, 'Only the host can remove players.');
          if (command.targetId === id) throw new AppError(400, 'You cannot remove yourself.');
          const index = outer.players.findIndex(p => p.id === command.targetId &&
            !p.matchAlias && !p.departed && !p.safetyExited);
          if (index === -1) throw new AppError(409, 'That player is no longer in the lobby.');
          (outer.kickedPlayers ??= []).push(command.targetId);
          outer.players.splice(index, 1);
          return;
        }
        if (command.action === 'object-memory-submit') {
          const stage = outer.mixed?.stage ?? outer;
          if (outer.archived || outer.status !== 'running' || stage.status !== 'running' ||
              !stage.objectMemory || outer.nextAt || membership.forfeited)
            throw new AppError(409, 'Object Memory is not accepting answers.');
          submitObjectMemory(stage.objectMemory, id, command.level, command.index, command.seen, this.now());
          return;
        }
        if (command.action === 'quick-math-submit') {
          const stage = outer.mixed?.stage ?? outer;
          if (outer.archived || outer.status !== 'running' || stage.status !== 'running' ||
              !stage.quickMath || outer.nextAt || membership.forfeited)
            throw new AppError(409, 'Quick Math is not accepting answers.');
          submitQuickMath(stage.quickMath, id, command.questionIndex, command.option, this.now());
          return;
        }
        const gameplay = !['start', 'ready', 'rematch', 'select-game', 'odd-round-count', 'next-ready', 'set-progression', 'progression-ready'].includes(command.action);
        if (outer.archived) {
          if (command.action === 'rematch') return;
          throw new AppError(409, 'This result is saved. Return to the room to play again.');
        }
        if (command.action === 'leave' && outer.status !== 'lobby') {
          if (outer.status === 'running') {
            this.forfeit(outer, membership, this.now());
            const stage = outer.mixed?.stage;
            if (stage?.status === 'running') this.forfeit(stage, this.member(stage, id), this.now());
          }
          if (outer.mode !== 'solo' && (outer.experienceVersion ?? 0) >= 3) {
            membership.departed = true;
            if (outer.hostId === id) {
              const remaining = outer.players.filter(p => !p.departed && !p.safetyExited && !p.matchAlias &&
                (!p.forfeited || (outer.experienceVersion ?? 0) >= 6));
              const nextHost = remaining.find(p => this.connected(code, p.id)) ?? remaining[0];
              if (nextHost) outer.hostId = nextHost.id;
            }
          }
          return;
        }
        if (membership.forfeited && gameplay && command.action !== 'leave') return;
        if (
          outer.mixed &&
          gameplay &&
          command.action !== 'leave' &&
          (!outer.mixed.stage || outer.nextAt || outer.status !== 'running')
        )
          return;
        const state = outer.mixed && gameplay ? (outer.mixed.stage ?? outer) : outer;
        const player = this.member(state, id);
        const now = this.now();
        if (command.action === 'set-progression') {
          if (state.hostId !== id) throw new AppError(403, 'Only the host can change progression.');
          if (state.status !== 'lobby' || !state.progressionMode)
            throw new AppError(409, 'Change progression in a compatible game lobby.');
          if (state.progressionMode !== command.mode) {
            state.progressionMode = command.mode;
            for (const member of state.players) member.ready = false;
          }
          return;
        }
        if (command.action === 'progression-ready') {
          const gate = barrierView(state);
          if (state.status !== 'running' || !gate || gate.turn !== command.turn || gate.countdownAt || now >= gate.deadline)
            throw new AppError(409, 'This readiness window has ended.');
          if (player.forfeited || !gate.eligible.includes(id))
            throw new AppError(403, 'Only active players can ready for this round.');
          if (gate.ready.includes(id)) throw new AppError(409, 'You are already ready for this round.');
          state.progressionGate!.ready.push(id);
          return;
        }
        if (command.action === 'odd-round-count') {
          if (state.hostId !== id) throw new AppError(403, 'Only the host can change the round count.');
          if (state.status !== 'lobby' || state.format !== 'odd-one-out' || !polishedRoom(state.experienceVersion))
            throw new AppError(409, 'Round count can only change in a compatible Odd One Out lobby.');
          if (!oddRoundCount.safeParse(command.roundCount).success) throw new AppError(400, 'Choose 5, 10, 15, or 20 rounds.');
          if (state.roundCount !== command.roundCount) {
            state.roundCount = command.roundCount;
            for (const member of state.players) member.ready = false;
          }
          return;
        }
        if (command.action === 'select-game') {
          if ((state.experienceVersion ?? 0) < 3 || state.status !== 'lobby')
            throw new AppError(409, 'Choose a game in the lobby.');
          if (state.hostId !== id) throw new AppError(403, 'Only the host can choose the game.');
          this.selectFormat(state, command.format);
          return;
        }
        if (command.action === 'next-ready') {
          const survival = state.survival;
          if ((state.experienceVersion ?? 0) >= PROGRESSION_EXPERIENCE && state.mode !== 'solo') {
            if (state.status !== 'running' || state.progressionMode !== 'ready' ||
                survival?.level !== command.level || survival.reviewUntil === undefined ||
                now < survival.reviewUntil || survival.nextAt !== undefined)
              throw new AppError(409, 'This readiness window is closed.');
            if (!survival.players.some(p => p.playerId === id && !p.eliminated && !p.left))
              throw new AppError(403, 'Only active players can ready for this level.');
            if (survival.ready?.includes(id)) throw new AppError(409, 'You are already ready for this level.');
          }
          if (survival) readyBoxes(survival, id, command.level, now);
          return;
        }
        if (command.action === 'continue') {
          if (
            state.status !== 'running' ||
            state.mode === 'solo' ||
            state.mixed ||
            !state.round ||
            state.round.deadline !== null ||
            !this.connected(code, id)
          )
            throw new AppError(409, 'This round cannot be continued yet.');
          const absent = state.players.filter(
            (p) =>
              !p.forfeited &&
              !this.connected(code, p.id) &&
              now - (this.offlineSince.get(`${code}:${p.id}`) ?? now) >= 30_000,
          );
          if (!absent.length) throw new AppError(409, 'Give your friends 30 seconds to reconnect.');
          for (const p of absent) {
            p.forfeited = true;
            if (!state.round.results.some((r) => r.playerId === p.id))
              state.round.results.push({
                playerId: p.id,
                score: 0,
                correct: false,
                timedOut: false,
                forfeited: true,
                submissionId: null,
              });
          }
          return;
        }
        if (command.action === 'odd-submit') {
          if (!state.odd) throw new AppError(409, 'Odd One Out has not started.');
          if (state.status === 'running' && !player.forfeited)
            submitOdd(state.odd, id, command, now);
          return;
        }
        if (command.action === 'reaction-start' || command.action === 'reaction-submit') {
          if (!state.reaction) throw new AppError(409, 'Reaction Time has not started.');
          if (state.status !== 'running' || player.forfeited) return;
          if (command.action === 'reaction-start')
            beginReaction(state.reaction, id, command.attempt, now);
          else submitReaction(state.reaction, id, command, now);
          return;
        }
        if (command.action === 'number-submit') {
          if (!state.numberMemory) throw new AppError(409, 'Number Memory has not started.');
          if (state.status !== 'running' || player.forfeited) return;
          submitNumberMemory(
            state.numberMemory,
            id,
            command.level,
            command.answer,
            command.submissionId,
            now,
          );
          return;
        }
        if (command.action === 'memory-tap' || command.action === 'memory-taps' || command.action === 'memory-retry') {
          if (!state.memory) throw new AppError(409, 'Visual Memory has not started.');
          const p = state.memory.players.find((p) => p.playerId === id)!;
          if (state.status !== 'running' || player.forfeited) return;
          if (command.level !== p.level || command.attempt !== p.attempt) return;
          if (p.phase !== 'recall') return;
          if (command.action === 'memory-retry') {
            if (state.memory.refined) throw new AppError(409, 'Retry is no longer available. Tap the remembered tiles.');
            retryMemory(state.memory, id, now);
          } else {
            const tiles = command.action === 'memory-tap' ? [command.tile] : command.tiles;
            if (tiles.some(tile => tile >= p.gridSize * p.gridSize))
              throw new AppError(400, 'Tile is outside this grid.');
            // Each batch is an ordered prefix. An overlapping retry changes only the new tiles.
            for (const tile of tiles) tapMemory(state.memory, id, tile, now);
          }
          return;
        }
        if (command.action === 'rematch') {
          this.requireFormat(command.format, state.experienceVersion);
          if ((state.experienceVersion ?? 0) >= 3 && state.mode !== 'solo') {
            // Concurrent retries observe the fresh lobby and cannot reset it twice.
            if (state.status === 'lobby') return;
            if (state.status !== 'completed') throw new AppError(409, 'Finish this match first.');
            if (state.hostId !== id) throw new AppError(403, 'The host opens the next match.');
            const archive = await this.insertRoom(tx, player, state.roundCount ?? 1,
              state.mode ?? 'party', state.capacity ?? 8, state.rulesVersion, state.format);
            const saved: State = { ...state, id: archive.id, code: archive.code,
              archived: true, rematchCode: state.code };
            delete saved.kickedPlayers;
            await tx.update(liveRooms).set({ state: saved, nextWakeAt: null }).where(eq(liveRooms.id, archive.id));
            const fresh = this.newRoom(player, state.roundCount ?? 1, 'party', 8,
              state.rulesVersion, state.format);
            const retained = { id: state.id, code: state.code, revision: state.revision,
              experienceVersion: state.experienceVersion, matchNumber: (state.matchNumber ?? 1) + 1,
              progressionMode: state.progressionMode, kickedPlayers: state.kickedPlayers,
              players: state.players.filter(p => !p.matchAlias && !p.departed && !p.safetyExited &&
                (!p.forfeited || (state.experienceVersion ?? 0) >= 6))
                .map(p => ({ ...p, ready: false, forfeited: false })) };
            // Transfer the host if the previous host explicitly left.
            fresh.hostId = retained.players.some(p => p.id === state.hostId)
              ? state.hostId : retained.players[0]?.id ?? id;
            for (const key of Object.keys(state)) Reflect.deleteProperty(state, key);
            Object.assign(state, fresh, retained);
            if (command.format) this.selectFormat(state, command.format);
            return;
          }
          if (state.status !== 'completed')
            throw new AppError(409, 'Finish this match before a rematch.');
          if (!state.rematchCode) {
            // A legacy rematch opens a new lobby hosted by the requester; v3+ party rematches
            // above reuse this room and joining an existing rematch lobby allocates nothing.
            if (state.mode !== 'solo') await this.reserveLobby(tx, id);
            const next = await this.insertRoom(
              tx,
              player,
              state.roundCount ?? 1,
              state.mode ?? 'duel',
              state.mode === 'solo' ? 1 : state.capacity ?? 2,
              state.format === 'visual-memory' ||
                state.format === 'number-memory' ||
                state.format === 'reaction-time' ||
                state.format === 'odd-one-out' ||
                state.format === 'mixed-battle' ||
                state.experienceVersion
                ? state.rulesVersion
                : state.roundCount === 10
                  ? 4
                  : RULES_VERSION,
              state.format ?? 'counting-boxes',
              room => {
                room.experienceVersion = state.experienceVersion;
                if ((room.experienceVersion ?? 0) >= 3) room.matchNumber = 1;
                if (state.mode === 'solo') this.startSolo(room, now, state.odd?.roundCount);
              },
            );
            state.rematchCode = next.code;
          }
          return;
        }
        if (command.action === 'leave') {
          if (state.status === 'lobby') {
            state.players = state.players.filter((p) => p.id !== id);
            if (!state.players.length) state.status = 'closed';
            else if (state.hostId === id) state.hostId = state.players[0].id;
          }
          return;
        }
        if (command.action === 'submit' && state.survival) {
          if (now < state.survival.displayUntil && command.round === state.survival.level)
            throw new AppError(409, 'Wait until the cubes disappear before submitting.');
          submitBoxes(state.survival, id, command.round, command.answer, now);
          return;
        }
        if (command.action === 'submit') {
          if (state.format === 'odd-one-out')
            throw new AppError(409, 'Use Odd One Out tile selections.');
          if (state.format === 'reaction-time')
            throw new AppError(409, 'Use reaction attempts for Reaction Time.');
          if (state.format === 'number-memory')
            throw new AppError(409, 'Use number submissions for Number Memory.');
          if (state.format === 'visual-memory')
            throw new AppError(409, 'Use tile selections for Visual Memory.');
          const round = state.round;
          if (!round) throw new AppError(409, 'The round has not started.');
          if (command.round < (round.number ?? 1)) return;
          if (command.round !== (round.number ?? 1))
            throw new AppError(409, 'This is not the active round.');
          // A finalized attempt is immutable, including when retried with another UUID.
          if (round.results.some((r) => r.playerId === id)) return;
          if (state.status !== 'running' || (round.deadline !== null && now >= round.deadline))
            return;
          if (now < round.displayUntil)
            throw new AppError(409, 'Wait until the answer window opens.');
          const engine = getGame(GAME_ID, state.rulesVersion);
          const { answer } = engine.generate(round.seed, round.number ?? 1);
          round.results.push({
            playerId: id,
            submittedAnswer: command.answer,
            submissionId: command.submissionId,
            score: engine.score(
              answer,
              command.answer,
              now - round.displayUntil,
              round.number ?? 1,
            ),
            correct: answer === command.answer,
            timedOut: false,
            forfeited: false,
          });
          return;
        }
        if (command.action === 'start' && state.status === 'running') return;
        if (state.status !== 'lobby') throw new AppError(409, 'This lobby is no longer open.');
        if (command.action === 'ready') {
          player.ready = command.ready;
          return;
        }
        if (state.hostId !== id) throw new AppError(403, 'Only the host can start.');
        if (
          state.players.length < ((state.experienceVersion ?? 0) >= 3 ? 2 : state.mode === 'party' ? 3 : 2) ||
          state.players.length > (state.capacity ?? 2) ||
          state.players.some((p) => !p.ready || !this.connected(code, p.id))
        )
          throw new AppError(
            409,
            'The minimum player count must be met and all players must be connected and ready.',
          );
        const ghosts = (state.experienceVersion ?? 0) >= GHOST_EXPERIENCE;
        if (state.mixed) state.mixed.prepareUntil = now + ((state.experienceVersion ?? 0) >= 4 ? 5000 : 2500);
        else if (state.format === 'counting-boxes' && state.experienceVersion)
          state.survival = startBoxes(
            state.players.map((p) => p.id),
            now,
            false,
            state.rulesVersion,
            state.progressionMode === undefined ? undefined : state.progressionMode === 'automatic',
            ghosts,
          );
        else if (state.format === 'object-memory')
          state.objectMemory = startObjectMemory(state.players.map(p => p.id), now, 'friends', objectArtRules(state.experienceVersion), ghosts);
        else if (state.format === 'quick-math')
          state.quickMath = startQuickMath(state.players.map(p => p.id), now);
        else if (state.format === 'odd-one-out')
          state.odd = startOdd(
            state.players.map((p) => p.id),
            now,
            false,
            (state.experienceVersion ?? 0) >= 4,
            polishedRoom(state.experienceVersion) ? state.roundCount : undefined,
          );
        else if (state.format === 'reaction-time')
          state.reaction = startReaction(
            state.players.map((p) => p.id),
            now,
            false,
            !!state.experienceVersion,
            (state.experienceVersion ?? 0) >= 4,
            state.reactionRulesVersion,
          );
        else if (state.format === 'number-memory')
          state.numberMemory = startNumberMemory(
            state.players.map((p) => p.id),
            now,
            false,
            !!state.experienceVersion,
            (state.experienceVersion ?? 0) >= 4,
            (state.experienceVersion ?? 0) >= 6,
            ghosts,
          );
        else if (state.format === 'visual-memory')
          state.memory = startMemory(
            state.players.map((p) => p.id),
            now,
            false,
            (state.experienceVersion ?? 0) >= 3,
            (state.experienceVersion ?? 0) >= 4,
            (state.experienceVersion ?? 0) >= 5,
            (state.experienceVersion ?? 0) >= 6,
            memoryTransition(state.experienceVersion),
            ghosts,
          );
        else this.startRound(state, 1);
        state.status = 'running';
      },
      false,
      id,
      command.action === 'quick-math-submit' ? 'quick-math'
        : command.action === 'object-memory-submit' ? 'object-memory' : undefined,
      command.action === 'memory-taps' || command.action === 'memory-tap',
      sourceSocket,
      command.action === 'rematch',
      command.action === 'kick-player' ? () => this.onPlayerRemoved(code, command.targetId) : undefined,
    );
  }
  async watch(code: string, playerId: string, socketId: string, experienceVersion?: number,
    subscribe?: (revision: number) => Promise<void> | void) {
    await this.view(code, playerId, false, experienceVersion);
    let room = this.presence.get(code);
    if (!room) {
      room = new Map();
      this.presence.set(code, room);
    }
    let sockets = room.get(playerId);
    if (!sockets) {
      sockets = new Set();
      room.set(playerId, sockets);
    }
    const firstPresence = sockets.size === 0;
    sockets.add(socketId);
    let subscription = this.subscriptions.get(socketId);
    if (!subscription) {
      subscription = new Map();
      this.subscriptions.set(socketId, subscription);
    }
    subscription.set(code, playerId);
    this.offlineSince.delete(`${code}:${playerId}`);
    try {
      // Register the transport under the membership check so a concurrent removal can evict it.
      return await this.view(code, playerId, firstPresence, experienceVersion, subscribe);
    } catch (error) {
      this.unwatch(code, playerId, socketId);
      throw error;
    }
  }
  unwatch(code: string, playerId: string, socketId: string) {
    const subscription = this.subscriptions.get(socketId);
    if (subscription?.get(code) === playerId) subscription.delete(code);
    if (!subscription?.size) this.subscriptions.delete(socketId);

    const room = this.presence.get(code);
    const sockets = room?.get(playerId);
    if (!room || !sockets?.delete(socketId) || sockets.size) return false;
    room.delete(playerId);
    this.offlineSince.set(`${code}:${playerId}`, this.now());
    if (!room.size) {
      this.presence.delete(code);
      this.recoveryAvailable.delete(code);
    }
    return true;
  }
  async disconnect(socketId: string) {
    const changed = [...(this.subscriptions.get(socketId) ?? [])]
      .filter(([code, id]) => this.unwatch(code, id, socketId));
    for (const [code] of changed) {
      const pending = this.roomRetries.get(code);
      if (pending) {
        pending.presence = true;
        continue;
      }
      try {
        await this.mutate(code, () => {}, true);
      } catch (error) {
        this.deferRoomUpdate(code, error, { failures: 0, presence: true, persistedDeadline: false });
      }
    }
  }
  private deferRoomUpdate(code: string, error: unknown, attempt: Omit<RoomRetry, 'at'>) {
    if (error instanceof AppError && error.statusCode === 404) return;
    const pending = this.roomRetries.get(code);
    const failures = Math.max(attempt.failures + 1, pending?.failures ?? 0);
    const persistedDeadline = attempt.persistedDeadline || (pending?.persistedDeadline ?? false);
    if (!persistedDeadline && failures >= disconnectRetryLimit + 1) return;
    const at = this.now() + Math.min(30_000, 1000 * 2 ** Math.min(failures - 1, 5));
    this.roomRetries.set(code, {
      at, failures, persistedDeadline, presence: attempt.presence || (pending?.presence ?? false),
    });
    this.onWake(at);
  }
  async tickRoom(code: string) {
    await this.mutate(code, () => {});
  }
  async tick() {
    const now = this.now();
    if (now >= this.nextPresenceCleanup) {
      this.nextPresenceCleanup = now + 60_000;
      for (const [key, since] of this.offlineSince)
        if (now - since > 3 * 60 * 60 * 1000) this.offlineSince.delete(key);
    }
    const retryCodes = [...this.roomRetries.keys()];
    const dueRetries: string[] = [];
    for (const [code, retry] of this.roomRetries) {
      if (retry.at <= now && dueRetries.length < roomRetryBatch) dueRetries.push(code);
      else this.onWake(retry.at);
    }
    const deadlineBudget = roomUpdateBatch - dueRetries.length;
    const rows = await this.db.select({ code: liveRooms.code, at: liveRooms.nextWakeAt }).from(liveRooms)
      .where(and(isNotNull(liveRooms.nextWakeAt), retryCodes.length ? notInArray(liveRooms.code, retryCodes) : undefined))
      .orderBy(asc(liveRooms.nextWakeAt), asc(liveRooms.id)).limit(deadlineBudget + 1);
    let processed = 0;
    let failed = 0;
    const oldestDeadline = rows.find(row => row.at! > 0)?.at ?? now;
    const lagMs = Math.max(0, now - oldestDeadline);
    for (const row of rows) {
      if (row.at! > now || processed === deadlineBudget) {
        this.onWake(row.at!);
        break;
      }
      try {
        await this.tickRoom(row.code);
      } catch (error) {
        failed++;
        // Keep the persisted timestamp intact: it also identifies phase-only releases.
        this.deferRoomUpdate(row.code, error, { failures: 0, presence: false, persistedDeadline: true });
      }
      processed++;
    }
    for (const code of dueRetries) {
      const retry = this.roomRetries.get(code);
      if (!retry) continue;
      this.roomRetries.delete(code);
      try {
        await this.mutate(code, () => {}, retry.presence);
      } catch (error) {
        failed++;
        this.deferRoomUpdate(code, error, retry);
      }
      processed++;
    }
    return { processed, lagMs, failed };
  }
  private publicState(state: State): LiveSnapshot {
    const snapshot = this.roomSnapshot(state);
    const game = state.survival?.ghostMode ? state.survival
      : state.numberMemory?.ghostMode ? state.numberMemory
      : state.memory?.ghostTurn !== undefined ? state.memory
      : state.objectMemory?.ghostMode ? state.objectMemory : undefined;
    if (!game?.players.some(p => p.ghost)) return snapshot;

    const lastTurn = state.memory?.ghostTurn ?? state.survival?.level ??
      state.objectMemory?.level ?? Math.max(...game.players.map(p => 'level' in p ? p.level : 0));
    const entries = snapshot.standings.map((standing, rosterIndex) => {
      const ghost = game.players.find(p => p.playerId === standing.playerId)?.ghost;
      const forfeited = state.players.find(p => p.id === standing.playerId)?.forfeited ?? false;
      return { standing, ghost, points: ghost ? ghostPoints(ghost) : 0, forfeited, originalRank: standing.rank, rosterIndex };
    });
    const noSurvivors = entries.every(p => p.ghost || p.forfeited);
    // When the entire remaining field falls together, keep the original game's
    // winner/tie rules for that final cohort.
    const group = (p: typeof entries[number]) => p.forfeited ? 2 :
      !p.ghost || (noSurvivors && p.ghost.eliminatedTurn === lastTurn) ? 0 : 1;
    const compare = (a: typeof entries[number], b: typeof entries[number]) =>
      group(a) - group(b) || (group(a) === 1
        ? b.points - a.points ||
          b.ghost!.eliminatedTurn - a.ghost!.eliminatedTurn ||
          a.rosterIndex - b.rosterIndex
        : a.originalRank - b.originalRank);

    for (const entry of entries) {
      const { standing, ghost, forfeited } = entry;
      standing.rank = forfeited ? entries.length : 1 + entries.filter(other => compare(other, entry) < 0).length;
      if (ghost && !forfeited) standing.ghostPoints = entry.points;
      const objectPlayer = snapshot.objectMemory?.players.find(p => p.playerId === standing.playerId);
      if (objectPlayer) objectPlayer.rank = standing.rank;
    }
    if (snapshot.status === 'completed') {
      const best = entries.filter(p => p.ghost && p.ghost.accuracy > 0 &&
        !p.forfeited && p.standing.rank > 1).sort(compare)[0];
      if (best) best.standing.topGhost = true;
    }
    return snapshot;
  }

  private roomSnapshot(state: State): LiveSnapshot {
    const now = this.now();
    if (state.mixed) return this.mixedSnapshot(state);
    const snapshot: LiveSnapshot = {
      id: state.id,
      experienceVersion: state.experienceVersion,
      archived: state.archived,
      canKickPlayers: canKickPlayers(state) ? true : undefined,
      progressionMode: state.progressionMode,
      progressionGate: barrierView(state),
      matchNumber: state.matchNumber,
      format: state.format ?? 'counting-boxes',
      code: state.code,
      revision: state.revision,
      rulesVersion: state.rulesVersion,
      status: state.status,
      hostId: state.hostId,
      mode: state.mode ?? 'duel',
      capacity: state.capacity ?? 2,
      roundCount: state.roundCount ?? 1,
      expiresAt: state.expiresAt,
      serverNow: now,
      rematchCode: state.rematchCode,
      canContinueWithoutOffline:
        state.status === 'running' &&
        state.mode !== 'solo' &&
        !!state.round &&
        state.round.deadline === null &&
        state.players.some(
          (p) =>
            !p.forfeited &&
            !this.connected(state.code, p.id) &&
            now - (this.offlineSince.get(`${state.code}:${p.id}`) ?? now) >= 30_000,
        ),
      nextAt: state.nextAt,
      lineup: Array.from(
        {
          length:
            state.format === 'visual-memory' ||
            state.format === 'number-memory' ||
            state.format === 'reaction-time' ||
            state.format === 'odd-one-out' || state.format === 'quick-math' || state.format === 'object-memory'
              ? 0
              : (state.roundCount ?? 1),
        },
        (_, i) => ({
          number: i + 1,
          gameId: GAME_ID,
          rules: getGame(GAME_ID, state.rulesVersion).rules(i + 1),
        }),
      ),
      standings: state.players.map((p) => {
        const history =
          state.history ??
          (state.round && state.status === 'completed'
            ? [{ number: state.round.number ?? 1, results: state.round.results }]
            : []);
        const roundWins = history.filter((h) => {
          const winners = this.winners(h.results);
          return winners.length === 1 && winners[0] === p.id;
        }).length;
        return {
          playerId: p.id,
          points:
            state.mode === 'party'
              ? history.reduce((sum, h) => sum + this.placement(state, h.results, p.id).points, 0)
              : roundWins,
          roundWins,
          totalScore: history.reduce(
            (sum, h) => sum + (h.results.find((r) => r.playerId === p.id)?.score ?? 0),
            0,
          ),
          rank: 0,
        };
      }),
      players: this.publicPlayers(state),
    };
    if (state.survival) {
      const s = state.survival;
      snapshot.survival = { level: s.level, endsAt: s.endsAt,
        players: s.ghostMode ? s.players.map(({ ghost: _, ...p }) => p) : s.players,
        reviewUntil: s.reviewUntil, revealDurationMs: s.revealDurationMs, ready: s.ready, manualProgression: s.rulesVersion === 8 && !s.automatic, readyDeadline: s.readyDeadline, inactive: s.inactive };
      snapshot.round = boxesRound(s, now, (state.experienceVersion ?? 0) >= 7);
      snapshot.nextAt = s.nextAt;
      snapshot.lineup = [];
      snapshot.standings = s.players.map((p) => ({
        playerId: p.playerId,
        points: 0,
        roundWins: p.completedLevel,
        totalScore: p.completedLevel,
        rank: p.left
          ? s.players.length
          : 1 + s.players.filter((o) => !o.left && o.completedLevel > p.completedLevel).length,
      }));
      return snapshot;
    }
    if (state.objectMemory) {
      snapshot.objectMemory = objectMemoryProgress(state.objectMemory);
      this.objectMemoryStates.set(snapshot, state.objectMemory);
      snapshot.standings = snapshot.objectMemory.players.map(p => ({
        playerId: p.playerId, rank: p.rank, points: p.correct, totalScore: p.correct, roundWins: 0,
      }));
    }
    if (state.quickMath) {
      snapshot.quickMath = quickMathProgress(state.quickMath);
      this.quickMathStates.set(snapshot, state.quickMath);
      snapshot.standings = snapshot.quickMath.players.map(p => ({
        playerId: p.playerId, rank: p.rank, points: p.correct, totalScore: p.correct, roundWins: 0,
      }));
    }
    if (state.odd) {
      snapshot.odd = oddView(state.odd, now);
      snapshot.standings = state.odd.players.map((p) => ({
        playerId: p.playerId,
        points: p.score,
        totalScore: p.score,
        roundWins: p.correct,
        rank: oddRank(state.odd!, p.playerId),
      }));
      return snapshot;
    }
    if (state.reaction) {
      snapshot.reaction = reactionView(state.reaction, now, (state.experienceVersion ?? 0) >= 7 && state.reaction.shared === true);
      snapshot.standings = state.reaction.players.map((p) => ({
        playerId: p.playerId,
        points: 0,
        roundWins: 0,
        totalScore: 0,
        rank: state.status === 'completed' ? reactionRank(state.reaction!, p.playerId) : 1,
      }));
      return snapshot;
    }
    if (state.numberMemory) {
      snapshot.numberMemory = numberMemoryView(state.numberMemory);
      snapshot.standings = state.numberMemory.players.map((p) => ({
        playerId: p.playerId,
        points: p.score,
        totalScore: p.score,
        roundWins: 0,
        rank: state.players.find((player) => player.id === p.playerId)!.forfeited
          ? state.players.length
          : 1 +
            state.numberMemory!.players.filter(
              (other) =>
                !state.players.find((player) => player.id === other.playerId)!.forfeited &&
                other.score > p.score,
            ).length,
      }));
      return snapshot;
    }
    if (state.memory) {
      snapshot.memory = memoryView(state.memory);
      const metric = (p: MemoryState["players"][number]) => state.memory!.shared
        ? (p.finishReason === 'eliminated' ? (p.eliminatedAt ?? 0) * 100 : 1000000 + (p.completedLevel ?? 0) * 10 + p.lives) : p.score;
      snapshot.standings = state.memory.players.map((p) => ({
        playerId: p.playerId,
        points: p.score,
        totalScore: p.score,
        roundWins: 0,
        rank:
          p.finishReason === 'left'
            ? state.players.length
            : 1 +
              state.memory!.players.filter(
                (other) => other.finishReason !== 'left' && metric(other) > metric(p),
              ).length,
      }));
      return snapshot;
    }
    for (const standing of snapshot.standings) {
      const forfeited = state.players.find((p) => p.id === standing.playerId)!.forfeited;
      standing.rank = forfeited
        ? state.players.length
        : 1 +
          snapshot.standings.filter(
            (s) =>
              !state.players.find((p) => p.id === s.playerId)!.forfeited &&
              s.totalScore > standing.totalScore,
          ).length;
    }
    if (state.round) {
      const round = state.round;
      snapshot.round = {
        number: round.number ?? 1,
        startsAt: round.startsAt,
        displayUntil: round.displayUntil,
        deadline: round.deadline,
        rules: getGame(GAME_ID, state.rulesVersion).rules(round.number ?? 1),
        submitted: round.results.map((r) => r.playerId),
      };
      // Prewarm public geometry for a scheduled future display; private generation material stays server-only.
      if (state.status === 'running' && now < round.displayUntil &&
        ((state.experienceVersion ?? 0) < 7 || now >= round.startsAt))
        snapshot.round.puzzle = getGame(GAME_ID, state.rulesVersion).generate(
          round.seed,
          round.number ?? 1,
        ).puzzle;
      if (round.results.length === state.players.length) {
        const generated = getGame(GAME_ID, state.rulesVersion).generate(
          round.seed,
          round.number ?? 1,
        );
        snapshot.round.reveal = {
          puzzle: generated.puzzle,
          correctAnswer: generated.answer,
        };
        snapshot.round.results = round.results.map(({ submissionId: _, ...result }) => ({
          ...result,
          ...this.placement(state, round.results, result.playerId),
        }));
        snapshot.round.winners = this.winners(round.results);
      }
    }
    return snapshot;
  }

  /** Personalized projection for HTTP, ACKs, and every socket broadcast. */
  forPlayer(snapshot: LiveSnapshot, id?: string): LiveSnapshot {
    const objectMemory = this.objectMemoryStates.get(snapshot);
    if (objectMemory && snapshot.objectMemory && id && this.canWatch(snapshot, id))
      return { ...snapshot, objectMemory: {
        ...snapshot.objectMemory,
        you: snapshot.status === 'running' && (!snapshot.mixed || snapshot.mixed.phase === 'playing')
          ? objectMemoryPrivate(objectMemory, id, this.now()) : undefined,
      } };
    const quickMath = this.quickMathStates.get(snapshot);
    if (quickMath && snapshot.quickMath && id && this.canWatch(snapshot, id))
      return { ...snapshot, quickMath: {
        ...snapshot.quickMath,
        you: quickMathPlayer(quickMath, id, snapshot.serverNow,
          snapshot.status === 'running' && (!snapshot.mixed || snapshot.mixed.phase === 'playing')),
      } };
    if (snapshot.reaction)
      return {
        ...snapshot,
        reaction: {
          ...snapshot.reaction,
          players: snapshot.reaction.players.map((p) => {
            if (p.playerId === id) return p;
            const { active, attempts, averageMs, fastestMs, nextAt, ...progress } = p;
            return snapshot.status === 'completed'
              ? { ...progress, attempts, averageMs, fastestMs }
              : {
                  playerId: p.playerId,
                  completedAttempts: p.completedAttempts,
                  phase: p.phase === 'finished' ? 'finished' : 'ready',
                };
          }),
        },
      };
    if (snapshot.numberMemory)
      return {
        ...snapshot,
        numberMemory: {
          ...snapshot.numberMemory,
          players: snapshot.numberMemory.players.map((p) => {
            const { number, submittedAnswer, correctNumber, ...progress } = p;
            return p.playerId === id ? p : progress;
          }),
        },
      };
    if (!snapshot.memory) return snapshot;
    return {
      ...snapshot,
      memory: {
        ...snapshot.memory,
        players: snapshot.memory.players.map((p) => {
          const { highlighted, correct, wrong, ...publicProgress } = p;
          return {
            ...publicProgress,
            correct: p.playerId === id ? correct : [],
            wrong: p.playerId === id ? wrong : [],
            highlighted: p.playerId === id ? highlighted : undefined,
          };
        }),
      },
    };
  }

  memoryAudience(state: LiveSnapshot) {
    return this.memoryReceipts.get(state);
  }

  memoryUpdate(state: LiveSnapshot, id: string): MemoryUpdate | undefined {
    if (this.memoryAudience(state)?.viewerId !== id || state.matchNumber === undefined || !state.memory) return;
    const player = state.memory.players.find(p => p.playerId === id);
    if (!player || (player.phase !== 'recall' && player.phase !== 'cleared')) return;
    const { highlighted: _hidden, ...receipt } = player;
    return { code: state.code, matchNumber: state.matchNumber, revision: state.revision,
      startsAt: state.memory.startsAt, player: receipt };
  }

  objectMemoryUpdate(state: LiveSnapshot): ObjectMemoryUpdate | undefined {
    if (!state.objectMemory || state.matchNumber === undefined || state.status !== 'running' ||
        state.objectMemory.phase !== 'recognition' || (state.mixed && state.mixed.phase !== 'playing')) return;
    const { code, matchNumber, revision, serverNow, objectMemory } = state;
    return { code, matchNumber, revision, serverNow, objectMemory };
  }

  async objectMemoryHistory(playerId: string): Promise<ObjectMemoryHistory> {
    const membership = sql`state->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`;
    const path = sql`state->'objectMemory'->'players'`;
    const [rows, aggregate] = await Promise.all([
      this.db.select().from(liveRooms)
        .where(and(membership, sql`${path} @> ${JSON.stringify([{ playerId }])}::jsonb`))
        .orderBy(desc(liveRooms.updatedAt), desc(liveRooms.id)).limit(20),
      readRows<{ level: number | null; correct: number | null }>(this.db, sql`
        SELECT max((p->>'levelReached')::integer) AS level, max((p->>'correct')::integer) AS correct
        FROM live_rooms CROSS JOIN LATERAL jsonb_array_elements(${path}) AS p
        WHERE ${membership} AND p->>'playerId' = ${playerId}
          AND state->>'mode' = 'solo' AND state->>'status' = 'completed'
          AND NOT coalesce((p->>'left')::boolean, false)
      `),
    ]);
    return { bestLevel: aggregate[0]?.level ?? 0, bestCorrect: aggregate[0]?.correct ?? 0,
      games: rows.map(({ state, updatedAt }) => {
        const room = state as State;
        const p = objectMemoryProgress(room.objectMemory!).players.find(p => p.playerId === playerId)!;
        return { code: room.code, mode: room.mode ?? 'duel', updatedAt, completed: room.status === 'completed',
          level: p.levelReached, correct: p.correct, incorrect: p.incorrect, rank: p.rank };
      }),
    };
  }

  quickMathUpdate(state: LiveSnapshot): QuickMathUpdate | undefined {
    if (!state.quickMath || state.matchNumber === undefined || state.status !== 'running' ||
        (state.mixed && state.mixed.phase !== 'playing')) return;
    const { code, matchNumber, revision, serverNow, quickMath } = state;
    return { code, matchNumber, revision, serverNow, quickMath };
  }

  async quickMathHistory(playerId: string, excluding?: string): Promise<QuickMathHistory> {
    const membership = sql`state->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`;
    const participant = JSON.stringify([{ playerId }]);
    const path = sql`state->'quickMath'->'players'`;
    const [rows, aggregate] = await Promise.all([
      this.db.select().from(liveRooms)
        .where(and(membership, sql`${path} @> ${participant}::jsonb`))
        .orderBy(desc(liveRooms.updatedAt), desc(liveRooms.id)).limit(20),
      readRows<{ best: number | null; previous: number | null }>(this.db, sql`
        SELECT max((p->>'correct')::integer) AS best,
          max((p->>'correct')::integer) FILTER (WHERE code <> ${excluding ?? ''}) AS previous
        FROM live_rooms CROSS JOIN LATERAL jsonb_array_elements(${path}) AS p
        WHERE ${membership} AND p->>'playerId' = ${playerId}
          AND state->>'mode' = 'solo' AND state->>'status' = 'completed'
          AND NOT coalesce((p->>'left')::boolean, false)
      `),
    ]);
    return {
      bestScore: aggregate[0]?.best ?? null,
      previousBest: aggregate[0]?.previous ?? null,
      games: rows.map(({ state, updatedAt }) => {
        const room = state as State;
        const progress = quickMathProgress(room.quickMath!).players.find(p => p.playerId === playerId)!;
        return {
          code: room.code, mode: room.mode ?? 'duel', updatedAt, completed: room.status === 'completed',
          correct: progress.correct, incorrect: progress.incorrect, rank: progress.rank,
        };
      }),
    };
  }

  private async historyRows(playerId: string, game: 'survival' | 'odd' | 'reaction' | 'numberMemory' | 'memory') {
    const participant = JSON.stringify([{ playerId }]);
    const roster = JSON.stringify([{ id: playerId }]);
    const path = sql`live_rooms.state -> ${game} -> 'players'`;
    const membership = sql`live_rooms.state->'players' @> ${roster}::jsonb`;
    const recent = this.db.select().from(liveRooms)
      .where(and(membership, sql`${path} @> ${participant}::jsonb`))
      .orderBy(desc(liveRooms.updatedAt), desc(liveRooms.id)).limit(20);
    // Aggregate lifetime bests in SQL, without transferring old JSONB rooms or taking write locks.
    const best = readRows<{ best: number | null; level: number | null }>(this.db, sql`
      SELECT
        CASE WHEN ${game} = 'reaction' THEN min((
          SELECT avg((a->>'milliseconds')::double precision) FROM jsonb_array_elements(p->'attempts') AS a
        )) FILTER (WHERE p->>'finishReason' = 'complete')
        ELSE max((p->>'score')::integer) FILTER (WHERE ${game} = 'odd' AND
             state->>'mode' = 'solo' AND state->>'status' = 'completed' AND NOT (p->>'left')::boolean
             AND state->'odd'->>'roundCount' IS NULL)
        END AS best,
        max(CASE
          WHEN ${game} = 'odd' AND state->>'mode' = 'solo' AND state->>'status' = 'completed'
            AND NOT (p->>'left')::boolean AND state->'odd'->>'roundCount' IS NULL THEN (p->>'level')::integer
          WHEN ${game} = 'memory' THEN CASE WHEN p ? 'ghost'
            THEN (p->>'eliminatedAt')::integer / 100 ELSE (p->>'level')::integer END
          WHEN ${game} = 'numberMemory' OR (${game} = 'survival' AND NOT (p->>'left')::boolean)
            THEN (p->>'completedLevel')::integer
        END) AS level
      FROM live_rooms CROSS JOIN LATERAL jsonb_array_elements(${path}) AS p
      WHERE ${membership} AND p->>'playerId' = ${playerId}
    `);
    const [rows, aggregate] = await Promise.all([recent, best]);
    return { rows: rows.map(row => ({ ...row, state: row.state as State })), best: aggregate[0] };
  }

  /** Personal bests, run counts and recent runs across every Solo game. */
  async soloSummary(playerId: string): Promise<SoloSummary> {
    const [games, recent] = await Promise.all([
      this.db.select({
        format: soloRuns.format, roundCount: soloRuns.roundCount,
        runs: sql<number>`count(*)::integer`,
        lastPlayedAt: sql<number>`max(${soloRuns.completedAt})`,
        bestScore: sql<number | null>`max(${soloRuns.score})`,
        bestLevel: sql<number | null>`max(${soloRuns.level})`,
        bestCorrect: sql<number | null>`max(${soloRuns.correct})`,
        bestAverageMs: sql<number | null>`min(${soloRuns.averageMs})`,
      }).from(soloRuns).where(eq(soloRuns.guestId, playerId)).groupBy(soloRuns.format, soloRuns.roundCount),
      this.db.select({
        code: soloRuns.code, format: soloRuns.format, completedAt: soloRuns.completedAt,
        score: soloRuns.score, level: soloRuns.level, correct: soloRuns.correct,
        averageMs: soloRuns.averageMs, roundCount: soloRuns.roundCount,
      }).from(soloRuns).where(eq(soloRuns.guestId, playerId))
        .orderBy(desc(soloRuns.completedAt), desc(soloRuns.roomId)).limit(20),
    ]);
    const number = (value: unknown) => value === null || value === undefined ? null : Number(value);
    return {
      totalRuns: games.reduce((sum, game) => sum + Number(game.runs), 0),
      games: games.map(game => ({
        format: game.format as SoloFormat, roundCount: game.roundCount, runs: Number(game.runs),
        lastPlayedAt: Number(game.lastPlayedAt), bestScore: number(game.bestScore),
        bestLevel: number(game.bestLevel), bestCorrect: number(game.bestCorrect),
        bestAverageMs: number(game.bestAverageMs),
      })).sort((a, b) => b.lastPlayedAt - a.lastPlayedAt),
      recent: recent.map(run => ({ ...run, format: run.format as SoloFormat,
        completedAt: Number(run.completedAt) })),
    };
  }

  /** The player's newest unfinished Solo run, so any device can resume it. */
  async activeSolo(playerId: string): Promise<{ room: { code: string; format: string } | null }> {
    const [row] = await this.db.select({ code: liveRooms.code, state: liveRooms.state }).from(liveRooms)
      .where(and(
        // Untimed Solo games never expire, so a run untouched for a day is not offered again.
        sql`${liveRooms.updatedAt} > ${this.now() - abandonedRoomMs}`,
        sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`,
        sql`${liveRooms.state}->>'mode' = 'solo'`,
        sql`${liveRooms.state}->>'archived' IS DISTINCT FROM 'true'`,
        sql`NOT (${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId, forfeited: true }])}::jsonb)`,
        sql`${liveRooms.state}->>'status' = 'running'`,
        sql`${liveRooms.state}->>'hostId' = ${playerId}`,
      ))
      .orderBy(desc(liveRooms.updatedAt), desc(liveRooms.id)).limit(1);
    if (!row) return { room: null };
    return { room: { code: row.code, format: (row.state as State).format ?? 'counting-boxes' } };
  }

  async boxesHistory(playerId: string) {
    const { rows, best } = await this.historyRows(playerId, 'survival');
    return { bestLevel: best.level ?? 0, games: rows.map(({ state: s, updatedAt }) => ({
      code: s.code, mode: s.mode ?? 'duel', updatedAt, completed: s.status === 'completed',
      level: s.survival!.players.find(p => p.playerId === playerId)!.completedLevel,
    })) };
  }

  async oddHistory(playerId: string): Promise<OddHistory> {
    const [{ rows, best }, formats] = await Promise.all([
      this.historyRows(playerId, 'odd'),
      readRows<{ rounds: number; score: number }>(this.db, sql`
        SELECT (state->'odd'->>'roundCount')::integer AS rounds, max((p->>'score')::integer) AS score
        FROM live_rooms CROSS JOIN LATERAL jsonb_array_elements(state->'odd'->'players') AS p
        WHERE state->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb
          AND p->>'playerId' = ${playerId} AND NOT (p->>'left')::boolean
          AND state->>'status' = 'completed' AND state->>'mode' = 'solo'
          AND state->'odd'->>'roundCount' IS NOT NULL
        GROUP BY 1
      `),
    ]);
    return { bestScore: best.best ?? 0, bestLevel: best.level ?? 0,
      bestScoresByRounds: Object.fromEntries(formats.map(({ rounds, score }) => [rounds, score])),
      games: rows.map(({ state, updatedAt }) => {
      const s = this.publicState(state);
      const p = s.odd!.players.find(p => p.playerId === playerId)!;
      return { code: s.code, mode: s.mode, updatedAt, completed: s.status === 'completed',
        score: p.score, level: p.level, correct: p.correct,
        roundCount: s.odd!.roundCount ?? (s.mode === 'solo' ? undefined : 5),
        rank: s.standings.find(entry => entry.playerId === playerId)!.rank };
    }) };
  }

  async reactionHistory(playerId: string): Promise<ReactionHistory> {
    const { rows, best } = await this.historyRows(playerId, 'reaction');
    return { bestAverageMs: best.best, games: rows.map(({ state, updatedAt }) => {
      const s = this.publicState(state);
      const p = s.reaction!.players.find(p => p.playerId === playerId)!;
      return { code: s.code, mode: s.mode, updatedAt, completed: p.phase === 'finished',
        averageMs: p.phase === 'finished' ? p.averageMs ?? null : null,
        fastestMs: p.fastestMs ?? null, rank: s.standings.find(entry => entry.playerId === playerId)!.rank,
        attempts: p.completedAttempts };
    }) };
  }

  async numberHistory(playerId: string): Promise<NumberMemoryHistory> {
    const { rows, best } = await this.historyRows(playerId, 'numberMemory');
    return { bestLevel: best.level ?? 0, games: rows.map(({ state, updatedAt }) => {
      const s = this.publicState(state);
      const p = s.numberMemory!.players.find(p => p.playerId === playerId)!;
      return { code: s.code, mode: s.mode, updatedAt, completed: s.status === 'completed',
        level: p.completedLevel, score: p.score, rank: s.standings.find(entry => entry.playerId === playerId)!.rank };
    }) };
  }

  async memoryHistory(playerId: string): Promise<MemoryHistory> {
    const { rows, best } = await this.historyRows(playerId, 'memory');
    return { bestLevel: best.level ?? 0, games: rows.map(({ state, updatedAt }) => {
      const s = this.publicState(state);
      const p = s.memory!.players.find(p => p.playerId === playerId)!;
      return { code: s.code, mode: s.mode, updatedAt, completed: s.status === 'completed',
        level: p.eliminatedAt !== undefined && state.memory?.ghostTurn !== undefined
          ? Math.floor(p.eliminatedAt / 100) : p.level, score: p.score, lives: p.lives,
        rank: s.standings.find(entry => entry.playerId === playerId)!.rank };
    }) };
  }
}

type SoloFormat = Exclude<NonNullable<State['format']>, 'mixed-battle'>;
const soloGames = [
  ['survival', 'counting-boxes'], ['memory', 'visual-memory'], ['numberMemory', 'number-memory'],
  ['reaction', 'reaction-time'], ['odd', 'odd-one-out'], ['quickMath', 'quick-math'],
  ['objectMemory', 'object-memory'],
] as const satisfies readonly (readonly [keyof State, SoloFormat])[];
type SoloPlayer = {
  playerId?: string; left?: boolean; score?: number; level?: number; completedLevel?: number;
  levelReached?: number; correct?: number; incorrect?: number; finishReason?: string;
  attempts?: { milliseconds: number }[];
};
const whole = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;

/** The stored result of a completed Solo run. Field choices match the 0016 backfill. */
function soloRun(state: State, roomId: string, completedAt: number): typeof soloRuns.$inferInsert | undefined {
  if (state.mode !== 'solo' || state.status !== 'completed' || state.mixed) return;
  const entry = soloGames.find(([key]) => state[key] !== undefined);
  if (!entry) return;
  const [key, format] = entry;
  const players = (state[key] as { players?: SoloPlayer[] }).players ?? [];
  const p = players.find(player => player.playerId === state.hostId);
  // Box, Quick Math, Odd and Object Memory mark a departure with `left`; the rest with finishReason.
  if (!p || p.left || p.finishReason === 'left') return;
  const pick = <K extends keyof SoloPlayer>(field: K, ...formats: SoloFormat[]) =>
    formats.includes(format) ? whole(p[field]) : null;
  // A Reaction Time run that ran out of time has no result to record.
  if (format === 'reaction-time' && (p.finishReason !== 'complete' || !p.attempts?.length)) return;
  const reaction = format === 'reaction-time' ? p.attempts!.map(a => a.milliseconds) : undefined;
  return {
    roomId, guestId: state.hostId, code: state.code, format,
    experienceVersion: state.experienceVersion ?? null,
    roundCount: format === 'odd-one-out' ? state.odd?.roundCount ?? null : null,
    score: format === 'quick-math' ? whole(p.correct) : pick('score', 'odd-one-out', 'number-memory', 'visual-memory'),
    level: format === 'visual-memory' || format === 'odd-one-out' ? whole(p.level)
      : format === 'object-memory' ? whole(p.levelReached)
      : pick('completedLevel', 'counting-boxes', 'number-memory'),
    correct: pick('correct', 'odd-one-out', 'quick-math', 'object-memory'),
    incorrect: pick('incorrect', 'quick-math', 'object-memory'),
    averageMs: reaction ? reaction.reduce((sum, ms) => sum + ms, 0) / reaction.length : null,
    fastestMs: reaction ? Math.round(Math.min(...reaction)) : null,
    completedAt,
  };
}
