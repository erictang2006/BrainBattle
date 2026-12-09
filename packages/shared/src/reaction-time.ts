import { z } from 'zod';

export const REACTION_TIME_ID = 'reaction-time' as const;
export const REACTION_ATTEMPTS = 5;
export const REACTION_PENALTY_MS = 1000;
export const REACTION_MATCH_MS = 120_000;
export const reactionStartInput = z
  .object({
    action: z.literal('reaction-start'),
    attempt: z.number().int().min(1).max(5),
  })
  .strict();
export const reactionSubmitInput = z
  .object({
    action: z.literal('reaction-submit'),
    attempt: z.number().int().min(1).max(5),
    token: z.uuid(),
    submissionId: z.uuid(),
    outcome: z.enum(['reaction', 'early', 'interrupted', 'timeout']),
    reactionMs: z.number().int().min(0).max(1000).nullable(),
  })
  .strict()
  .refine(
    (v) => (v.outcome === 'reaction' ? v.reactionMs !== null : v.reactionMs === null),
    'Only a reaction includes elapsed milliseconds.',
  );
export type ReactionSubmit = z.infer<typeof reactionSubmitInput>;
export type ReactionAttempt = {
  attempt: number;
  milliseconds: number;
  outcome: 'reaction' | 'early' | 'interrupted' | 'timeout' | 'invalid' | 'deadline' | 'left';
};
export type ReactionPlayerView = {
  playerId: string;
  completedAttempts: number;
  phase: 'ready' | 'active' | 'result' | 'finished';
  attempts?: ReactionAttempt[];
  averageMs?: number;
  fastestMs?: number | null;
  active?: { attempt: number; token: string; waitMs: number; greenAt?: number; expiresAt?: number; remoteCue?: true };
  nextAt?: number;
  finishReason?: 'complete' | 'deadline' | 'left';
};
export type ReactionView = {
  reveal?: { attempt: number; players: { playerId: string; milliseconds: number; outcome: string }[] };
  shared?: boolean;
  nextAt?: number;
  endsAt: number;
  players: ReactionPlayerView[];
};
export type ReactionHistory = {
  bestAverageMs: number | null;
  games: {
    code: string;
    mode: string;
    updatedAt: number;
    completed: boolean;
    averageMs: number | null;
    fastestMs: number | null;
    rank: number;
    attempts: number;
  }[];
};
