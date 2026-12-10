import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { liveRooms, openDatabase, profiles } from '@brain/db';
import { objectIdentity, objectMemoryLevel, objectMemoryRules, objectMemoryTimings } from '@brain/games';
import { objectCategories, type LiveAck, type LiveSnapshot } from '@brain/shared';
import { io } from 'socket.io-client';
import { expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { LiveService } from '../apps/api/src/live-service.js';
import { advanceObjectMemory, objectMemoryPrivate, objectMemoryProgress, startObjectMemory, submitObjectMemory } from '../apps/api/src/object-memory.js';

it('generates 3,600 deterministic levels with valid original, distinct and balanced variants', () => {
  const yesAt: number[] = Array(12).fill(0);
  const samples: number[] = Array(12).fill(0);
  let easy = 0, similar = 0, advancedNegatives = 0;
  expect(new Set(objectCategories).size).toBe(30);
  for (let seed = 0; seed < 360; seed++) {
    for (let level = 1; level <= 10; level++) {
      const input = `object-fixture-${seed}`;
      const puzzle = objectMemoryLevel(input, level);
      const rules = objectMemoryRules(level);
      expect(objectMemoryLevel(input, level)).toEqual(puzzle);
      expect(puzzle.collection).toHaveLength(rules.objects);
      expect(puzzle.questions).toHaveLength(rules.questions);
      const learned = new Set(puzzle.collection.map(objectIdentity));
      expect(learned.size).toBe(rules.objects);
      expect(new Set(puzzle.collection.map(o => o.category)).size).toBe(rules.objects);
      const negatives = new Set<string>();
      for (const [index, q] of puzzle.questions.entries()) {
        samples[index]++;
        if (q.seen) yesAt[index]++;
        const id = objectIdentity(q.object);
        expect(q.seen).toBe(learned.has(id));
        expect(objectCategories).toContain(q.object.category);
        expect(q.object.color).toBeGreaterThanOrEqual(0);
        expect(q.object.color).toBeLessThan(4);
        expect(q.object.detail).toBeGreaterThanOrEqual(0);
        expect(q.object.detail).toBeLessThan(4);
        if (q.seen) continue;
        expect(negatives.has(id)).toBe(false);
        negatives.add(id);
        const similarObject = puzzle.collection.find(o => o.category === q.object.category);
        if (q.distractor === 'different') expect(similarObject).toBeUndefined();
        else {
          expect(similarObject).toBeDefined();
          expect(similarObject!.detail).not.toBe(q.object.detail);
          if (q.distractor === 'obvious') expect(similarObject!.color).not.toBe(q.object.color);
          else expect(similarObject!.color).toBe(q.object.color);
        }
        if (level === 1) {
          expect(q.distractor).toBe('different');
          easy++;
        }
        if (level === 10) {
          if (q.distractor === 'similar' || q.distractor === 'structural') similar++;
          advancedNegatives++;
        }
      }
    }
  }
  expect(easy).toBeGreaterThan(500);
  expect(similar / advancedNegatives).toBeGreaterThan(0.62);
  expect(similar / advancedNegatives).toBeLessThan(0.78);
  for (let i = 0; i < samples.length; i++) expect(Math.abs(yesAt[i] / samples[i] - 0.5)).toBeLessThan(0.06);
  expect(Array.from({ length: 11 }, (_, index) => objectMemoryRules(index + 1).objects))
    .toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12]);
});

it('ranks by the published metrics and awards tied places and sole-survivor precedence', () => {
  const game = startObjectMemory(['a', 'b', 'c', 'd', 'e'], 0, 'friends');
  const [a, b, c, d, e] = game.players;
  Object.assign(a, { levelReached: 2, levelCorrect: 2, correct: 6, lives: 0 });
  Object.assign(b, { levelReached: 2, levelCorrect: 2, correct: 6, lives: 0 });
  Object.assign(c, { levelReached: 2, levelCorrect: 1, correct: 7, lives: 0 });
  Object.assign(d, { levelReached: 1, levelCorrect: 4, correct: 4, lives: 0 });
  Object.assign(e, { levelReached: 2, levelCorrect: 1, correct: 6, lives: 1 });
  expect(objectMemoryProgress(game).players.map(p => p.rank)).toEqual([1, 1, 3, 5, 4]);
  game.winner = 'e';
  expect(objectMemoryProgress(game).players.map(p => p.rank)).toEqual([2, 2, 4, 5, 1]);
});

const keySet = (items: Parameters<typeof objectIdentity>[0][]) => new Set(items.map(objectIdentity));

