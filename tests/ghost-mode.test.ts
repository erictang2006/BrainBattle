import { randomUUID } from 'node:crypto';
import { liveRooms, openDatabase, profiles } from '@brain/db';
import { getGame, objectIdentity } from '@brain/games';
import { GHOST_EXPERIENCE as current, PROGRESSION_EXPERIENCE as previous,
  type LiveAck, type LiveCommand, type LiveSnapshot } from '@brain/shared/live';
import { eq } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { LiveService } from '../apps/api/src/live-service.js';
import { GameService } from '../apps/api/src/service.js';
import { becomeGhost, ghostPoints, recordGhostRound } from '../apps/api/src/ghost-mode.js';
import type { BoxSurvival } from '../apps/api/src/box-survival.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let live: LiveService;
let now = 1_820_000_000_000;

beforeAll(async () => {
  database = await openDatabase({ url: process.env.BRAIN_GHOST_TEST_POSTGRES });
});
beforeEach(() => { live = new LiveService(database.db, () => now); });
afterAll(async () => database?.close());

const view = (room: LiveSnapshot, id = room.hostId) => live.view(room.code, id, false, current);
const standing = (room: LiveSnapshot, id: string) => room.standings.find(p => p.playerId === id)!;
const send = (room: LiveSnapshot, id: string, command: LiveCommand) =>
  live.command(room.code, id, { ...command, matchNumber: room.matchNumber ?? 1 }, current);
const watch = (room: LiveSnapshot, id: string) => live.watch(room.code, id, id, current);

async function lobby(format: NonNullable<LiveSnapshot['format']>, size: number, experienceVersion: 11 | 12 = current) {
  now += 1_000_000;
  const players = Array.from({ length: size }, () => randomUUID());
  const profiles = new GameService(database.db, 'http://localhost:3000');
  for (const id of players) await profiles.profile(id);
  const room = await live.create(players[0], { format, experienceVersion });
  for (const id of players.slice(1)) await live.join(room.code, id, experienceVersion);
  for (const id of players) await watch(room, id);
  return { room, players };
}

async function start(room: LiveSnapshot) {
  const ready = await view(room);
  for (const player of ready.players) await send(ready, player.id, { action: 'ready', ready: true });
  return send(ready, ready.hostId, { action: 'start' });
}

async function boxAnswer(room: LiveSnapshot) {
  const [{ state }] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, room.code));
  const game = (state as { survival: BoxSurvival }).survival;
  return getGame('counting-boxes', 8).generate(game.seed, game.level).answer;
}

function boxSubmit(room: LiveSnapshot, id: string, answer: number) {
  return send(room, id, { action: 'submit', round: room.round!.number, answer, submissionId: randomUUID() });
}

