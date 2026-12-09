import { expect, it } from 'vitest';
import { getGame } from '@brain/games';
import { startBoxes, advanceBoxes, submitBoxes, boxesRound } from '../apps/api/src/box-survival.js';
import {
  startNumberMemory,
  advanceNumberMemory,
  submitNumberMemory,
  numberMemoryView,
} from '../apps/api/src/number-memory.js';
import {
  startReaction,
  advanceReaction,
  submitReaction,
  reactionView,
} from '../apps/api/src/reaction-time.js';
import { randomUUID } from 'node:crypto';
it('generates supported irregular 4/5/6 grids with exact counts across progressive levels', () => {
  const e = getGame('counting-boxes', 5);
  for (let level = 1; level <= 30; level++)
    for (let seed = 0; seed < 5; seed++) {
      const { puzzle, answer } = e.generate('test' + seed, level);
      expect(answer).toBe(puzzle.cubes.length);
      expect(new Set(puzzle.cubes.map((c) => `${c.x}:${c.y}:${c.z}`)).size).toBe(answer);
      expect(puzzle.gridSize).toBe(level === 1 ? 4 : level < 5 ? 5 : 6);
      for (const c of puzzle.cubes) {
        expect(c.x).toBeLessThan(puzzle.gridSize!);
        if (c.y > 0) expect(puzzle.cubes).toContainEqual({ ...c, y: c.y - 1 });
      }
      if (level === 1) expect(answer).toBeGreaterThanOrEqual(5);
      if (level === 2) expect(answer).toBeGreaterThanOrEqual(8);
    }
});
it('locks shared cube reveals, eliminates together, rejects spectators and preserves ties', () => {
  const s = startBoxes(['a', 'b', 'c'], 0, false);
  const answer = getGame('counting-boxes', 5).generate(s.seed, 1).answer;
  submitBoxes(s, 'a', 1, answer, s.displayUntil);
  advanceBoxes(s, s.displayUntil);
  expect(boxesRound(s, s.displayUntil).reveal).toBeUndefined();
  for (const id of ['b', 'c']) submitBoxes(s, id, 0 + 1, 0, s.displayUntil);
  expect(advanceBoxes(s, s.displayUntil)).toBe(true);
  expect(s.players.map((p) => p.completedLevel)).toEqual([1, 0, 0]);
  const tie = startBoxes(['a', 'b'], 0, false);
  advanceBoxes(tie, tie.deadline);
  expect(tie.finished).toBe(true);
  expect(tie.players.every((p) => p.completedLevel === 0)).toBe(true);
});
it('continues well beyond five cube levels and restores fresh future schedules after delay', () => {
  const s = startBoxes(['a', 'b'], 0, false);
  for (let level = 1; level <= 7; level++) {
    const answer = getGame('counting-boxes', 5).generate(s.seed, level).answer;
    for (const id of ['a', 'b']) submitBoxes(s, id, level, answer, s.displayUntil);
    advanceBoxes(s, s.displayUntil);
    expect(s.finished).toBe(false);
    const now = s.nextAt! + 500;
    advanceBoxes(s, now);
    expect(s.startsAt).toBeGreaterThan(now);
  }
  expect(s.level).toBe(8);
});
it('shares number answers only at the barrier, pauses before survival victory and keeps solo timing', () => {
  const s = startNumberMemory(['a', 'b', 'c'], 0, false, true);
  advanceNumberMemory(s, s.startsAt);
  const number = numberMemoryView(s).players[0].number!;
  const t = s.players[0].displayUntil;
  advanceNumberMemory(s, t);
  submitNumberMemory(s, 'a', 1, number, randomUUID(), t);
  submitNumberMemory(s, 'b', 1, '0', randomUUID(), t);
  advanceNumberMemory(s, t);
  expect(numberMemoryView(s).reveal).toBeUndefined();
  expect(numberMemoryView(s).players[1].correctNumber).toBeUndefined();
  submitNumberMemory(s, 'c', 1, '0', randomUUID(), t);
  expect(advanceNumberMemory(s, t)).toBe(false);
  expect(numberMemoryView(s).reveal?.players).toHaveLength(3);
  expect(advanceNumberMemory(s, t + 3999)).toBe(false);
  expect(advanceNumberMemory(s, t + 4000)).toBe(true);
  const solo = startNumberMemory(['a'], 0, true);
  expect(solo.endsAt).toBeNull();
});
it('authorizes identical future green moments, gates attempts and uses local durations', () => {
  const s = startReaction(['a', 'b'], 0, false, true);
  const [a, b] = s.players;
  expect(a.active!.greenAt).toBe(b.active!.greenAt);
  expect(a.active!.waitMs).toBe(b.active!.waitMs);
  const green = a.active!.greenAt!;
  submitReaction(
    s,
    'a',
    {
      action: 'reaction-submit',
      attempt: 1,
      token: a.active!.token,
      submissionId: randomUUID(),
      outcome: 'reaction',
      reactionMs: 180,
    },
    green + 180,
  );
  advanceReaction(s, green + 180);
  expect(a.active).toBeUndefined();
  expect(b.active!.attempt).toBe(1);
  submitReaction(
    s,
    'b',
    {
      action: 'reaction-submit',
      attempt: 1,
      token: b.active!.token,
      submissionId: randomUUID(),
      outcome: 'early',
      reactionMs: null,
    },
    green + 200,
  );
  advanceReaction(s, green + 200);
  advanceReaction(s, green + 2200);
  expect(a.active!.attempt).toBe(2);
  expect(a.active!.greenAt).toBe(b.active!.greenAt);
  expect(reactionView(s).players[0].attempts![0].milliseconds).toBe(180);
});
it('runs versioned rooms and preserves legacy formats, spectators, rematches and solo history', async () => {
  const { openDatabase } = await import('@brain/db');
  const { GameService } = await import('../apps/api/src/service.js');
  const { LiveService } = await import('../apps/api/src/live-service.js');
  const db = await openDatabase();
  let now = 1800000000000;
  try {
    const game = new GameService(db.db, 'http://localhost:3000', () => now),
      live = new LiveService(db.db, () => now);
    const ids = Array.from({ length: 8 }, () => randomUUID());
    for (const id of ids) await game.profile(id);
    for (const format of ['counting-boxes', 'number-memory', 'reaction-time'] as const) {
      let s = await live.create(ids[0], {
        format,
        mode: 'party',
        capacity: 8,
        experienceVersion: 2,
      });
      for (const id of ids) {
        if (id !== ids[0]) await live.join(s.code, id);
        await live.watch(s.code, id, id);
        await live.command(s.code, id, { action: 'ready', ready: true });
      }
      s = await live.command(s.code, ids[0], { action: 'start' });
      if (format === 'counting-boxes') {
        await expect(
          live.command(s.code, ids[0], {
            action: 'submit',
            round: 1,
            answer: 0,
            submissionId: randomUUID(),
          }),
        ).rejects.toThrow('cubes disappear');
        const answer = s.round!.puzzle!.cubes.length;
        now = s.round!.displayUntil;
        for (const [i, id] of ids.entries())
          s = await live.command(s.code, id, {
            action: 'submit',
            round: 1,
            answer: i < 2 ? answer : 0,
            submissionId: randomUUID(),
          });
        expect(s.survival!.players.filter((p) => !p.eliminated)).toHaveLength(2);
        expect(s.round!.reveal).toBeDefined();
        now = s.nextAt!;
        s = await live.view(s.code, ids[7]);
        const original = s.round!.displayUntil;
        now = original;
        const ignored = await live.command(s.code, ids[7], {
          action: 'submit',
          round: 2,
          answer: 0,
          submissionId: randomUUID(),
        });
        expect(ignored.round!.submitted).not.toContain(ids[7]);
        for (const id of ids.slice(0, 2))
          s = await live.command(s.code, id, {
            action: 'submit',
            round: 2,
            answer: 0,
            submissionId: randomUUID(),
          });
        expect(s.status).toBe('completed');
        expect(s.standings.filter((p) => p.rank === 1)).toHaveLength(2);
        const r = await live.command(s.code, ids[0], { action: 'rematch' });
        expect((await live.join(r.rematchCode!, ids[1])).status).toBe('lobby');
      } else if (format === 'number-memory') {
        now = s.numberMemory!.players[0].displayUntil;
        for (const id of ids)
          s = await live.command(s.code, id, {
            action: 'number-submit',
            level: 1,
            answer: '0',
            submissionId: randomUUID(),
          });
        expect(s.numberMemory!.reveal!.players).toHaveLength(8);
        now += 4000;
        s = await live.view(s.code, ids[0]);
        expect(s.status).toBe('completed');
        expect(s.standings.every((p) => p.rank === 1)).toBe(true);
      } else {
        const green = s.reaction!.players[0].active!.greenAt!;
        for (const id of ids) {
          const own = await live.view(s.code, id);
          expect(own.reaction!.players.find((p) => p.playerId === id)!.active!.greenAt).toBe(green);
        }
        now += 130000;
        s = await live.view(s.code, ids[0]);
        expect(s.status).toBe('completed');
      }
    }
    const old = await live.create(ids[0]);
    expect(old.survival).toBeUndefined();
    const solo = await live.create(ids[0], {
      format: 'counting-boxes',
      solo: true,
      experienceVersion: 2,
    });
    expect(solo.survival).toBeDefined();
    expect((await live.boxesHistory(ids[0])).games.length).toBeGreaterThan(0);
  } finally {
    await db.close();
  }
});
it('keeps new Mixed Battle bounded and resets elimination between games', async () => {
  const { openDatabase } = await import('@brain/db');
  const { GameService } = await import('../apps/api/src/service.js');
  const { LiveService } = await import('../apps/api/src/live-service.js');
  const db = await openDatabase();
  let now = 1800000000000;
  try {
    const game = new GameService(db.db, 'http://localhost:3000', () => now),
      live = new LiveService(db.db, () => now),
      ids = [randomUUID(), randomUUID()];
    for (const id of ids) await game.profile(id);
    let s = await live.create(ids[0], { format: 'mixed-battle', experienceVersion: 2 });
    for (const id of ids) {
      if (id !== ids[0]) await live.join(s.code, id);
      await live.watch(s.code, id, id);
      await live.command(s.code, id, { action: 'ready', ready: true });
    }
    s = await live.command(s.code, ids[0], { action: 'start' });
    for (let index = 1; index <= 5; index++) {
      now = s.mixed!.nextAt!;
      s = await live.view(s.code, ids[0]);
      if (s.mixed!.phase === 'prepare') {
        now = s.mixed!.nextAt!;
        s = await live.view(s.code, ids[0]);
      }
      expect(s.mixed!.index).toBe(index);
      if (s.round) {
        expect(s.round.deadline).not.toBeNull();
        now = s.round.deadline!;
      } else if (s.memory) now = s.memory.endsAt!;
      else if (s.numberMemory) {
        now = s.numberMemory.endsAt!;
      } else if (s.reaction) now = s.reaction.endsAt;
      else if (s.odd) now = s.odd.deadline + 100000;
      s = await live.view(s.code, ids[0]);
      if (s.numberMemory?.reveal && s.mixed!.phase === 'playing') {
        now = s.numberMemory.reveal.nextAt;
        s = await live.view(s.code, ids[0]);
      }
      expect(s.mixed!.games).toHaveLength(index);
      expect(s.players.every((p) => !p.forfeited)).toBe(true);
    }
    expect(s.status).toBe('completed');
  } finally {
    await db.close();
  }
});
it('retains progressive clocks and roster state across database restart and rejects legacy joins to new rooms clearly', async () => {
  const { openDatabase } = await import('@brain/db');
  const { GameService } = await import('../apps/api/src/service.js');
  const { LiveService } = await import('../apps/api/src/live-service.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'brain-survival-'));
  let db = await openDatabase({ directory: join(dir, 'postgres') });
  let now = 1800000000000;
  try {
    const game = new GameService(db.db, 'http://localhost:3000', () => now);
    const ids = [randomUUID(), randomUUID()];
    for (const id of ids) await game.profile(id);
    let live = new LiveService(db.db, () => now);
    let s = await live.create(ids[0], { experienceVersion: 2 });
    await expect(live.join(s.code, ids[1], 0)).rejects.toThrow('Update Brain Battle');
    await live.join(s.code, ids[1], 2);
    for (const id of ids) {
      await live.watch(s.code, id, id);
      await live.command(s.code, id, { action: 'ready', ready: true });
    }
    s = await live.command(s.code, ids[0], { action: 'start' });
    const round = s.round!;
    await db.close();
    db = await openDatabase({ directory: join(dir, 'postgres') });
    live = new LiveService(db.db, () => now + 1000);
    const restored = await live.view(s.code, ids[1]);
    expect(restored.round).toEqual(round);
    expect(restored.survival).toEqual(s.survival);
    expect(JSON.stringify(restored)).not.toContain('seed');
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
it('withholds early failure solutions in legacy number rooms too', () => {
  const s = startNumberMemory(['a', 'b'], 0, false);
  advanceNumberMemory(s, s.startsAt);
  const number = numberMemoryView(s).players[0].number!;
  const now = s.players[0].displayUntil;
  advanceNumberMemory(s, now);
  submitNumberMemory(s, 'b', 1, '0', randomUUID(), now);
  expect(numberMemoryView(s).players[1].correctNumber).toBeUndefined();
  submitNumberMemory(s, 'a', 1, number, randomUUID(), now);
  expect(numberMemoryView(s).players[1].correctNumber).toBe(number);
});
it('ends progressive solo at its documented level safety bound', () => {
  const s = startBoxes(['a'], 0, true);
  let last = 0;
  while (!s.finished) {
    const answer = getGame('counting-boxes', 5).generate(s.seed, s.level).answer;
    expect(answer).toBeGreaterThan(last);
    last = answer;
    submitBoxes(s, 'a', s.level, answer, s.displayUntil);
    advanceBoxes(s, s.displayUntil);
    if (s.nextAt) advanceBoxes(s, s.nextAt);
  }
  expect(s.level).toBe(30);
  expect(s.players[0].completedLevel).toBe(30);
});
