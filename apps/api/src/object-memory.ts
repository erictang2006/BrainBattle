import { randomBytes } from 'node:crypto';
import { objectMemoryLevel, objectMemoryRules, objectMemoryTimings as timing } from '@brain/games';
import type { ObjectMemoryFeedback, ObjectMemoryView } from '@brain/shared';
import { AppError } from './errors.js';
import { becomeGhost, recordGhostRound, type GhostRunner } from './ghost-mode.js';

type Runner = GhostRunner & {
  lives: number;
  correct: number;
  incorrect: number;
  levelReached: number;
  levelCorrect: number;
  ghostCorrect?: number;
  index: number;
  opensAt: number;
  left?: true;
  feedback?: ObjectMemoryFeedback;
};

export type ObjectMemoryState = {
  seed: string;
  rulesVersion: number;
  mode: 'solo' | 'friends' | 'mixed';
  ghostMode?: true;
  level: number;
  stageStartedAt: number;
  memorizeAt: number;
  recognizeAt: number;
  endsAt?: number;
  phase: ObjectMemoryView['phase'];
  reviewUntil?: number;
  winner?: string;
  players: Runner[];
};

const levels = new WeakMap<ObjectMemoryState, { level: number; puzzle: ReturnType<typeof objectMemoryLevel> }>();
function currentPuzzle(game: ObjectMemoryState) {
  const cached = levels.get(game);
  if (cached?.level === game.level) return cached.puzzle;
  const puzzle = objectMemoryLevel(game.seed, game.level, game.mode === 'mixed', game.rulesVersion);
  levels.set(game, { level: game.level, puzzle });
  return puzzle;
}

const rules = (state: ObjectMemoryState) => objectMemoryRules(state.level, state.mode === 'mixed', state.rulesVersion);
const active = (p: Runner) => p.lives > 0 && !p.left;
const playing = (p: Runner) => !p.left && (p.lives > 0 || p.ghost !== undefined);
const needsAnswer = (p: Runner, questionCount: number) => playing(p) && p.index <= questionCount;
const deadline = (state: ObjectMemoryState, p: Runner) =>
  Math.min(p.opensAt + timing.answerMs, state.endsAt ?? Infinity);

export function startObjectMemory(ids: string[], now: number, mode: ObjectMemoryState['mode'], rulesVersion = 1, ghosts = false): ObjectMemoryState {
  const memorizeAt = now + timing.countdownMs;
  const recognizeAt = memorizeAt + objectMemoryRules(1, mode === 'mixed', rulesVersion).memorizeMs;
  return {
    seed: randomBytes(32).toString('hex'), rulesVersion, mode, level: 1, phase: 'study',
    ...(ghosts && mode === 'friends' ? { ghostMode: true } : {}),
    stageStartedAt: now, memorizeAt, recognizeAt,
    endsAt: mode === 'mixed' ? now + timing.mixedLimitMs : undefined,
    players: ids.map(playerId => ({
      playerId, lives: timing.lives, correct: 0, incorrect: 0, levelReached: 0, levelCorrect: 0,
      index: 1, opensAt: recognizeAt,
    })),
  };
}

function applyAnswer(game: ObjectMemoryState, p: Runner, correct: boolean, now: number, selected?: boolean) {
  const until = now + (correct ? timing.correctMs : timing.wrongMs);
  p.feedback = { index: p.index++, correct, selected, until, ...(p.ghost ? { ghostAnswer: true } : {}) };
  p.opensAt = until;
  if (p.ghost) {
    if (correct) p.ghostCorrect = (p.ghostCorrect ?? 0) + 1;
    return;
  }
  if (correct) {
    p.correct++;
    p.levelCorrect++;
  } else {
    p.incorrect++;
    p.lives--;
    if (game.ghostMode && p.lives === 0) p.ghost = becomeGhost(game.level);
  }
}

function finish(game: ObjectMemoryState, soleSurvivor?: Runner) {
  game.phase = 'finished';
  game.winner = soleSurvivor?.playerId;
  delete game.reviewUntil;
  for (const p of game.players) delete p.feedback;
}

