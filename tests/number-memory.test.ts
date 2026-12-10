import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { numberMemoryNumber, numberMemoryRules } from '@brain/games';
import { NUMBER_MATCH_MS, type LiveSnapshot, type NumberPlayerView } from '@brain/shared';
import { createLiveInput, liveCommand } from '@brain/shared/live';
import { LiveService } from '../apps/api/src/live-service.js';
import { GameService } from '../apps/api/src/service.js';
import { createApp } from '../apps/api/src/app.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let service: LiveService;
let now: number;
let ids: string[];
beforeAll(async () => {
  database = await openDatabase();
  ids = Array.from({ length: 9 }, () => randomUUID());
  const profiles = new GameService(database.db, 'http://localhost:3000');
  for (const id of ids) await profiles.profile(id);
});
beforeEach(() => {
  now = 1_800_000_000_000;
  service = new LiveService(database.db, () => now);
});
afterAll(async () => {
  await database.close();
});
const mine = (s: LiveSnapshot, id = ids[0]) =>
  s.numberMemory!.players.find((p) => p.playerId === id)!;
const submit = (code: string, p: NumberPlayerView, answer: string, submissionId = randomUUID()) =>
  service.command(code, p.playerId, {
    action: 'number-submit',
    level: p.level,
    answer,
    submissionId,
  });
const solo = () => service.create(ids[0], { format: 'number-memory', solo: true, capacity: 1 });
async function start(count = 2) {
  const initial = await service.create(ids[0], {
    format: 'number-memory',
    mode: count > 2 ? 'party' : 'duel',
    capacity: count,
  });
  for (const id of ids.slice(0, count)) {
    if (id !== ids[0]) await service.join(initial.code, id);
    await service.watch(initial.code, id, id);
    await service.command(initial.code, id, { action: 'ready', ready: true });
  }
  return service.command(initial.code, ids[0], { action: 'start' });
}
async function recall(code: string, id = ids[0]) {
  let room = await service.view(code, id);
  now = Math.max(now, mine(room, id).startsAt);
  room = await service.view(code, id);
  const number = mine(room, id).number!;
  expect(number).toHaveLength(mine(room, id).level);
  now = mine(room, id).displayUntil;
  room = await service.view(code, id);
  expect(mine(room, id).number).toBeUndefined();
  return { p: mine(room, id), number };
}

it('matches digits + 1 second at every level and keeps long values as exact strings', () => {
  for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 100, 1000]) {
    expect(numberMemoryRules(level)).toEqual({ digits: level, displayMs: (level + 1) * 1000 });
    const number = numberMemoryNumber('fair-seed', level);
    expect(number).toMatch(/^[1-9][0-9]*$/);
    expect(number).toHaveLength(level);
    expect(number).toBe(numberMemoryNumber('fair-seed', level));
  }
  expect(numberMemoryNumber('another-seed', 100)).not.toBe(numberMemoryNumber('fair-seed', 100));
  expect(() => numberMemoryRules(0)).toThrow();
  expect(() => numberMemoryRules(1.5)).toThrow();
  expect(
    createLiveInput.parse({ format: 'number-memory', mode: 'party', capacity: 8 }).format,
  ).toBe('number-memory');
});

it('never sends a number before display, hides it at the exact deadline, and rejects early answers', async () => {
  const initial = await solo();
  expect(mine(initial)).toMatchObject({
    phase: 'prepare',
    level: 1,
    completedLevel: 0,
    answerDeadline: null,
  });
  expect(mine(initial).number).toBeUndefined();
  await submit(initial.code, mine(initial), '0');
  now = mine(initial).startsAt - 1;
  expect(mine(await service.view(initial.code, ids[0])).number).toBeUndefined();
  now++;
  const shown = mine(await service.view(initial.code, ids[0]));
  expect(shown.number).toHaveLength(1);
  now = shown.displayUntil - 1;
  expect(mine(await submit(initial.code, shown, shown.number!)).phase).toBe('display');
  now++;
  const hidden = mine(await service.view(initial.code, ids[0]));
  expect(hidden.phase).toBe('recall');
  expect(hidden.number).toBeUndefined();
  expect(hidden.correctNumber).toBeUndefined();
});

