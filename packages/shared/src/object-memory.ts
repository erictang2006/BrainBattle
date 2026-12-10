import { z } from 'zod';

export const OBJECT_MEMORY_EXPERIENCE = 9;
export const objectCategories = [
  'robot', 'bear', 'backpack', 'camera', 'guitar', 'skateboard', 'mug', 'plant',
  'headphones', 'umbrella', 'bicycle', 'ice-cream', 'sneaker', 'sunglasses',
  'bottle', 'book', 'alarm-clock', 'rocket', 'suitcase', 'mushroom', 'fish',
  'bird', 'hat', 'key', 'watch', 'lantern', 'bowling-pin', 'teapot', 'controller',
  'hamburger',
] as const;
export type MemoryObject = {
  category: typeof objectCategories[number];
  color: number;
  detail: number;
  artworkVersion?: 2;
};

export const objectMemorySubmitInput = z.object({
  action: z.literal('object-memory-submit'),
  matchNumber: z.number().int().positive(),
  level: z.number().int().positive(),
  index: z.number().int().min(1).max(12),
  seen: z.boolean(),
}).strict();

export type ObjectMemoryProgress = {
  playerId: string;
  levelReached: number;
  levelCorrect: number;
  correct: number;
  incorrect: number;
  lives: number;
  rank: number;
  waiting: boolean;
};

export type ObjectMemoryFeedback = {
  index: number;
  correct: boolean;
  ghostAnswer?: true;
  selected?: boolean;
  until: number;
  object?: MemoryObject;
};

export type ObjectMemoryView = {
  level: number;
  stageStartedAt: number;
  memorizeAt: number;
  recognizeAt: number;
  reviewUntil?: number;
  phase: 'study' | 'recognition' | 'review' | 'finished';
  questionCount: number;
  players: ObjectMemoryProgress[];
  you?: {
    collection?: MemoryObject[];
    turn?: { index: number; deadline: number; object: MemoryObject };
    feedback?: ObjectMemoryFeedback;
  };
};

export type ObjectMemoryUpdate = {
  code: string;
  matchNumber: number;
  revision: number;
  serverNow: number;
  objectMemory: ObjectMemoryView;
};

export type ObjectMemoryHistory = {
  bestLevel: number;
  bestCorrect: number;
  games: {
    code: string;
    mode: 'solo' | 'duel' | 'party';
    updatedAt: number;
    completed: boolean;
    level: number;
    correct: number;
    incorrect: number;
    rank: number;
  }[];
};
