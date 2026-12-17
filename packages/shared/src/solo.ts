export const soloFormats = ['counting-boxes', 'visual-memory', 'number-memory', 'reaction-time',
  'odd-one-out', 'quick-math', 'object-memory'] as const;
export type SoloFormat = (typeof soloFormats)[number];

/** GET /api/solo/summary: lifetime Solo results, read from the solo_runs table. */
export type SoloSummary = {
  totalRuns: number;
  /** One entry per game with at least one completed Solo run, most recently played first. */
  games: {
    format: SoloFormat;
    roundCount: number | null;
    runs: number;
    lastPlayedAt: number;
    bestScore: number | null;
    bestLevel: number | null;
    bestCorrect: number | null;
    /** Reaction Time only; lower is better. */
    bestAverageMs: number | null;
  }[];
  /** Up to 20 most recent completed runs. */
  recent: {
    code: string;
    format: SoloFormat;
    completedAt: number;
    score: number | null;
    level: number | null;
    correct: number | null;
    averageMs: number | null;
    roundCount: number | null;
  }[];
};
