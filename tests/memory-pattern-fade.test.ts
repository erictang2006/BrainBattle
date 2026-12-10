import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '@brain/db';
import { visualMemoryRules } from '@brain/games';
import { startMemory, advanceMemory, tapMemory, memoryView } from '../apps/api/src/visual-memory.js';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';

it('adds fade windows around the full existing memorization interval for Solo and shared levels', () => {
  for (const shared of [false, true]) {
    const state = startMemory(shared ? ['a', 'b'] : ['a'], 0, !shared, shared, true);
    for (const level of [1, 3, 47, 100]) {
      if (level !== 1) {
        // Solo's unlimited progression retains its shorter high-level display rules.
        if (shared) continue;
        Object.assign(state.players[0], { level: level - 1, phase: 'cleared', nextAt: 0 });
        advanceMemory(state, 10000 + level * 10000);
      }
      for (const p of state.players) {
        expect(p.fullyVisibleAt! - p.startsAt).toBe(350);
        expect(p.fadeOutAt! - p.fullyVisibleAt!).toBe(visualMemoryRules(level).displayMs);
        expect(p.displayUntil - p.fadeOutAt!).toBe(250);
      }
      if (shared) expect(state.deadline! - state.players[0].displayUntil).toBe(30000);
    }
  }
});

it('locks input throughout both fades and withholds recall patterns without changing success reviews', () => {
  const state = startMemory(['a', 'b'], 0, false, true, true);
  const p = state.players[0];
  const pattern = memoryView(state).players[0].highlighted!;
  for (const time of [p.startsAt, p.fullyVisibleAt!, p.fadeOutAt!, p.displayUntil - 1]) {
    advanceMemory(state, time);
    for (const id of ['a', 'b']) tapMemory(state, id, pattern[0], time);
    expect(state.players.every(player => player.correct.length === 0)).toBe(true);
    expect(memoryView(state).players[0].highlighted).toEqual(pattern);
  }
  advanceMemory(state, p.displayUntil);
  expect(memoryView(state).players.every(player => !player.highlighted)).toBe(true);
  for (const id of ['a', 'b']) for (const tile of pattern) tapMemory(state, id, tile, p.displayUntil);
  advanceMemory(state, p.displayUntil);
  expect(state.reveal!.nextAt - p.displayUntil).toBe(2000);
  const next = state.reveal!.nextAt;
  advanceMemory(state, next);
  expect(state.players.every(player => player.level === 2 && player.startsAt === next + 1000)).toBe(true);
  expect(state.players.every(player => player.fadeOutAt! - player.fullyVisibleAt! === 1500)).toBe(true);
});

it('keeps old saved refined-room clocks unchanged when the persisted fade opt-in is absent', () => {
  const state = startMemory(['a', 'b'], 0, false, true, true);
  delete state.patternFade;
  for (const p of state.players) {
    delete p.fullyVisibleAt; delete p.fadeOutAt;
    p.displayUntil = p.startsAt + 1500;
  }
  const pattern = memoryView(state).players[0].highlighted!;
  const time = state.players[0].displayUntil;
  advanceMemory(state, time);
  for (const id of ['a', 'b']) for (const tile of pattern) tapMemory(state, id, tile, time);
  advanceMemory(state, time); advanceMemory(state, state.reveal!.nextAt);
  for (const p of state.players) {
    expect(p.fullyVisibleAt).toBeUndefined(); expect(p.fadeOutAt).toBeUndefined();
    expect(p.displayUntil - p.startsAt).toBe(1500);
  }
});

it('retains both fade windows on automatic heart-loss retries without changing the six-second review', () => {
  const state = startMemory(['a', 'b'], 0, false, true, true);
  const pattern = memoryView(state).players[0].highlighted!;
  const wrong = Array.from({ length: 9 }, (_, i) => i).filter(i => !pattern.includes(i)).slice(0, 3);
  const time = state.players[0].displayUntil;
  advanceMemory(state, time);
  for (const id of ['a', 'b']) for (const tile of wrong) tapMemory(state, id, tile, time);
  advanceMemory(state, time);
  expect(state.reveal!.nextAt - time).toBe(6000);
  advanceMemory(state, state.reveal!.nextAt);
  expect(state.players.every(p => p.lives === 2 && p.level === 1 && p.attempt === 2)).toBe(true);
  expect(state.players.every(p => p.fullyVisibleAt === p.startsAt + 350 && p.displayUntil === p.startsAt + 2100)).toBe(true);
});

