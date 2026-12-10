import { createHmac, randomBytes } from 'node:crypto';
import { MEMORY_MATCH_MS, type MemoryPlayerView, type MemoryView } from '@brain/shared';
import { visualMemoryPattern, visualMemoryRules, visualMemoryScore } from '@brain/games';
import { becomeGhost, recordGhostRound, type GhostRunner } from './ghost-mode.js';

type MemoryPlayer = MemoryPlayerView & GhostRunner;

export type MemoryState = {
  patternVersion?: 2;
  polished?: boolean;
  quickTransitions?: boolean;
  transitionMs?: number;
  patternFade?: boolean;
  refined?: boolean;
  shared?: boolean;
  ghostTurn?: number;
  level?: number;
  attempt?: number;
  deadline?: number;
  reveal?: MemoryView['reveal'];
  finished?: boolean;
  baseline?: { playerId: string; mistakes: number; hearts: number; eligible?: boolean }[];
  seed: string;
  startsAt: number;
  endsAt: number | null;
  players: MemoryPlayer[];
};
function patternTiming(startsAt: number, displayMs: number, fade: boolean) {
  if (!fade) return { displayUntil: startsAt + displayMs };
  const fullyVisibleAt = startsAt + 350;
  const fadeOutAt = fullyVisibleAt + displayMs;
  return { fullyVisibleAt, fadeOutAt, displayUntil: fadeOutAt + 250 };
}
function newTurn(player: MemoryPlayer, startsAt: number, fade = false) {
  const rules = visualMemoryRules(player.level);
  Object.assign(player, rules, {
    phase: 'prepare',
    startsAt,
    ...patternTiming(startsAt, rules.displayMs, fade),
    correct: [],
    wrong: [],
    mistakes: 0,
  });
  delete player.nextAt;
  delete player.lifeLossReason;
  delete player.feedbackUntil;
  if (!player.ghost) player.score = visualMemoryScore(player.level, 0, player.totalMistakes);
}
export function startMemory(ids: string[], now: number, solo: boolean, shared = false, refined = false, polished = false, quickTransitions = false, transitionMs?: number, ghosts = false): MemoryState {
  const startsAt = now + (solo || refined ? 1000 : 4000);
  const state: MemoryState = {
    patternVersion: 2,
    polished,
    ...(quickTransitions ? { quickTransitions, transitionMs } : {}),
    // Persist the opt-in so already-running rooms retain their original clocks.
    patternFade: refined,
    refined,
    shared: shared && !solo,
    ...(ghosts && shared && !solo ? { ghostTurn: 1 } : {}),
    level: 1,
    attempt: 1,
    seed: randomBytes(32).toString('hex'),
    startsAt,
    endsAt: solo ? null : startsAt + (shared ? 300000 : MEMORY_MATCH_MS),
    players: ids.map((playerId) => ({
      playerId,
      completedLevel: 0,
      level: 1,
      attempt: 1,
      lives: 3,
      mistakes: 0,
      totalMistakes: 0,
      score: 0,
      gridSize: 3,
      targetCount: 3,
      phase: 'prepare',
      startsAt,
      ...patternTiming(startsAt, visualMemoryRules(1).displayMs, refined),
      correct: [],
      wrong: [],
    })),
  };
  if (state.shared) sharedTurn(state, startsAt);
  return state;
}
export function advanceMemory(state: MemoryState, now: number) {
  if (state.shared) return advanceSharedMemory(state, now);
  for (const p of state.players) {
    if (p.phase === 'finished') continue;
    if (state.endsAt !== null && now >= state.endsAt) {
      p.phase = 'finished';
      p.finishReason = 'time';
      delete p.nextAt;
      continue;
    }
    if ((p.phase === 'cleared' || p.phase === 'lifeLost') && now >= p.nextAt!) {
      if (p.phase === 'cleared') {
        p.level++;
        p.attempt = 1;
      } else p.attempt++;
      // Schedule from delivery time, so a delayed scheduler never skips a fresh pattern.
      newTurn(p, now + (state.quickTransitions ? 0 : 250), state.patternFade === true);
    }
    if (p.phase === 'prepare' && now >= p.startsAt) p.phase = 'display';
    if (p.phase === 'display' && now >= p.displayUntil) p.phase = 'recall';
  }
  return state.players.every((p) => p.phase === 'finished');
}
function loseLife(p: MemoryPlayer, now: number, reason: 'mistakes' | 'retry' | 'timeout' = 'mistakes', ghostTurn?: number) {
  p.lifeLossReason = reason;
  p.lives--;
  p.mistakes = 0;
  if (p.lives === 0) {
    p.phase = 'finished';
    p.finishReason = 'eliminated';
    if (ghostTurn !== undefined) p.ghost = becomeGhost(ghostTurn);
  } else {
    p.phase = 'lifeLost';
    p.nextAt = now + 1500;
  }
}
function settleFeedback(state: MemoryState, p: MemoryPlayerView, now: number) {
  if (!state.polished) return;
  // Full flip + optional shake + 0.5s settled board, separate from the review.
  p.feedbackUntil = now + 1150;
  if (!state.shared && p.phase !== 'finished')
    p.nextAt = state.quickTransitions ? now + (state.transitionMs ?? 3000) : p.feedbackUntil + 5000;
}
export function tapMemory(state: MemoryState, playerId: string, tile: number, now: number) {
  const p = state.players.find((p) => p.playerId === playerId)!;
  if (p.phase !== 'recall' || now < p.displayUntil) return;
  if (tile >= p.gridSize * p.gridSize || tile < 0) throw new Error('Tile is outside this grid');
  if (p.correct.includes(tile) || p.wrong.includes(tile)) return;
  const pattern = patternFor(state, p);
  if (p.ghost) {
    if (now >= state.deadline! || now >= state.endsAt!) return;
    (pattern.includes(tile) ? p.correct : p.wrong).push(tile);
    if (p.correct.length === pattern.length) {
      p.phase = 'cleared';
      settleFeedback(state, p, now);
    }
    return;
  }
  if (pattern.includes(tile)) {
    p.correct.push(tile);
    if (p.correct.length === pattern.length) {
      p.completedLevel = p.level;
      p.phase = 'cleared';
      p.nextAt = now + (state.refined ? 500 : 1200);
      p.score = p.level * 1000 - p.totalMistakes;
      settleFeedback(state, p, now);
      return;
    }
  } else {
    p.wrong.push(tile);
    p.mistakes++;
    p.totalMistakes++;
    if (p.mistakes === 3) {
      loseLife(p, now, 'mistakes', state.ghostTurn);
      if (state.refined && !state.shared && p.lives > 0) p.nextAt = now + 700;
      settleFeedback(state, p, now);
    }
  }
  if (state.shared && p.lives === 0) p.eliminatedAt = (state.level ?? 1) * 100 + (state.attempt ?? 1);
  p.score = visualMemoryScore(p.level, p.correct.length, p.totalMistakes);
}
export function retryMemory(state: MemoryState, playerId: string, now: number) {
  if (state.refined) return;
  const p = state.players.find((p) => p.playerId === playerId)!;
  if (p.phase !== 'recall') return;
  // An explicit retry spends a heart without inventing incorrect tile selections.
  loseLife(p, now, 'retry');
  if (state.shared && p.lives === 0) p.eliminatedAt = (state.level ?? 1) * 100 + (state.attempt ?? 1);
  p.score = visualMemoryScore(p.level, p.correct.length, p.totalMistakes);
}
export function memoryView(state: MemoryState): MemoryView {
  return {
    polished: state.polished,
    quickTransitions: state.quickTransitions,
    ...(state.quickTransitions && state.baseline ? {
      eligible: state.baseline.filter(b => b.eligible &&
        state.players.find(p => p.playerId === b.playerId)?.finishReason !== 'left').map(b => b.playerId),
    } : {}),
    refined: state.refined,
    shared: state.shared,
    level: state.level,
    deadline: state.deadline,
    reveal: state.reveal,
    startsAt: state.startsAt,
    endsAt: state.endsAt,
    players: state.players.map(({ ghost: _, ...p }) => ({
      ...p,
      // Only sent to the owner by LiveService.forPlayer. Never send seeds or future patterns.
      highlighted:
        (p.phase === 'prepare' && !state.quickTransitions) || p.phase === 'display' ||
          (!state.polished && !state.shared && p.phase === 'lifeLost')
          ? patternFor(state, p)
          : undefined,
    })),
  };
}

