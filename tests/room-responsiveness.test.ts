import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { openDatabase, profiles } from '@brain/db';
import { createLiveInput, type LiveAck, PROGRESSION_EXPERIENCE, type LiveCommand, type LiveSnapshot } from '@brain/shared/live';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';

let db: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let url: string;
let now = 1_803_000_000_000;

beforeAll(async () => {
  db = await openDatabase();
  server = await createApp({ db: db.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  url = await server.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await server?.app.close();
  await db?.close();
});

async function guest() {
  const response = await server.app.inject({ method: 'POST', url: '/api/native/session' });
  expect(response.statusCode).toBe(200);
  return { id: response.json().id as string,
    headers: { authorization: `Bearer ${response.headers['x-brain-session']}` } };
}

type Guest = Awaited<ReturnType<typeof guest>>;

async function subscribe(guest: Guest, code: string, version?: number) {
  const headers = version ? { ...guest.headers, 'x-brain-live-experience': String(version) } : guest.headers;
  const socket = io(url, { transports: ['websocket'], extraHeaders: headers, reconnection: false, forceNew: true });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    const ack = await socket.timeout(2000).emitWithAck('room:watch', { code }) as LiveAck;
    if (!ack.ok || !ack.state) throw new Error('Unable to watch fixture room');
    expect(ack.viewerId).toBe(guest.id);
    return { socket, state: ack.state };
  } catch (error) {
    socket.disconnect();
    throw error;
  }
}

async function send(socket: Socket, code: string, command: LiveCommand, upload = 0, download = 0) {
  await wait(upload);
  const ack = await socket.timeout(3000).emitWithAck('room:command', { code, command }) as LiveAck;
  await wait(download);
  return ack;
}

function snapshot(ack: LiveAck): LiveSnapshot {
  if (!ack.ok || !ack.state) throw new Error(ack.ok ? 'Missing snapshot' : ack.error);
  return ack.state;
}

it('reconciles overlapping tap prefixes after reordered delivery, waits for an offline player, and starts one three-second countdown', async () => {
  const [a, b, outsider] = await Promise.all([guest(), guest(), guest()]);
  const { code, matchNumber } = await server.live.create(a.id, createLiveInput.parse({
    format: 'visual-memory', experienceVersion: 6,
  }));
  await expect(server.live.join(code, b.id, 5)).rejects.toThrow('Update Brain Battle');
  await server.live.join(code, b.id, 6);
  const sa = (await subscribe(a, code)).socket;
  let sb = (await subscribe(b, code)).socket;
  try {
    for (const socket of [sa, sb]) snapshot(await send(socket, code, { action: 'ready', matchNumber, ready: true }));
    const start = snapshot(await send(sa, code, { action: 'start', matchNumber }));
    expect(start.memory!.players.every(p => p.highlighted === undefined)).toBe(true);
    now = start.memory!.startsAt;
    const shown = await server.live.view(code, a.id);
    const mine = shown.memory!.players.find(p => p.playerId === a.id)!;
    const [first, second, third] = mine.highlighted!;
    const [miss, anotherMiss] = Array.from({ length: 9 }, (_, i) => i).filter(i => !mine.highlighted!.includes(i));
    expect(shown.memory!.players.find(p => p.playerId === b.id)?.highlighted).toBeUndefined();
    const tap = (tiles: number[]) => ({ action: 'memory-taps' as const, matchNumber, level: 1, attempt: 1, tiles });
    expect(snapshot(await send(sa, code, tap([first]))).memory!.players[0].correct).toEqual([]);
    await expect(server.live.command(code, outsider.id, tap([first]))).rejects.toThrow('member');
    now = mine.displayUntil;
    // Delivery and acknowledgement delay are independent; both orders are exercised.
    const [longer, shorter, final] = await Promise.all([
      send(sa, code, tap([first, miss, second]), 160, 350),
      send(sa, code, tap([first, miss]), 80, 420),
      send(sa, code, tap([first, miss, second, miss, third, anotherMiss]), 120, 20),
    ]);
    const settled = snapshot(final);
    expect(settled.memory!.players[0]).toMatchObject({
      phase: 'cleared', lives: 3, totalMistakes: 1, correct: [first, second, third], wrong: [miss],
    });
    expect(snapshot(longer).revision).toBe(settled.revision);
    expect(snapshot(shorter).revision).toBeLessThan(settled.revision);
    expect(settled.memory!.eligible).toEqual([a.id, b.id]);
    expect(settled.memory!.reveal).toBeUndefined();

    sb.disconnect();
    await wait(250);
    const disconnected = await server.live.view(code, a.id);
    expect(disconnected.players[1].connected).toBe(false);
    expect(disconnected.memory!.players[1].phase).toBe('recall');
    expect(disconnected.memory!.eligible).toContain(b.id);
    const reconnected = await subscribe(b, code);
    sb = reconnected.socket;
    expect(reconnected.state.memory!.players[0]).toMatchObject({ phase: 'cleared', correct: [], wrong: [] });
    expect(reconnected.state.memory!.players[1].displayUntil).toBe(mine.displayUntil);
    now += 500;
    const lastTileAt = now;
    const revealed = snapshot(await send(sb, code, tap([first, second, third]), 120, 230));
    expect(revealed.memory!.reveal).toMatchObject({ startsAt: lastTileAt, nextAt: lastTileAt + 3000 });
    expect(revealed.memory!.players[1].feedbackUntil).toBe(lastTileAt + 1150);
    now += 2999;
    expect((await server.live.view(code, a.id)).memory!.level).toBe(1);
    now += 1;
    const next = await server.live.view(code, b.id);
    expect(next.memory!.level).toBe(2);
    expect(next.memory!.players.every(p => p.startsAt === now && p.phase === 'display')).toBe(true);
    expect(snapshot(await send(sb, code, tap([anotherMiss]), 100, 100)).memory!.players[1].wrong).toEqual([]);
    const secondTurn = next.memory!.players[1];
    const [wrongA, wrongB, wrongC] = Array.from({ length: 9 }, (_, i) => i)
      .filter(i => !secondTurn.highlighted!.includes(i));
    now = secondTurn.displayUntil;
    const misses = snapshot(await send(sb, code, {
      ...tap([wrongA, wrongA, wrongB, wrongC, secondTurn.highlighted![0]]), level: 2,
    }, 125, 200));
    expect(misses.memory!.players[1]).toMatchObject({
      phase: 'lifeLost', lives: 2, totalMistakes: 3, wrong: [wrongA, wrongB, wrongC], correct: [],
    });
  } finally {
    sa.disconnect();
    sb.disconnect();
  }
});

it('keeps v11 recall receipts private, accepts reordered prefixes and broadcasts terminal feedback', async () => {
  const version = PROGRESSION_EXPERIENCE;
  const [a, b] = await Promise.all([guest(), guest()]);
  const { code, matchNumber } = await server.live.create(a.id, createLiveInput.parse({
    format: 'visual-memory', experienceVersion: version,
  }));
  await server.live.join(code, b.id, version);
  const sa = (await subscribe(a, code, version)).socket;
  const secondDevice = (await subscribe(a, code, version)).socket;
  const sb = (await subscribe(b, code, version)).socket;
  try {
    for (const socket of [sa, sb]) await send(socket, code, { action: 'ready', matchNumber, ready: true });
    const started = snapshot(await send(sa, code, { action: 'start', matchNumber }));
    now = started.memory!.startsAt;
    const displayed = (await server.live.view(code, a.id, false, version)).memory!.players[0];
    const [first, second, third] = displayed.highlighted!;
    const miss = Array.from({ length: 9 }, (_, i) => i).find(i => !displayed.highlighted!.includes(i))!;
    now = displayed.displayUntil;
    await server.live.tickRoom(code);
    await wait(20);
    const observed: LiveSnapshot[] = [];
    let privateEvents = 0;
    sb.on('room:state', state => observed.push(state));
    sb.on('room:memory', () => privateEvents++);
    const received = new Promise<unknown>(resolve => secondDevice.once('room:memory', resolve));
    const tap = (tiles: number[]) => ({ action: 'memory-taps' as const, matchNumber, level: 1, attempt: 1, tiles });
    const [older, newer] = await Promise.all([
      send(sa, code, tap([first]), 0, 50),
      send(sa, code, tap([first, miss, second]), 10, 0),
    ]);
    expect(older.ok && older.memoryUpdate?.player).toMatchObject({ correct: [first], wrong: [] });
    expect(newer.ok && newer.memoryUpdate?.player).toMatchObject({ correct: [first, second], wrong: [miss] });
    expect(older.ok && older.memoryUpdate?.revision).toBeLessThan(newer.ok && newer.memoryUpdate!.revision || 0);
    expect(await received).toMatchObject({ player: { playerId: a.id, correct: [first] } });
    expect(newer.ok && newer.state).toBeUndefined();
    expect(newer.ok && newer.memoryUpdate?.player.highlighted).toBeUndefined();
    expect(observed).toHaveLength(0);
    expect(privateEvents).toBe(0);
    const cleared = snapshot(await send(sa, code, tap([first, miss, second, third])));
    expect(cleared.memory!.players[0]).toMatchObject({ phase: 'cleared', correct: [first, second, third] });
    await wait(30);
    expect(observed.at(-1)?.memory!.players[0]).toMatchObject({ phase: 'cleared', correct: [], wrong: [] });
  } finally {
    [sa, sb, secondDevice].forEach(socket => socket.disconnect());
  }
});

it('releases Number Memory at the actual server boundary and bounds late delivery and reconnect to the same turn', async () => {
  const [a, b] = await Promise.all([guest(), guest()]);
  const { code, matchNumber } = await server.live.create(a.id, createLiveInput.parse({
    format: 'number-memory', experienceVersion: 6,
  }));
  await server.live.join(code, b.id, 6);
  const sa = (await subscribe(a, code)).socket;
  let sb = (await subscribe(b, code)).socket;
  try {
    for (const socket of [sa, sb]) snapshot(await send(socket, code, { action: 'ready', matchNumber, ready: true }));
    const start = snapshot(await send(sa, code, { action: 'start', matchNumber }));
    const scheduled = start.numberMemory!.players[0].startsAt;
    now = scheduled - 1;
    expect((await server.live.view(code, a.id)).numberMemory!.players.every(p => !p.number)).toBe(true);
    // A late scheduler and a real delayed response still leave room to display the full two seconds.
    now = scheduled + 875;
    const releasedAt = now;
    const owner = await server.live.view(code, a.id);
    await wait(380);
    now += 380;
    const p = owner.numberMemory!.players[0];
    expect(p.number).toHaveLength(1);
    expect(owner.numberMemory!.players[1].number).toBeUndefined();
    expect(p.startsAt).toBe(releasedAt);
    expect(p.displayUntil - now).toBeGreaterThanOrEqual(2000);
    const answer = (value: string) => ({
      action: 'number-submit' as const, level: 1, matchNumber, answer: value, submissionId: randomUUID(),
    });
    const premature = snapshot(await send(sa, code, answer(p.number!)));
    expect(premature.numberMemory!.players[0].completedLevel).toBe(0);
    sb.disconnect();
    now = releasedAt + 2380;
    const reopened = await subscribe(b, code);
    sb = reopened.socket;
    expect(reopened.state.numberMemory!.players[1]).toMatchObject({ startsAt: releasedAt, displayUntil: p.displayUntil });
    const locked = snapshot(await send(sa, code, answer(p.number!), 110, 230));
    expect(locked.numberMemory!.players[0]).toMatchObject({ completedLevel: 1, phase: 'cleared' });
    now = p.displayUntil;
    const after = await server.live.view(code, b.id);
    expect(after.numberMemory!.players[1]).toMatchObject({ startsAt: releasedAt, phase: 'recall' });
    expect(after.numberMemory!.players[1].number).toBeUndefined();
    expect(after.numberMemory!.reveal).toBeUndefined();
  } finally {
    sa.disconnect();
    sb.disconnect();
  }
});

it('switches and replays all formats in one room, rejects stale commands, and archives scores before and after host succession', async () => {
  const [a, b, c] = await Promise.all([guest(), guest(), guest()]);
  const players = [a, b, c];
  await db.db.update(profiles).set({ avatarId: 'owl' });
  let state = await server.live.create(a.id, createLiveInput.parse({ experienceVersion: 6 }));
  const { code, id: roomId } = state;
  for (const guest of players.slice(1)) await server.live.join(code, guest.id, 6);
  for (const guest of players) state = await server.live.watch(code, guest.id, guest.id);
  const command = (guest: Guest, input: Exclude<LiveCommand, { action: 'quick-math-submit' | 'object-memory-submit' | 'progression-ready' | 'kick-player' }>) => server.live.command(code, guest.id, {
    ...input, matchNumber: state.matchNumber,
  });
  const games = ['counting-boxes', 'visual-memory', 'number-memory', 'reaction-time',
    'odd-one-out', 'mixed-battle', 'visual-memory', 'visual-memory'] as const;
  for (const [index, format] of games.entries()) {
    const matchNumber = index + 1;
    expect(state).toMatchObject({ code, id: roomId, matchNumber, format, status: 'lobby', hostId: a.id });
    expect(state.players.map(p => p.id)).toEqual(players.map(p => p.id));
    expect(state.players.every(p => !p.ready && p.avatarId === 'owl')).toBe(true);
    expect(state.round ?? state.memory ?? state.numberMemory ?? state.odd ?? state.reaction).toBeUndefined();
    if (index) await expect(server.live.command(code, a.id, {
      action: 'start', matchNumber: matchNumber - 1,
    })).rejects.toThrow('match has changed');
    for (const player of players) await command(player, { action: 'ready', ready: true });
    state = await command(a, { action: 'start' });
    expect(state.status).toBe('running');
    if (state.survival) {
      now = state.round!.displayUntil;
      for (const player of players) state = await command(player, {
        action: 'submit', round: 1, answer: null, submissionId: randomUUID(),
      });
    }
    for (let advances = 0; state.status === 'running' && advances < 30; advances++) {
      now += 400_000;
      state = await server.live.view(code, a.id);
    }
    expect(state.status).toBe('completed');
    if (format === 'mixed-battle') expect(state.mixed?.games).toHaveLength(5);

    if (index !== games.length - 1) {
      const next = games[index + 1] === format ? undefined : games[index + 1];
      await expect(command(b, { action: 'rematch', format: next })).rejects.toThrow('host');
      state = await command(a, { action: 'rematch', format: next });
      await expect(server.live.command(code, a.id, { action: 'rematch', matchNumber }))
        .rejects.toThrow('match has changed');
    }
  }
  const previousScores = state.standings;
  state = await command(a, { action: 'leave' });
  expect(state.hostId).toBe(b.id);
  expect(state.standings).toEqual(previousScores);
  expect(state.players[0].departed).toBe(true);
  await expect(command(a, { action: 'rematch' })).rejects.toThrow();
  state = await command(b, { action: 'rematch', format: 'mixed-battle' });
  expect(state.players.map(p => p.id)).toEqual([b.id, c.id]);
  expect(state.code).toBe(code);
  expect((await server.live.memoryHistory(a.id)).games.filter(game => game.completed)).toHaveLength(3);
  state = await command(b, { action: 'leave' });
  expect(state.hostId).toBe(c.id);
  state = await command(c, { action: 'leave' });
  expect(state.status).toBe('closed');
});