it('uses identical authoritative fade schedules in new Solo, two/eight-player Friends and Mixed rooms', async () => {
  const database = await openDatabase(); let now = 1800000000000;
  try {
    const games = new GameService(database.db, 'http://localhost:3000', () => now);
    const live = new LiveService(database.db, () => now);
    const ids = Array.from({ length: 8 }, () => randomUUID());
    for (const id of ids) await games.profile(id);
    const solo = await live.create(ids[0], { format: 'visual-memory', solo: true, experienceVersion: 4 });
    expect(solo.memory!.players[0].fullyVisibleAt).toBe(solo.memory!.startsAt + 350);
    for (const [format, count] of [['visual-memory', 2], ['visual-memory', 8], ['mixed-battle', 2]] as const) {
      let room = await live.create(ids[0], { format, experienceVersion: 4 });
      for (const id of ids.slice(0, count)) {
        if (id !== ids[0]) await live.join(room.code, id, 4);
        await live.watch(room.code, id, `${format}-${count}-${id}`);
        await live.command(room.code, id, { action: 'ready', ready: true, matchNumber: 1 });
      }
      room = await live.command(room.code, ids[0], { action: 'start', matchNumber: 1 });
      for (let i = 0; !room.memory && i < 150; i++) { now += 500; room = await live.view(room.code, ids[0]); }
      expect(room.memory).toBeDefined();
      const clocks = room.memory!.players.map(p => [p.startsAt, p.fullyVisibleAt, p.fadeOutAt, p.displayUntil]);
      expect(clocks.every(clock => JSON.stringify(clock) === JSON.stringify(clocks[0]))).toBe(true);
      expect(clocks[0][3]! - clocks[0][0]!).toBe(2100);
      expect(room.memory!.deadline! - clocks[0][3]!).toBe(30000);
    }
  } finally { await database.close(); }
});

it('restores the original fade-out and recall boundary after an actual database restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-pattern-fade-'));
  let database = await openDatabase({ directory: join(directory, 'postgres') });
  let now = 1800000000000;
  try {
    const games = new GameService(database.db, 'http://localhost:3000', () => now);
    const id = randomUUID(); await games.profile(id);
    const room = await new LiveService(database.db, () => now).create(id, { format: 'visual-memory', solo: true, experienceVersion: 4 });
    const original = room.memory!.players[0];
    now = original.fadeOutAt! + 125;
    await database.close(); database = await openDatabase({ directory: join(directory, 'postgres') });
    const live = new LiveService(database.db, () => now);
    const restored = (await live.view(room.code, id)).memory!.players[0];
    expect(restored.phase).toBe('display');
    expect([restored.fullyVisibleAt, restored.fadeOutAt, restored.displayUntil]).toEqual([original.fullyVisibleAt, original.fadeOutAt, original.displayUntil]);
    expect(restored.highlighted).toEqual(original.highlighted);
    now = original.displayUntil;
    const recall = (await live.view(room.code, id)).memory!.players[0];
    expect(recall.phase).toBe('recall'); expect(recall.highlighted).toBeUndefined(); expect(recall.lives).toBe(3);
  } finally { await database.close(); await rm(directory, { recursive: true, force: true }); }
});

it('keeps the exact settled board private while v10 uses one four-second review and v9 keeps three seconds', () => {
  for (const delay of [undefined, 4000]) {
    for (const shared of [false, true]) {
      const ids = shared ? ['a', 'b'] : ['a'];
      const state = startMemory(ids, 0, !shared, shared, true, true, true, delay);
      const p = state.players[0];
      advanceMemory(state, p.startsAt);
      const pattern = memoryView(state).players[0].highlighted!;
      const now = p.displayUntil;
      advanceMemory(state, now);
      for (const tile of pattern) tapMemory(state, 'a', tile, now);
      if (shared) {
        expect(advanceMemory(state, now)).toBe(false);
        expect(state.reveal).toBeUndefined();
        const view = memoryView(state);
        expect(view.players[0].correct).toEqual(pattern);
        expect(view.players[0].highlighted).toBeUndefined();
        expect(view.players[1].highlighted).toBeUndefined();
        for (const tile of pattern) tapMemory(state, 'b', tile, now);
        advanceMemory(state, now);
      }
      const nextAt = shared ? state.reveal!.nextAt : p.nextAt!;
      expect(nextAt - now).toBe(delay ?? 3000);
      advanceMemory(state, nextAt - 1);
      expect(p.level).toBe(1);
      advanceMemory(state, nextAt);
      expect(p.level).toBe(2);
      expect(p.startsAt).toBe(nextAt);
      expect(p.correct).toEqual([]);
    }
  }
});

it('does not let a v10 four-second review run past the Mixed stage bound', () => {
  const state = startMemory(['a', 'b'], 0, false, true, true, true, true, 4000);
  state.endsAt = state.startsAt + 45_000;
  let elapsed = state.startsAt;
  for (let turn = 0; turn < 12 && !state.finished; turn++) {
    const player = state.players[0];
    advanceMemory(state, player.startsAt);
    const pattern = memoryView(state).players[0].highlighted!;
    elapsed = Math.min(player.displayUntil, state.endsAt);
    if (advanceMemory(state, elapsed)) break;
    for (const id of ['a', 'b']) for (const tile of pattern) tapMemory(state, id, tile, elapsed);
    advanceMemory(state, elapsed);
    elapsed = state.reveal!.nextAt;
    expect(elapsed).toBeLessThanOrEqual(state.endsAt);
    advanceMemory(state, elapsed);
  }
  expect(state.finished).toBe(true);
  expect(elapsed).toBe(state.endsAt);
});