it('counts the same cubes, settles without ghosts, and moves ghost ranks independently of survivors', async () => {
  const { room, players: [host, a, b, early, challenger] } = await lobby('counting-boxes', 5);
  const first = await start(room);
  const answer = await boxAnswer(first);
  now = first.round!.startsAt;
  expect((await view(room)).round!.puzzle).toEqual((await view(room, early)).round!.puzzle);
  now = first.round!.displayUntil;
  for (const id of [early, challenger]) await boxSubmit(first, id, 0);
  for (const id of [host, a, b]) await boxSubmit(first, id, answer);
  const settled = await view(room);
  expect(standing(settled, early)).toMatchObject({ rank: 4, ghostPoints: 0 });
  expect(standing(settled, challenger)).toMatchObject({ rank: 5, ghostPoints: 0 });
  expect(settled.round!.winners).toEqual([host, a, b]);

  now = settled.survival!.reviewUntil!;
  await expect(send(settled, early, { action: 'next-ready', level: 1 })).rejects.toThrow('Only active');
  for (const id of [host, a, b]) await send(settled, id, { action: 'next-ready', level: 1 });
  const queued = await view(room);
  expect(queued.survival!.ready).toEqual([host, a, b]);
  now = queued.nextAt!;
  const second = await view(room, challenger);
  expect(second.round).toMatchObject({ number: 2 });
  expect(second.round!.puzzle).toBeDefined();

  now = second.round!.displayUntil;
  const secondAnswer = await boxAnswer(second);
  await boxSubmit(second, challenger, secondAnswer);
  await boxSubmit(second, challenger, 0);
  await boxSubmit(second, b, 0);
  await boxSubmit(second, host, secondAnswer);
  const review = await boxSubmit(second, a, secondAnswer);
  expect(review.round!.winners).toEqual([host, a]);
  expect(review.round!.results!.filter(p => p.playerId === challenger)).toEqual([
    expect.objectContaining({ correct: true, submittedAnswer: secondAnswer }),
  ]);
  expect(standing(review, early)).toMatchObject({ rank: 5, ghostPoints: 0 });
  expect(standing(review, challenger)).toMatchObject({ rank: 4, ghostPoints: 67 });
  expect(standing(review, b)).toMatchObject({ rank: 3, ghostPoints: 80 });
  expect((await boxSubmit(second, early, secondAnswer)).standings).toEqual(review.standings);

  now = review.survival!.reviewUntil!;
  await send(review, host, { action: 'next-ready', level: 2 });
  now = review.survival!.readyDeadline!;
  const final = await view(room);
  expect(final.status).toBe('completed');
  expect(standing(final, host)).toMatchObject({ rank: 1 });
  expect(standing(final, a).ghostPoints).toBeUndefined();
  expect(standing(final, challenger).topGhost).toBe(true);
  const stats = new GameService(database.db, 'http://localhost:3000');
  expect(await stats.profileSummary(challenger)).toEqual({ gamesPlayed: 1, friendsCompleted: 1, ghostGames: 1 });
  expect(await stats.profileSummary(host)).toEqual({ gamesPlayed: 1, friendsCompleted: 1, ghostGames: 0 });
  expect((await live.soloSummary(challenger)).totalRuns).toBe(0);
  expect(final.players.find(p => p.id === a)?.forfeited).toBe(true);
});

it('keeps Number Memory clocks and difficulty survivor-controlled through reconnect and simultaneous elimination', async () => {
  const { room, players: [host, a, b, guest] } = await lobby('number-memory', 4);
  const running = await start(room);
  async function display(state: LiveSnapshot) {
    const startAt = state.numberMemory!.players[0].startsAt;
    if (startAt > now) {
      now = startAt - 1;
      expect((await view(room, guest)).numberMemory!.players.every(p => p.number === undefined)).toBe(true);
      now++;
    }
    const shown = await view(room);
    const player = shown.numberMemory!.players[0];
    expect((await view(room, guest)).numberMemory!.players.filter(p => p.playerId !== guest)
      .every(p => p.number === undefined)).toBe(true);
    now = player.displayUntil;
    return player;
  }
  function submit(id: string, level: number, answer: string) {
    return send(running, id, { action: 'number-submit', level, answer, submissionId: randomUUID() });
  }
  const first = await display(running);
  const wrong = (value: string) => value + '0';
  const eliminated = await submit(guest, 1, wrong(first.number!));
  expect(standing(eliminated, guest).ghostPoints).toBe(0);
  expect(eliminated.numberMemory!.reveal).toBeUndefined();
  for (const id of [host, a, b]) await submit(id, 1, first.number!);
  const review = await view(room, guest);
  expect(standing(review, guest).ghostPoints).toBe(0);
  expect(review.numberMemory!.reveal!.nextAt).toBe(now + 6000);
  await live.disconnect(guest);
  live = new LiveService(database.db, () => now);
  for (const id of [host, a, b, guest]) await watch(room, id);
  expect((await view(room, guest)).standings).toEqual(review.standings);

  now = review.numberMemory!.reveal!.nextAt;
  const second = await display(await view(room));
  expect((await view(room, guest)).numberMemory!.players.find(p => p.playerId === guest)?.level).toBe(2);
  await submit(guest, 2, wrong(second.number!));
  await submit(guest, 2, second.number!);
  for (const id of [host, a, b]) await submit(id, 2, second.number!);
  const next = await view(room);
  expect(next.numberMemory!.reveal).toMatchObject({ nextAt: now + 2000, players: expect.arrayContaining([
    expect.objectContaining({ playerId: guest, answer: wrong(second.number!), advances: false }),
  ]) });
  expect(standing(next, guest).ghostPoints).toBe(0);
  now = next.numberMemory!.reveal!.nextAt;
  const third = await display(await view(room));
  expect(third.level).toBe(3);
  await submit(guest, 3, third.number!);
  for (const id of [host, a, b]) await submit(id, 3, wrong(third.number!));
  now = (await view(room)).numberMemory!.reveal!.nextAt;
  const final = await view(room);
  expect(final.status).toBe('completed');
  expect(final.standings.filter(p => p.rank === 1).map(p => p.playerId)).toEqual([host, a, b]);
  expect(standing(final, guest)).toMatchObject({ rank: 4, ghostPoints: 50, topGhost: true });
  const fresh = await send(final, host, { action: 'rematch', format: 'visual-memory' });
  expect(fresh).toMatchObject({ status: 'lobby', matchNumber: 2 });
  expect(fresh.standings.every(p => p.ghostPoints === undefined)).toBe(true);
  await expect(send(running, guest, { action: 'number-submit', level: 3, answer: third.number!, submissionId: randomUUID() }))
    .rejects.toThrow('match has changed');
  const history = (await live.numberHistory(guest)).games.find(g => g.completed)!;
  expect((await live.view(history.code, guest, false, current)).standings).toEqual(final.standings);
});

