import type { Puzzle } from '@brain/shared';
import type { MiniGame } from './index.js';

const bands = [[4,5],[6,7],[8,9],[10,11],[12,13],[14,15],[16,18],[19,21],[22,24],[25,27]];
/** Stable orthographic camera coefficients, also used by the native renderer. */
export const CUBE_COLUMN_SPACING = 1.4;
type Column = { x: number; z: number; height: number };

function readablePair(a: Column, b: Column, risePerStep: number) {
  if (a.x === b.x || a.x - a.z !== b.x - b.z) return true;
  const [back, front] = a.x > b.x ? [a, b] : [b, a];
  return back.height + (back.x - front.x) * risePerStep > front.height + 0.5;
}

export function readableColumnTops(columns: Column[], spacing = CUBE_COLUMN_SPACING) {
  const risePerStep = 2 * 0.366508 * spacing / 0.855186;
  return columns.every((column, index) => {
    for (let other = index + 1; other < columns.length; other++)
      if (!readablePair(column, columns[other], risePerStep)) return false;
    return true;
  });
}

const connectedRisePerStep = 2 * 0.366508 / 0.855186;
// Each accepted v8 arrangement is readable, so only pairs involving the changed column can fail.
function readablePlacement(columns: Column[], placement: Column, replaced?: Column) {
  return columns.every(column => column === replaced || readablePair(placement, column, connectedRisePerStep));
}
function random(seed: string) {
  let n = 2166136261;
  for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return () => { n += 0x6d2b79f5; let t = Math.imul(n ^ n >>> 15, 1 | n); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** V7 deliberately spreads occupied cells before adding modest supported stacks. */
export const countingBoxesV7: MiniGame<Puzzle, number> = {
  id: 'counting-boxes', version: 7,
  rules(level) {
    if (!Number.isInteger(level) || level < 1 || level > 30) throw new Error('Invalid level');
    const displayMs = [2000,2000,2500,3000,3000,3500,4000,4000,4500,5000][level-1] ?? Math.min(6000,5000+(level-10)*100);
    return { difficulty: level <= 3 ? 'easy' : level <= 7 ? 'medium' : 'hard',
      gridSize: level <= 3 ? 4 : level <= 6 ? 5 : level <= 12 ? 6 : level <= 20 ? 7 : 8,
      displayMs, answerMs: 30000, feedbackMs: 8500 };
  },
  generate(seed, level) {
    const rng = random(`counting-boxes:v7:${seed}:${level}`), rules = this.rules(level);
    const [min,max] = bands[level-1] ?? [28+(level-11)*2,30+(level-11)*2];
    const floor = Number(seed.match(/:minimum=(\d+)$/)?.[1] ?? 0);
    const total = Math.max(min+Math.floor(rng()*(max-min+1)),Math.min(max,floor));
    const size = rules.gridSize!, maxHeight = level <= 3 ? 2 : 3;
    const extra = level <= 3 ? (rng()<0.45 ? 1 : 0) : Math.floor(total*(level < 8 ? 0.17 : 0.23));
    const occupied = Math.min(size*size,total-extra);
    const cells = Array.from({length:size*size},(_,i)=>({x:i%size,z:Math.floor(i/size),tie:rng()}));
    const columns: {x:number;z:number;height:number}[] = [];
    while(columns.length < occupied) {
      const remaining = cells.filter(c=>!columns.some(p=>p.x===c.x&&p.z===c.z));
      const separated = remaining.filter(c=>!columns.some(p=>Math.abs(p.x-c.x)+Math.abs(p.z-c.z)<=1));
      const adjacent = remaining.filter(c=>columns.some(p=>Math.abs(p.x-c.x)+Math.abs(p.z-c.z)===1));
      const choices = separated.length && rng()<0.42 ? separated : adjacent.length&&rng()<0.55 ? adjacent : remaining;
      const chosen = choices[Math.floor(rng()*choices.length)];
      columns.push({x:chosen.x,z:chosen.z,height:1});
    }
    let placed = occupied;
    while(placed < total) {
      const candidates = columns.filter(c=>c.height<maxHeight && readableColumnTops(columns.map(p=>p===c?{...p,height:p.height+1}:p)))
        .sort((a,b)=>b.x+b.z-a.x-a.z || cells.find(c=>c.x===a.x&&c.z===a.z)!.tie-cells.find(c=>c.x===b.x&&c.z===b.z)!.tie);
      // Prefer two-high stacks; introduce a few third-layer cubes only in later puzzles.
      const low = candidates.filter(c=>c.height===1);
      const choices = low.length && (level<8||rng()<0.85) ? low : candidates;
      if (choices.length) choices[Math.floor(rng()*Math.min(choices.length,Math.max(2,Math.ceil(choices.length/2))))].height++;
      else {
        const cell=cells.find(c=>!columns.some(p=>p.x===c.x&&p.z===c.z) && readableColumnTops([...columns,{...c,height:1}]));
        if(!cell) throw new Error('Readable cube capacity exceeded');
        columns.push({x:cell.x,z:cell.z,height:1});
      }
      placed++;
    }
    const cubes: Puzzle['cubes'] = [];
    for(const p of columns.sort((a,b)=>a.x-b.x||a.z-b.z)) for(let y=0;y<p.height;y++) cubes.push({x:p.x,y,z:p.z});
    return { puzzle:{cubes,gridSize:size,columnSpacing:CUBE_COLUMN_SPACING},answer:cubes.length };
  },
  score: (expected,submitted)=>expected===submitted?1:0,
};

/** Grow only through face-adjacent floor cells. V7 remains reproducible for saved rooms. */
export const countingBoxesV8: MiniGame<Puzzle, number> = {
  id: 'counting-boxes', version: 8,
  rules: countingBoxesV7.rules,
  generate(seed, level) {
    const rng = random(`counting-boxes:v8:${seed}:${level}`);
    const rules = this.rules(level), size = rules.gridSize!;
    const [min, max] = bands[level - 1] ?? [28 + (level - 11) * 2, 30 + (level - 11) * 2];
    const minimum = Number(seed.match(/:minimum=(\d+)$/)?.[1] ?? 0);
    const total = Math.max(min + Math.floor(rng() * (max - min + 1)), Math.min(max, minimum));
    const extra = level <= 3 ? (rng() < 0.45 ? 1 : 0) : Math.floor(total * (level < 8 ? 0.17 : 0.23));
    const columns = [{ x: Math.floor(rng() * size), z: Math.floor(rng() * size), height: 1 }];
    const occupied = new Set([`${columns[0].x}:${columns[0].z}`]);
    const grow = () => {
      const frontier = new Map<string, { x: number; z: number; height: number }>();
      for (const column of columns) for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const x = column.x + dx, z = column.z + dz, key = `${x}:${z}`;
        if (x >= 0 && x < size && z >= 0 && z < size && !occupied.has(key) && !frontier.has(key)) {
          const next = { x, z, height: 1 };
          if (readablePlacement(columns, next)) frontier.set(key, next);
        }
      }
      const choices = [...frontier.values()];
      if (!choices.length) return false;
      // Random frontier growth permits branches, concavities and L-shaped footprints.
      const next = choices[Math.floor(rng() * choices.length)];
      columns.push(next); occupied.add(`${next.x}:${next.z}`);
      return true;
    };
    while (columns.length < total - extra) {
      if (!grow()) throw new Error('Connected footprint capacity exceeded');
    }
    for (let placed = columns.length; placed < total; placed++) {
      const candidates = columns.filter(column => column.height < (level <= 3 ? 2 : 3)
        && readablePlacement(columns, { ...column, height: column.height + 1 }, column));
      const low = candidates.filter(c => c.height === 1);
      const choices = low.length && (level < 8 || rng() < 0.85) ? low : candidates;
      if (choices.length) choices[Math.floor(rng() * choices.length)].height++;
      else if (!grow()) throw new Error('Connected cube capacity exceeded');
    }
    const cubes = columns.sort((a, b) => a.x - b.x || a.z - b.z)
      .flatMap(c => Array.from({ length: c.height }, (_, y) => ({ x: c.x, y, z: c.z })));
    return { puzzle: { cubes, gridSize: size, columnSpacing: 1 }, answer: cubes.length };
  },
  score: countingBoxesV7.score,
};
