import { randomBytes } from 'node:crypto';
import { quickMathQuestion, quickMathRules } from '@brain/games';
import type { QuickMathReceipt, QuickMathView } from '@brain/shared';
import { AppError } from './errors.js';

type Runner = {
  playerId: string;
  correct: number;
  incorrect: number;
  left?: true;
  receipt?: QuickMathReceipt;
};
export type QuickMathState = {
  rulesVersion: number;
  seed: string;
  startsAt: number;
  endsAt: number;
  players: Runner[];
};

export function startQuickMath(ids: string[], now: number): QuickMathState {
  const rulesVersion = 1;
  const rules = quickMathRules(rulesVersion);
  const startsAt = now + rules.countdownMs;
  return {
    rulesVersion,
    seed: randomBytes(32).toString('hex'),
    startsAt,
    endsAt: startsAt + rules.durationMs,
    players: ids.map(playerId => ({ playerId, correct: 0, incorrect: 0 })),
  };
}

export function quickMathRank(players: readonly Runner[], player: Runner) {
  if (player.left) return players.length;
  const total = player.correct + player.incorrect;
  return 1 + players.filter(other => !other.left && (
    other.correct > player.correct ||
    (other.correct === player.correct &&
      other.correct * Math.max(1, total) > player.correct * Math.max(1, other.correct + other.incorrect))
  )).length;
}

export function quickMathProgress(state: QuickMathState): QuickMathView {
  return {
    rulesVersion: state.rulesVersion,
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    players: state.players.map(player => ({
      playerId: player.playerId, correct: player.correct, incorrect: player.incorrect,
      rank: quickMathRank(state.players, player),
    })),
  };
}

/** Per-recipient disclosure. No other runner's receipt or question enters a projection. */
export function quickMathPlayer(state: QuickMathState, id: string, now: number, playing: boolean) {
  const player = state.players.find(p => p.playerId === id);
  if (!player || player.left || !playing || now < state.startsAt || now >= state.endsAt) return;
  const index = player.correct + player.incorrect + 1;
  const receipt = player.receipt;
  return {
    index,
    receipt,
    question: quickMathQuestion(state.seed,
      receipt?.lockedUntil && now < receipt.lockedUntil ? receipt.index : index,
      state.rulesVersion).question,
  };
}

export function submitQuickMath(state: QuickMathState, id: string, index: number, option: number, now: number) {
  const player = state.players.find(p => p.playerId === id);
  if (!player || player.left) throw new AppError(403, 'You cannot answer in this match.');
  if (now < state.startsAt || now >= state.endsAt) throw new AppError(409, 'Quick Math is not accepting answers.');
  if (!Number.isInteger(option) || option < 0 || option > 3)
    throw new AppError(400, 'Choose one of the four answers.');
  // A retry of the last selection returns current state; it can never score twice.
  if (player.receipt?.index === index && player.receipt.selected === option) return;
  if (index !== player.correct + player.incorrect + 1) throw new AppError(409, 'This question has changed.');
  if (now < (player.receipt?.lockedUntil ?? 0)) throw new AppError(409, 'Wait for the next question.');
  const { correctOption } = quickMathQuestion(state.seed, index, state.rulesVersion);
  player.receipt = { index, selected: option, correctOption };
  if (option === correctOption) player.correct++;
  else {
    player.incorrect++;
    player.receipt.lockedUntil = now + quickMathRules(state.rulesVersion).wrongCooldownMs;
  }
}
