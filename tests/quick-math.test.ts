import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { liveRooms, openDatabase, profiles } from '@brain/db';
import { quickMathQuestion } from '@brain/games';
import type { LiveAck, LiveSnapshot, QuickMathQuestion, QuickMathUpdate } from '@brain/shared';
import { io } from 'socket.io-client';
import { expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { LiveService } from '../apps/api/src/live-service.js';
import { quickMathRank, type QuickMathState } from '../apps/api/src/quick-math.js';

function evaluate(expression: string): number {
  const grouped = /^\((\d+) \+ (\d+)\) ÷ (\d+)$/.exec(expression);
  if (grouped) return (+grouped[1] + +grouped[2]) / +grouped[3];
  const combined = /^(\d+) × (\d+) ([+−]) (\d+)$/.exec(expression);
  if (combined) return +combined[1] * +combined[2] + (combined[3] === '+' ? 1 : -1) * +combined[4];
  const simple = /^(\d+) ([+−×÷]) (\d+)$/.exec(expression);
  if (!simple) throw new Error('Invalid expression');
  const [, a, op, b] = simple;
  if (op === '+') return +a + +b;
  if (op === '−') return +a - +b;
  if (op === '×') {
    expect(+a).toBeGreaterThan(1);
    expect(+b).toBeGreaterThan(1);
    return +a * +b;
  }
  expect(+b).toBeGreaterThan(1);
  return +a / +b;
}

function option(question: QuickMathQuestion, wrong = false) {
  const correct = question.options.indexOf(evaluate(question.expression));
  return wrong ? (correct + 1) % 4 : correct;
}

it('generates 9,600 independently evaluated questions with balanced choices and band diversity', () => {
  const positions = [0, 0, 0, 0];
  const operations = Array.from({ length: 5 }, () => new Set<string>());
  const sizes = [0, 0, 0, 0, 0];
  for (let seed = 0; seed < 240; seed++) {
    let previous = '';
    for (let index = 1; index <= 40; index++) {
      const { question, correctOption } = quickMathQuestion(`fixture-seed-${seed}`, index);
      const answer = evaluate(question.expression);
      expect(Number.isInteger(answer) && answer > 0).toBe(true);
      expect(question.options.filter(n => n === answer)).toHaveLength(1);
      expect(new Set(question.options).size).toBe(4);
      expect(question.options.every(n => Number.isInteger(n) && n > 0)).toBe(true);
      expect(question.options[correctOption]).toBe(answer);
      expect(question.spoken.length).toBeGreaterThan(3);
      expect(quickMathQuestion(`fixture-seed-${seed}`, index).question).toEqual(question);
      positions[correctOption]++;
      const band = Math.min(4, Math.floor((index - 1) / 5));
      operations[band].add(question.expression.replace(/[\d\s]/g, ''));
      sizes[band] += Math.max(...(question.expression.match(/\d+/g) ?? []).map(Number));
      if (index < 21) expect(question.expression).not.toBe(previous);
      previous = question.expression;
    }
  }
  for (const count of positions) expect(count / 9600).toBeCloseTo(0.25, 2);
  expect([...operations[0]].sort()).toEqual(['+', '−']);
  for (const set of operations.slice(1, 4)) expect(set.size).toBe(4);
  expect(operations[4].size).toBeGreaterThan(4);
  expect(sizes[0]).toBeLessThan(sizes[1]);
  expect(sizes[1]).toBeLessThan(sizes[2]);
  expect(sizes[2]).toBeLessThan(sizes[3]);
});

it('orders score first, exact accuracy second, and preserves shared places', () => {
  const runners: QuickMathState['players'] = [
    { playerId: 'a', correct: 18, incorrect: 2 },
    { playerId: 'b', correct: 16, incorrect: 0 },
    { playerId: 'c', correct: 18, incorrect: 4 },
    { playerId: 'd', correct: 18, incorrect: 2 },
    { playerId: 'e', correct: 50, incorrect: 0, left: true },
    { playerId: 'f', correct: 0, incorrect: 0 },
    { playerId: 'g', correct: 0, incorrect: 5 },
  ];
  expect(runners.map(r => quickMathRank(runners, r))).toEqual([1, 4, 3, 1, 7, 5, 5]);
  const close = [
    { playerId: 'a', correct: 50, incorrect: 53 },
    { playerId: 'b', correct: 50, incorrect: 54 },
  ];
  expect(close.map(r => quickMathRank(close, r))).toEqual([1, 2]);
});

async function roomFixture(database: Awaited<ReturnType<typeof openDatabase>>, rosterSize: number, format: 'mixed-battle' | 'quick-math', version: 7 | 8 = 8) {
  let now = 1_810_000_000_000;
  const roster = Array.from({ length: rosterSize }, () => randomUUID());
  await database.db.insert(profiles).values(roster.map(id => ({ id, name: 'Math player', createdAt: now })));
  const service = new LiveService(database.db, () => now);
  const room = await service.create(roster[0], { format, experienceVersion: version });
  for (const id of roster) {
    if (id !== roster[0]) await service.join(room.code, id, version);
    await service.watch(room.code, id, id, version);
    await service.command(room.code, id, { action: 'ready', matchNumber: 1, ready: true });
  }
  const state = await service.command(room.code, roster[0], { action: 'start', matchNumber: 1 });
  return { service, roster, state, jump: (value: number) => { now = value; }, now: () => now };
}

for (const count of [2, 3, 8]) {
  it(`plays independent sprint turns with ${count} members and archives same-code results`, async () => {
    const db = await openDatabase();
    try {
      const { service, roster, state, jump } = await roomFixture(db, count, 'quick-math');
      const { code } = state;
      const clock = state.quickMath!;
      const view = (id = roster[0]) => service.view(code, id);
      const submit = (id: string, index: number, choice: number) => service.command(code, id,
        { action: 'quick-math-submit', matchNumber: 1, questionIndex: index, option: choice });
      expect(clock.endsAt - clock.startsAt).toBe(30_000);
      expect(clock.startsAt - state.serverNow).toBe(3000);
      expect(clock.you).toBeUndefined();
      await expect(submit(roster[0], 1, 0)).rejects.toThrow('not accepting');
      jump(clock.startsAt);
      const turns = await Promise.all(roster.map(view));
      const first = turns[0].quickMath!.you!.question!;
      expect(turns.map(room => room.quickMath!.you!.question)).toEqual(roster.map(() => first));
      expect(turns[0].quickMath!.players.every(p => Object.keys(p).sort().join() === 'correct,incorrect,playerId,rank')).toBe(true);
      expect(JSON.stringify(turns[0])).not.toContain('correctOption');
      expect(JSON.stringify(turns[0])).not.toContain('seed');
      const [correct, wrong] = await Promise.all([
        submit(roster[0], 1, option(first)),
        submit(roster[1], 1, option(first, true)),
      ]);
      expect(correct.quickMath!.you!.question!.index).toBe(2);
      expect(wrong.quickMath!.you).toMatchObject({ index: 2, question: { index: 1 },
        receipt: { lockedUntil: clock.startsAt + 1000, correctOption: option(first) } });
      expect(wrong.quickMath!.players[1]).toMatchObject({ correct: 0, incorrect: 1 });
      await expect(submit(roster[1], 2, 0)).rejects.toThrow('Wait');
      await expect(submit(roster[0], 3, 0)).rejects.toThrow('question has changed');
      await expect(submit(randomUUID(), 1, 0)).rejects.toBeTruthy();
      expect((await submit(roster[0], 1, option(first))).quickMath!.players[0].correct).toBe(1);
      await expect(submit(roster[0], 1, option(first, true))).rejects.toThrow('question has changed');
      jump(clock.startsAt + 999);
      await expect(submit(roster[1], 2, 0)).rejects.toThrow('Wait');
      jump(clock.startsAt + 1000);
      const second = (await view(roster[1])).quickMath!.you!.question!;
      expect(second.index).toBe(2);
      expect(second).toEqual(correct.quickMath!.you!.question);
      await submit(roster[1], 2, option(second));
      await service.disconnect(roster[1]);
      jump(clock.endsAt);
      await service.tick();
      await expect(submit(roster[0], 2, 0)).rejects.toThrow('not accepting');
      const done = await service.watch(code, roster[1], 'reconnected', 8);
      expect(done.status).toBe('completed');
      expect(done.quickMath!.you).toBeUndefined();
      expect(done.quickMath!.players[0]).toMatchObject({ correct: 1, incorrect: 0, rank: 1 });
      expect(done.quickMath!.players[1]).toMatchObject({ correct: 1, incorrect: 1, rank: 2 });
      const replay = await service.command(code, roster[0], { action: 'rematch', matchNumber: 1 });
      expect(replay).toMatchObject({ code, matchNumber: 2, format: 'quick-math', status: 'lobby' });
      expect((await service.quickMathHistory(roster[0])).games[0]).toMatchObject({ correct: 1, completed: true });
      await expect(submit(roster[0], 2, 0)).rejects.toThrow('match has changed');
      const switched = await service.command(code, roster[0], { action: 'select-game', matchNumber: 2, format: 'counting-boxes' });
      expect(switched).toMatchObject({ code, matchNumber: 2, format: 'counting-boxes', rulesVersion: 8 });
    } finally { await db.close(); }
  });
}

it('restores a Solo cooldown, deadline, archive and lifetime best after reopening the database', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-quick-math-'));
  let db = await openDatabase({ directory: join(directory, 'postgres') });
  const id = randomUUID();
  let now = 1_810_000_000_000;
  let service = new LiveService(db.db, () => now);
  try {
    await db.db.insert(profiles).values({ id, name: 'Solo player', createdAt: now });
    const start = await service.create(id, { format: 'quick-math', solo: true, experienceVersion: 8 });
    const game = start.quickMath!;
    const code = start.code;
    now = game.startsAt;
    const first = (await service.view(code, id)).quickMath!.you!.question!;
    const answer = (question: QuickMathQuestion, wrong = false) => service.command(code, id,
      { action: 'quick-math-submit', matchNumber: 1, questionIndex: question.index, option: option(question, wrong) });
    const next = await answer(first);
    await answer(next.quickMath!.you!.question!, true);
    await db.close();
    db = await openDatabase({ directory: join(directory, 'postgres') });
    service = new LiveService(db.db, () => now);
    const restored = await service.view(code, id);
    expect(restored.quickMath!.endsAt).toBe(game.endsAt);
    expect(restored.quickMath!.you).toMatchObject({ index: 3, question: { index: 2 },
      receipt: { lockedUntil: now + 1000 } });
    now = game.endsAt;
    await service.tick();
    expect(await service.quickMathHistory(id, code)).toMatchObject({ bestScore: 1, previousBest: null });
    const replay = await service.command(code, id, { action: 'rematch', matchNumber: 1 });
    expect(replay.rematchCode).toBeTruthy();
    const fresh = await service.view(replay.rematchCode!, id);
    expect(fresh.quickMath!.startsAt).toBe(now + 3000);
    expect(fresh.quickMath!.players[0].correct).toBe(0);
    const rows = await db.db.select().from(liveRooms);
    expect(new Set(rows.map(row => (row.state as { quickMath: QuickMathState }).quickMath.seed)).size).toBe(2);
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

for (const version of [7, 8] as const) {
  it(`keeps the existing stages and uses the right Mixed Battle lineup for v${version}`, async () => {
    const db = await openDatabase();
    try {
      const { service, roster, state, jump } = await roomFixture(db, 3, 'mixed-battle', version);
      let room = state;
      const advanceAt = async (time: number) => {
        jump(time);
        return service.view(room.code, roster[0]);
      };
      const expected = ['counting-boxes', 'visual-memory', 'number-memory', 'reaction-time', 'odd-one-out'];
      expect(room.mixed!.total).toBe(version === 8 ? 6 : 5);
      for (const name of expected) {
        if (room.mixed!.phase === 'intermission') room = await advanceAt(room.mixed!.nextAt!);
        room = await advanceAt(room.mixed!.nextAt!);
        expect(room.mixed!.game).toBe(name);
        for (let guard = 0; room.mixed!.phase === 'playing' && guard < 12; guard++)
          room = await advanceAt(room.serverNow + 120_000);
        expect(room.mixed!.games.at(-1)?.game).toBe(name);
      }
      if (version === 8) {
        room = await advanceAt(room.mixed!.nextAt!);
        room = await advanceAt(room.mixed!.nextAt!);
        expect(room.mixed).toMatchObject({ game: 'quick-math', total: 6, phase: 'playing' });
        const deadline = room.quickMath!.endsAt;
        room = await advanceAt(room.quickMath!.startsAt);
        const first = room.quickMath!.you!.question!;
        await service.command(room.code, roster[0], {
          action: 'quick-math-submit', matchNumber: 1, questionIndex: 1, option: option(first),
        });
        room = await advanceAt(deadline);
        expect(room.mixed!.games.at(-1)).toMatchObject({ game: 'quick-math',
          results: [{ playerId: roster[0], points: 200, rank: 1 },
            { playerId: roster[1], points: 100, rank: 2 }, { playerId: roster[2], points: 100, rank: 2 }] });
      }
      expect(room.status).toBe('completed');
      expect(room.mixed!.games).toHaveLength(version === 8 ? 6 : 5);
      expect((await service.view(room.code, roster[1])).mixed!.games).toEqual(room.mixed!.games);
    } finally { await db.close(); }
  });
}

it('gates v8 HTTP and socket clients, publishes only authorized sprint turns, and anonymizes a deleted runner', async () => {
  const db = await openDatabase();
  let now = 1_810_000_000_000;
  const server = await createApp({ db: db.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  const url = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const sockets: ReturnType<typeof io>[] = [];
  const guest = async () => {
    const res = await server.app.inject({ method: 'POST', url: '/api/native/session',
      payload: { signupProof: randomUUID(), name: 'Test player' } });
    expect(res.statusCode).toBe(200);
    return { id: res.json().id as string, headers: { authorization: `Bearer ${res.headers['x-brain-session']}` } };
  };
  try {
    const [a, b, outsider] = await Promise.all([guest(), guest(), guest()]);
    const initial = await server.live.create(a.id, { format: 'quick-math', experienceVersion: 8 });
    const endpoint = `/api/live/rooms/${initial.code}`;
    const post = (path: string, headers: Record<string, string>, payload: object) =>
      server.app.inject({ method: 'POST', url: endpoint + path, headers, payload });
    expect((await post('/join', b.headers, { experienceVersion: 7 })).json()).toMatchObject({ code: 'client_update_required' });
    expect((await post('/join', b.headers, { experienceVersion: 8 })).statusCode).toBe(200);
    expect((await server.app.inject({ url: endpoint, headers: a.headers })).json()).toMatchObject({ code: 'client_update_required' });
    const capability = 'x-brain-live-experience';
    const socket = async (user: typeof a, current = true) => {
      const client = io(url, { transports: ['websocket'], forceNew: true, reconnection: false,
        extraHeaders: { ...user.headers, ...(current ? { [capability]: '8' } : {}) } });
      sockets.push(client);
      await new Promise<void>((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); });
      return client;
    };
    const [alice, bob, old, stranger] = await Promise.all([socket(a), socket(b), socket(a, false), socket(outsider)]);
    const watch = (client: typeof alice) => client.timeout(3000).emitWithAck('room:watch', { code: initial.code }) as Promise<LiveAck>;
    expect(await watch(old)).toMatchObject({ ok: false, status: 409 });
    expect(await watch(stranger)).toMatchObject({ ok: false, status: 403 });
    expect(await watch(alice)).toMatchObject({ ok: true });
    expect(await watch(bob)).toMatchObject({ ok: true });
    const send = (client: typeof alice, command: object) =>
      client.timeout(3000).emitWithAck('room:command', { code: initial.code, command: { matchNumber: 1, ...command } }) as Promise<LiveAck>;
    for (const peer of [alice, bob]) expect(await send(peer, { action: 'ready', ready: true })).toMatchObject({ ok: true });
    const start = await send(alice, { action: 'start' });
    if (!start.ok) throw new Error(start.error);
    now = start.state!.quickMath!.startsAt;
    await server.live.tick();
    const headers = { ...a.headers, [capability]: '8' };
    const before = (await server.app.inject({ url: endpoint, headers })).json<LiveSnapshot>();
    const first = before.quickMath!.you!.question!;
    const command = { action: 'quick-math-submit', questionIndex: 1, option: option(first) };
    expect(await send(stranger, command)).toMatchObject({ ok: false, status: 403 });
    expect(await send(old, command)).toMatchObject({ ok: false, status: 409 });
    expect((await post('/command', headers, { ...command, matchNumber: 1, playerId: b.id, score: 1000 })).statusCode).toBe(400);
    expect((await post('/command', headers, { ...command, option: 4, matchNumber: 1 })).statusCode).toBe(400);
    const broadcast = new Promise<QuickMathUpdate>(resolve => bob.once('room:quick-math', resolve));
    const reply = await send(alice, command);
    expect(reply).toMatchObject({ ok: true, quickMathUpdate: { quickMath: { you: { question: { index: 2 } } } } });
    const peerView = await broadcast;
    expect(peerView.quickMath.you?.question).toEqual(first);
    expect(peerView.quickMath.players.find(p => p.playerId === a.id)?.correct).toBe(1);
    expect(JSON.stringify(peerView)).not.toContain('correctOption');
    expect(JSON.stringify(peerView)).not.toContain('seed');
    // An identical retry after a delayed acknowledgement is read-only.
    await wait(120);
    expect(await send(alice, command)).toMatchObject({ ok: true });
    const burst = await Promise.all(Array.from({ length: 32 }, () => send(alice, command)));
    expect(burst.some(ack => !ack.ok && ack.status === 429)).toBe(true);
    const second = (await server.live.view(initial.code, a.id)).quickMath!.you!.question!;
    const next = await send(alice, { ...command, questionIndex: 2, option: option(second) });
    if (!reply.ok || !next.ok) throw new Error('Quick Math answer failed');
    expect(next.quickMathUpdate!.revision).toBeGreaterThan(reply.quickMathUpdate!.revision);
    expect(next.quickMathUpdate!.quickMath.players.find(p => p.playerId === a.id)?.correct).toBe(2);
    const deletion = await server.app.inject({ method: 'DELETE', url: '/api/profile', headers, payload: { receipt: randomUUID() } });
    expect(deletion.statusCode).toBe(200);
    const [stored] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, initial.code));
    expect(JSON.stringify(stored.state)).not.toContain(a.id);
    const current = await server.live.view(initial.code, b.id);
    expect(current.players.some(p => p.matchAlias && p.forfeited)).toBe(true);
    expect(current.quickMath!.players.some(p => p.correct === 2)).toBe(true);
    expect(current.quickMath!.you?.question).toEqual(first);
  } finally {
    for (const client of sockets) client.disconnect();
    await server.app.close();
    await db.close();
  }
});