export function advanceObjectMemory(game: ObjectMemoryState, now: number) {
  if (game.phase === 'finished') return true;
  const hardStop = game.endsAt !== undefined && now >= game.endsAt;
  const survivors = () => game.players.filter(active);
  if (game.phase === 'review' && game.mode === 'friends' && survivors().length <= 1) {
    finish(game, survivors()[0]);
    return true;
  }
  if (game.phase === 'review' && now >= (game.reviewUntil ?? Infinity) && !hardStop) {
    game.level++;
    game.memorizeAt = game.reviewUntil!;
    game.recognizeAt = game.memorizeAt + rules(game).memorizeMs;
    game.phase = 'study';
    delete game.reviewUntil;
    for (const p of game.players.filter(playing)) {
      if (!p.ghost) p.levelCorrect = 0;
      delete p.ghostCorrect;
      p.index = 1;
      p.opensAt = game.recognizeAt;
      delete p.feedback;
    }
  }
  if (game.phase === 'study' && now >= game.memorizeAt && survivors().length) {
    for (const p of survivors()) p.levelReached = game.level;
    if (now >= game.recognizeAt) game.phase = 'recognition';
  }
  const count = rules(game).questions;
  if (game.phase === 'recognition') {
    const through = Math.min(now, game.endsAt ?? Infinity);
    for (const p of game.players) {
      // Settle an offline player's missed windows on their original deadlines.
      while (needsAnswer(p, count) && p.opensAt < (game.endsAt ?? Infinity) && deadline(game, p) <= through)
        applyAnswer(game, p, false, deadline(game, p));
    }
  }
  if (hardStop) {
    finish(game);
    return true;
  }

  const remaining = survivors();
  const pending = remaining.some(p => needsAnswer(p, count));
  const showingFeedback = game.players.some(p => !p.feedback?.ghostAnswer && (p.feedback?.until ?? 0) > now);
  if (showingFeedback || (remaining.length && (game.phase !== 'recognition' || pending))) return false;
  if (game.phase === 'recognition')
    for (const p of game.players) {
      if (p.ghost && !p.left) recordGhostRound(p.ghost, game.level, p.ghostCorrect ?? 0, count);
    }
  if (remaining.length === 0 || (game.mode === 'friends' && remaining.length === 1) ||
      (game.mode === 'mixed' && game.level >= timing.mixedLevels)) {
    finish(game, game.mode === 'friends' && remaining.length === 1 ? remaining[0] : undefined);
    return true;
  }
  game.phase = 'review';
  game.reviewUntil = now + timing.countdownMs;
  for (const p of game.players) delete p.feedback;
  return false;
}

export function submitObjectMemory(
  game: ObjectMemoryState, playerId: string, level: number, index: number, seen: boolean, now: number,
) {
  const p = game.players.find(player => player.playerId === playerId);
  if (!p || p.left) throw new AppError(403, 'You cannot answer in this match.');
  if (game.phase !== 'recognition' || game.level !== level || now < game.recognizeAt ||
      now >= (game.endsAt ?? Infinity))
    throw new AppError(409, 'This recognition level has changed.');
  if (p.feedback?.index === index && p.feedback.selected === seen) return;
  if (!needsAnswer(p, rules(game).questions) || index !== p.index || now < p.opensAt || now >= deadline(game, p))
    throw new AppError(409, 'This object is no longer accepting answers.');
  const question = currentPuzzle(game).questions[index - 1];
  applyAnswer(game, p, seen === question.seen, now, seen);
}

export function leaveObjectMemory(game: ObjectMemoryState, id: string) {
  const player = game.players.find(p => p.playerId === id);
  if (player) {
    player.left = true;
    delete player.feedback;
  }
}

export function objectMemoryWakeTimes(game: ObjectMemoryState): number[] {
  const cap = game.endsAt === undefined ? [] : [game.endsAt];
  switch (game.phase) {
    case 'study': return [...cap, game.memorizeAt, game.recognizeAt];
    case 'review': return [...cap, game.reviewUntil!];
    case 'finished': return [];
    case 'recognition': {
      const count = rules(game).questions;
      return [...cap, ...game.players.flatMap(p => needsAnswer(p, count)
        ? [p.opensAt, deadline(game, p)]
        : p.feedback ? [p.feedback.until] : [])];
    }
  }
}

function rank(game: ObjectMemoryState, p: Runner) {
  if (p.left) return game.players.length;
  if (p.playerId === game.winner) return 1;
  return 1 + game.players.filter(other => !other.left && (
    other.playerId === game.winner ||
    (other.levelReached - p.levelReached || other.levelCorrect - p.levelCorrect ||
      other.correct - p.correct || other.lives - p.lives) > 0
  )).length;
}

export function objectMemoryProgress(game: ObjectMemoryState): ObjectMemoryView {
  const questionCount = rules(game).questions;
  return {
    level: game.level, stageStartedAt: game.stageStartedAt, phase: game.phase,
    memorizeAt: game.memorizeAt, recognizeAt: game.recognizeAt, reviewUntil: game.reviewUntil, questionCount,
    players: game.players.map(p => ({
      playerId: p.playerId, lives: p.lives, levelReached: p.levelReached, levelCorrect: p.levelCorrect,
      correct: p.correct, incorrect: p.incorrect, rank: rank(game, p), waiting: p.index > questionCount,
    })),
  };
}

export function objectMemoryPrivate(game: ObjectMemoryState, id: string, now: number): ObjectMemoryView['you'] {
  const p = game.players.find(player => player.playerId === id);
  if (!p || p.left || now >= (game.endsAt ?? Infinity)) return;
  if (game.phase === 'study' && playing(p) && now >= game.memorizeAt && now < game.recognizeAt)
    return { collection: currentPuzzle(game).collection };
  if (game.phase !== 'recognition') return;
  if (p.feedback && now < p.feedback.until)
    return { feedback: { ...p.feedback, object: currentPuzzle(game).questions[p.feedback.index - 1].object } };
  if (!needsAnswer(p, rules(game).questions) || now < p.opensAt || now >= deadline(game, p)) return;
  const { object } = currentPuzzle(game).questions[p.index - 1];
  return { turn: { index: p.index, deadline: deadline(game, p), object } };
}
