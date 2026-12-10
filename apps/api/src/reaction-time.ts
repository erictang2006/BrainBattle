import { randomInt, randomUUID } from 'node:crypto';
import {
  REACTION_ATTEMPTS,
  REACTION_MATCH_MS,
  REACTION_PENALTY_MS,
  type ReactionAttempt,
  type ReactionView,
  type ReactionSubmit,
} from '@brain/shared';
import { reactionStats } from '@brain/games';

/**
 * Reaction rules v2 adds the shared-mode latency bound below. Absent/1 keeps the original
 * validation, so states and rooms persisted before v2 retain their exact rules.
 */
export const REACTION_RULES_VERSION = 2;
/**
 * Shared (server-timed green) attempts only: the most server receipt time may trail
 * `greenAt + reactionMs`. That gap is cue delivery plus result upload, never reaction time.
 * Honest worst case, from the repo's own timing budgets:
 * - remote-cue release: scheduler lag up to 250 ms (PERFORMANCE_VERIFICATION investigation
 *   threshold) plus one downlink leg (110 ms at the 220 ms RTT worst case modeled by
 *   scripts/multiplayer-timing.ts); the scheduled-cue path instead tolerates up to 100 ms clock
 *   uncertainty plus 150 ms late green presentation before the client reports an interruption;
 * - client draw before measurement starts: up to 150 ms (the same late-presentation cutoff);
 * - result upload over HTTP: one uplink leg plus a possible fresh TCP/TLS setup, about 1.5 RTT
 *   (330 ms) at 220 ms RTT;
 * - room-lock queueing behind up to eight players' submissions on hosted PostgreSQL (unmeasured;
 *   budgeted at ~150 ms).
 * That sums to ~990 ms, so allow 1,000 ms. It also equals the reaction penalty and keeps
 * max reaction (999 ms) + allowance inside the 2,000 ms shared attempt expiry. A forged claim now
 * has to arrive within reactionMs + 1,000 ms of green instead of any time before expiry.
 */
export const REACTION_LATENCY_ALLOWANCE_MS = 1000;

type ReactionPlayer = {
  playerId: string;
  attempts: ReactionAttempt[];
  active?: {
    attempt: number;
    token: string;
    waitMs: number;
    startedAt: number;
    expiresAt: number;
    greenAt?: number;
  };
  nextAt: number;
  finishReason?: 'complete' | 'deadline' | 'left';
  anonymousStats?: ReturnType<typeof reactionStats>;
};
export type ReactionState = {
  /** Reaction rules version; absent means v1. Never projected to clients. */
  rulesVersion?: number;
  refined?: boolean;
  shared?: boolean;
  sharedNextAt?: number;
  endsAt: number;
  players: ReactionPlayer[];
};
export function startReaction(
  ids: string[],
  now: number,
  solo: boolean,
  shared = false,
  refined = false,
  rulesVersion?: number,
): ReactionState {
  const state: ReactionState = {
    ...(rulesVersion !== undefined && rulesVersion >= 2 ? { rulesVersion } : {}),
    shared,
    refined,
    endsAt: now + (solo ? 300_000 : REACTION_MATCH_MS),
    players: ids.map((playerId) => ({ playerId, attempts: [], nextAt: now })),
  };
  if (shared) scheduleShared(state, now);
  return state;
}
function scheduleShared(state: ReactionState, now: number) {
  const waitMs = randomInt(2000, 6001),
    startedAt = now + 2500,
    greenAt = startedAt + waitMs;
  for (const p of state.players)
    if (!p.finishReason)
      p.active = {
        attempt: p.attempts.length + 1,
        token: randomUUID(),
        waitMs,
        startedAt,
        greenAt,
        expiresAt: greenAt + 2000,
      };
  delete state.sharedNextAt;
}
function record(
  p: ReactionPlayer,
  outcome: ReactionAttempt['outcome'],
  now: number,
  ms = REACTION_PENALTY_MS,
) {
  if (p.attempts.length >= REACTION_ATTEMPTS) return;
  p.attempts.push({ attempt: p.attempts.length + 1, milliseconds: ms, outcome });
  delete p.active;
  p.nextAt = now + 600;
  if (p.attempts.length === REACTION_ATTEMPTS) p.finishReason = 'complete';
}
export function finishReaction(p: ReactionPlayer, reason: 'deadline' | 'left', now: number) {
  while (p.attempts.length < REACTION_ATTEMPTS) record(p, reason, now);
  p.finishReason = reason;
}
export function anonymizeReaction(p: ReactionPlayer) {
  const finishedStats = p.finishReason === 'left' ? undefined : reactionStats(p.attempts);
  p.attempts = p.attempts.map(({ attempt }) => ({
    attempt, milliseconds: REACTION_PENALTY_MS, outcome: 'left',
  }));
  p.anonymousStats = finishedStats ?? reactionStats(p.attempts);
  p.nextAt = 0;
  delete p.active;
}

