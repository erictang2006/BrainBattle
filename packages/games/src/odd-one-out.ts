import { createHmac } from 'node:crypto';
import type { OddPuzzle, OddTile } from '@brain/shared';

/** Published v1: pairs differ structurally; never rely on hue or SF Symbol availability. */
const pairs = [
  ['circle', 'square'],
  ['triangle', 'diamond'],
  ['plus', 'cross'],
  ['6', '9'],
  ['E', 'F'],
  ['P', 'R'],
  ['smile', 'neutral'],
  ['arrow', 'arrow'],
] as const;
export function oddRules(level: number) {
  if (!Number.isInteger(level) || level < 1) throw new Error('Invalid Odd One Out level');
  return {
    columns: level <= 2 ? 3 : level <= 5 ? 4 : level <= 10 ? 5 : 6,
    timeMs: Math.max(4000, 10000 - (level - 1) * 400),
  };
}
export function oddPuzzle(
  seed: string,
  round: number,
  level: number,
): { puzzle: OddPuzzle; answer: number } {
  const bytes = createHmac('sha256', seed).update(`odd-one-out:v1:${round}:${level}`).digest();
  // Early levels always use clear shapes, including retries after mistakes.
  const familyCount = level <= 2 ? 3 : level <= 5 ? 6 : pairs.length;
  const family = (round - 1 + (bytes[0] % familyCount)) % familyCount;
  const [a, b] = pairs[family];
  const reverse = bytes[1] % 2 === 0;
  const common: OddTile = { glyph: reverse ? a : b, rotation: 0 };
  const different: OddTile = {
    glyph: reverse ? b : a,
    rotation: family === 7 ? (level < 8 ? 90 : 45) : 0,
  };
  const rules = oddRules(level);
  const answer = bytes.readUInt32BE(2) % (rules.columns * rules.columns);
  return {
    puzzle: {
      ...rules,
      tiles: Array.from({ length: rules.columns ** 2 }, (_, i) => ({
        ...(i === answer ? different : common),
      })),
    },
    answer,
  };
}
/** Across five rounds one more correct answer always beats every possible speed bonus. */
export function oddScore(correct: boolean, elapsedMs: number, timeMs: number) {
  return correct ? 1000 + Math.floor(199 * Math.max(0, Math.min(1, 1 - elapsedMs / timeMs))) : 0;
}

/** V2 doubles the available speed range while retaining the 1,000-point correctness base. */
export function oddScoreV2(correct: boolean, elapsedMs: number, timeMs: number) {
  return correct ? 1000 + Math.floor(500 * Math.max(0,Math.min(1,1-elapsedMs/timeMs))) : 0;
}
