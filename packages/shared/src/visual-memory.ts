import { z } from 'zod';

export const VISUAL_MEMORY_ID = 'visual-memory' as const;
export const MEMORY_MATCH_MS = 120_000;
// A turn identifies a particular level attempt. Replayed taps cannot affect its successor.
export const memoryTapInput = z
  .object({
    action: z.literal('memory-tap'),
    level: z.number().int().min(1).max(1_000_000),
    attempt: z.number().int().min(1).max(100),
    tile: z.number().int().min(0).max(63),
  })
  .strict();
export const memoryRetryInput = z
  .object({
    action: z.literal('memory-retry'),
    level: z.number().int().min(1).max(1_000_000),
    attempt: z.number().int().min(1).max(100),
  })
  .strict();
export const memoryTapsInput = memoryTapInput.omit({ tile: true, action: true }).extend({
  action: z.literal('memory-taps'),
  tiles: z.array(z.number().int().min(0).max(63)).min(1).max(64),
}).strict();
export type MemoryPhase = 'prepare' | 'display' | 'recall' | 'cleared' | 'lifeLost' | 'finished';
export type MemoryPlayerView = {
  completedLevel?: number;
  eliminatedAt?: number;
  playerId: string;
  level: number;
  attempt: number;
  lives: number;
  mistakes: number;
  totalMistakes: number;
  score: number;
  gridSize: number;
  targetCount: number;
  phase: MemoryPhase;
  startsAt: number;
  // Optional for saved/older rooms. displayUntil remains the start of recall.
  fullyVisibleAt?: number;
  fadeOutAt?: number;
  displayUntil: number;
  nextAt?: number;
  feedbackUntil?: number;
  correct: number[];
  wrong: number[];
  highlighted?: number[];
  finishReason?: 'eliminated' | 'time' | 'left';
  lifeLossReason?: 'mistakes' | 'retry' | 'timeout';
};
export type MemoryReveal = {
  startsAt?: number;
  final?: boolean;
  level: number;
  attempt: number;
  nextAt: number;
  players: { playerId: string; completed: boolean; mistakes: number; heartsLost: number; hearts: number; eliminated: boolean }[];
};
export type MemoryView = {
  polished?: boolean;
  quickTransitions?: boolean;
  eligible?: string[];
  refined?: boolean;
  shared?: boolean;
  level?: number;
  deadline?: number;
  reveal?: MemoryReveal;
  startsAt: number;
  endsAt: number | null;
  players: MemoryPlayerView[];
};
export type MemoryUpdate = {
  code: string;
  matchNumber: number;
  revision: number;
  startsAt: number;
  player: MemoryPlayerView;
};
export type MemoryHistory = {
  bestLevel: number;
  games: {
    code: string;
    mode: string;
    updatedAt: number;
    completed: boolean;
    level: number;
    score: number;
    lives: number;
    rank: number;
  }[];
};