function statsFor(p: ReactionPlayer) {
  return p.anonymousStats ?? reactionStats(p.attempts);
}
export function advanceReaction(state: ReactionState, now: number) {
  for (const p of state.players) {
    if (p.finishReason) continue;
    if (now >= state.endsAt) finishReaction(p, 'deadline', now);
    else if (p.active && now >= p.active.expiresAt) record(p, 'timeout', now);
  }
  if (state.shared && !state.players.every((p) => !!p.finishReason)) {
    const active = state.players.filter((p) => !p.finishReason);
    if (active.every((p) => !p.active)) {
      state.sharedNextAt ??= now + (state.refined && !active.every(p=>p.attempts.at(-1)?.outcome==='reaction') ? 4000 : 2000);
      if (now >= state.sharedNextAt) scheduleShared(state, now);
    }
  }
  return state.players.every((p) => !!p.finishReason);
}
export function beginReaction(state: ReactionState, id: string, attempt: number, now: number) {
  if (state.shared) return;
  const p = state.players.find((p) => p.playerId === id)!;
  if (p.finishReason || p.active || attempt !== p.attempts.length + 1 || now < p.nextAt) return;
  p.active = {
    attempt,
    token: randomUUID(),
    waitMs: randomInt(2000, 6001),
    startedAt: now,
    expiresAt: Math.min(state.endsAt, now + 20_000),
  };
}
export function submitReaction(
  state: ReactionState,
  id: string,
  input: ReactionSubmit,
  now: number,
) {
  const p = state.players.find((p) => p.playerId === id)!;
  const active = p.active;
  if (!active || p.finishReason || active.attempt !== input.attempt || active.token !== input.token)
    return;
  if (input.outcome !== 'reaction') {
    record(p, input.outcome, now);
    return;
  }
  const ms = input.reactionMs!;
  // Local display-to-touch duration excludes transport. Reject impossible reflexes and
  // submissions faster than the authorized wait + reaction (100ms scheduling tolerance).
  if (
    !Number.isInteger(ms) ||
    ms < 80 ||
    ms >= REACTION_PENALTY_MS ||
    (active.greenAt !== undefined && now < active.greenAt) ||
    now - active.startedAt + 100 < active.waitMs + ms ||
    // v2 shared rooms: bound transport time after the server's green (see allowance above).
    (state.shared &&
      (state.rulesVersion ?? 1) >= 2 &&
      active.greenAt !== undefined &&
      now - active.greenAt - ms > REACTION_LATENCY_ALLOWANCE_MS)
  )
    record(p, 'invalid', now);
  else record(p, 'reaction', now, ms);
}
export function reactionRank(state: ReactionState, id: string) {
  const p = state.players.find((p) => p.playerId === id)!;
  if (p.finishReason === 'left') return state.players.length;
  const mine = statsFor(p);
  return (
    1 +
    state.players.filter(
      (other) => {
        if (other.finishReason === 'left') return false;
        const theirs = statsFor(other);
        return (theirs.totalMs - mine.totalMs ||
          (theirs.fastestMs ?? REACTION_PENALTY_MS + 1) - (mine.fastestMs ?? REACTION_PENALTY_MS + 1)) < 0;
      },
    ).length
  );
}
export function reactionView(state: ReactionState, now = 0, remoteCue = false): ReactionView {
  const settled = state.shared && state.players.every(p => !p.active);
  const attempt = Math.min(...state.players.map(p => p.attempts.length));
  return {
    reveal: settled && attempt > 0 ? { attempt, players: state.players.filter(p => !p.anonymousStats).map(p => {
      const result = p.attempts[attempt - 1];
      return { playerId: p.playerId, milliseconds: result.milliseconds, outcome: result.outcome };
    }) } : undefined,
    shared: state.shared,
    nextAt: state.sharedNextAt,
    endsAt: state.endsAt,
    players: state.players.map((p) => ({
      playerId: p.playerId,
      completedAttempts: p.attempts.length,
      phase: p.finishReason
        ? 'finished'
        : p.active
          ? 'active'
          : p.attempts.length
            ? 'result'
            : 'ready',
      attempts: p.anonymousStats ? undefined : p.attempts,
      averageMs: statsFor(p).averageMs,
      fastestMs: statsFor(p).fastestMs,
      active: p.active
        ? {
            attempt: p.active.attempt,
            token: p.active.token,
            ...(remoteCue && now < p.active.greenAt!
              ? { remoteCue: true as const, waitMs: 0 }
              : { waitMs: remoteCue ? 0 : p.active.waitMs, greenAt: p.active.greenAt,
                  expiresAt: p.active.expiresAt, ...(remoteCue ? { remoteCue: true as const } : {}) }),
          }
        : undefined,
      nextAt: p.nextAt,
      finishReason: p.finishReason,
    })),
  };
}
