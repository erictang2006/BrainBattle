import { REACTION_PENALTY_MS, type ReactionAttempt } from '@brain/shared';

export function reactionStats(attempts: ReactionAttempt[]) {
  const valid = attempts.filter((a) => a.outcome === 'reaction');
  return {
    totalMs: attempts.reduce((sum, a) => sum + a.milliseconds, 0),
    averageMs: attempts.length
      ? attempts.reduce((sum, a) => sum + a.milliseconds, 0) / attempts.length
      : 0,
    fastestMs: valid.length ? Math.min(...valid.map((a) => a.milliseconds)) : null,
  };
}
/** Negative means a ranks ahead. Compare exact sums before the fastest valid tie-break. */
export function compareReaction(a: ReactionAttempt[], b: ReactionAttempt[]) {
  const left = reactionStats(a),
    right = reactionStats(b);
  return (
    left.totalMs - right.totalMs ||
    (left.fastestMs ?? REACTION_PENALTY_MS + 1) - (right.fastestMs ?? REACTION_PENALTY_MS + 1)
  );
}
