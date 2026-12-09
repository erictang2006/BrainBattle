import { z } from 'zod';

export const QUICK_MATH_EXPERIENCE = 8;
export const quickMathSubmitInput = z.object({
  action: z.literal('quick-math-submit'),
  questionIndex: z.number().int().min(1).max(600),
  option: z.number().int().min(0).max(3),
  matchNumber: z.number().int().positive(),
}).strict();

export type QuickMathQuestion = {
  index: number;
  expression: string;
  spoken: string;
  options: number[];
};
export type QuickMathReceipt = {
  index: number;
  selected: number;
  correctOption: number;
  lockedUntil?: number;
};
export type QuickMathProgress = {
  playerId: string;
  correct: number;
  incorrect: number;
  rank: number;
};
export type QuickMathView = {
  rulesVersion: number;
  startsAt: number;
  endsAt: number;
  players: QuickMathProgress[];
  you?: { index: number; question?: QuickMathQuestion; receipt?: QuickMathReceipt };
};
export type QuickMathUpdate = {
  code: string;
  matchNumber: number;
  revision: number;
  serverNow: number;
  quickMath: QuickMathView;
};
export type QuickMathHistory = {
  bestScore: number | null;
  previousBest: number | null;
  games: {
    code: string;
    mode: 'solo' | 'duel' | 'party';
    updatedAt: number;
    completed: boolean;
    correct: number;
    incorrect: number;
    rank: number;
  }[];
};