async function fixture(db: Awaited<ReturnType<typeof openDatabase>>, size: number,
  format: 'object-memory' | 'mixed-battle' = 'object-memory', version: 7 | 8 | 9 | 10 = 9) {
  let now = 1_815_000_000_000;
  const ids = Array.from({ length: size }, () => randomUUID());
  await db.db.insert(profiles).values(ids.map(id => ({ id, name: 'Object Memory tester', createdAt: now })));
  const service = new LiveService(db.db, () => now);
  const lobby = await service.create(ids[0], { format, experienceVersion: version });
  for (const id of ids) {
    if (id !== ids[0]) await service.join(lobby.code, id, version);
    await service.watch(lobby.code, id, id, version);
    await service.command(lobby.code, id, { action: 'ready', ready: true, matchNumber: 1 });
  }
  const state = await service.command(lobby.code, ids[0], { action: 'start', matchNumber: 1 });
  const at = (time: number) => { now = time; };
  const view = (id = ids[0]) => service.view(lobby.code, id);
  const send = (id: string, level: number, index: number, seen: boolean) => service.command(lobby.code, id, {
    action: 'object-memory-submit', matchNumber: 1, level, index, seen,
  });
  return { ids, at, state, view, send, service, code: lobby.code, now: () => now };
}

for (const size of [2, 3, 8]) {
  it(`synchronizes study and reviews while ${size} players advance independently, then replays with one code`, async () => {
    const db = await openDatabase();
    try {
      const { ids, state, at, view, send, service, code, now } = await fixture(db, size);
      let game = state.objectMemory!;
      expect(game.memorizeAt - state.serverNow).toBe(3000);
      expect(game.recognizeAt - game.memorizeAt).toBe(5000);
      expect(game.you).toBeUndefined();
      await expect(send(ids[0], 1, 1, true)).rejects.toThrow('level has changed');
      at(game.memorizeAt);
      const study = await Promise.all(ids.map(view));
      const collection = study[0].objectMemory!.you!.collection!;
      expect(study.map(room => room.objectMemory!.you!.collection)).toEqual(ids.map(() => collection));
      expect(study[0].objectMemory!.you!.turn).toBeUndefined();
      at(game.recognizeAt);
      const first = await Promise.all(ids.map(view));
      const turn = first[0].objectMemory!.you!.turn!;
      expect(first.map(room => room.objectMemory!.you!.turn)).toEqual(ids.map(() => turn));
      expect(turn.deadline - now()).toBe(6000);
      expect(first[0].objectMemory!.you!.collection).toBeUndefined();
      expect(JSON.stringify(first[0])).not.toContain('seed');
      const learned = keySet(collection);
      const sent = learned.has(objectIdentity(turn.object));
      const correct = await send(ids[0], 1, 1, sent);
      expect(correct.objectMemory!.players[0]).toMatchObject({ correct: 1, lives: 3 });
      expect(correct.objectMemory!.you!.feedback).toMatchObject({ selected: sent, correct: true, until: now() + 120 });
      expect(correct.objectMemory!.you!.turn).toBeUndefined();
      await expect(send(ids[0], 1, 2, true)).rejects.toThrow('no longer accepting');
      await expect(send(ids[0], 99, 1, sent)).rejects.toThrow('level has changed');
      expect((await send(ids[0], 1, 1, sent)).objectMemory!.players[0].correct).toBe(1);
      await expect(send(ids[0], 1, 1, !sent)).rejects.toThrow('no longer accepting');
      expect((await view(ids[1])).objectMemory!.you!.turn!.index).toBe(1);
      expect((await view(ids[1])).objectMemory!.you!.feedback).toBeUndefined();
      at(now() + 120);
      for (let index = 2; index <= 4; index++) {
        const obj = (await view()).objectMemory!.you!.turn!.object;
        await send(ids[0], 1, index, learned.has(objectIdentity(obj)));
        at(now() + 120);
      }
      expect((await view()).objectMemory!.players[0].waiting).toBe(true);
      for (let index = 1; index <= 4; index++) {
        const obj = (await view(ids[1])).objectMemory!.you!.turn!.object;
        await Promise.all(ids.slice(1).map(id => send(id, 1, index, learned.has(objectIdentity(obj)))));
        at(now() + 120);
      }
      game = (await view()).objectMemory!;
      expect(game.phase).toBe('review');
      expect(game.reviewUntil! - now()).toBe(3000);
      at(game.reviewUntil!);
      game = (await view()).objectMemory!;
      expect(game).toMatchObject({ level: 2, phase: 'study', questionCount: 5 });
      const secondSet = keySet(game.you!.collection!);
      at(game.recognizeAt);
      for (let index = 1; index <= 5; index++) {
        const current = (await view()).objectMemory!.you!.turn!;
        await send(ids[0], 2, index, secondSet.has(objectIdentity(current.object)));
        at(now() + 120);
      }
      for (const id of ids.slice(1)) await service.disconnect(id);
      at(game.recognizeAt + 19_500);
      await service.tick();
      const done = await view();
      expect(done.status).toBe('completed');
      expect(done.standings[0]).toMatchObject({ rank: 1, totalScore: 9 });
      expect(done.objectMemory!.players.slice(1).every(p => p.lives === 0 && p.incorrect === 3)).toBe(true);
      expect((await service.watch(code, ids[1], 'reconnect', 9)).objectMemory!.you).toBeUndefined();
      const replay = await service.command(code, ids[0], { action: 'rematch', matchNumber: 1 });
      expect(replay).toMatchObject({ code, matchNumber: 2, status: 'lobby' });
      await expect(send(ids[0], 2, 1, false)).rejects.toThrow('match has changed');
      const switched = await service.command(code, ids[0], { action: 'select-game', matchNumber: 2, format: 'quick-math' });
      expect(switched).toMatchObject({ code, format: 'quick-math', matchNumber: 2 });
      expect((await service.objectMemoryHistory(ids[0])).games[0]).toMatchObject({ level: 2, completed: true, correct: 9 });
    } finally { await db.close(); }
  });
}