it('preserves Visual Memory private batches, wrong-tile feedback and survivor-only review timings', async () => {
  const { room, players: [host, a, b, guest] } = await lobby('visual-memory', 4);
  const running = await start(room);
  async function recall(state: LiveSnapshot) {
    const ready = state.memory!.players[0];
    now = ready.startsAt;
    const shown = await view(room, guest);
    const player = shown.memory!.players.find(p => p.playerId === guest)!;
    expect(shown.memory!.players.filter(p => p.playerId !== guest).every(p => p.highlighted === undefined)).toBe(true);
    now = player.displayUntil;
    await view(room);
    const right = player.highlighted!;
    const wrong = Array.from({ length: player.gridSize ** 2 }, (_, i) => i).filter(i => !right.includes(i));
    const tap = (id: string, tiles: number[]) => send(running, id, {
      action: 'memory-taps', level: player.level, attempt: player.attempt, tiles,
    });
    return { right, wrong, tap };
  }
  let state = running;
  for (let turn = 1; turn <= 3; turn++) {
    const { right, wrong, tap } = await recall(state);
    await tap(guest, wrong.slice(0, 3));
    for (const id of [host, a, b]) await tap(id, right);
    const reveal = await view(room);
    now = reveal.memory!.reveal!.nextAt;
    state = await view(room);
  }
  expect(standing(state, guest)).toMatchObject({ rank: 4, ghostPoints: 160 });
  expect(state.memory!.eligible).toEqual([host, a, b]);
  const fourth = await recall(state);
  const batch = await fourth.tap(guest, fourth.wrong.slice(0, 4));
  expect(live.memoryUpdate(batch, guest)?.player).toMatchObject({ phase: 'recall', wrong: fourth.wrong.slice(0, 4), lives: 0 });
  expect(live.memoryUpdate(batch, host)).toBeUndefined();
  expect((await view(room)).memory!.players.find(p => p.playerId === guest)?.wrong).toEqual([]);
  await fourth.tap(guest, [...fourth.wrong.slice(0, 4), ...fourth.right.slice(0, 1)]);
  await fourth.tap(host, fourth.right);
  await fourth.tap(a, fourth.right);
  const reveal = await fourth.tap(b, fourth.right);
  expect(reveal.memory!.reveal!.nextAt).toBe(now + 4000);
  expect(standing(reveal, guest).ghostPoints).toBe(160);
  expect((await fourth.tap(guest, fourth.right)).revision).toBe(reveal.revision);
  now = reveal.memory!.reveal!.nextAt;
  const fifth = await recall(await view(room));
  await fifth.tap(guest, fifth.right);
  for (const id of [host, a, b]) await fifth.tap(id, fifth.right);
  const next = await view(room);
  expect(standing(next, guest).ghostPoints).toBe(210);
  expect(JSON.stringify(next)).not.toMatch(/eliminatedTurn|"accuracy":|"seed":/);
  expect(await live.memoryHistory(guest)).toMatchObject({ bestLevel: 1, games: [
    expect.objectContaining({ level: 1, rank: 4 }),
  ] });
});

