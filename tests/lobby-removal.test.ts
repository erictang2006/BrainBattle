import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { PROGRESSION_EXPERIENCE as current, type LiveAck, type LiveCommand, type LiveSnapshot } from '@brain/shared/live';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { createApp } from '../apps/api/src/app.js';
import { LiveService } from '../apps/api/src/live-service.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let url: string;
let now = 1_820_000_000_000;
const sockets: Socket[] = [];

beforeAll(async () => {
  database = await openDatabase();
  server = await createApp({ db: database.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now });
  url = await server.app.listen({ host: '127.0.0.1', port: 0 });
});
afterEach(() => sockets.splice(0).forEach(socket => socket.disconnect()));
afterAll(async () => {
  await server?.app.close();
  await database?.close();
});

async function enroll() {
  const response = await server.app.inject({ method: 'POST', url: '/api/native/session' });
  expect(response.statusCode).toBe(200);
  return { id: response.json().id as string, authorization: `Bearer ${response.headers['x-brain-session']}` };
}
type Guest = Awaited<ReturnType<typeof enroll>>;

function request(guest: Guest, path: string, payload?: object, version = current) {
  return server.app.inject({ url: '/api/live/rooms' + path, method: payload ? 'POST' : 'GET', payload,
    headers: { authorization: guest.authorization, 'x-brain-live-experience': String(version) } });
}
async function room(host: Guest, format = 'visual-memory', experienceVersion = current): Promise<LiveSnapshot> {
  const response = await request(host, '', { format, experienceVersion });
  expect(response.statusCode).toBe(200);
  return response.json();
}
async function join(guest: Guest, code: string, version = current) {
  const response = await request(guest, `/${code}/join`, { experienceVersion: version }, version);
  expect(response.statusCode).toBe(200);
  return response.json<LiveSnapshot>();
}
async function connect(guest: Guest, version = current, supportsRemoval = true) {
  const socket = io(url, { transports: ['websocket'], reconnection: false, forceNew: true,
    extraHeaders: { authorization: guest.authorization, 'x-brain-live-experience': String(version),
      ...(supportsRemoval ? { 'x-brain-room-removal': '1' } : {}) } });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

const ask = (socket: Socket, eventName: string, payload: unknown) =>
  socket.timeout(3000).emitWithAck(eventName, payload) as Promise<LiveAck>;
const watch = (socket: Socket, code: string) => ask(socket, 'room:watch', { code });
const send = (socket: Socket, code: string, command: LiveCommand) => ask(socket, 'room:command', { code, command });
const kick = (targetId: string, matchNumber = 1) => ({ action: 'kick-player', targetId, matchNumber }) as const;
const removedError = { code: 'room_removed', error: 'The host removed you from the room.' };
const event = <T>(socket: Socket, name: string) =>
  new Promise<T>(resolve => socket.once(name, resolve));
const snapshot = (ack: LiveAck) => {
  if (!ack.ok || !ack.state) throw new Error('Expected a room snapshot');
  return ack.state;
};

it('authorizes the current host, notifies only the removed guest’s devices and frees their seat', async () => {
  const [host, target, guest, outsider] = await Promise.all([enroll(), enroll(), enroll(), enroll()]);
  const { code } = await room(host, 'mixed-battle');
  await join(target, code);
  await join(guest, code);
  const [hostSocket, targetSocket, otherDevice, guestSocket] = await Promise.all(
    [host, target, target, guest].map(actor => connect(actor)));
  for (const socket of [hostSocket, targetSocket, guestSocket]) {
    expect(snapshot(await watch(socket, code)).canKickPlayers).toBe(true);
  }
  // Another device is connected and watching an unrelated room.
  const spare = await room(target);
  expect(snapshot(await watch(otherDevice, spare.code)).hostId).toBe(target.id);
  expect(await send(guestSocket, code, kick(target.id))).toMatchObject({ ok: false, status: 403 });
  const forbidden = await request(outsider, `/${code}/command`, kick(target.id));
  expect(forbidden.statusCode).toBe(403);
  expect(forbidden.json().code).toBe('room_membership_required');
  expect(await send(hostSocket, code, kick(host.id))).toMatchObject({ ok: false, status: 400 });
  expect(await send(hostSocket, code, kick(outsider.id))).toMatchObject({ ok: false, status: 409 });
  expect(await send(hostSocket, code, kick(target.id, 2))).toMatchObject({ ok: false, status: 409 });
  for (const command of [
    { action: 'kick-player', targetId: target.id },
    kick('not-a-uuid'),
    { ...kick(target.id), hostId: host.id },
    kick(target.id, 0),
  ]) {
    expect((await request(host, `/${code}/command`, command)).statusCode).toBe(400);
    expect(await ask(hostSocket, 'room:command', { code, command })).toMatchObject({ ok: false, status: 400 });
  }
  expect((await send(guestSocket, code, { action: 'ready', ready: true, matchNumber: 1 })).ok).toBe(true);
  let otherNotices = 0, targetLobbyStates = 0;
  guestSocket.on('room:removed', () => otherNotices++);
  hostSocket.on('room:removed', () => otherNotices++);
  const kickedOnBoth = Promise.all([event(targetSocket, 'room:removed'), event(otherDevice, 'room:removed')]);
  const result = snapshot(await send(hostSocket, code, kick(target.id)));
  expect(await kickedOnBoth).toEqual([{ code }, { code }]);
  targetSocket.on('room:state', (state: LiveSnapshot) => { if (state.code === code) targetLobbyStates++; });
  expect(result.players.map(p => p.id)).toEqual([host.id, guest.id]);
  expect(result.players[1].ready).toBe(true);
  expect(JSON.stringify(result)).not.toContain(target.id);
  expect(await send(hostSocket, code, kick(target.id))).toMatchObject({ ok: false, status: 409 });
  const rosterUpdate = new Promise<LiveSnapshot>(resolve => {
    const updated = (state: LiveSnapshot) => {
      if (!state.players.some(p => p.id === outsider.id)) return;
      guestSocket.off('room:state', updated);
      resolve(state);
    };
    guestSocket.on('room:state', updated);
  });
  const remaining = await join(outsider, code);
  expect(remaining.players).toHaveLength(3);
  expect((await rosterUpdate).players.map(p => p.id)).toContain(outsider.id);
  expect(otherNotices).toBe(0);
  expect(targetLobbyStates).toBe(0);
  expect(snapshot(await watch(otherDevice, spare.code)).hostId).toBe(target.id);
  expect(targetSocket.connected).toBe(true);

  for (const response of [
    await request(target, `/${code}`),
    await request(target, `/${code}/join`, { experienceVersion: current }),
    await request(target, `/${code}/command`, { action: 'ready', ready: true, matchNumber: 1 }),
  ]) {
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(removedError);
  }
  expect(await watch(targetSocket, code)).toMatchObject({ ok: false, status: 403, ...removedError });
  const reconnect = await connect(target);
  expect(await watch(reconnect, code)).toMatchObject({ ok: false, status: 403, ...removedError });
  const profile = await server.app.inject({ url: '/api/native/session', headers: { authorization: target.authorization } });
  expect(profile.json().id).toBe(target.id);
  await join(target, (await room(host)).code);
});

it('preserves exclusions on restart and same-code replay and keeps completed history available', async () => {
  const [host, previousOpponent, denied] = await Promise.all([enroll(), enroll(), enroll()]);
  const { code } = await room(host, 'odd-one-out');
  await join(previousOpponent, code);
  await join(denied, code);
  const successful = await request(host, `/${code}/command`, kick(denied.id));
  expect(successful.statusCode).toBe(200);

  // A restarted service has fresh presence and transport maps but reads the same room row.
  const live = new LiveService(database.db, () => now);
  await expect(live.join(code, denied.id, current)).rejects.toMatchObject({ publicCode: 'room_removed' });
  await expect(live.watch(code, denied.id, 'new-session', current)).rejects.toMatchObject({ publicCode: 'room_removed' });
  const command = (actor: Guest, input: LiveCommand) => live.command(code, actor.id, input, current);
  for (const actor of [host, previousOpponent]) await live.watch(code, actor.id, actor.id, current);
  await command(host, { action: 'odd-round-count', matchNumber: 1, roundCount: 5 });
  for (const actor of [host, previousOpponent]) {
    await command(actor, { action: 'ready', matchNumber: 1, ready: true });
  }
  let running = await command(host, { action: 'start', matchNumber: 1 });
  expect(running.canKickPlayers).toBeUndefined();
  await expect(command(host, kick(previousOpponent.id))).rejects.toThrow('current lobby');
  for (let round = 1; round <= 5; round++) {
    now = running.odd!.deadline;
    running = await live.view(code, host.id, false, current);
    if (running.odd!.nextAt) {
      now = running.odd!.nextAt;
      running = await live.view(code, host.id, false, current);
    }
  }
  expect(running.status).toBe('completed');
  await expect(command(host, kick(previousOpponent.id))).rejects.toThrow('current lobby');
  const replay = await command(host, { action: 'rematch', matchNumber: 1 });
  expect(replay).toMatchObject({ code, matchNumber: 2, status: 'lobby', canKickPlayers: true });
  await expect(command(host, kick(previousOpponent.id))).rejects.toThrow('match has changed');
  expect((await command(host, kick(previousOpponent.id, 2))).players.map(p => p.id)).toEqual([host.id]);
  for (const player of [denied, previousOpponent]) {
    await expect(live.join(code, player.id, current)).rejects.toMatchObject({ publicCode: 'room_removed' });
  }
  const history = await live.oddHistory(previousOpponent.id);
  const result = history.games.find(game => game.completed);
  expect(result).toBeDefined();
  expect(result!.code).not.toBe(code);
  expect(await live.view(result!.code, previousOpponent.id, false, current)).toMatchObject({
    archived: true, matchNumber: 1, standings: running.standings,
  });
});

it('serializes host transfer and simultaneous kick, watch, join, and readiness actions', async () => {
  const [host, successor, target] = await Promise.all([enroll(), enroll(), enroll()]);
  const { code } = await room(host);
  await join(successor, code);
  await join(target, code);
  const [hostSocket, nextSocket, reconnect] = await Promise.all(
    [host, successor, target].map(actor => connect(actor)));
  await watch(hostSocket, code);
  await watch(nextSocket, code);
  expect(snapshot(await send(hostSocket, code, { action: 'leave', matchNumber: 1 })).hostId).toBe(successor.id);
  await join(host, code);
  expect(await send(hostSocket, code, kick(target.id))).toMatchObject({ ok: false, status: 403 });
  const [removed, watching, joining, ready] = await Promise.all([
    send(nextSocket, code, kick(target.id)),
    watch(reconnect, code),
    request(target, `/${code}/join`, { experienceVersion: current }),
    send(reconnect, code, { action: 'ready', matchNumber: 1, ready: true }),
  ]);
  expect(snapshot(removed).players.map(p => p.id)).toEqual([successor.id, host.id]);
  if (!watching.ok) expect(watching).toMatchObject(removedError);
  expect([200, 403]).toContain(joining.statusCode);
  if (!ready.ok) expect(ready).toMatchObject(removedError);
  expect(await watch(reconnect, code)).toMatchObject({ ok: false, ...removedError });
});

it('lets an older room client ready normally and forces it to revalidate after removal', async () => {
  const [host, older] = await Promise.all([enroll(), enroll()]);
  const previous = 10;
  const { code } = await room(host, 'visual-memory', previous);
  await join(older, code, previous);
  const socket = await connect(older, previous, false);
  expect(snapshot(await watch(socket, code)).experienceVersion).toBe(previous);
  expect(snapshot(await send(socket, code, { action: 'ready', matchNumber: 1, ready: true })).players[1].ready).toBe(true);
  const disconnected = event<string>(socket, 'disconnect');
  expect((await request(host, `/${code}/command`, kick(older.id))).statusCode).toBe(200);
  expect(await disconnected).toBe('io server disconnect');
  const retry = await request(older, `/${code}/join`, { experienceVersion: previous }, previous);
  expect(retry.statusCode).toBe(403);
  expect(retry.json()).toEqual(removedError);
  const newSocket = await connect(older, previous, false);
  expect(await watch(newSocket, code)).toMatchObject({ ok: false, status: 403, ...removedError });
});