it('progresses exactly once, preserves long answers, has no solo cap and ends on the first mistake', async () => {
  const initial = await solo();
  for (let level = 1; level <= 30; level++) {
    const { p, number } = await recall(initial.code);
    expect(p.level).toBe(level);
    const result = await submit(initial.code, p, number);
    expect(mine(result)).toMatchObject({
      phase: 'cleared',
      completedLevel: level,
      score: level * 1000,
    });
    now = mine(result).nextAt!;
    await service.view(initial.code, ids[0]);
  }
  const { p, number } = await recall(initial.code);
  now += 86_400_000;
  service = new LiveService(database.db, () => now);
  expect(mine(await service.view(initial.code, ids[0]))).toMatchObject({
    level: 31,
    displayUntil: p.displayUntil,
    phase: 'recall',
  });
  const failed = await submit(initial.code, p, number + '0');
  expect(failed.status).toBe('completed');
  expect(mine(failed)).toMatchObject({
    phase: 'finished',
    completedLevel: 30,
    score: 30000,
    finishReason: 'incorrect',
    correctNumber: number,
    submittedAnswer: number + '0',
  });
  const after = await submit(initial.code, p, number);
  expect(mine(after)).toEqual(mine(failed));
  const history = await service.numberHistory(ids[0]);
  expect(history.bestLevel).toBe(30);
  expect(history.games.find((g) => g.code === initial.code)).toMatchObject({
    completed: true,
    level: 30,
    score: 30000,
  });
});

it('bounds a stored and revealed wrong answer to one digit past the level', async () => {
  const initial = await solo();
  const { p, number } = await recall(initial.code);
  const failed = await submit(initial.code, p, '9'.repeat(4000));
  expect(mine(failed)).toMatchObject({ phase: 'finished', finishReason: 'incorrect', correctNumber: number });
  expect(mine(failed).submittedAnswer).toBe('9'.repeat(p.level + 1));
});

it('serializes duplicate submissions and ignores stale level commands', async () => {
  const initial = await solo();
  const { p, number } = await recall(initial.code);
  const results = await Promise.all(
    Array.from({ length: 8 }, () => submit(initial.code, p, number)),
  );
  expect(results.every((r) => mine(r).completedLevel === 1)).toBe(true);
  const changedBody = await submit(initial.code, p, number + '0');
  expect(mine(changedBody).submittedAnswer).toBe(number);
  now = mine(changedBody).nextAt!;
  let room = await service.view(initial.code, ids[0]);
  now = mine(room).displayUntil;
  room = await submit(initial.code, p, '0');
  expect(mine(room)).toMatchObject({ phase: 'recall', level: 2, completedLevel: 1 });
  expect(mine(room).submittedAnswer).toBeUndefined();
  for (const answer of [42, '', ' 42', '4e2', '１２', '42\n']) {
    expect(
      liveCommand.safeParse({
        action: 'number-submit',
        level: 2,
        answer,
        submissionId: randomUUID(),
      }).success,
    ).toBe(false);
  }
  expect(
    liveCommand.safeParse({
      action: 'number-submit',
      level: 2,
      answer: '42',
      submissionId: randomUUID(),
      score: 99999,
    }).success,
  ).toBe(false);
});

it('shares identical sequences and clocks while filtering all other players’ answers and failed-number reveals', async () => {
  const initial = await start();
  expect(initial.numberMemory!.endsAt! - initial.numberMemory!.startsAt).toBe(NUMBER_MATCH_MS);
  now = mine(initial).startsAt;
  const a = await service.view(initial.code, ids[0]);
  const b = await service.view(initial.code, ids[1]);
  expect(mine(a).number).toBe(mine(b, ids[1]).number);
  expect(mine(a, ids[1]).number).toBeUndefined();
  expect(mine(a).displayUntil).toBe(mine(b, ids[1]).displayUntil);
  expect(JSON.stringify(a)).not.toMatch(/seed|submissionId/);
  now = mine(a).displayUntil;
  await submit(initial.code, mine(a), mine(a).number!);
  await submit(initial.code, mine(b, ids[1]), '00');
  const view = await service.view(initial.code, ids[0]);
  expect(mine(view).completedLevel).toBe(1);
  expect(mine(view, ids[1])).toMatchObject({ completedLevel: 0, phase: 'finished' });
  expect(mine(view, ids[1]).correctNumber).toBeUndefined();
  expect(mine(view, ids[1]).submittedAnswer).toBeUndefined();
  const generic = service.forPlayer(await service.view(initial.code, ids[1]));
  expect(
    generic.numberMemory!.players.every((p) => !p.number && !p.correctNumber && !p.submittedAnswer),
  ).toBe(true);
});