it('lets Object Memory ghosts use the original study art and recognition without holding the Ready barrier', async () => {
  const { room, players: [host, a, guest] } = await lobby('object-memory', 3);
  await send(room, host, { action: 'set-progression', mode: 'ready' });
  let state = await start(room);

  async function study(current: LiveSnapshot) {
    const game = current.objectMemory!;
    if (now < game.memorizeAt) {
      now = game.memorizeAt - 1;
      expect((await view(room, guest)).objectMemory!.you).toBeUndefined();
      now++;
    }
    const collection = (await view(room)).objectMemory!.you!.collection!;
    now = game.recognizeAt;
    return new Set(collection.map(objectIdentity));
  }
  async function recognize(id: string, collection: Set<string>, incorrect = false) {
    const visible = (await view(room, id)).objectMemory!;
    const turn = visible.you!.turn!;
    const seen = collection.has(objectIdentity(turn.object));
    const command = { action: 'object-memory-submit', matchNumber: 1, level: visible.level, index: turn.index,
      seen: incorrect ? !seen : seen } as const;
    const response = await send(state, id, command);
    expect(response.objectMemory!.you?.feedback).toMatchObject({ index: turn.index, correct: !incorrect });
    return { until: response.objectMemory!.you!.feedback!.until, command };
  }

  let collection = await study(state);
  for (let question = 1; question <= state.objectMemory!.questionCount; question++) {
    let ghostUntil = now;
    if (question <= 3) ghostUntil = (await recognize(guest, collection, true)).until;
    const ghostFeedbackEnd = question === 4 ? (await recognize(guest, collection, true)).until : undefined;
    const first = await recognize(host, collection);
    const second = await recognize(a, collection);
    now = Math.max(first.until, second.until, ghostUntil);
    if (ghostFeedbackEnd !== undefined) expect(ghostFeedbackEnd).toBeGreaterThan(now);
  }
  state = await view(room);
  expect(standing(state, guest)).toMatchObject({ ghostPoints: 0, rank: 3 });
  const gate = state.progressionGate!;
  expect(gate.eligible).toEqual([host, a]);
  const ready = { action: 'progression-ready', matchNumber: 1, turn: gate.turn } as const;
  await expect(send(state, guest, ready)).rejects.toThrow('Only active');
  await send(state, host, ready);
  state = await send(state, a, ready);
  now = state.progressionGate!.countdownAt!;
  state = await view(room);

  const studyStart = now;
  const hostArt = (await view(room)).objectMemory!.you!.collection!.map(objectIdentity);
  expect((await view(room, guest)).objectMemory!.you!.collection!.map(objectIdentity)).toEqual(hostArt);
  expect(studyStart).toBe(state.objectMemory!.memorizeAt);
  collection = new Set(hostArt);
  now = state.objectMemory!.recognizeAt;
  const successful = await recognize(guest, collection);
  const repeat = await send(state, guest, successful.command);
  expect(repeat.objectMemory?.you?.feedback?.until).toBe(successful.until);
  const missed = { ...successful.command, seen: !successful.command.seen };
  await expect(send(state, guest, missed)).rejects.toThrow('no longer accepting');
  now = successful.until;
  const incorrect = await recognize(guest, collection, true);
  expect((await view(room, guest)).objectMemory!.players.find(p => p.playerId === guest)?.lives).toBe(0);
  now = incorrect.until;
  for (let question = 1; question <= state.objectMemory!.questionCount; question++) {
    await recognize(host, collection);
    now = (await recognize(a, collection)).until;
  }
  state = await view(room);
  expect(state.progressionGate!.eligible).toEqual([host, a]);
  expect(standing(state, guest).ghostPoints).toBe(Math.round(200 / (3 * state.objectMemory!.questionCount)));
  await expect(send(state, guest, { ...successful.command, index: 3 })).rejects.toThrow('level has changed');
});

