import { randomBytes } from 'node:crypto';
import {
  NUMBER_MATCH_MS,
  NUMBER_ANSWER_MS,
  type NumberPlayerView,
  type NumberMemoryView,
} from '@brain/shared';
import { numberMemoryNumber, numberMemoryRules } from '@brain/games';
import { becomeGhost, recordGhostRound, type GhostRunner } from './ghost-mode.js';

type NumberPlayer = Omit<NumberPlayerView, 'number' | 'correctNumber'> & GhostRunner & { submissionId?: string };
const deliveryAllowanceMs = 1250;
export type NumberState = {
  refined?: boolean;
  ghostMode?: true;
  elimination?: boolean;
  reveal?: NumberMemoryView['reveal'];
  finished?: boolean;
  seed: string;
  startsAt: number;
  endsAt: number | null;
  players: NumberPlayer[];
};
function setDisplayClock(p: NumberPlayer, startsAt: number, solo: boolean) {
  p.startsAt = startsAt;
  p.displayUntil = startsAt + numberMemoryRules(p.level).displayMs + (p.deliveryAllowanceMs ?? 0);
  p.answerDeadline = solo ? null : p.displayUntil + NUMBER_ANSWER_MS;
}
function newTurn(p: NumberPlayer, startsAt: number, solo: boolean) {
  p.phase = 'prepare';
  setDisplayClock(p, startsAt, solo);
  delete p.nextAt;
  delete p.submittedAnswer;
  delete p.submissionId;
  delete p.finishReason;
}
export function startNumberMemory(
  ids: string[],
  now: number,
  solo: boolean,
  elimination = false,
  refined = false,
  allowDeliveryTime = false,
  ghosts = false,
): NumberState {
  const startsAt = now + (solo || refined ? 1000 : 4000);
  return {
    elimination,
    refined,
    ...(ghosts && elimination && !solo ? { ghostMode: true } : {}),
    seed: randomBytes(32).toString('hex'),
    startsAt,
    endsAt: solo ? null : startsAt + NUMBER_MATCH_MS,
    players: ids.map((playerId) => {
      const p: NumberPlayer = {
        playerId,
        level: 1,
        completedLevel: 0,
        score: 0,
        phase: 'prepare',
        startsAt,
        displayUntil: 0,
        answerDeadline: null,
        ...(allowDeliveryTime ? { deliveryAllowanceMs } : {}),
      };
      newTurn(p, startsAt, solo);
      return p;
    }),
  };
}
export function advanceNumberMemory(state: NumberState, now: number, prepared = false) {
  if (state.elimination && state.finished) return true;
  if (state.elimination && state.reveal) {
    if (now < state.reveal.nextAt) return false;
    const remaining = state.players.filter((p) => !p.ghost && p.phase !== 'finished');
    if (remaining.length <= 1 || remaining[0].level >= 30 || now >= state.endsAt!) {
      state.finished = true;
      for (const p of state.players.filter(p => p.phase !== 'finished')) {
        p.phase = 'finished';
        p.finishReason = 'time';
      }
      return true;
    }
    for (const p of state.players) {
      if (p.finishReason === 'left' || (!p.ghost && p.phase === 'finished')) continue;
      p.level = state.reveal.level + 1;
      newTurn(p, now + (prepared ? 0 : 1000), false);
    }
    delete state.reveal;
  }
  for (const p of state.players) {
    if (p.phase === 'finished') continue;
    if (state.endsAt !== null && now >= state.endsAt) {
      p.phase = 'finished';
      p.finishReason = 'time';
      delete p.nextAt;
      continue;
    }
    if (state.endsAt === null && p.phase === 'cleared' && now >= p.nextAt!) {
      p.level++;
      // Delayed delivery never consumes a newly scheduled memorization window.
      newTurn(p, now + 350, state.endsAt === null);
    }
    if (p.phase === 'prepare' && now >= p.startsAt) {
      // Start the immutable release window when the server can actually publish.
      if (p.deliveryAllowanceMs) setDisplayClock(p, now, state.endsAt === null);
      p.phase = 'display';
    }
    if (p.phase === 'display' && now >= p.displayUntil) p.phase = 'recall';
    if (p.phase === 'recall' && p.answerDeadline !== null && now >= p.answerDeadline) {
      p.phase = 'finished';
      p.finishReason = 'inactive';
      if (state.ghostMode && !p.ghost) p.ghost = becomeGhost(p.level);
    }
  }
  if (state.elimination) {
    const level = Math.max(...state.players.map((p) => p.level));
    const current = state.players.filter(
      (p) =>
        p.level === level && (!p.ghost || p.ghost.eliminatedTurn === level) &&
        (p.phase !== 'finished' ||
          p.submittedAnswer !== undefined ||
          p.finishReason === 'inactive' ||
          p.finishReason === 'left' || (state.refined && p.finishReason === 'time')),
    );
    if (current.every((p) => p.phase === 'cleared' || p.phase === 'finished')) {
      const ghosts = state.players.filter(p => p.ghost && p.ghost.eliminatedTurn < level && p.finishReason !== 'left');
      state.reveal = {
        level,
        number: numberMemoryNumber(state.seed, level),
        nextAt: now + (state.refined ? current.every(p=>p.phase==='cleared') ? 2000 : 6000 : 4000),
        players: [...current, ...ghosts].map((p) => ({
          playerId: p.playerId,
          answer: p.submittedAnswer ?? null,
          correct: p.phase === 'cleared',
          advances: !p.ghost && p.phase === 'cleared',
        })),
      };
      for (const p of ghosts) {
        recordGhostRound(p.ghost!, level, Number(p.phase === 'cleared'));
        if (p.phase !== 'cleared') p.phase = 'finished';
      }
    }
    return false;
  }
  // Live levels are a barrier: cleared players wait for every remaining answer.
  // Finished (incorrect, inactive or departed) players do not hold up survivors.
  const remaining = state.players.filter((p) => p.phase !== 'finished');
  if (state.endsAt !== null && remaining.length && remaining.every((p) => p.phase === 'cleared')) {
    if (remaining.some((p) => p.nextAt === undefined)) {
      const nextAt = now + 1000;
      for (const p of remaining) p.nextAt = nextAt;
    } else if (now >= Math.max(...remaining.map((p) => p.nextAt!))) {
      const startsAt = now + 350;
      for (const p of remaining) {
        p.level++;
        newTurn(p, startsAt, false);
      }
    }
  }
  return state.players.every((p) => p.phase === 'finished');
}
export function submitNumberMemory(
  state: NumberState,
  id: string,
  level: number,
  answer: string,
  submissionId: string,
  now: number,
) {
  const p = state.players.find((p) => p.playerId === id)!;
  // Turn and phase guards make all retransmissions immutable, even with another UUID/body.
  const nominalEnd = p.displayUntil - (p.deliveryAllowanceMs ?? 0);
  const canAnswer = p.phase === 'recall' ||
    (p.phase === 'display' && p.deliveryAllowanceMs !== undefined && now >= nominalEnd);
  if (p.level !== level || !canAnswer) return;
  if (p.ghost && (state.reveal || now >= p.answerDeadline! || now >= state.endsAt!)) return;
  // Bound what is persisted and revealed to every player; a correct answer never exceeds the level.
  p.submittedAnswer = answer.length > p.level + 1 ? answer.slice(0, p.level + 1) : answer;
  p.submissionId = submissionId;
  if (answer === numberMemoryNumber(state.seed, p.level)) {
    if (!p.ghost) {
      p.completedLevel = p.level;
      p.score = p.completedLevel * 1000;
    }
    p.phase = 'cleared';
    if (state.endsAt === null) p.nextAt = now + 1000;
    else delete p.nextAt;
  } else {
    p.phase = 'finished';
    p.finishReason = 'incorrect';
    if (state.ghostMode && !p.ghost) p.ghost = becomeGhost(p.level);
  }
}
export function numberMemoryView(state: NumberState): NumberMemoryView {
  return {
    elimination: state.elimination,
    reveal: state.reveal,
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    players: state.players.map(({ submissionId: _, ghost: _ghost, ...p }) => ({
      ...p,
      number: p.phase === 'display' ? numberMemoryNumber(state.seed, p.level) : undefined,
      correctNumber:
        p.finishReason === 'incorrect' &&
        (state.elimination
          ? state.reveal !== undefined
          : state.players.every(
              (other) =>
                other.level !== p.level || other.phase === 'finished' || other.phase === 'cleared',
            ))
          ? numberMemoryNumber(state.seed, p.level)
          : undefined,
    })),
  };
}