it('waits for every live answer, then starts survivors together without waiting for eliminated players', async () => {
  const initial = await start(3);
  const { p, number } = await recall(initial.code);
  const first = await submit(initial.code, p, number);
  expect(mine(first)).toMatchObject({ phase: 'cleared', level: 1 });
  expect(mine(first).nextAt).toBeUndefined();
  now += 2000;
  let room = await service.view(initial.code, ids[0]);
  expect(mine(room)).toMatchObject({ phase: 'cleared', level: 1 });
  await submit(initial.code, mine(room, ids[1]), number);
  room = await submit(initial.code, mine(room, ids[2]), '00');
  expect(mine(room, ids[2]).phase).toBe('finished');
  expect(mine(room).nextAt).toBe(now + 1000);
  expect(mine(room, ids[1]).nextAt).toBe(mine(room).nextAt);
  now = mine(room).nextAt!;
  room = await service.view(initial.code, ids[0]);
  expect(mine(room).level).toBe(2);
  expect(mine(room, ids[1]).level).toBe(2);
  expect(mine(room).startsAt).toBe(mine(room, ids[1]).startsAt);
  expect(mine(room).displayUntil).toBe(mine(room, ids[1]).displayUntil);
  expect(mine(room, ids[2]).level).toBe(1);
});

it('releases a cleared player when the last unanswered player times out or leaves', async () => {
  for (const leave of [false, true]) {
    const initial = await start();
    const { p, number } = await recall(initial.code);
    await submit(initial.code, p, number);
    if (leave) await service.command(initial.code, ids[1], { action: 'leave' });
    else now = mine(initial, ids[1]).answerDeadline!;
    let room = await service.view(initial.code, ids[0]);
    expect(mine(room).nextAt).toBe(now + 1000);
    now = mine(room).nextAt!;
    room = await service.view(initial.code, ids[0]);
    expect(mine(room)).toMatchObject({ level: 2, phase: 'prepare' });
    expect(mine(room, ids[1]).phase).toBe('finished');
  }
});

