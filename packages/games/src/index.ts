import { countingBoxesV7, countingBoxesV8 } from './counting-boxes.js';
export { countingBoxesV7, countingBoxesV8, readableColumnTops } from './counting-boxes.js';
import { ANSWER_MS, DISPLAY_MS, GAME_ID, type Puzzle, type RoundRules } from '@brain/shared';
export * from './visual-memory.js';

/** Pure rules only. Seed creation and clocks belong to the authoritative server. */
export interface MiniGame<PublicPuzzle, Answer> {
  id: string;
  version: number;
  generate(seed: string, round: number): { puzzle: PublicPuzzle; answer: Answer };
  score(expected: Answer, submitted: Answer | null, elapsedMs: number, round?: number): number;
  rules(round: number): RoundRules;
}
function random(seed: string) {
  let value = 2166136261;
  for (const char of seed) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return () => {
    value += 0x6d2b79f5;
    let n = Math.imul(value ^ (value >>> 15), 1 | value);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}
export const countingBoxes: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 1,
  rules: () => ({
    difficulty: 'classic',
    displayMs: DISPLAY_MS,
    answerMs: ANSWER_MS,
    feedbackMs: 0,
  }),
  generate(seed, round) {
    const rng = random(`${GAME_ID}:v1:${seed}:${round}`);
    const cubes: Puzzle['cubes'] = [];
    // A rising heightfield keeps every column top visible from the fixed front
    // camera. Hidden cubes can be inferred from support, rather than guessed.
    const size = round >= 4 ? 4 : 3;
    const heights: number[][] = Array.from({ length: size }, () => []);
    for (let x = 0; x < size; x++)
      for (let z = 0; z < size; z++) {
        const front = Math.max(x > 0 ? heights[x - 1][z] : 1, z > 0 ? heights[x][z - 1] : 1);
        const maxHeight = Math.min(4, 1 + Math.floor((x + z) / 2) + (round >= 3 ? 1 : 0));
        const height = Math.min(maxHeight, front + (rng() > 0.48 ? 1 : 0));
        heights[x][z] = height;
        for (let y = 0; y < height; y++) cubes.push({ x, y, z });
      }
    return { puzzle: { cubes }, answer: cubes.length };
  },
  score(expected, submitted, elapsedMs) {
    if (submitted !== expected || elapsedMs >= ANSWER_MS || elapsedMs < 0) return 0;
    return 1000 + Math.round(500 * (1 - elapsedMs / ANSWER_MS));
  },
};
// Published v2 balancing targets. Future changes require a new rules version.
export function countingBoxesV2Rules(round: number): RoundRules {
  if (!Number.isInteger(round) || round < 1 || round > 5) throw new Error('Invalid round');
  return round <= 2
    ? { difficulty: 'easy', displayMs: 3000, answerMs: 6000, feedbackMs: 1000, gridSize: 5 }
    : round <= 4
      ? { difficulty: 'medium', displayMs: 2500, answerMs: 6000, feedbackMs: 1000, gridSize: 5 }
      : { difficulty: 'hard', displayMs: 2000, answerMs: 5000, feedbackMs: 1000, gridSize: 5 };
}
export const countingBoxesV2: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 2,
  rules: countingBoxesV2Rules,
  generate(seed, round) {
    const rules = countingBoxesV2Rules(round);
    const rng = random(`${GAME_ID}:v2:${seed}:${round}`);
    const [minimum, maximum, maxHeight, stackChance] =
      rules.difficulty === 'easy'
        ? [3, 5, 2, 0.12]
        : rules.difficulty === 'medium'
          ? [6, 10, 3, 0.35]
          : [11, 16, 3, 0.45];
    const total = minimum + Math.floor(rng() * (maximum - minimum + 1));
    type Column = { x: number; z: number; height: number };
    let columns: Column[] = [];
    const visibleTops = (values: Column[]) =>
      values.every((back) =>
        values.every((front) => {
          const distance = back.x - front.x;
          return (
            distance <= 0 ||
            back.x - back.z !== front.x - front.z ||
            back.height + distance * 0.857 > front.height + 0.15
          );
        }),
      );
    for (let placed = 0; placed < total; placed++) {
      const ground: Column[] = [],
        stacks: Column[] = [];
      for (let x = 0; x < 5; x++)
        for (let z = 0; z < 5; z++) {
          const existing = columns.find((c) => c.x === x && c.z === z);
          if ((existing?.height ?? 0) >= maxHeight) continue;
          const candidate = { x, z, height: (existing?.height ?? 0) + 1 };
          const next = [...columns.filter((c) => c !== existing), candidate];
          if (visibleTops(next)) (existing ? stacks : ground).push(candidate);
        }
      const adjacent = ground.filter((c) =>
        columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) === 1),
      );
      const isolated = ground.filter(
        (c) => !columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) <= 1),
      );
      let choices = ground;
      if (stacks.length && rng() < stackChance) choices = stacks;
      else if (rules.difficulty === 'easy' && isolated.length && rng() < 0.7) choices = isolated;
      else if (adjacent.length && rng() < 0.55) choices = adjacent;
      if (!choices.length) choices = [...ground, ...stacks];
      if (!choices.length) throw new Error('Cannot place supported cube');
      const selected = choices[Math.floor(rng() * choices.length)];
      columns = [...columns.filter((c) => c.x !== selected.x || c.z !== selected.z), selected];
    }
    const cubes: Puzzle['cubes'] = [];
    for (const c of columns.sort((a, b) => a.x - b.x || a.z - b.z))
      for (let y = 0; y < c.height; y++) cubes.push({ x: c.x, y, z: c.z });
    return { puzzle: { cubes, gridSize: 5 }, answer: cubes.length };
  },
  score(expected, submitted, elapsedMs, round) {
    if (round === undefined) throw new Error('Round required for v2 scoring');
    const { answerMs } = countingBoxesV2Rules(round);
    if (submitted !== expected || elapsedMs < 0 || elapsedMs >= answerMs) return 0;
    return 1000 + Math.round(500 * (1 - elapsedMs / answerMs));
  },
};
// V3 preserves v2 geometry and viewing durations, with no answer deadline.
// answerMs is only the speed-bonus decay window when answerTimeLimit is false.
export const countingBoxesV3: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 3,
  generate: countingBoxesV2.generate,
  rules(round) {
    return { ...countingBoxesV2Rules(round), answerTimeLimit: false };
  },
  score(expected, submitted, elapsedMs, round) {
    if (round === undefined) throw new Error('Round required for v3 scoring');
    const { answerMs } = countingBoxesV2Rules(round);
    if (submitted !== expected || !Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
    return 1000 + Math.round(500 * Math.max(0, 1 - elapsedMs / answerMs));
  },
};
// Separate immutable format: 3 easy, 4 medium, 3 hard. Existing versions stay unchanged.
function tenRoundStage(round: number) {
  if (!Number.isInteger(round) || round < 1 || round > 10) throw new Error('Invalid round');
  return round <= 3 ? 1 : round <= 7 ? 3 : 5;
}
export const countingBoxesV4: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 4,
  rules: (round) => countingBoxesV3.rules(tenRoundStage(round)),
  generate: (seed, round) => countingBoxesV3.generate(`${seed}:v4:${round}`, tenRoundStage(round)),
  score(expected, submitted, elapsedMs, round) {
    if (round === undefined) throw new Error('Round required for v4 scoring');
    return countingBoxesV3.score(expected, submitted, elapsedMs, tenRoundStage(round));
  },
};
export const countingBoxesV5: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 5,
  rules(level) {
    if (!Number.isInteger(level) || level < 1 || level > 30) throw new Error('Invalid level');
    return {
      difficulty: level < 3 ? 'easy' : level < 6 ? 'medium' : 'hard',
      gridSize: level === 1 ? 4 : level < 5 ? 5 : 6,
      displayMs: Math.min(8000, 4000 + level * 150),
      answerMs: 30000,
      feedbackMs: 4000,
    };
  },
  generate(seed, round) {
    const rules = countingBoxesV5.rules(round);
    const rng = random(`${GAME_ID}:v5:${seed}:${round}`);
    const minimum = [5, 8, 11, 15, 18, 22, 25][Math.min(round, 7) - 1] + Math.max(0, round - 7) * 3;
    const maximum = minimum + (round < 3 ? 2 : round < 5 ? 4 : 5);
    const maxHeight = Math.min(5, 2 + Math.floor(round / 3)),
      stackChance = Math.min(0.7, 0.3 + round * 0.03);
    const floor = Number(seed.match(/:minimum=(\d+)$/)?.[1] ?? 0);
    const total = Math.max(
      minimum + Math.floor(rng() * (maximum - minimum + 1)),
      Math.min(maximum, floor),
    );
    type Column = { x: number; z: number; height: number };
    let columns: Column[] = [];
    const visibleTops = (values: Column[]) =>
      values.every((back) =>
        values.every((front) => {
          const distance = back.x - front.x;
          return (
            distance <= 0 ||
            back.x - back.z !== front.x - front.z ||
            back.height + distance * 0.857 > front.height + 0.15
          );
        }),
      );
    for (let placed = 0; placed < total; placed++) {
      const ground: Column[] = [],
        stacks: Column[] = [];
      for (let x = 0; x < rules.gridSize!; x++)
        for (let z = 0; z < rules.gridSize!; z++) {
          const existing = columns.find((c) => c.x === x && c.z === z);
          if ((existing?.height ?? 0) >= maxHeight) continue;
          const candidate = { x, z, height: (existing?.height ?? 0) + 1 };
          const next = [...columns.filter((c) => c !== existing), candidate];
          if (visibleTops(next)) (existing ? stacks : ground).push(candidate);
        }
      const adjacent = ground.filter((c) =>
        columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) === 1),
      );
      const isolated = ground.filter(
        (c) => !columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) <= 1),
      );
      let choices = ground;
      if (stacks.length && rng() < stackChance) choices = stacks;
      else if (rules.difficulty === 'easy' && isolated.length && rng() < 0.7) choices = isolated;
      else if (adjacent.length && rng() < 0.55) choices = adjacent;
      if (!choices.length) choices = [...ground, ...stacks];
      if (!choices.length) {
        const size = rules.gridSize!,
          cubes: Puzzle['cubes'] = [];
        const cells = Array.from({ length: size * size }, (_, i) => ({
          x: i % size,
          z: Math.floor(i / size),
          tie: rng(),
        })).sort((a, b) => b.x + b.z - a.x - a.z || a.tie - b.tie);
        let remaining = total;
        for (const cell of cells) {
          const height = Math.min(maxHeight, remaining);
          for (let y = 0; y < height; y++) cubes.push({ x: cell.x, z: cell.z, y });
          remaining -= height;
          if (!remaining) break;
        }
        return { puzzle: { cubes, gridSize: size }, answer: total };
      }
      const selected = choices[Math.floor(rng() * choices.length)];
      columns = [...columns.filter((c) => c.x !== selected.x || c.z !== selected.z), selected];
    }
    const cubes: Puzzle['cubes'] = [];
    for (const c of columns.sort((a, b) => a.x - b.x || a.z - b.z))
      for (let y = 0; y < c.height; y++) cubes.push({ x: c.x, y, z: c.z });
    return { puzzle: { cubes, gridSize: rules.gridSize }, answer: cubes.length };
  },
  score(expected, submitted) {
    return expected === submitted ? 1 : 0;
  },
};

