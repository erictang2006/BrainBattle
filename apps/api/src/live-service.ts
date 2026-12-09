import {
  startBoxes,
  advanceBoxes,
  submitBoxes,
  boxesRound,
  readyBoxes,
  type BoxSurvival,
} from './box-survival.js';
import { startOdd, advanceOdd, submitOdd, oddView, oddRank, type OddState } from './odd-one-out.js';
import type { OddHistory } from '@brain/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { liveRooms, lockGuestData, profiles, type Database } from '@brain/db';
import {
  GAME_ID,
  RULES_VERSION,
  type LiveCommand,
  type LiveSnapshot,
  type LiveResult,
  type MemoryHistory,
  type NumberMemoryHistory,
  type ReactionHistory,
} from '@brain/shared';
import { getGame } from '@brain/games';
import { AppError, requireActiveGuest } from './service.js';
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
  type ReactionState,
} from './reaction-time.js';

type Player = { avatarId?: string; id: string; name: string; ready: boolean; forfeited: boolean; matchAlias?: true };
type StoredResult = LiveResult & { submissionId: string | null };
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type History = { number: number; results: StoredResult[] };
type State = {
  experienceVersion?: 2 | 3 | 4 | 5;
  archived?: boolean;
  matchNumber?: number;
  survival?: BoxSurvival;
  format?:
    | 'counting-boxes'
    | 'visual-memory'
    | 'number-memory'
    | 'reaction-time'
    | 'odd-one-out'
    | 'mixed-battle';
  memory?: MemoryState;
  numberMemory?: NumberState;
  reaction?: ReactionState;
  odd?: OddState;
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
  expiresAt: number;
  mode?: 'solo' | 'duel' | 'party';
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
const abandonedRoomMs = 24 * 60 * 60 * 1000;
const waitingForUntimedAnswer = sql`${liveRooms.state}->'round' IS NOT NULL
  AND ${liveRooms.state}#>>'{round,deadline}' IS NULL
  AND ${liveRooms.state}->>'nextAt' IS NULL`;
/** Equal integer placement steps avoid introducing a rounding tiebreak across games. */
export function mixedBattlePoints(playerCount: number, rank: number) {
  return 100 * (playerCount - rank);
}
/** One locked aggregate per room; never serialize this private state to a client. */
export class LiveService {
  private presence = new Map<string, Map<string, Set<string>>>();
  private subscriptions = new Map<string, Map<string, string>>();
  private recoveryAvailable = new Set<string>();
  private offlineSince = new Map<string, number>();
  private nextPresenceCleanup = 0;
  onChanged: (state: LiveSnapshot) => void = () => {};
  constructor(
    private db: Database,
    private now: () => number = Date.now,
    private codeFactory: () => string = () =>
      [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join(''),
  ) {}
  async create(
    playerId: string,
    input: {
      roundCount?: number;
      mode?: 'duel' | 'party';
      capacity?: number;
      rulesVersion?: number;
      format?:
        | 'counting-boxes'
        | 'visual-memory'
        | 'number-memory'
        | 'reaction-time'
        | 'odd-one-out'
        | 'mixed-battle';
      solo?: boolean;
      experienceVersion?: 2 | 3 | 4 | 5;
    } = {},
  ) {
    const state = await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await requireActiveGuest(tx, playerId);
      const [profile] = await tx.select().from(profiles).where(eq(profiles.id, playerId));
      if (!profile) throw new AppError(401, 'Restore your guest profile first.');
      return this.insertRoom(
        tx,
        profile,
        input.format === 'odd-one-out' || input.format === 'mixed-battle'
          ? 5
          : input.format === 'visual-memory' ||
              input.format === 'number-memory' ||
              input.format === 'reaction-time'
            ? 1
            : (input.roundCount ?? 5),
        input.solo ? 'solo' : (input.experienceVersion ?? 0) >= 3 ? 'party' : (input.mode ?? 'duel'),
        (input.experienceVersion ?? 0) >= 3 && !input.solo ? 8 : input.capacity ?? (input.mode === 'party' ? 8 : 2),
        input.format === 'visual-memory' ||
          input.format === 'number-memory' ||
          input.format === 'reaction-time' ||
          input.format === 'odd-one-out' ||
          input.format === 'mixed-battle'
          ? 1
          : input.roundCount === 10
            ? 4
            : (input.rulesVersion ?? RULES_VERSION),
        input.format ?? 'counting-boxes',
        (room) => {
          const version = input.experienceVersion;
          if (version) {
            room.experienceVersion = version;
            if (version >= 3) room.matchNumber = 1;
            if (room.format === 'counting-boxes') room.rulesVersion = version + 3;
          }
          if (!input.solo) return;
          const now = this.now();
          const refined = (version ?? 0) >= 4;
          if (room.format === 'counting-boxes' && version)
            room.survival = startBoxes([playerId], now, true, room.rulesVersion);
          else if (room.format === 'odd-one-out') room.odd = startOdd([playerId], now, true, refined);
          else if (room.format === 'reaction-time') room.reaction = startReaction([playerId], now, true);
          else if (room.format === 'number-memory') room.numberMemory = startNumberMemory([playerId], now, true);
          else room.memory = startMemory([playerId], now, true, false, refined, version === 5);
          room.status = 'running';
        },
      );
    });
    return this.view(state.code, playerId);
  }
  private async insertRoom(
    db: Database | Transaction,
    profile: { id: string; name: string; avatarId?: string },
    roundCount: number,
    mode: 'solo' | 'duel' | 'party',
    capacity: number,
    rulesVersion: number = RULES_VERSION,
    format:
      | 'counting-boxes'
      | 'visual-memory'
      | 'number-memory'
      | 'reaction-time'
      | 'odd-one-out'
      | 'mixed-battle' = 'counting-boxes',
    initialize?: (state: State) => void,
  ) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const state = this.newRoom(profile, roundCount, mode, capacity, rulesVersion, format);
      initialize?.(state);
      // ON CONFLICT keeps a rematch transaction usable after a code collision.
      const inserted = await db
        .insert(liveRooms)
        .values({ id: state.id, code: state.code, state, updatedAt: this.now() })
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
    format:
      | 'counting-boxes'
      | 'visual-memory'
      | 'number-memory'
      | 'reaction-time'
      | 'odd-one-out'
      | 'mixed-battle' = 'counting-boxes',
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
  private member(state: State, id: string) {
    const player = state.players.find((p) => p.id === id);
    if (!player) throw new AppError(403, 'You are not a member of this room.');
    return player;
  }
  private forfeit(state: State, player: Player, now: number) {
    const id = player.id;
    player.forfeited = true;
    if (state.survival) {
      state.survival.players.find((p) => p.playerId === id)!.left = true;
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
      if (p.phase !== 'finished') {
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
    const oddResults = [...state.odd?.history.flat() ?? [], ...state.odd?.results ?? []];
    for (const result of oddResults.filter((r) => r.playerId === id)) {
      result.tile = null;
      result.elapsedMs = 0;
    }
    if (state.mixed?.stage) this.scrubPlayer(state.mixed.stage, id, now);
  }

  // Called in the exclusive deletion transaction, including when restoring a backup.
  async scrubGuest(tx: Transaction, id: string) {
    const rows = await tx.select().from(liveRooms)
      .where(sql`strpos(${liveRooms.state}::text, ${JSON.stringify(id)}) > 0`);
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
      await tx.update(liveRooms).set({ state: scrubbed }).where(eq(liveRooms.id, row.id));
      changed.push(row.code);
    }
    if (removed.length) {
      const cleared = await tx.update(liveRooms).set({
        state: sql`(${liveRooms.state} - 'rematchCode') || jsonb_build_object('revision', (${liveRooms.state}->>'revision')::bigint + 1)`,
      }).where(inArray(sql`${liveRooms.state}->>'rematchCode'`, removed)).returning({ code: liveRooms.code });
      changed.push(...cleared.map((row) => row.code));
    }
    return [...new Set(changed)];
  }

  async publishScrubbedRoom(code: string) {
    await this.mutate(code, () => {});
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
  private advance(state: State) {
    const now = this.now();
    if (state.status === 'lobby' && now >= state.expiresAt) state.status = 'closed';
    if (state.status === 'lobby' && state.mode !== 'solo') {
      for (const player of state.players) {
        const key = `${state.code}:${player.id}`;
        if (this.connected(state.code, player.id)) this.offlineSince.delete(key);
        else if (!this.offlineSince.has(key)) this.offlineSince.set(key, now);
      }
      if (state.players.some((p) => this.connected(state.code, p.id))) {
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
        const successor = state.players.find(p => !p.forfeited && this.connected(state.code, p.id));
        if (successor) state.hostId = successor.id;
      }
    }
    if (state.status === 'running' && state.survival) {
      if (advanceBoxes(state.survival, now)) state.status = 'completed';
      for (const id of state.survival.inactive ?? []) this.member(state, id).forfeited = true;
      return;
    }
    if (state.status === 'running' && state.mixed) {
      this.advanceMixed(state);
      return;
    }
    if (state.status === 'running' && state.odd) {
      if (advanceOdd(state.odd, now)) state.status = 'completed';
      return;
    }
    if (state.status === 'running' && state.reaction) {
      if (advanceReaction(state.reaction, now)) state.status = 'completed';
      return;
    }
    if (state.status === 'running' && state.numberMemory) {
      if (advanceNumberMemory(state.numberMemory, now)) state.status = 'completed';
      return;
    }
    if (state.status === 'running' && state.memory) {
      if (advanceMemory(state.memory, now)) state.status = 'completed';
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
  private advanceMixed(state: State) {
    const mixed = state.mixed!;
    const now = this.now();
    if (state.nextAt && now >= state.nextAt) {
      mixed.index++;
      delete mixed.stage;
      delete state.nextAt;
      mixed.prepareUntil = now + ((state.experienceVersion ?? 0) >= 4 ? 5000 : 2500);
    }
    if (!mixed.stage && now >= (mixed.prepareUntil ?? Infinity)) {
      const format = this.mixedGames[mixed.index];
      const stage: State = {
        ...state,
        mixed: undefined,
        format,
        rulesVersion: state.experienceVersion && format === 'counting-boxes' ? (state.experienceVersion === 5 ? 8 : (state.experienceVersion ?? 0) >= 4 ? 7 : (state.experienceVersion ?? 0) >= 3 ? 6 : 5) : 3,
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
        stage.memory = startMemory(ids, now, false, (state.experienceVersion ?? 0) >= 3, (state.experienceVersion ?? 0) >= 4, state.experienceVersion === 5);
        stage.memory.endsAt = stage.memory.startsAt + 45_000;
      } else if (format === 'number-memory') {
        stage.numberMemory = startNumberMemory(ids, now, false, !!state.experienceVersion, (state.experienceVersion ?? 0) >= 4);
        stage.numberMemory.endsAt = stage.numberMemory.startsAt + 45_000;
      } else if (format === 'reaction-time') {
        stage.reaction = startReaction(ids, now, false, !!state.experienceVersion, (state.experienceVersion ?? 0) >= 4);
        stage.reaction.endsAt = now + 60_000;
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
    }
    this.advance(stage);
    if (stage.status === 'completed' && mixed.games.length === mixed.index) {
      const standings = this.publicState(stage).standings;
      mixed.games.push({
        game: this.mixedGames[mixed.index],
        results: standings.map((s) => ({
          playerId: s.playerId,
          rank: s.rank,
          points: state.players.find((p) => p.id === s.playerId)!.forfeited
            ? 0
            : mixedBattlePoints(state.players.length, s.rank),
        })),
      });
      if (mixed.games.length === this.mixedGames.length) state.status = 'completed';
      else {
        const cubeMs = stage.format === 'counting-boxes' && (state.experienceVersion ?? 0) >= 4
          ? Math.min(3500,Math.max(1200,stage.round!.results.length ? getGame(GAME_ID,stage.rulesVersion).generate(stage.round!.seed,1).answer * 100 : 1200)) + 5000 : 8000;
        state.nextAt = now + ((state.experienceVersion ?? 0) >= 3 && stage.format === 'counting-boxes' ? cubeMs : 4000);
      }
    }
  }
  private mixedSnapshot(state: State): LiveSnapshot {
    const mixed = state.mixed!;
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
    return {
      ...base,
      format: 'mixed-battle',
      rulesVersion: state.rulesVersion,
      status: state.status,
      revision: state.revision,
      hostId: state.hostId,
      roundCount: 5,
      rematchCode: state.rematchCode,
      nextAt: state.nextAt ?? mixed.prepareUntil,
      standings,
      players: state.players.map((p) => ({ ...p, connected: this.connected(state.code, p.id) })),
      mixed: {
        index: mixed.index + 1,
        total: 5,
        game: this.mixedGames[mixed.index],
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
  }
  private async mutate(
    code: string,
    operation: (state: State, tx: Transaction) => Promise<void> | void,
    quiet = false,
    viewerId?: string,
  ) {
    let changed = false;
    let recoveryChanged = false;
    const snapshot = await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      if (viewerId) await requireActiveGuest(tx, viewerId);
      const [row] = await tx.select().from(liveRooms).where(eq(liveRooms.code, code)).for('update');
      if (!row) throw new AppError(404, 'Room not found.');
      const state = row.state as State;
      const before = JSON.stringify(state);
      const currentProfiles = await tx
        .select()
        .from(profiles)
        .where(
          inArray(
            profiles.id,
            state.players.map((p) => p.id),
          ),
        );
      for (const player of state.players) {
        const profile = currentProfiles.find((p) => p.id === player.id);
        if (profile) {
          player.name = profile.name;
          player.avatarId = profile.avatarId;
        }
      }

      this.advance(state);
      await operation(state, tx);
      this.advance(state);
      if (JSON.stringify(state) !== before) {
        changed = true;
        state.revision++;
        await tx
          .update(liveRooms)
          .set({ state, updatedAt: this.now() })
          .where(eq(liveRooms.id, row.id));
      }
      const projected = this.publicState(state);
      const recoverable = this.presence.has(code) && projected.canContinueWithoutOffline === true;
      recoveryChanged = this.recoveryAvailable.has(code) !== recoverable;
      if (recoverable) this.recoveryAvailable.add(code);
      else this.recoveryAvailable.delete(code);
      return projected;
    });
    if (!quiet || changed || recoveryChanged) this.onChanged(snapshot);
    return this.forPlayer(snapshot, viewerId);
  }
  async view(code: string, playerId: string) {
    return this.mutate(
      code,
      (state) => {
        this.member(state, playerId);
      },
      false,
      playerId,
    );
  }
  async join(code: string, playerId: string, experienceVersion?: number) {
    return this.mutate(
      code,
      async (state, tx) => {
        const [profile] = await tx.select().from(profiles).where(eq(profiles.id, playerId));
        if (!profile) throw new AppError(401, 'Restore your guest profile first.');
        if (
          state.experienceVersion === 2 &&
          experienceVersion === 0 &&
          !['visual-memory', 'odd-one-out'].includes(state.format ?? '')
        )
          throw new AppError(409, 'Update Brain Battle to join this room.');
        if ((state.experienceVersion ?? 0) >= 3 && experienceVersion !== undefined && experienceVersion < state.experienceVersion!)
          throw new AppError(409, 'Update Brain Battle to join this room.');
        if (state.players.some((p) => p.id === playerId)) return;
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
    );
  }
  async command(code: string, id: string, command: LiveCommand) {
    return this.mutate(
      code,
      async (outer, tx) => {
        const membership = this.member(outer, id);
        if ((outer.experienceVersion ?? 0) >= 3 && !outer.archived && command.matchNumber !== outer.matchNumber)
          throw new AppError(409, 'This match has changed. Refresh the room and try again.');
        const gameplay = !['start', 'ready', 'rematch', 'select-game', 'next-ready'].includes(command.action);
        if (outer.archived) {
          if (command.action === 'rematch') return;
          throw new AppError(409, 'This result is saved. Return to the room to play again.');
        }
        if (outer.mixed && command.action === 'leave' && outer.status === 'running') {
          membership.forfeited = true;
          if (!outer.mixed.stage) return;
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
        if (command.action === 'select-game') {
          if ((state.experienceVersion ?? 0) < 3 || state.status !== 'lobby')
            throw new AppError(409, 'Choose a game in the lobby.');
          if (state.hostId !== id) throw new AppError(403, 'Only the host can choose the game.');
          if (state.format === command.format) return;
          state.format = command.format;
          state.rulesVersion = command.format === 'counting-boxes' ? state.experienceVersion === 5 ? 8 : (state.experienceVersion ?? 0) >= 4 ? 7 : 6 : 1;
          state.roundCount = ['mixed-battle', 'odd-one-out'].includes(command.format) ? 5 : 1;
          delete state.mixed;
          if (command.format === 'mixed-battle') state.mixed = { index: 0, games: [] };
          for (const p of state.players) p.ready = false;
          return;
        }
        if (command.action === 'next-ready') {
          if (state.survival) readyBoxes(state.survival, id, command.level, now);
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
        if (command.action === 'memory-tap' || command.action === 'memory-retry') {
          if (!state.memory) throw new AppError(409, 'Visual Memory has not started.');
          const p = state.memory.players.find((p) => p.playerId === id)!;
          if (state.status !== 'running' || player.forfeited) return;
          if (command.level !== p.level || command.attempt !== p.attempt) return;
          if (p.phase !== 'recall') return;
          if (command.action === 'memory-tap') {
            if (command.tile >= p.gridSize * p.gridSize)
              throw new AppError(400, 'Tile is outside this grid.');
            tapMemory(state.memory, id, command.tile, now);
          } else {
            if (state.memory.refined) throw new AppError(409, 'Retry is no longer available. Tap the remembered tiles.');
            retryMemory(state.memory, id, now);
          }
          return;
        }
        if (command.action === 'rematch') {
          if ((state.experienceVersion ?? 0) >= 3 && state.mode !== 'solo') {
            // Concurrent retries observe the fresh lobby and cannot reset it twice.
            if (state.status === 'lobby') return;
            if (state.status !== 'completed') throw new AppError(409, 'Finish this match first.');
            if (state.hostId !== id) throw new AppError(403, 'The host opens the next match.');
            const archive = await this.insertRoom(tx, player, state.roundCount ?? 1,
              state.mode ?? 'party', state.capacity ?? 8, state.rulesVersion, state.format);
            const saved: State = { ...state, id: archive.id, code: archive.code,
              archived: true, rematchCode: state.code };
            await tx.update(liveRooms).set({ state: saved }).where(eq(liveRooms.id, archive.id));
            const fresh = this.newRoom(player, state.roundCount ?? 1, 'party', 8,
              state.rulesVersion, state.format);
            const retained = { id: state.id, code: state.code, revision: state.revision,
              experienceVersion: state.experienceVersion, matchNumber: (state.matchNumber ?? 1) + 1,
              players: state.players.filter(p => !p.forfeited && !p.matchAlias).map(p => ({ ...p, ready: false })) };
            // Transfer the host if the previous host explicitly left.
            fresh.hostId = retained.players.some(p => p.id === state.hostId)
              ? state.hostId : retained.players[0]?.id ?? id;
            for (const key of Object.keys(state)) Reflect.deleteProperty(state, key);
            Object.assign(state, fresh, retained);
            return;
          }
          if (state.status !== 'completed')
            throw new AppError(409, 'Finish this match before a rematch.');
          if (!state.rematchCode) {
            const next = await this.insertRoom(
              tx,
              player,
              state.roundCount ?? 1,
              state.mode ?? 'duel',
              state.capacity ?? 2,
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
            );
            next.experienceVersion = state.experienceVersion;
            await tx.update(liveRooms).set({ state: next }).where(eq(liveRooms.id, next.id));
            state.rematchCode = next.code;
            if (state.mode === 'solo') {
              if (next.format === 'counting-boxes' && next.experienceVersion)
                next.survival = startBoxes([id], now, true, next.rulesVersion);
              else if (next.format === 'odd-one-out') next.odd = startOdd([id], now, true, (next.experienceVersion ?? 0) >= 4);
              else if (next.format === 'reaction-time')
                next.reaction = startReaction([id], now, true);
              else if (next.format === 'number-memory')
                next.numberMemory = startNumberMemory([id], now, true);
              else next.memory = startMemory([id], now, true, false, (next.experienceVersion ?? 0) >= 4, next.experienceVersion === 5);
              next.status = 'running';
              await tx.update(liveRooms).set({ state: next }).where(eq(liveRooms.id, next.id));
            }
          }
          return;
        }
        if (command.action === 'leave') {
          if (state.status === 'lobby') {
            state.players = state.players.filter((p) => p.id !== id);
            if (!state.players.length) state.status = 'closed';
            else if (state.hostId === id) state.hostId = state.players[0].id;
          } else if (state.status === 'running') {
            this.forfeit(state, player, now);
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
        if (state.mixed) state.mixed.prepareUntil = now + ((state.experienceVersion ?? 0) >= 4 ? 5000 : 2500);
        else if (state.format === 'counting-boxes' && state.experienceVersion)
          state.survival = startBoxes(
            state.players.map((p) => p.id),
            now,
            false,
            state.rulesVersion,
          );
        else if (state.format === 'odd-one-out')
          state.odd = startOdd(
            state.players.map((p) => p.id),
            now,
            false,
            (state.experienceVersion ?? 0) >= 4,
          );
        else if (state.format === 'reaction-time')
          state.reaction = startReaction(
            state.players.map((p) => p.id),
            now,
            false,
            !!state.experienceVersion,
            (state.experienceVersion ?? 0) >= 4,
          );
        else if (state.format === 'number-memory')
          state.numberMemory = startNumberMemory(
            state.players.map((p) => p.id),
            now,
            false,
            !!state.experienceVersion,
            (state.experienceVersion ?? 0) >= 4,
          );
        else if (state.format === 'visual-memory')
          state.memory = startMemory(
            state.players.map((p) => p.id),
            now,
            false,
            (state.experienceVersion ?? 0) >= 3,
            (state.experienceVersion ?? 0) >= 4,
            state.experienceVersion === 5,
          );
        else this.startRound(state, 1);
        state.status = 'running';
      },
      false,
      id,
    );
  }
  async watch(code: string, playerId: string, socketId: string) {
    await this.view(code, playerId);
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
    sockets.add(socketId);
    let subscription = this.subscriptions.get(socketId);
    if (!subscription) {
      subscription = new Map();
      this.subscriptions.set(socketId, subscription);
    }
    subscription.set(code, playerId);
    this.offlineSince.delete(`${code}:${playerId}`);
    try {
      return await this.view(code, playerId);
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
    for (const [code] of changed) await this.mutate(code, () => {});
  }
  async tickRoom(code: string) {
    await this.mutate(code, () => {}, true);
  }
  private async closeAbandonedRooms(now: number) {
    const status = sql`${liveRooms.state}->>'status'`;
    const eligible = sql`(${status} = 'lobby' AND (${liveRooms.state}->>'expiresAt')::bigint <= ${now}) OR (
      ${status} = 'running' AND ${waitingForUntimedAnswer} AND ${liveRooms.updatedAt} <= ${now - abandonedRoomMs}
    )`;
    const excludesWatching = () => this.presence.size ? notInArray(liveRooms.code, [...this.presence.keys()]) : undefined;
    const candidates = await this.db.select({ id: liveRooms.id }).from(liveRooms)
      .where(and(sql`${status} IN ('lobby', 'running')`, eligible, excludesWatching()))
      .orderBy(asc(liveRooms.updatedAt), asc(liveRooms.id))
      .limit(50);
    if (!candidates.length) return;
    // Recheck eligibility after selecting the batch. Preserve the row, scores and membership.
    await this.db.transaction(async (tx) => {
      await lockGuestData(tx);
      await tx.update(liveRooms).set({
        state: sql`${liveRooms.state} || jsonb_build_object('status', 'closed'::text,
          'revision', (${liveRooms.state}->>'revision')::bigint + 1)`,
        updatedAt: now,
      }).where(and(inArray(liveRooms.id, candidates.map(({ id }) => id)), eligible, excludesWatching()));
    });
  }
  async tick() {
    const now = this.now();
    const runHousekeeping = now >= this.nextPresenceCleanup;
    if (runHousekeeping) {
      this.nextPresenceCleanup = now + 60_000;
      for (const [key, since] of this.offlineSince)
        if (now - since > 3 * 60 * 60 * 1000) this.offlineSince.delete(key);
    }
    const watchedCodes = [...this.presence.keys()];
    const watched = watchedCodes.length ? inArray(liveRooms.code, watchedCodes) : sql`false`;
    const rows = await this.db
      .select({ code: liveRooms.code })
      .from(liveRooms)
      .where(sql`(${liveRooms.state}->>'status' = 'running' AND (${watched} OR NOT (${waitingForUntimedAnswer}))) OR (${watched} AND (
        ${liveRooms.state}->>'status' = 'lobby' OR (
          ${liveRooms.state}->>'status' = 'completed' AND
          ${liveRooms.state}->>'experienceVersion' IN ('3', '4', '5') AND
          COALESCE(${liveRooms.state}->>'archived', 'false') <> 'true' AND
          (${liveRooms.state}->>'expiresAt')::bigint > ${now}
        )
      ))`);
    for (const row of rows) await this.mutate(row.code, () => {}, true);
    if (runHousekeeping) await this.closeAbandonedRooms(now);
  }
  private publicState(state: State): LiveSnapshot {
    const now = this.now();
    if (state.mixed) return this.mixedSnapshot(state);
    const snapshot: LiveSnapshot = {
      id: state.id,
      experienceVersion: state.experienceVersion,
      archived: state.archived,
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
            state.format === 'odd-one-out'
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
      players: state.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId ?? 'fox',
        ready: p.ready,
        forfeited: p.forfeited,
        connected: this.connected(state.code, p.id),
      })),
    };
    if (state.survival) {
      const s = state.survival;
      snapshot.survival = { level: s.level, endsAt: s.endsAt, players: s.players, reviewUntil: s.reviewUntil, revealDurationMs: s.revealDurationMs, ready: s.ready, manualProgression: s.rulesVersion === 8, readyDeadline: s.readyDeadline, inactive: s.inactive };
      snapshot.round = boxesRound(s, now);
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
      snapshot.reaction = reactionView(state.reaction);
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
      if (state.status === 'running' && now < round.displayUntil)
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

  async boxesHistory(playerId: string) {
    const rows = await this.db
      .select()
      .from(liveRooms)
      .where(sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`)
      .orderBy(desc(liveRooms.updatedAt));
    let bestLevel = 0;
    const games: {
      code: string;
      level: number;
      completed: boolean;
      updatedAt: number;
      mode: string;
    }[] = [];
    for (const row of rows) {
      const s = row.state as State;
      if (!s.survival) continue;
      const p = s.survival.players.find((p) => p.playerId === playerId);
      if (!p) continue;
      if (!p.left) bestLevel = Math.max(bestLevel, p.completedLevel);
      if (games.length < 20)
        games.push({
          code: s.code,
          level: p.completedLevel,
          completed: s.status === 'completed',
          updatedAt: row.updatedAt,
          mode: s.mode ?? 'duel',
        });
    }
    return { bestLevel, games };
  }
  async oddHistory(playerId: string): Promise<OddHistory> {
    const rows = await this.db
      .select()
      .from(liveRooms)
      .where(
        and(
          sql`${liveRooms.state}->>'format' = 'odd-one-out'`,
          sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`,
        ),
      )
      .orderBy(desc(liveRooms.updatedAt));
    const history: OddHistory = { bestScore: 0, bestLevel: 0, games: [] };
    for (const row of rows) {
      const s = await this.view(row.code, playerId);
      const p = s.odd?.players.find((p) => p.playerId === playerId);
      if (!p) continue;
      if (s.mode === 'solo' && s.status === 'completed' && !p.left) {
        history.bestScore = Math.max(history.bestScore, p.score);
        history.bestLevel = Math.max(history.bestLevel, p.level);
      }
      if (history.games.length < 20)
        history.games.push({
          code: s.code,
          mode: s.mode,
          updatedAt: row.updatedAt,
          completed: s.status === 'completed',
          score: p.score,
          level: p.level,
          correct: p.correct,
          rank: s.standings.find((s) => s.playerId === playerId)!.rank,
        });
    }
    return history;
  }

  async reactionHistory(playerId: string): Promise<ReactionHistory> {
    const rows = await this.db
      .select()
      .from(liveRooms)
      .where(
        and(
          sql`${liveRooms.state}->>'format' = 'reaction-time'`,
          sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`,
        ),
      )
      .orderBy(desc(liveRooms.updatedAt));
    const games: ReactionHistory['games'] = [];
    let bestAverageMs: number | null = null;
    for (const row of rows) {
      const s = await this.view(row.code, playerId);
      const p = s.reaction?.players.find((p) => p.playerId === playerId);
      if (!p) continue;
      const complete = p.phase === 'finished';
      if (p.finishReason === 'complete' && p.averageMs !== undefined)
        bestAverageMs = Math.min(bestAverageMs ?? Infinity, p.averageMs);
      if (games.length < 20)
        games.push({
          code: s.code,
          mode: s.mode,
          updatedAt: row.updatedAt,
          completed: complete,
          averageMs: complete ? p.averageMs! : null,
          fastestMs: p.fastestMs ?? null,
          rank: s.standings.find((s) => s.playerId === playerId)!.rank,
          attempts: p.completedAttempts,
        });
    }
    return { bestAverageMs, games };
  }

  async numberHistory(playerId: string): Promise<NumberMemoryHistory> {
    const rows = await this.db
      .select()
      .from(liveRooms)
      .where(
        and(
          sql`${liveRooms.state}->>'format' = 'number-memory'`,
          sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`,
        ),
      )
      .orderBy(desc(liveRooms.updatedAt));
    const games: NumberMemoryHistory['games'] = [];
    let bestLevel = 0;
    for (const row of rows) {
      // Lazily finalize original clocks, including rooms recovered after a server restart.
      const snapshot = await this.view(row.code, playerId);
      const p = snapshot.numberMemory?.players.find((p) => p.playerId === playerId);
      if (!p) continue;
      bestLevel = Math.max(bestLevel, p.completedLevel);
      if (games.length < 20)
        games.push({
          code: snapshot.code,
          mode: snapshot.mode,
          updatedAt: row.updatedAt,
          completed: snapshot.status === 'completed',
          level: p.completedLevel,
          score: p.score,
          rank: snapshot.standings.find((s) => s.playerId === playerId)!.rank,
        });
    }
    return { bestLevel, games };
  }

  async memoryHistory(playerId: string): Promise<MemoryHistory> {
    const rows = await this.db
      .select()
      .from(liveRooms)
      .where(
        and(
          sql`${liveRooms.state}->>'format' = 'visual-memory'`,
          sql`${liveRooms.state}->'players' @> ${JSON.stringify([{ id: playerId }])}::jsonb`,
        ),
      )
      .orderBy(desc(liveRooms.updatedAt));
    const games: MemoryHistory['games'] = [];
    let bestLevel = 0;
    for (const row of rows) {
      const state = row.state as State;
      const p = state.memory?.players.find((p) => p.playerId === playerId);
      if (!p) continue;
      bestLevel = Math.max(bestLevel, p.level);
      if (games.length < 20)
        games.push({
          code: state.code,
          mode: state.mode ?? 'duel',
          updatedAt: row.updatedAt,
          completed: state.status === 'completed',
          level: p.level,
          score: p.score,
          lives: p.lives,
          rank: this.publicState(state).standings.find((s) => s.playerId === playerId)!.rank,
        });
    }
    return { bestLevel, games };
  }
}