it('preserves host transfer, leave, room exclusions and previous-client spectator rooms', async () => {
  const { room, players: [host, guest, a, b, blocked] } = await lobby('counting-boxes', 5);
  await send(room, host, { action: 'kick-player', targetId: blocked, matchNumber: 1 });
  await expect(live.watch(room.code, blocked, 'blocked', current)).rejects.toMatchObject({ publicCode: 'room_removed' });
  await expect(live.join(room.code, guest, previous)).rejects.toMatchObject({ publicCode: 'client_update_required' });
  await expect(live.watch(room.code, guest, 'old', previous)).rejects.toMatchObject({ publicCode: 'client_update_required' });
  await expect(live.command(room.code, guest, { action: 'ready', ready: true, matchNumber: 1 }, previous))
    .rejects.toMatchObject({ publicCode: 'client_update_required' });
  const active = await start(room);
  const answer = await boxAnswer(active);
  now = active.round!.displayUntil;
  await boxSubmit(active, host, 0);
  for (const id of [guest, a, b]) await boxSubmit(active, id, answer);
  expect(standing(await view(room), host).ghostPoints).toBe(0);
  const left = await send(active, host, { action: 'leave' });
  expect(left.hostId).toBe(guest);
  expect(standing(left, host).ghostPoints).toBeUndefined();
  expect(left.players.find(p => p.id === host)?.forfeited).toBe(true);
  await expect(boxSubmit(active, host, answer)).rejects.toThrow();
  expect(left.players.some(p => p.id === blocked)).toBe(false);

  const legacy = await lobby('counting-boxes', 3, previous);
  const old = await start(legacy.room);
  const oldAnswer = await boxAnswer(old);
  now = old.round!.displayUntil;
  await boxSubmit(old, legacy.players[2], 0);
  for (const id of legacy.players.slice(0, 2)) await boxSubmit(old, id, oldAnswer);
  const oldSpectator = await live.view(old.code, legacy.players[2], false, previous);
  expect(standing(oldSpectator, legacy.players[2]).ghostPoints).toBeUndefined();
  expect(oldSpectator.survival!.players[2].eliminated).toBe(true);
});

it.each(['reaction-time', 'odd-one-out', 'quick-math', 'mixed-battle'] as const)('%s v12 retains its v11 game rules', async format => {
  const { room } = await lobby(format, 2);
  const state = await start(room);
  expect(state.standings.every(p => p.ghostPoints === undefined)).toBe(true);
  expect(JSON.stringify(state)).not.toContain('ghost');
  if (format === 'mixed-battle') {
    now = state.mixed!.nextAt!;
    const stage = await view(room);
    expect(stage.mixed).toMatchObject({ game: 'counting-boxes', total: 7 });
    expect(JSON.stringify(stage)).not.toContain('ghost');
  }
});

it('keeps solo practice outside Ghost Mode even for v12 callers', async () => {
  const { room } = await lobby('visual-memory', 2);
  const solo = await live.create(room.hostId, { format: 'visual-memory', solo: true, experienceVersion: current });
  const player = solo.memory!.players[0];
  expect(solo.mode).toBe('solo');
  expect(player.lives).toBe(3);
  const [{ state }] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, solo.code));
  expect(JSON.stringify(state)).not.toContain('ghostTurn');
});