function sharedTurn(s: MemoryState, startsAt: number) {
  s.baseline = s.players.map(p => ({ playerId: p.playerId, mistakes: p.totalMistakes, hearts: p.lives, eligible: !p.ghost && p.phase !== 'finished' }));
  for (const p of s.players) {
    if (p.finishReason === 'left' || (!p.ghost && p.phase === 'finished')) continue;
    p.level = s.level!;
    p.attempt = s.attempt!;
    newTurn(p, startsAt, s.patternFade === true);
  }
  s.deadline = Math.max(...s.players.filter(p=>p.phase !== 'finished').map(p=>p.displayUntil)) + 30000;
  delete s.reveal;
}
function advanceSharedMemory(s: MemoryState, now: number): boolean {
  if (s.finished) return true;
  if (s.reveal) {
    if (now < s.reveal.nextAt) return false;
    const alive = s.players.filter(p => !p.ghost && p.phase !== 'finished');
    if (alive.length <= 1 || now >= s.endsAt! || s.level! >= 30) {
      for (const p of s.players.filter(p => p.phase !== 'finished')) {
        p.phase = 'finished';
        if (!p.ghost) p.finishReason = 'time';
      }
      s.finished = true;
      return true;
    }
    // A heart loss retries this shared level for everyone; no player moves ahead.
    if (alive.every(p => p.phase === 'cleared')) { s.level!++; s.attempt = 1; }
    else s.attempt = (s.attempt ?? 1) + 1;
    if (s.ghostTurn !== undefined) s.ghostTurn++;
    sharedTurn(s, now + (s.quickTransitions ? 0 : s.refined ? 1000 : 3000));
    if (s.quickTransitions)
      for (const p of s.players.filter(p => p.phase === 'prepare')) p.phase = 'display';
    return false;
  }
  for (const p of s.players) {
    if (p.phase === 'prepare' && now >= p.startsAt) p.phase = 'display';
    if (p.phase === 'display' && now >= p.displayUntil) p.phase = 'recall';
    if (p.phase === 'recall' && (now >= s.deadline! || now >= s.endsAt!)) {
      if (p.ghost) p.phase = 'finished';
      else {
        loseLife(p, now, 'timeout', s.ghostTurn);
        settleFeedback(s, p, now);
        if (p.lives === 0) p.eliminatedAt = (s.level ?? 1) * 100 + (s.attempt ?? 1);
      }
    }
  }
  if (s.transitionMs && now >= s.endsAt!) {
    settleGhostMemory(s);
    for (const player of s.players) {
      if (player.phase !== 'finished') {
        player.phase = 'finished';
        if (!player.ghost) player.finishReason = 'time';
      }
    }
    s.finished = true;
    return true;
  }
  const pending = s.players.some(p => !p.ghost && ['prepare', 'display', 'recall'].includes(p.phase));
  if (pending) return false;
  settleGhostMemory(s);
  const eligible = s.players.filter(p=>s.baseline!.find(b=>b.playerId===p.playerId)?.eligible !== false);
  const heartEvent = eligible.some(p => s.baseline!.find(b=>b.playerId===p.playerId)!.hearts > p.lives || p.phase === 'finished');
  const mistakeEvent = eligible.some(p => p.totalMistakes > s.baseline!.find(b=>b.playerId===p.playerId)!.mistakes);
  const reviewMs = s.polished || !s.refined ? 5000 : heartEvent ? 6000 : mistakeEvent ? 4000 : 2000;
  const startsAt = s.polished ? Math.max(now, ...eligible.map(p => p.feedbackUntil ?? now)) : now;
  const final = s.players.filter(p => !p.ghost && p.phase !== 'finished').length <= 1 ||
    now >= s.endsAt! || s.level! >= 30;
  s.reveal = {
    ...(s.polished ? { startsAt: s.quickTransitions ? now : startsAt } : {}),
    ...(s.quickTransitions && final ? { final: true } : {}),
    level: s.level!, attempt: s.attempt!,
    nextAt: s.quickTransitions ? (final ? startsAt : (s.transitionMs ? Math.min(now + s.transitionMs, s.endsAt!) : now + 3000)) : startsAt + reviewMs,
    players: s.players.map(p => {
      const before = s.baseline!.find(b => b.playerId === p.playerId)!;
      return { playerId: p.playerId, completed: p.phase === 'cleared',
        mistakes: p.ghost && !before.eligible ? p.wrong.length : p.totalMistakes - before.mistakes,
        heartsLost: before.hearts - p.lives, hearts: p.lives, eliminated: !!p.ghost || p.phase === 'finished' };
    }),
  };
  return false;
}