it('restores disconnected clocks across restart and automatically finishes inactive live players', async () => {
  const initial = await start();
  await service.disconnect(ids[1]);
  service = new LiveService(database.db, () => now);
  const restored = await service.watch(initial.code, ids[1], 'reconnected');
  expect(mine(restored, ids[1]).displayUntil).toBe(mine(initial, ids[1]).displayUntil);
  expect(restored.numberMemory!.endsAt).toBe(initial.numberMemory!.endsAt);
  now = mine(initial).answerDeadline! - 1;
  expect((await service.view(initial.code, ids[0])).status).toBe('running');
  now++;
  await service.tick();
  const final = await service.view(initial.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(final.numberMemory!.players.every((p) => p.finishReason === 'inactive')).toBe(true);
  expect(final.standings.map((p) => p.rank)).toEqual([1, 1]);
});

it('ranks parties by completed levels, shares ties, puts forfeits last, and creates one fresh rematch', async () => {
  const initial = await start(8);
  now = mine(initial).startsAt;
  const views = await Promise.all(ids.slice(0, 8).map((id) => service.view(initial.code, id)));
  expect(new Set(views.map((v, i) => mine(v, ids[i]).number)).size).toBe(1);
  now = mine(views[0]).displayUntil;
  for (let i = 0; i < 8; i++)
    await submit(initial.code, mine(views[i], ids[i]), mine(views[i], ids[i]).number!);
  const cleared = await service.view(initial.code, ids[0]);
  await service.command(initial.code, ids[7], { action: 'leave' });
  now = mine(cleared).nextAt!;
  const next = await service.view(initial.code, ids[0]);
  now = mine(next).displayUntil;
  for (const id of ids.slice(0, 7)) await submit(initial.code, mine(next, id), '000');
  const final = await service.view(initial.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(final.standings.map((s) => s.rank)).toEqual([1, 1, 1, 1, 1, 1, 1, 8]);
  expect(final.standings.every((s) => s.totalScore === 1000)).toBe(true);
  const [a, b] = await Promise.all(
    ids.slice(0, 2).map((id) => service.command(initial.code, id, { action: 'rematch' })),
  );
  expect(a.rematchCode).toBe(b.rematchCode);
  const rematch = await service.join(a.rematchCode!, ids[1]);
  expect(rematch).toMatchObject({
    format: 'number-memory',
    status: 'lobby',
    capacity: 8,
    mode: 'party',
    rulesVersion: 1,
  });
  expect(rematch.numberMemory).toBeUndefined();
  expect(rematch.players.every((p) => !p.ready)).toBe(true);
  await expect(service.view(initial.code, ids[8])).rejects.toMatchObject({ statusCode: 403 });
});

it('caps a live match at five minutes without awarding unfinished levels or extending clocks', async () => {
  const initial = await start();
  const { p, number } = await recall(initial.code);
  await submit(initial.code, p, number);
  now = initial.numberMemory!.endsAt!;
  const final = await service.view(initial.code, ids[0]);
  expect(final.status).toBe('completed');
  expect(mine(final)).toMatchObject({ completedLevel: 1, score: 1000, finishReason: 'time' });
  expect(final.standings.map((s) => s.rank)).toEqual([1, 2]);
});

it('authorizes native solo/history, rejects cross-game commands, and starts solo rematches at zero', async () => {
  const { app } = await createApp({
    db: database.db,
    origin: 'http://localhost:3000',
    secret: 'number-memory-test-secret-at-least-32',
    now: () => now,
  });
  try {
    expect(
      (await app.inject({ method: 'POST', url: '/api/number-memory/solo', payload: {} }))
        .statusCode,
    ).toBe(401);
    expect((await app.inject({ url: '/api/number-memory/history' })).statusCode).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/api/native/session' });
    const headers = { authorization: `Bearer ${login.headers['x-brain-session']}` };
    const created = await app.inject({
      method: 'POST',
      url: '/api/number-memory/solo',
      headers,
      payload: {},
    });
    expect(created.statusCode).toBe(200);
    const room = created.json<LiveSnapshot>();
    const url = `/api/live/rooms/${room.code}/command`;
    const outsider = await app.inject({ method: 'POST', url: '/api/native/session' });
    const outsiderHeaders = { authorization: `Bearer ${outsider.headers['x-brain-session']}` };
    for (const path of [`/api/live/rooms/${room.code}`, `/api/live/rooms/${room.code}/join`]) {
      expect(
        (
          await app.inject({
            method: path.endsWith('join') ? 'POST' : 'GET',
            url: path,
            headers: outsiderHeaders,
          })
        ).statusCode,
      ).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          headers,
          payload: { action: 'submit', round: 1, answer: 1, submissionId: randomUUID() },
        })
      ).statusCode,
    ).toBe(409);
    await app.inject({ method: 'POST', url, headers, payload: { action: 'leave' } });
    const again = await app.inject({
      method: 'POST',
      url,
      headers,
      payload: { action: 'rematch' },
    });
    const fresh = await app.inject({ url: `/api/live/rooms/${again.json().rematchCode}`, headers });
    expect(fresh.json()).toMatchObject({
      mode: 'solo',
      format: 'number-memory',
      status: 'running',
      numberMemory: { endsAt: null, players: [{ level: 1, completedLevel: 0, score: 0 }] },
    });
    expect(
      (await app.inject({ url: '/api/number-memory/history', headers }))
        .json()
        .games.some((g: { code: string }) => g.code === room.code),
    ).toBe(true);
    expect(
      (await app.inject({ url: '/api/number-memory/history', headers: outsiderHeaders })).json()
        .games,
    ).toEqual([]);
  } finally {
    await app.close();
  }
});