it('applies authenticated HTTP and Socket.IO rules to ghosts, blocks and account deletion', async () => {
  const server = await createApp({ db: database.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  const url = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const sockets: Socket[] = [];
  try {
    async function guest(version = current as 11 | 12) {
      const session = await server.app.inject({ method: 'POST', url: '/api/native/session' });
      expect(session.statusCode).toBe(200);
      return { id: session.json<{ id: string }>().id,
        headers: { authorization: 'Bearer ' + session.headers['x-brain-session'],
          'x-brain-live-experience': String(version) } };
    }
    type Guest = Awaited<ReturnType<typeof guest>>;
    const request = (actor: Guest, method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) =>
      server.app.inject({ method, url: '/api/' + path, payload, headers: actor.headers });
    async function connect(actor: Guest) {
      const client = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: actor.headers });
      sockets.push(client);
      await new Promise<void>((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      return client;
    }
    const ask = (socket: Socket, event: string, payload: object) =>
      socket.timeout(3000).emitWithAck(event, payload) as Promise<LiveAck>;
    const [host, survivor, ghost, removed, stranger, old] = await Promise.all([
      guest(), guest(), guest(), guest(), guest(), guest(previous),
    ]);
    const created = await request(host, 'POST', 'live/rooms', { format: 'counting-boxes', experienceVersion: current });
    expect(created.statusCode).toBe(200);
    const room = created.json<LiveSnapshot>();
    const path = 'live/rooms/' + room.code;
    const socketSend = (socket: Socket, command: LiveCommand) =>
      ask(socket, 'room:command', { code: room.code, command: { ...command, matchNumber: 1 } });
    for (const actor of [survivor, ghost, removed])
      expect((await request(actor, 'POST', path + '/join', { experienceVersion: current })).statusCode).toBe(200);
    const [hostSocket, survivorSocket, ghostSocket, removedSocket, strangerSocket] = await Promise.all(
      [host, survivor, ghost, removed, stranger].map(connect));
    expect((await request(old, 'POST', path + '/join', { experienceVersion: previous })).json())
      .toMatchObject({ code: 'client_update_required' });
    const oldDevice = await connect({ ...ghost, headers: { ...ghost.headers, 'x-brain-live-experience': String(previous) } });
    expect(await ask(oldDevice, 'room:watch', { code: room.code })).toMatchObject({ ok: false, code: 'client_update_required' });
    const oldView = await request({ ...ghost, headers: { ...ghost.headers, 'x-brain-live-experience': String(previous) } },
      'GET', path);
    expect(oldView.json()).toMatchObject({ code: 'client_update_required' });
    for (const socket of [hostSocket, survivorSocket, ghostSocket, removedSocket]) {
      expect(await ask(socket, 'room:watch', { code: room.code })).toMatchObject({ ok: true });
    }
    expect(await socketSend(hostSocket, { action: 'set-progression', mode: 'automatic' })).toMatchObject({ ok: true });
    for (const socket of [hostSocket, survivorSocket, ghostSocket, removedSocket]) {
      expect(await socketSend(socket, { action: 'ready', ready: true })).toMatchObject({ ok: true });
    }
    const started = await socketSend(hostSocket, { action: 'start' });
    if (!started.ok || !started.state) throw new Error('Did not start room');
    now = started.state.round!.displayUntil;
    const first = await boxAnswer(started.state);
    const submit = (round: number, answer: number) =>
      ({ action: 'submit', round, answer, matchNumber: 1, submissionId: randomUUID() } as const);
    expect(await socketSend(strangerSocket, submit(1, first))).toMatchObject({ ok: false, code: 'room_membership_required' });
    for (const socket of [ghostSocket, removedSocket, survivorSocket, hostSocket]) {
      expect(await socketSend(socket, submit(1, socket === hostSocket || socket === survivorSocket ? first : 0)))
        .toMatchObject({ ok: true });
    }
    const review = (await request(host, 'GET', path)).json<LiveSnapshot>();
    expect(standing(review, ghost.id).ghostPoints).toBe(0);
    now = review.nextAt!;
    const second = (await request(host, 'GET', path)).json<LiveSnapshot>();
    now = second.round!.displayUntil;
    const score = await boxAnswer(second);
    const command = submit(2, score);
    expect((await request(ghost, 'POST', path + '/command', { ...command, ghostPoints: 1000 })).statusCode).toBe(400);
    expect(await ask(ghostSocket, 'room:command', { code: room.code, command: { ...command, ghostPoints: 1000 } }))
      .toMatchObject({ ok: false, status: 400 });
    // Two devices can send the same answer at the same time, but it scores once.
    const [http, socket] = await Promise.all([
      request(ghost, 'POST', path + '/command', command),
      socketSend(ghostSocket, command),
    ]);
    expect(http.statusCode).toBe(200);
    expect(socket).toMatchObject({ ok: true });
    expect(await socketSend(hostSocket, command)).toMatchObject({ ok: true });
    const reveal = await socketSend(survivorSocket, command);
    if (!reveal.ok || !reveal.state) throw new Error('Did not settle room');
    expect(standing(reveal.state, ghost.id).ghostPoints).toBe(67);
    expect(reveal.state.round!.results!.filter(p => p.playerId === ghost.id)).toHaveLength(1);
    const disconnected = new Promise<void>(resolve => { removedSocket.once('disconnect', () => resolve()); });
    expect((await request(removed, 'POST', 'safety/blocks', {
      targetId: survivor.id, contextId: room.id, contextKind: 'room',
    })).json()).toMatchObject({ blocked: true, exitedRooms: [room.code] });
    await disconnected;
    expect(await ask(await connect(removed), 'room:watch', { code: room.code })).toMatchObject({ ok: false });
    expect((await request(ghost, 'DELETE', 'profile', { receipt: randomUUID() })).json()).toEqual({ status: 'deleted' });
    expect(await database.db.select().from(profiles).where(eq(profiles.id, ghost.id))).toEqual([]);
    expect((await request(ghost, 'GET', path)).statusCode).toBe(401);
    const scrubbed = (await request(host, 'GET', path)).json<LiveSnapshot>();
    const alias = scrubbed.players.find(p => p.matchAlias)!;
    expect(alias).toMatchObject({ name: 'Deleted player', forfeited: true });
    expect(JSON.stringify(scrubbed)).not.toContain(ghost.id);
    expect(standing(scrubbed, alias.id).ghostPoints).toBeUndefined();
    expect(scrubbed.round!.results!.find(p => p.playerId === alias.id)?.submittedAnswer).toBeUndefined();
  } finally {
    for (const socket of sockets) socket.disconnect();
    await server.app.close();
  }
});

it('rewards precision and protects the survival advantage in 2-, 4-, 6- and 8-player scoring scenarios', () => {
  function simulate(eliminated: number, answers: number[]) {
    const player = becomeGhost(eliminated);
    for (const [index, answer] of answers.entries()) recordGhostRound(player, eliminated + index + 1, answer);
    return ghostPoints(player);
  }
  for (const size of [2, 4, 6, 8]) {
    // The two-player match may end in the first turn without a ghost opportunity.
    const perfect = Array(size - 2).fill(1) as number[];
    const random = perfect.map((_, i) => Number(i % 3 === 1));
    expect(simulate(1, perfect)).toBeGreaterThanOrEqual(simulate(1, random));
    if (perfect.length) {
      expect(simulate(1, perfect)).toBeGreaterThan(simulate(1, perfect.map(() => 0)));
      expect(simulate(2, perfect.slice(1))).toBeGreaterThan(simulate(1, perfect));
    }
  }
  const player = becomeGhost(2);
  recordGhostRound(player, 3, 2, 4);
  recordGhostRound(player, 3, 1);
  expect(ghostPoints(player)).toBe(113);
});
