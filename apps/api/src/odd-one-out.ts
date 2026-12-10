import { randomBytes } from 'node:crypto';
import { oddPuzzle, oddRules, oddScore, oddScoreV2 } from '@brain/games';
import type { OddResult, OddSubmit, OddView } from '@brain/shared';

type OddPlayer = OddView['players'][number];
export type OddState = {
  refined?: boolean;
  roundCount?: number;
  seed: string;
  solo: boolean;
  round: number;
  level: number;
  startsAt: number;
  deadline: number;
  nextAt?: number;
  visible?: boolean;
  finished: boolean;
  players: OddPlayer[];
  results: OddResult[];
  history: OddResult[][];
};
export function startOdd(ids: string[], now: number, solo: boolean, refined = false, roundCount?: number): OddState {
  return {
    refined,
    roundCount,
    seed: randomBytes(32).toString('hex'),
    solo,
    round: 1,
    level: 1,
    startsAt: now + (refined ? 1000 : 2500),
    deadline: now + (refined ? 1000 : 2500) + oddRules(1).timeMs,
    finished: false,
    players: ids.map((playerId) => ({
      playerId,
      score: 0,
      correct: 0,
      lives: 3,
      level: 1,
      left: false,
    })),
    results: [],
    history: [],
  };
}
function miss(s: OddState, id: string): OddResult {
  return {
    playerId: id,
    tile: null,
    correct: false,
    score: 0,
    elapsedMs: s.deadline - s.startsAt,
    timedOut: true,
  };
}
/** Catch up original deadlines after backgrounding or a server restart; never reset a clock. */
export function advanceOdd(s: OddState, now: number, prepared = false): boolean {
  while (!s.finished) {
    if (now >= s.startsAt) s.visible = true;
    for (const p of s.players) {
      if ((p.left || now >= s.deadline) && !s.results.some((r) => r.playerId === p.playerId))
        s.results.push(miss(s, p.playerId));
    }
    if (s.results.length !== s.players.length) break;
    if (s.history.length < s.round) {
      s.history.push(s.results);
      for (const p of s.players) {
        const r = s.results.find((r) => r.playerId === p.playerId)!;
        p.score += r.score;
        p.correct += Number(r.correct);
        if (!r.correct) p.lives = Math.max(0, p.lives - 1);
        p.level = s.level;
      }
      const end = s.roundCount !== undefined
        ? s.round >= s.roundCount || s.players.every(p => p.left)
        : s.solo
        ? s.players[0].lives === 0 || (s.level >= 30 && s.results[0].correct) || s.players[0].left
        : s.round >= 5 || s.players.every((p) => p.left);
      if (end) {
        s.finished = true;
        break;
      }
      // For unanswered rounds the feedback interval belongs to the original deadline.
      s.nextAt = (s.refined ? now : Math.min(now, s.deadline)) + (s.refined ? s.results.every(r=>r.correct) ? 2000 : 4000 : 1800);
    }
    if (now < s.nextAt!) break;
    const next = s.nextAt!;
    if (s.solo) {
      if (s.results[0].correct) s.level++;
    } else s.level = 1 + s.round * 3;
    s.round++;
    s.startsAt = next + (prepared ? 0 : 1000);
    s.deadline = s.startsAt + oddRules(s.level).timeMs;
    s.results = [];
    s.visible = false;
    delete s.nextAt;
  }
  return s.finished;
}
export function submitOdd(s: OddState, id: string, input: OddSubmit, now: number) {
  if (
    s.finished ||
    input.round !== s.round ||
    now < s.startsAt ||
    now >= s.deadline ||
    s.nextAt ||
    s.results.some((r) => r.playerId === id)
  )
    return;
  const p = s.players.find((p) => p.playerId === id);
  const { puzzle, answer } = oddPuzzle(s.seed, s.round, s.level);
  if (!p || p.left || input.tile >= puzzle.tiles.length) return;
  const elapsedMs = now - s.startsAt;
  const correct = input.tile === answer;
  s.results.push({
    playerId: id,
    tile: input.tile,
    correct,
    score: (s.refined ? oddScoreV2 : oddScore)(correct, elapsedMs, puzzle.timeMs),
    elapsedMs,
    timedOut: false,
  });
}
export function oddRank(s: OddState, id: string) {
  const p = s.players.find((p) => p.playerId === id)!;
  return p.left
    ? s.players.length
    : 1 + s.players.filter((o) => !o.left && o.score > p.score).length;
}
export function oddView(s: OddState, now: number): OddView {
  const settled = s.results.length === s.players.length;
  const generated = now >= s.startsAt ? oddPuzzle(s.seed, s.round, s.level) : undefined;
  return {
    round: s.round,
    roundCount: s.roundCount ?? (s.solo ? undefined : 5),
    level: s.level,
    startsAt: s.startsAt,
    deadline: s.deadline,
    puzzle: generated && (now < s.deadline || settled) ? generated.puzzle : undefined,
    submitted: s.results.map((r) => r.playerId),
    reveal: settled && generated ? { answer: generated.answer, results: s.results } : undefined,
    nextAt: s.nextAt,
    players: s.players.map((p) => {
      const answered=s.history.flat().filter(r=>r.playerId===p.playerId && r.tile!==null);
      return { ...p, averageResponseMs: answered.length ? answered.reduce((sum,r)=>sum+r.elapsedMs,0)/answered.length : null };
    }),
  };
}