export const countingBoxesV6: MiniGame<Puzzle, number> = {
  id: GAME_ID,
  version: 6,
  rules(level) {
    if (!Number.isInteger(level) || level < 1 || level > 30) throw new Error('Invalid level');
    return {
      difficulty: level < 4 ? 'easy' : level < 8 ? 'medium' : 'hard',
      gridSize: level <= 3 ? 4 : level <= 7 ? 5 : 6,
      displayMs: level <= 3 ? 4000 : level <= 5 ? 5000 : level <= 7 ? 6000 : level === 8 ? 7000 : 8000,
      answerMs: 30000,
      feedbackMs: 14000,
    };
  },
  generate(seed, round) {
    const rules = countingBoxesV6.rules(round);
    const rng = random(`${GAME_ID}:v6:${seed}:${round}`);
    const minimum = [3, 5, 6, 8, 10, 12, 14, 16, 19][Math.min(round, 9) - 1] + Math.max(0, round - 9) * 2;
    const maximum = minimum + [2, 2, 3, 3, 3, 4, 4, 5, 5][Math.min(round, 9) - 1];
    const maxHeight = Math.min(4, 2 + Math.floor((round - 1) / 5)),
      stackChance = Math.min(0.6, 0.22 + round * 0.025);
    const floor = Number(seed.match(/:minimum=(\d+)$/)?.[1] ?? 0);
    const total = Math.max(
      minimum + Math.floor(rng() * (maximum - minimum + 1)),
      Math.min(maximum, floor),
    );
    type Column = { x: number; z: number; height: number };
    let columns: Column[] = [];
    const visibleTops = (values: Column[]) =>
      values.every((back) =>
        values.every((front) => {
          const distance = back.x - front.x;
          return (
            distance <= 0 ||
            back.x - back.z !== front.x - front.z ||
            back.height + distance * 0.857 > front.height + 0.15
          );
        }),
      );
    for (let placed = 0; placed < total; placed++) {
      const ground: Column[] = [],
        stacks: Column[] = [];
      for (let x = 0; x < rules.gridSize!; x++)
        for (let z = 0; z < rules.gridSize!; z++) {
          const existing = columns.find((c) => c.x === x && c.z === z);
          if ((existing?.height ?? 0) >= maxHeight) continue;
          const candidate = { x, z, height: (existing?.height ?? 0) + 1 };
          const next = [...columns.filter((c) => c !== existing), candidate];
          if (visibleTops(next)) (existing ? stacks : ground).push(candidate);
        }
      const adjacent = ground.filter((c) =>
        columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) === 1),
      );
      const isolated = ground.filter(
        (c) => !columns.some((p) => Math.abs(c.x - p.x) + Math.abs(c.z - p.z) <= 1),
      );
      let choices = ground;
      if (stacks.length && rng() < stackChance) choices = stacks;
      else if (rules.difficulty === 'easy' && isolated.length && rng() < 0.7) choices = isolated;
      else if (adjacent.length && rng() < 0.55) choices = adjacent;
      if (!choices.length) choices = [...ground, ...stacks];
      if (!choices.length) {
        const size = rules.gridSize!,
          cubes: Puzzle['cubes'] = [];
        const cells = Array.from({ length: size * size }, (_, i) => ({
          x: i % size,
          z: Math.floor(i / size),
          tie: rng(),
        })).sort((a, b) => b.x + b.z - a.x - a.z || a.tie - b.tie);
        let remaining = total;
        for (const cell of cells) {
          const height = Math.min(maxHeight, remaining);
          for (let y = 0; y < height; y++) cubes.push({ x: cell.x, z: cell.z, y });
          remaining -= height;
          if (!remaining) break;
        }
        return { puzzle: { cubes, gridSize: size }, answer: total };
      }
      const selected = choices[Math.floor(rng() * choices.length)];
      columns = [...columns.filter((c) => c.x !== selected.x || c.z !== selected.z), selected];
    }
    const cubes: Puzzle['cubes'] = [];
    for (const c of columns.sort((a, b) => a.x - b.x || a.z - b.z))
      for (let y = 0; y < c.height; y++) cubes.push({ x: c.x, y, z: c.z });
    return { puzzle: { cubes, gridSize: rules.gridSize }, answer: cubes.length };
  },
  score(expected, submitted) {
    return expected === submitted ? 1 : 0;
  },
};

const registry = new Map<string, MiniGame<Puzzle, number>>([
  [`${GAME_ID}@1`, countingBoxes],
  [`${GAME_ID}@2`, countingBoxesV2],
  [`${GAME_ID}@3`, countingBoxesV3],
  [`${GAME_ID}@4`, countingBoxesV4],
  [`${GAME_ID}@5`, countingBoxesV5],
  [`${GAME_ID}@6`, countingBoxesV6],
  [`${GAME_ID}@7`, countingBoxesV7],
  [`${GAME_ID}@8`, countingBoxesV8],
]);
export function getGame(id: string, version: number) {
  const game = registry.get(`${id}@${version}`);
  if (!game) throw new Error(`Unsupported game rules: ${id}@${version}`);
  return game;
}

export * from './number-memory.js';

export * from './reaction-time.js';
export * from './odd-one-out.js';
export * from './quick-math.js';
export * from './object-memory.js';
