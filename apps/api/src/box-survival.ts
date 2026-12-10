import { randomBytes } from 'node:crypto';
import { getGame } from '@brain/games';
import type { LiveSnapshot, LiveResult } from '@brain/shared';
import { becomeGhost, recordGhostRound, type GhostRunner } from './ghost-mode.js';
const game = (s: BoxSurvival) => getGame('counting-boxes', s.rulesVersion ?? 5);
export type BoxSurvival = {
  rulesVersion?: number;
  reviewUntil?: number;
  automatic?: boolean;
  ghostMode?: true;
  ready?: string[];
  revealDurationMs?: number;
  readyDeadline?: number;
  inactive?: string[];
  level: number;
  endsAt: number;
  solo: boolean;
  players: (GhostRunner & { completedLevel: number; eliminated: boolean; left: boolean })[];
  seed: string;
  startsAt: number;
  displayUntil: number;
  deadline: number;
  results: LiveResult[];
  nextAt?: number;
  finished: boolean;
};
export function startBoxes(ids: string[], now: number, solo: boolean, rulesVersion = 5, automatic?: boolean, ghosts = false): BoxSurvival {
  const s: BoxSurvival = {
    rulesVersion,
    ...(automatic !== undefined ? { automatic } : {}),
    ...(ghosts && !solo && rulesVersion === 8 ? { ghostMode: true } : {}),
    level: 1,
    endsAt: now + 600000,
    solo,
    players: ids.map((playerId) => ({
      playerId,
      completedLevel: 0,
      eliminated: false,
      left: false,
    })),
    seed: '',
    startsAt: 0,
    displayUntil: 0,
    deadline: 0,
    results: [],
    finished: false,
  };
  turn(s, now);
  return s;
}
function turn(s: BoxSurvival, now: number, previousCount = 0) {
  s.seed = randomBytes(32).toString('hex') + ':minimum=' + (previousCount + 1);
  s.startsAt = now + ((s.rulesVersion ?? 0) >= 7 ? previousCount ? 1000 : 2000 : s.rulesVersion === 6 ? 3000 : 2500);
  s.displayUntil = s.startsAt + game(s).rules(s.level).displayMs;
  s.deadline = s.displayUntil + 30000;
  s.results = [];
  delete s.nextAt;
  delete s.reviewUntil;
  delete s.revealDurationMs;
  delete s.readyDeadline;
  s.ready = [];
}
export function advanceBoxes(s: BoxSurvival, now: number) {
  if (s.rulesVersion === 8) return advanceManualBoxes(s, now);
  if (s.finished) return true;
  const active = s.players.filter((p) => !p.eliminated);
  for (const p of active)
    if (
      (p.left || now >= s.deadline || now >= s.endsAt) &&
      !s.results.some((r) => r.playerId === p.playerId)
    )
      s.results.push({
        playerId: p.playerId,
        score: 0,
        correct: false,
        timedOut: !p.left,
        forfeited: p.left,
        submittedAnswer: null,
      });
  if (!s.nextAt && active.every((p) => s.results.some((r) => r.playerId === p.playerId))) {
    for (const p of active) {
      const r = s.results.find((r) => r.playerId === p.playerId)!;
      if (r.correct && !p.left) p.completedLevel = s.level;
      else p.eliminated = true;
    }
    const survivors = s.players.filter((p) => !p.eliminated && !p.left);
    if (s.rulesVersion === 7) {
      const count = game(s).generate(s.seed,s.level).answer;
      s.revealDurationMs = Math.min(3500,Math.max(1200,count*100));
      s.reviewUntil = now + s.revealDurationMs + (s.solo ? 2000 : 5000);
    } else if (s.rulesVersion === 6 && !s.solo) s.reviewUntil = now + 8000;
    if (survivors.length <= (s.solo ? 0 : 1) || s.level >= 30 || now >= s.endsAt) s.finished = true;
    else {
      s.nextAt = s.rulesVersion === 7 ? s.reviewUntil! : now + (s.rulesVersion === 6 && !s.solo ? 14000 : 4000);
      if (s.rulesVersion === 6 && !s.solo) s.reviewUntil = now + 8000;
    }
  }
  if (s.nextAt && !s.solo && s.players.filter(p => !p.eliminated && !p.left).length <= 1) {
    s.finished = true;
    delete s.nextAt;
    return true;
  }
  if (s.rulesVersion === 6 && s.nextAt && s.reviewUntil && now >= s.reviewUntil &&
      s.players.filter(p => !p.eliminated && !p.left).every(p => s.ready?.includes(p.playerId)))
    s.nextAt = now;
  if (s.nextAt && now >= s.nextAt) {
    const previousCount = game(s).generate(s.seed, s.level).answer;
    s.level++;
    turn(s, now, previousCount);
  }
  return s.finished;
}
export function submitBoxes(
  s: BoxSurvival,
  id: string,
  level: number,
  answer: number | null,
  now: number,
) {
  const p = s.players.find((p) => p.playerId === id);
  if (
    !p ||
    (p.eliminated && !p.ghost) ||
    p.left ||
    s.finished ||
    s.nextAt !== undefined ||
    (s.rulesVersion === 8 && s.reviewUntil !== undefined) ||
    level !== s.level ||
    now < s.displayUntil ||
    now >= s.deadline ||
    (p.ghost && now >= s.endsAt) ||
    s.results.some((r) => r.playerId === id)
  )
    return;
  const correct = answer === game(s).generate(s.seed, s.level).answer;
  s.results.push({
    playerId: id,
    score: correct ? 1 : 0,
    correct,
    timedOut: false,
    forfeited: false,
    submittedAnswer: answer,
  });
}
export function boxesRound(s: BoxSurvival, now: number, gateDisplay = false): NonNullable<LiveSnapshot['round']> {
  const settled = s.finished || s.nextAt !== undefined || (s.rulesVersion === 8 && s.reviewUntil !== undefined);
  const visible = now < s.displayUntil && (!gateDisplay || now >= s.startsAt);
  const generated = visible || settled ? game(s).generate(s.seed, s.level) : undefined;
  return {
    number: s.level,
    startsAt: s.startsAt,
    displayUntil: s.displayUntil,
    deadline: s.deadline,
    rules: game(s).rules(s.level),
    submitted: s.results.map((r) => r.playerId),
    puzzle: visible ? generated?.puzzle : undefined,
    ...(settled
      ? {
          results: s.results,
          reveal: { puzzle: generated!.puzzle, correctAnswer: generated!.answer },
          winners: s.results.filter(r => r.correct && !s.players.some(p =>
            p.playerId === r.playerId && p.ghost && p.ghost.eliminatedTurn < s.level)).map(r => r.playerId),
        }
      : {}),
  };
}

