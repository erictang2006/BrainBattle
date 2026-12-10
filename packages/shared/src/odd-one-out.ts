import { z } from 'zod';

export const oddRoundCounts = [5, 10, 15, 20] as const;
export const oddRoundCount = z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20)]);
export const oddDefaultRounds = 10;

export const oddSubmitInput = z
  .object({
    action: z.literal('odd-submit'),
    round: z.number().int().min(1).max(1000),
    tile: z.number().int().min(0).max(35),
    submissionId: z.uuid(),
  })
  .strict();
export type OddSubmit = z.infer<typeof oddSubmitInput>;
export type OddTile = { glyph: string; rotation: number };
export type OddPuzzle = { columns: number; timeMs: number; tiles: OddTile[] };
export type OddResult = {
  playerId: string;
  tile: number | null;
  correct: boolean;
  score: number;
  elapsedMs: number;
  timedOut: boolean;
};
export type OddView = {
  roundCount?: number;
  round: number;
  level: number;
  startsAt: number;
  deadline: number;
  puzzle?: OddPuzzle;
  submitted: string[];
  reveal?: { answer: number; results: OddResult[] };
  nextAt?: number;
  players: {
    playerId: string;
    averageResponseMs?: number | null;
    score: number;
    correct: number;
    lives: number;
    level: number;
    left: boolean;
  }[];
};
export type OddHistory = {
  bestScore: number;
  bestLevel: number;
  bestScoresByRounds?: Partial<Record<number, number>>;
  games: {
    code: string;
    mode: string;
    updatedAt: number;
    completed: boolean;
    score: number;
    level: number;
    correct: number;
    roundCount?: number;
    rank: number;
  }[];
};
