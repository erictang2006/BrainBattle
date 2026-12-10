import { createHmac } from 'node:crypto';
import { objectCategories, type MemoryObject } from '@brain/shared';

type Distractor = 'different' | 'obvious' | 'structural' | 'similar';
const levels = [
  [3, 4, 5, [100, 0, 0, 0]],
  [4, 5, 5, [85, 15, 0, 0]],
  [5, 6, 5, [70, 25, 5, 0]],
  [6, 7, 5, [58, 28, 14, 0]],
  [7, 8, 5, [45, 28, 22, 5]],
  [8, 8, 5, [36, 28, 27, 9]],
  [9, 10, 6, [26, 28, 30, 16]],
  [10, 10, 6, [20, 24, 34, 22]],
  [11, 12, 7, [14, 22, 36, 28]],
  [12, 12, 7, [10, 20, 36, 34]],
] as const;
const classes: readonly Distractor[] = ['different', 'obvious', 'structural', 'similar'];

export const objectMemoryTimings = {
  lives: 3,
  countdownMs: 3000,
  answerMs: 6000,
  correctMs: 120,
  wrongMs: 500,
  mixedLimitMs: 60_000,
  mixedLevels: 2,
} as const;

export function objectMemoryRules(level: number, mixed = false, version = 1) {
  if ((version !== 1 && version !== 2) || !Number.isSafeInteger(level) || level < 1)
    throw new Error('Invalid Object Memory rules');
  const [objects, questions, seconds, weights] = mixed
    ? level === 1 ? [5, 3, 5, levels[2][3]] : [7, 3, 5, levels[4][3]]
    : levels[Math.min(level, levels.length) - 1];
  return { objects, questions, memorizeMs: seconds * 1000, weights };
}

export function objectIdentity(object: MemoryObject) {
  return `${object.artworkVersion === 2 ? 'v2:' : ''}${object.category}:${object.color}:${object.detail}`;
}

const allVariants = objectCategories.flatMap(category =>
  [0, 1, 2, 3].flatMap(color => [0, 1, 2, 3].map(detail => ({ category, color, detail }))));
type Question = { object: MemoryObject; seen: boolean; distractor?: Distractor };

export function objectMemoryLevel(seed: string, level: number, mixed = false, version = 1) {
  const rules = objectMemoryRules(level, mixed, version);
  let block = 0;
  let entropy = Buffer.alloc(0);
  let offset = 0;
  const random = (size: number) => {
    const limit = Math.floor(2 ** 32 / size) * size;
    for (;;) {
      if (offset === entropy.length) {
        entropy = createHmac('sha256', seed)
          .update(`object-memory:v${version}:${mixed ? 'mixed' : 'standalone'}:${level}:${block++}`).digest();
        offset = 0;
      }
      const value = entropy.readUInt32BE(offset);
      offset += 4;
      if (value < limit) return value % size;
    }
  };
  function shuffled<T>(values: readonly T[]): T[] {
    const array = [...values];
    for (let i = array.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }
  const artwork = version === 2 ? { artworkVersion: 2 as const } : {};
  const collection = shuffled(objectCategories).slice(0, rules.objects).map(category => ({
    category, color: random(4), detail: random(4), ...artwork,
  }));
  const byCategory = new Map(collection.map(object => [object.category, object]));
  const positive = shuffled(collection);
  // Pools are disjoint by construction. Draw without replacement within a class.
  const pools: Record<Distractor, MemoryObject[]> = {
    different: [], obvious: [], structural: [], similar: [],
  };
  for (const original of allVariants) {
    const variant = { ...original, ...artwork };
    const learned = byCategory.get(variant.category);
    if (!learned) pools.different.push(variant);
    else if (variant.detail !== learned.detail) {
      if (variant.color !== learned.color) pools.obvious.push(variant);
      else if (Math.floor(variant.detail / 2) !== Math.floor(learned.detail / 2)) pools.structural.push(variant);
      else pools.similar.push(variant);
    }
  }
  let yesCount = 0;
  const questions: Question[] = [];
  for (let i = 0; i < rules.questions; i++) {
    // Independent draws avoid revealing a final answer through deck quotas.
    if (random(2) === 0) {
      questions.push({ object: positive[yesCount++ % positive.length], seen: true });
      continue;
    }
    const weights = rules.weights.map((weight, index) => pools[classes[index]].length ? weight : 0);
    let choice = random(weights.reduce<number>((total, weight) => total + weight, 0));
    const kind = classes.find((_, index) => {
      choice -= weights[index];
      return choice < 0;
    })!;
    const pool = pools[kind];
    questions.push({ object: pool.splice(random(pool.length), 1)[0], seen: false, distractor: kind });
  }
  return { collection, questions };
}