/** Only survivors in this settled level can shorten the optional review wait. */
export function readyBoxes(s: BoxSurvival, id: string, level: number, now = 0) {
  if (s.rulesVersion === 8) {
    if (s.automatic || s.finished || s.level !== level || s.reviewUntil === undefined || now < s.reviewUntil || s.nextAt !== undefined) return;
    if (!s.players.some(p => p.playerId === id && !p.eliminated && !p.left)) return;
    if (!(s.ready ??= []).includes(id)) s.ready.push(id);
    if (s.players.filter(p => !p.eliminated && !p.left).every(p => s.ready!.includes(p.playerId)))
      s.nextAt = now + (s.solo ? 0 : 3000);
    return;
  }
  if (s.rulesVersion !== 6 || !s.nextAt || s.level !== level || s.finished) return;
  if (!s.players.some(p => p.playerId === id && !p.eliminated && !p.left)) return;
  if (!(s.ready ??= []).includes(id)) s.ready.push(id);
}

/** A settled level is immutable while survivors review it; only the server opens the barrier. */
function advanceManualBoxes(s: BoxSurvival, now: number): boolean {
  if (s.finished) return true;
  if (s.reviewUntil !== undefined) {
    if (!s.solo && !s.automatic && s.nextAt === undefined && now >= s.readyDeadline!) {
      for (const p of s.players.filter(p => !p.eliminated && !p.left && !s.ready?.includes(p.playerId))) {
        p.left = true; p.eliminated = true;
        (s.inactive ??= []).push(p.playerId);
        const result = s.results.find(r => r.playerId === p.playerId);
        if (result) result.forfeited = true;
      }
      const survivors = s.players.filter(p => !p.eliminated && !p.left);
      if (survivors.length > 1) s.nextAt = now + 3000;
    }
    const survivors = s.players.filter(p => !p.eliminated && !p.left);
    if (survivors.length <= (s.solo ? 0 : 1) || now >= s.endsAt) {
      s.finished = true; delete s.nextAt; return true;
    }
    if (s.automatic === false && !s.solo && s.nextAt === undefined && now >= s.reviewUntil &&
        survivors.every(p => s.ready?.includes(p.playerId))) s.nextAt = now + 3000;
    if (s.nextAt !== undefined && now >= s.nextAt) {
      const previousCount = game(s).generate(s.seed, s.level).answer;
      s.level++;
      // The shared three-second countdown already provided preparation.
      turn(s, now - (s.solo ? 0 : 1000), previousCount);
    }
    return false;
  }
  const active = s.players.filter(p => !p.eliminated);
  for (const p of active) if ((p.left || now >= s.deadline || now >= s.endsAt)
    && !s.results.some(r => r.playerId === p.playerId)) {
    s.results.push({ playerId: p.playerId, score: 0, correct: false, timedOut: !p.left,
      forfeited: p.left, submittedAnswer: null });
  }
  if (!active.every(p => s.results.some(r => r.playerId === p.playerId))) return false;
  for (const p of s.players) {
    if (p.ghost && !p.left)
      recordGhostRound(p.ghost, s.level, Number(s.results.some(r => r.playerId === p.playerId && r.correct)));
  }
  for (const p of active) {
    if (s.results.find(r => r.playerId === p.playerId)!.correct && !p.left) p.completedLevel = s.level;
    else {
      p.eliminated = true;
      if (s.ghostMode && !p.left) p.ghost = becomeGhost(s.level);
    }
  }
  const count = game(s).generate(s.seed, s.level).answer;
  s.revealDurationMs = Math.min(3500, Math.max(1200, count * 100));
  s.reviewUntil = now + s.revealDurationMs;
  s.ready = [];
  if (s.automatic) s.nextAt = s.reviewUntil + 3000;
  else if (!s.solo) s.readyDeadline = s.reviewUntil + 30000;
  s.finished = s.players.filter(p => !p.eliminated && !p.left).length <= (s.solo ? 0 : 1)
    || s.level >= 30 || now >= s.endsAt;
  return s.finished;
}
