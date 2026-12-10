import { OBJECT_MEMORY_EXPERIENCE, objectMemorySubmitInput, type ObjectMemoryUpdate, type ObjectMemoryView } from './object-memory.js';
import { QUICK_MATH_EXPERIENCE, quickMathSubmitInput, type QuickMathUpdate, type QuickMathView } from './quick-math.js';
import { oddRoundCount, oddSubmitInput, type OddView } from './odd-one-out.js';
import { z } from 'zod';
import type { Puzzle, RoundRules } from './index.js';
import { memoryTapInput, memoryTapsInput, memoryRetryInput, type MemoryView, type MemoryUpdate } from './visual-memory.js';
import { numberSubmitInput, type NumberMemoryView } from './number-memory.js';
import { reactionStartInput, reactionSubmitInput, type ReactionView } from './reaction-time.js';
export const liveCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{6}$/);
export const POLISH_EXPERIENCE = 10;
export const PROGRESSION_EXPERIENCE = 11;
export const GHOST_EXPERIENCE = 12;
export const progressionMode = z.enum(['automatic', 'ready']);
export type ProgressionMode = z.infer<typeof progressionMode>;
export type ProgressionGate = { turn: string; deadline: number; ready: string[]; countdownAt?: number; eligible: string[] };
export const liveExperience = z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(QUICK_MATH_EXPERIENCE), z.literal(OBJECT_MEMORY_EXPERIENCE), z.literal(POLISH_EXPERIENCE), z.literal(PROGRESSION_EXPERIENCE), z.literal(GHOST_EXPERIENCE)]);
const liveFormat = z.enum(['counting-boxes', 'visual-memory', 'number-memory', 'reaction-time', 'odd-one-out', 'quick-math', 'object-memory', 'mixed-battle']);
export const createLiveInput = z
  .object({
    experienceVersion: liveExperience.optional(),
    mode: z.enum(['duel', 'party']).default('duel'),
    rulesVersion: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).default(3),
    capacity: z.number().int().min(2).max(8).optional(),
    roundCount: z.union([z.literal(1), z.literal(5), z.literal(10)]).default(5),
    oddRoundCount: oddRoundCount.optional(),
    format: liveFormat.default('counting-boxes'),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.oddRoundCount !== undefined && (input.format !== 'odd-one-out' || (input.experienceVersion ?? 0) < POLISH_EXPERIENCE))
      ctx.addIssue({ code: 'custom', message: 'Round selection requires a compatible Odd One Out room.' });
    if (input.format === 'quick-math' && (input.experienceVersion ?? 0) < QUICK_MATH_EXPERIENCE)
      ctx.addIssue({ code: 'custom', message: 'Update Brain Battle to play Quick Math.' });
    if (input.format === 'object-memory' && (input.experienceVersion ?? 0) < OBJECT_MEMORY_EXPERIENCE)
      ctx.addIssue({ code: 'custom', message: 'Update Brain Battle to play Object Memory.' });
    if ((input.experienceVersion ?? 0) >= 3) return;
    const capacity = input.capacity ?? (input.mode === 'party' ? 8 : 2);
    if ((input.mode === 'duel' && capacity !== 2) || (input.mode === 'party' && capacity < 3))
      ctx.addIssue({ code: 'custom', message: '1v1 requires 2 players; parties require 3–8.' });
  });