it('recovers from actual database close without renewing answer windows or replaying the collection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-objects-'));
  let db = await openDatabase({ directory: join(directory, 'pg') });
  let now = 1_815_000_000_000;
  const id = randomUUID();
  let live = new LiveService(db.db, () => now);
  try {
    await db.db.insert(profiles).values({ id, name: 'Solo tester', createdAt: now });
    const run = await live.create(id, { format: 'object-memory', experienceVersion: 9, solo: true });
    now = run.objectMemory!.memorizeAt;
    const study = (await live.view(run.code, id)).objectMemory!.you!.collection!;
    now = run.objectMemory!.recognizeAt;
    const turn = (await live.view(run.code, id)).objectMemory!.you!.turn!;
    const wrong = !keySet(study).has(objectIdentity(turn.object));
    const command = { action: 'object-memory-submit', matchNumber: 1, level: 1, index: 1, seen: wrong } as const;
    await live.command(run.code, id, command);
    await db.close();
    db = await openDatabase({ directory: join(directory, 'pg') });
    live = new LiveService(db.db, () => now);
    const restored = (await live.view(run.code, id)).objectMemory!;
    expect(restored.you!.collection).toBeUndefined();
    expect(restored.you!.feedback).toMatchObject({ correct: false, until: now + 500 });
    expect(restored.players[0]).toMatchObject({ lives: 2, incorrect: 1 });
    expect((await live.command(run.code, id, command)).objectMemory!.players[0].incorrect).toBe(1);
    now += 500;
    expect((await live.view(run.code, id)).objectMemory!.you!.turn!.deadline).toBe(now + 6000);
    now += 13_000;
    await live.tick();
    expect((await live.view(run.code, id)).status).toBe('completed');
    expect(await live.objectMemoryHistory(id)).toMatchObject({ bestLevel: 1, bestCorrect: 0,
      games: [{ level: 1, incorrect: 3, completed: true }] });
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

for (const version of [7, 8, 9, 10] as const) {
  it(`keeps the published v${version} Mixed lineup and equal placement weights`, async () => {
    const db = await openDatabase();
    try {
      const { state, ids, at, view, send } = await fixture(db, 3, 'mixed-battle', version);
      const lineup = ['counting-boxes', 'visual-memory', 'number-memory', 'reaction-time', 'odd-one-out'];
      if (version >= 8) lineup.push('quick-math');
      if (version >= 9) lineup.push('object-memory');
      expect(state.mixed!.total).toBe(lineup.length);
      let room = state;
      for (const name of lineup) {
        if (room.mixed!.phase === 'intermission') {
          at(room.mixed!.nextAt!);
          room = await view();
        }
        at(room.mixed!.nextAt!);
        room = await view();
        expect(room.mixed!.game).toBe(name);
        if (name === 'object-memory') {
          const start = room.objectMemory!;
          expect(start.questionCount).toBe(3);
          at(start.memorizeAt);
          const study = (await view()).objectMemory!.you!.collection!;
          expect(study).toHaveLength(5);
          expect(study.every(object => object.artworkVersion === (version === 10 ? 2 : undefined))).toBe(true);
          at(start.recognizeAt);
          const first = (await view()).objectMemory!.you!.turn!;
          await send(ids[0], 1, 1, keySet(study).has(objectIdentity(first.object)));
          at(start.stageStartedAt + objectMemoryTimings.mixedLimitMs);
          room = await view();
          expect(room.status).toBe('completed');
          const last = room.mixed!.games.at(-1)!;
          expect(last.game).toBe('object-memory');
          expect(last.results.map(r => r.points)).toEqual([200, 100, 100]);
        } else {
          if (name === 'odd-one-out') expect(room.odd?.roundCount ?? room.roundCount).toBe(5);
          for (let guard = 0; room.mixed!.phase === 'playing' && guard < 12; guard++) {
            at(room.serverNow + 120_000);
            room = await view();
          }
        }
        expect(room.mixed!.games.at(-1)?.game).toBe(name);
      }
      expect(room.mixed!.games.map(g => g.game)).toEqual(lineup);
      expect(room.status).toBe('completed');
    } finally { await db.close(); }
  });
}

it('keeps a surviving Mixed runner on the complete two-level schedule within the cutoff', () => {
  const firstAt = 1_815_000_000_000;
  const initial = startObjectMemory(['a', 'b'], firstAt, 'mixed');
  const deadline = initial.endsAt!;
  const mixedTwo = objectMemoryRules(2, true);
  expect(mixedTwo).toMatchObject({ objects: 7, questions: 3, memorizeMs: 5000 });
  const worst = 2 * objectMemoryTimings.countdownMs + 2 * mixedTwo.memorizeMs +
    2 * mixedTwo.questions * (objectMemoryTimings.answerMs + objectMemoryTimings.wrongMs);
  expect(worst).toBeLessThanOrEqual(deadline - firstAt);
  for (let level = 1; level <= 2; level++) {
    advanceObjectMemory(initial, initial.memorizeAt);
    expect(initial.level).toBe(level);
    const study = objectMemoryPrivate(initial, 'a', initial.memorizeAt)!.collection!;
    expect(study).toHaveLength(level === 1 ? 5 : 7);
    let now = initial.recognizeAt;
    for (let index = 1; index <= 3; index++) {
      advanceObjectMemory(initial, now);
      const turn = objectMemoryPrivate(initial, 'a', now)!.turn!;
      now = turn.deadline - 5;
      advanceObjectMemory(initial, now);
      submitObjectMemory(initial, 'a', level, index, keySet(study).has(objectIdentity(turn.object)), now);
      now += objectMemoryTimings.correctMs;
    }
    const finished = advanceObjectMemory(initial, level === 1 ? now + 2000 : now);
    expect(finished).toBe(level === 2);
    if (level === 1) {
      expect(initial.phase).toBe('review');
      expect(initial.players[1].lives).toBe(0);
      advanceObjectMemory(initial, initial.reviewUntil!);
    } else {
      expect(now).toBeLessThan(deadline);
      expect(initial.players[0]).toMatchObject({ lives: 3, levelReached: 2, correct: 6 });
    }
  }
});

it.each([9, 10] as const)('gates v%i HTTP/socket requests, settles one selection, and anonymizes active deletion', async (version) => {
  const db = await openDatabase();
  let now = 1_815_000_000_000;
  const server = await createApp({ db: db.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  const url = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const sockets: ReturnType<typeof io>[] = [];
  const guest = async () => {
    const response = await server.app.inject({ method: 'POST', url: '/api/native/session',
      payload: { signupProof: randomUUID(), name: 'Object tester' } });
    expect(response.statusCode).toBe(200);
    return { id: response.json().id as string, headers: { authorization: `Bearer ${response.headers['x-brain-session']}` } };
  };
  const header = 'x-brain-live-experience';
  try {
    const [a, b, outsider] = await Promise.all([guest(), guest(), guest()]);
    const initial = await server.live.create(a.id, { format: 'object-memory', experienceVersion: version });
    const path = `/api/live/rooms/${initial.code}`;
    const request = (method: 'POST' | 'GET', suffix: string, actor: typeof a, version: number, payload?: object) =>
      server.app.inject({ method, url: path + suffix, payload, headers: { ...actor.headers, [header]: String(version) } });
    expect((await request('POST', '/join', b, version - 1, { experienceVersion: version - 1 })).json())
      .toMatchObject({ code: 'client_update_required' });
    expect((await request('POST', '/join', b, version, { experienceVersion: version })).statusCode).toBe(200);
    expect((await request('GET', '', a, version - 1)).json()).toMatchObject({ code: 'client_update_required' });
    const socket = async (user: typeof a, version: number) => {
      const client = io(url, { transports: ['websocket'], forceNew: true, reconnection: false,
        extraHeaders: { ...user.headers, [header]: String(version) } });
      sockets.push(client);
      await new Promise<void>((resolve, reject) => {
        client.once('connect', resolve); client.once('connect_error', reject);
      });
      return client;
    };
    const [alice, bob, legacy, uninvited] = await Promise.all([socket(a, version), socket(b, version), socket(a, version - 1), socket(outsider, version)]);
    const watch = (client: typeof alice) => client.timeout(3000).emitWithAck('room:watch', { code: initial.code }) as Promise<LiveAck>;
    expect(await watch(legacy)).toMatchObject({ ok: false, status: 409 });
    expect(await watch(uninvited)).toMatchObject({ ok: false, status: 403 });
    expect(await watch(alice)).toMatchObject({ ok: true });
    expect(await watch(bob)).toMatchObject({ ok: true });
    for (const id of [a.id, b.id]) await server.live.command(initial.code, id, { action: 'ready', matchNumber: 1, ready: true });
    const start = await server.live.command(initial.code, a.id, { action: 'start', matchNumber: 1 });
    now = start.objectMemory!.memorizeAt;
    const study = (await request('GET', '', a, version)).json<LiveSnapshot>().objectMemory!.you!.collection!;
    expect(study.every(object => object.artworkVersion === (version === 10 ? 2 : undefined))).toBe(true);
    now = start.objectMemory!.recognizeAt;
    const turn = (await request('GET', '', a, version)).json<LiveSnapshot>().objectMemory!.you!.turn!;
    const command = { action: 'object-memory-submit', matchNumber: 1, level: 1, index: 1,
      seen: keySet(study).has(objectIdentity(turn.object)) };
    const send = (client: typeof alice, payload: object) => client.timeout(3000)
      .emitWithAck('room:command', { code: initial.code, command: payload }) as Promise<LiveAck>;
    expect(await send(uninvited, command)).toMatchObject({ ok: false, status: 403 });
    expect(await send(legacy, command)).toMatchObject({ ok: false, status: 409 });
    expect((await request('POST', '/command', a, version, { ...command, lives: 3, score: 90, playerId: b.id })).statusCode).toBe(400);
    const [settled, duplicate] = await Promise.all([send(alice, command), send(alice, command)]);
    for (const ack of [settled, duplicate]) {
      expect(ack).toMatchObject({ ok: true, objectMemoryUpdate: { objectMemory: { you: { feedback: { correct: true } } } } });
      expect(JSON.stringify(ack)).not.toContain('collection');
    }
    const opponent = (await request('GET', '', b, version)).json<LiveSnapshot>();
    expect(opponent.objectMemory!.you!.feedback).toBeUndefined();
    expect(opponent.objectMemory!.you!.collection).toBeUndefined();
    expect(opponent.objectMemory!.players[0].correct).toBe(1);
    const deleted = await server.app.inject({ method: 'DELETE', url: '/api/profile', headers: a.headers,
      payload: { receipt: randomUUID() } });
    expect(deleted.statusCode).toBe(200);
    const [row] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, initial.code));
    expect(JSON.stringify(row.state)).not.toContain(a.id);
    const peer = await server.live.view(initial.code, b.id);
    expect(peer.players[0]).toMatchObject({ matchAlias: true, forfeited: true });
    expect(peer.objectMemory!.players[0].correct).toBe(1);
    expect(peer.objectMemory!.you!.turn!.object).toEqual(turn.object);
  } finally {
    for (const client of sockets) client.disconnect();
    await server.app.close();
    await db.close();
  }
});

it('keeps legacy objects unversioned and gives every new object a stable, private-puzzle-compatible artwork identity', () => {
  const seed = 'artwork-version-fixture';
  for (let level = 1; level <= 10; level++) {
    const old = objectMemoryLevel(seed, level);
    const next = objectMemoryLevel(seed, level, false, 2);
    expect(next).toEqual(objectMemoryLevel(seed, level, false, 2));
    expect(objectMemoryRules(level, false, 2)).toEqual(objectMemoryRules(level));
    expect(old.collection.every(item => item.artworkVersion === undefined)).toBe(true);
    expect(next.collection.every(item => item.artworkVersion === 2)).toBe(true);
    const seen = new Set(next.collection.map(objectIdentity));
    for (const question of next.questions) {
      expect(question.object.artworkVersion).toBe(2);
      expect(seen.has(objectIdentity(question.object))).toBe(question.seen);
      expect(objectIdentity(question.object)).not.toBe(objectIdentity({ ...question.object, artworkVersion: undefined }));
    }
  }
});