function settleGhostMemory(s: MemoryState) {
  if (s.ghostTurn === undefined) return;
  for (const p of s.players) {
    if (!p.ghost || p.finishReason === 'left') continue;
    recordGhostRound(p.ghost, s.ghostTurn, p.correct.length - p.wrong.length, p.targetCount);
    if (p.phase !== 'cleared') p.phase = 'finished';
  }
}

function patternFor(s: MemoryState, p: MemoryPlayerView) {
  if (s.patternVersion === 2) return privatePattern(s.seed, p.level, p.attempt);
  return s.shared
    ? visualMemoryPattern(`${s.seed}:shared:${p.level}:${p.attempt}`, p.level, 1)
    : visualMemoryPattern(s.seed, p.level, p.attempt);
}

function privatePattern(seed: string, level: number, attempt: number): number[] {
  // Separate each turn before entering the legacy 32-bit shuffle.
  const turnSeed = createHmac('sha256', seed)
    .update(`visual-memory:v2:${level}:${attempt}`)
    .digest('hex');
  const pattern = visualMemoryPattern(turnSeed, level, 1);
  if (attempt === 1) return pattern;

  const previous = privatePattern(seed, level, attempt - 1);
  if (pattern.some((tile, index) => tile !== previous[index])) return pattern;
  const { gridSize } = visualMemoryRules(level);
  const tileCount = gridSize * gridSize;
  const replacement = Array.from({ length: tileCount }, (_, tile) => tile)
    .find((tile) => !pattern.includes(tile))!;
  return [...pattern.slice(1), replacement].sort((a, b) => a - b);
}