it('keeps authenticated eight-player socket broadcasts private through answers, results, and rematches', async () => {
  const { io } = await import('socket.io-client');
  const server = await createApp({
    db: database.db,
    origin: 'http://localhost:3000',
    secret: 'number-socket-test-secret-at-least-32',
    now: () => now,
  });
  const sockets: ReturnType<typeof io>[] = [];
  try {
    await server.app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(server.app.server.address() as { port: number }).port}`;
    const guests: { id: string; token: string }[] = [];
    for (let i = 0; i < 8; i++) {
      const login = await server.app.inject({ method: 'POST', url: '/api/native/session' });
      guests.push({ id: login.json().id, token: login.headers['x-brain-session'] as string });
    }
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/live/rooms',
      headers: { authorization: `Bearer ${guests[0].token}` },
      payload: { format: 'number-memory', mode: 'party', capacity: 8 },
    });
    expect(created.statusCode).toBe(200);
    const code: string = created.json().code;
    const leaks: string[] = [];
    for (const [i, g] of guests.entries()) {
      if (i)
        await server.app.inject({
          method: 'POST',
          url: `/api/live/rooms/${code}/join`,
          headers: { authorization: `Bearer ${g.token}` },
          payload: {},
        });
      const socket = io(base, {
        transports: ['websocket'],
        reconnection: false,
        extraHeaders: { Authorization: `Bearer ${g.token}` },
      });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      socket.on('room:state', (state: LiveSnapshot) => {
        if (JSON.stringify(state).includes('"seed"')) leaks.push('seed');
        for (const p of state.numberMemory?.players ?? []) {
          if (
            p.playerId !== g.id &&
            (p.number !== undefined ||
              p.correctNumber !== undefined ||
              p.submittedAnswer !== undefined)
          )
            leaks.push(g.id);
        }
      });
      expect((await socket.emitWithAck('room:watch', { code })).ok).toBe(true);
      expect(
        (
          await socket.emitWithAck('room:command', {
            code,
            command: { action: 'ready', ready: true },
          })
        ).ok,
      ).toBe(true);
    }
    const started = (
      await sockets[0].emitWithAck('room:command', { code, command: { action: 'start' } })
    ).state as LiveSnapshot;
    now = mine(started, guests[0].id).startsAt;
    const views = await Promise.all(sockets.map((s) => s.emitWithAck('room:watch', { code })));
    const own = views.map((v, i) => mine(v.state, guests[i].id));
    expect(new Set(own.map((p) => p.number)).size).toBe(1);
    now = own[0].displayUntil;
    for (let i = 0; i < sockets.length; i++) {
      const ack = await sockets[i].emitWithAck('room:command', {
        code,
        command: {
          action: 'number-submit',
          level: 1,
          answer: i === 0 ? own[i].number : '00',
          submissionId: randomUUID(),
        },
      });
      expect(ack.ok).toBe(true);
    }
    let state = (await sockets[0].emitWithAck('room:watch', { code })).state as LiveSnapshot;
    expect(state.status).toBe('running');
    now = mine(state, guests[0].id).nextAt!;
    state = (await sockets[0].emitWithAck('room:watch', { code })).state;
    now = mine(state, guests[0].id).displayUntil;
    const finished = await sockets[0].emitWithAck('room:command', {
      code,
      command: { action: 'number-submit', level: 2, answer: '000', submissionId: randomUUID() },
    });
    expect(finished.state.status).toBe('completed');
    expect(
      finished.state.standings.find((s: { playerId: string }) => s.playerId === guests[0].id).rank,
    ).toBe(1);
    expect(finished.state.standings.filter((s: { rank: number }) => s.rank === 2)).toHaveLength(7);
    const a = await sockets[0].emitWithAck('room:command', {
      code,
      command: { action: 'rematch' },
    });
    const b = await sockets[1].emitWithAck('room:command', {
      code,
      command: { action: 'rematch' },
    });
    expect(a.state.rematchCode).toBe(b.state.rematchCode);
    const other = (await sockets[1].emitWithAck('room:watch', { code })).state as LiveSnapshot;
    expect(mine(other, guests[0].id).correctNumber).toBeUndefined();
    expect(leaks).toEqual([]);
  } finally {
    sockets.forEach((s) => s.disconnect());
    await server.app.close();
  }
}, 20_000);