const matchTag = { matchNumber: z.number().int().positive().optional() };
export const liveCommand = z.discriminatedUnion('action', [
  oddSubmitInput.extend(matchTag),
  quickMathSubmitInput,
  objectMemorySubmitInput,
  reactionStartInput.extend(matchTag),
  reactionSubmitInput.extend(matchTag),
  numberSubmitInput.extend(matchTag),
  memoryTapInput.extend(matchTag),
  memoryTapsInput.extend(matchTag),
  memoryRetryInput.extend(matchTag),
  z.object({ ...matchTag, action: z.literal('ready'), ready: z.boolean() }).strict(),
  z.object({ ...matchTag, action: z.literal('start') }).strict(),
  z.object({ action: z.literal('kick-player'), matchNumber: z.number().int().positive(),
    targetId: z.uuid() }).strict(),
  z.object({ ...matchTag, action: z.literal('set-progression'), mode: progressionMode }).strict(),
  z.object({ matchNumber: z.number().int().positive(), action: z.literal('progression-ready'),
    turn: z.string().regex(/^[a-z]+:\d+(?:\.\d+)?$/).max(40) }).strict(),
  z.object({ ...matchTag, action: z.literal('next-ready'), level: z.number().int().min(1).max(30) }).strict(),
  z.object({ ...matchTag, action: z.literal('odd-round-count'), roundCount: oddRoundCount }).strict(),
  z.object({ ...matchTag, action: z.literal('select-game'), format: liveFormat }).strict(),
  z.object({ ...matchTag, action: z.literal('leave') }).strict(),
  z.object({ ...matchTag, action: z.literal('continue') }).strict(),
  z.object({ ...matchTag, action: z.literal('rematch'), format: liveFormat.optional() }).strict(),
  z
    .object({
      ...matchTag, action: z.literal('submit'),
      round: z.number().int().min(1).max(30),
      answer: z.number().int().min(0).max(1000).nullable(),
      submissionId: z.uuid(),
    })
    .strict(),
]);
export type LiveCommand = z.infer<typeof liveCommand>;
export type LiveResult = {
  playerId: string;
  score: number;
  correct: boolean;
  timedOut: boolean;
  forfeited: boolean;
  submittedAnswer?: number | null;
  placement?: number;
  points?: number;
};
export type LiveSnapshot = {
  experienceVersion?: z.infer<typeof liveExperience>;
  archived?: boolean;
  matchNumber?: number;
  canKickPlayers?: true;
  progressionMode?: ProgressionMode;
  progressionGate?: ProgressionGate;
  survival?: {
    level: number;
    endsAt: number;
    players: { playerId: string; completedLevel: number; eliminated: boolean; left: boolean }[];
    bestLevel?: number;
    reviewUntil?: number;
    revealDurationMs?: number;
    ready?: string[];
    manualProgression?: boolean;
    readyDeadline?: number;
    inactive?: string[];
  };
  format?:
    | 'counting-boxes'
    | 'visual-memory'
    | 'number-memory'
    | 'reaction-time'
    | 'odd-one-out'
    | 'quick-math'
    | 'object-memory'
    | 'mixed-battle';
  mixed?: {
    index: number;
    total: number;
    game: string;
    phase: 'prepare' | 'playing' | 'intermission' | 'completed';
    nextAt?: number;
    games: { game: string; results: { playerId: string; rank: number; points: number }[] }[];
  };
  numberMemory?: NumberMemoryView;
  reaction?: ReactionView;
  odd?: OddView;
  quickMath?: QuickMathView;
  objectMemory?: ObjectMemoryView;
  memory?: MemoryView;
  id: string;
  code: string;
  revision: number;
  rulesVersion: number;
  status: 'lobby' | 'running' | 'completed' | 'closed';
  hostId: string;
  mode: 'solo' | 'duel' | 'party';
  capacity: number;
  roundCount: number;
  expiresAt: number;
  serverNow: number;
  players: {
    matchAlias?: true;
    departed?: true;
    avatarId?: string;
    id: string;
    name: string;
    ready: boolean;
    connected: boolean;
    forfeited: boolean;
  }[];
  canContinueWithoutOffline?: boolean;
  rematchCode?: string;
  nextAt?: number;
  lineup: { number: number; gameId: string; rules: RoundRules }[];
  standings: {
    playerId: string;
    points: number;
    roundWins: number;
    totalScore: number;
    rank: number;
    ghostPoints?: number;
    topGhost?: true;
  }[];
  round?: {
    number: number;
    startsAt: number;
    displayUntil: number;
    deadline: number | null;
    rules: RoundRules;
    puzzle?: Puzzle;
    reveal?: { puzzle: Puzzle; correctAnswer: number };
    submitted: string[];
    results?: LiveResult[];
    winners?: string[];
  };
};
export type LiveAck =
  | { ok: true; state?: LiveSnapshot; quickMathUpdate?: QuickMathUpdate; objectMemoryUpdate?: ObjectMemoryUpdate; memoryUpdate?: MemoryUpdate; viewerId?: string; serverNow?: number }
  | { ok: false; error: string; status?: number; code?: string };
