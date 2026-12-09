import { z } from 'zod';

export const NUMBER_MEMORY_ID = 'number-memory' as const;
export const NUMBER_MATCH_MS = 300_000;
export const NUMBER_ANSWER_MS = 30_000;
export const numberSubmitInput = z
  .object({
    action: z.literal('number-submit'),
    level: z.number().int().min(1).max(1_000_000),
    answer: z
      .string()
      .regex(/^[0-9]+$/)
      .max(1_000_000),
    submissionId: z.uuid(),
  })
  .strict();
export type NumberPlayerView = {
  playerId: string;
  level: number;
  completedLevel: number;
  score: number;
  phase: 'prepare' | 'display' | 'recall' | 'cleared' | 'finished';
  startsAt: number;
  displayUntil: number;
  deliveryAllowanceMs?: number;
  answerDeadline: number | null;
  nextAt?: number;
  number?: string;
  submittedAnswer?: string;
  correctNumber?: string;
  finishReason?: 'incorrect' | 'inactive' | 'time' | 'left';
};
export type NumberMemoryView = {
  elimination?: boolean;
  reveal?: {
    level: number;
    number: string;
    nextAt: number;
    players: { playerId: string; answer: string | null; correct: boolean; advances: boolean }[];
  };
  startsAt: number;
  endsAt: number | null;
  players: NumberPlayerView[];
};
export type NumberMemoryHistory = {
  bestLevel: number;
  games: {
    code: string;
    mode: string;
    updatedAt: number;
    completed: boolean;
    level: number;
    score: number;
    rank: number;
  }[];
};
