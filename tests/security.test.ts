import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { databaseEnvironment, openDatabase } from '@brain/db';
import { visualMemoryPattern } from '@brain/games';
import type { LiveAck, LiveSnapshot, MatchView } from '@brain/shared';
import { createApp } from '../apps/api/src/app.js';
import { advanceMemory, memoryView, retryMemory, startMemory } from '../apps/api/src/visual-memory.js';
import { startReaction, submitReaction } from '../apps/api/src/reaction-time.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let url: string;
let now = 1_800_000_000_000;
const sockets: Socket[] = [];

beforeAll(async () => {
  database = await openDatabase();
  server = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID(), now: () => now });
  url = await server.app.listen({ port: 0, host: '127.0.0.1' });
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await server?.app.close();
  await database?.close();
});

async function player() {
  const session = await server.app.inject({ method: 'POST', url: '/api/native/session' });
  expect(session.statusCode).toBe(200);
  const headers = { authorization: `Bearer ${session.headers['x-brain-session']}` };
  const id = session.json<{ id: string }>().id;
  return {
    id, headers,
    request: (method: 'POST' | 'GET', path: string, payload?: object) =>
      server.app.inject({ method, url: `/api/${path}`, headers, payload }),
  };
}

async function connect(headers: Record<string, string>) {
  const socket = io(url, { transports: ['websocket'], extraHeaders: headers, reconnection: false });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

const send = (socket: Socket, event: string, payload: object): Promise<LiveAck> =>
  socket.timeout(2500).emitWithAck(event, payload);

it('restricts Mixed Battle responses to members throughout preparation and preserves host authority', async () => {
  const host = await player(), guest = await player(), outsider = await player();
  const created = await host.request('POST', 'live/rooms', { experienceVersion: 5, format: 'mixed-battle' });
  expect(created.statusCode).toBe(200);
  const { code } = created.json<LiveSnapshot>();
  const room = `live/rooms/${code}`;
  expect((await guest.request('POST', `${room}/join`, { experienceVersion: 5 })).statusCode).toBe(200);
  const [a, b, c] = await Promise.all([connect(host.headers), connect(guest.headers), connect(outsider.headers)]);
  for (const member of [a, b]) {
    expect(await send(member, 'room:watch', { code })).toMatchObject({ ok: true });
    expect(await send(member, 'room:command', { code, command: { action: 'ready', ready: true, matchNumber: 1 } })).toMatchObject({ ok: true });
  }
  const start = { action: 'start', matchNumber: 1 };
  expect(await send(b, 'room:command', { code, command: start })).toMatchObject({ ok: false, status: 403 });
  expect(await send(a, 'room:command', { code, command: start })).toMatchObject({ ok: true, state: { mixed: { phase: 'prepare' } } });
  const submission = { action: 'submit', matchNumber: 1, round: 1, answer: null, submissionId: randomUUID() };
  expect((await outsider.request('GET', room)).statusCode).toBe(403);
  expect((await outsider.request('POST', `${room}/command`, submission)).statusCode).toBe(403);
  expect(await send(c, 'room:watch', { code })).toMatchObject({ ok: false, status: 403 });
  const denied = await send(c, 'room:command', { code, command: submission });
  expect(denied).toMatchObject({ ok: false, status: 403 });
  expect(denied).not.toHaveProperty('state');
  expect(await send(b, 'room:command', { code, command: submission })).toMatchObject({ ok: true, state: { mixed: { phase: 'prepare' } } });
  for (const socket of [a, b, c]) socket.disconnect();
});

it('binds match subscriptions to membership and rejects expired credentials on established connections', async () => {
  const host = await player(), outsider = await player();
  const match = (await host.request('POST', 'matches', { mode: 'challenge' })).json<MatchView>();
  const a = await connect(host.headers), b = await connect(outsider.headers);
  expect(await send(a, 'match:watch', { matchId: match.id })).toMatchObject({ ok: true });
  expect(await send(b, 'match:watch', { matchId: match.id })).toMatchObject({ ok: false, status: 404 });
  expect(await send(a, 'clock:sync', {})).toMatchObject({ ok: true });
  const previous = now;
  try {
    now += 30 * 24 * 60 * 60 * 1000;
    expect(await send(a, 'match:watch', { matchId: match.id })).toMatchObject({ ok: false, status: 401 });
    expect(await send(a, 'clock:sync', {})).toMatchObject({ ok: false, status: 401 });
  } finally {
    now = previous;
    a.disconnect();
    b.disconnect();
  }
});

it('shares the socket event budget across connections from one authenticated player', async () => {
  const host = await player();
  const match = (await host.request('POST', 'matches', { mode: 'challenge' })).json<MatchView>();
  const a = await connect(host.headers), b = await connect(host.headers);
  try {
    for (let n = 0; n < 600; n++) {
      expect(await send(n % 2 === 0 ? a : b, 'clock:sync', {})).toMatchObject({ ok: true });
    }
    expect(await send(a, 'match:watch', { matchId: match.id })).toMatchObject({ ok: false, status: 429 });
    expect(await send(b, 'clock:sync', {})).toMatchObject({ ok: false, status: 429 });
  } finally {
    a.disconnect();
    b.disconnect();
  }
});

it('revokes private table permissions even with Supabase-style default grants', async () => {
  const migration = await readFile(new URL('../packages/db/migrations/0006_private_tables.sql', import.meta.url), 'utf8');
  await database.db.transaction(async (tx) => {
    await tx.execute(sql.raw('CREATE ROLE anon'));
    await tx.execute(sql.raw('CREATE ROLE authenticated'));
    await tx.execute(sql.raw('GRANT ALL ON profiles, matches, rounds, attempts, live_rooms, brain_migrations TO PUBLIC, anon, authenticated'));
    await tx.execute(sql.raw(migration));
    const grants = await tx.execute(sql`SELECT count(*)::int AS remaining FROM information_schema.table_privileges
      WHERE table_schema = 'public' AND table_name IN ('profiles','matches','rounds','attempts','live_rooms','brain_migrations')
      AND grantee IN ('PUBLIC','anon','authenticated')`);
    expect(grants.rows).toEqual([{ remaining: 0 }]);
    const tables = await tx.execute(sql`SELECT count(*)::int AS protected FROM pg_class
      WHERE relname IN ('profiles','matches','rounds','attempts','live_rooms','brain_migrations') AND relrowsecurity`);
    expect(tables.rows).toEqual([{ protected: 6 }]);
  });
  for (const role of ['anon', 'authenticated']) {
    await expect(database.db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE ${sql.identifier(role)}`);
      await tx.execute(sql`SELECT seed FROM rounds`);
    })).rejects.toMatchObject({ cause: { code: '42501' } });
  }
});

it('rejects a secret key in the public Supabase Auth setting and refuses insecure production origins', async () => {
  const options = { db: database.db, secret: randomUUID(), production: true, origin: 'https://example.invalid', supabaseUrl: 'https://auth.example.invalid' };
  await expect(createApp({ ...options, supabaseKey: 'sb_secret_fixture' })).rejects.toThrow('publishable');
  await expect(createApp({ ...options, supabaseKey: 'sb_publishable_fixture', origin: 'http://example.invalid' })).rejects.toThrow('HTTPS');
  vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
  try {
    await expect(createApp({ ...options, supabaseKey: 'sb_publishable_fixture' })).rejects.toThrow('verified HTTPS');
  } finally {
    vi.unstubAllEnvs();
  }
});

it('requires the configured Origin for production cookie mutations and permits native bearer requests', async () => {
  const { id } = await player();
  const origin = 'https://example.invalid';
  const auth = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    expect(String(input)).toBe('https://auth.example.invalid/auth/v1/user');
    expect(init).toMatchObject({ redirect: 'error', signal: expect.any(AbortSignal) });
    return Response.json({ id });
  });
  const { app } = await createApp({
    db: database.db, secret: randomUUID(), production: true, origin,
    supabaseUrl: 'https://auth.example.invalid', supabaseKey: 'sb_publishable_fixture', now: () => now,
  });
  try {
    const session = { access: 'local-auth-fixture', expiresAt: now + 60_000 };
    const cookie = `bb-session=${encodeURIComponent(app.signCookie(JSON.stringify(session)))}`;
    const patch = (headers: Record<string, string>) => app.inject({
      method: 'PATCH', url: '/api/profile', headers, payload: { name: 'Verified Player' },
    });
    expect((await patch({ cookie })).statusCode).toBe(403);
    expect((await patch({ cookie, origin: 'https://other.example.invalid' })).statusCode).toBe(403);
    expect(auth).not.toHaveBeenCalled();
    expect((await patch({ cookie, origin })).json()).toMatchObject({ id, name: 'Verified Player' });
    const bearer = app.signCookie(JSON.stringify({ ...session, transport: 'native' }));
    expect((await patch({ authorization: `Bearer ${bearer}` })).statusCode).toBe(200);
    expect(auth).toHaveBeenCalledTimes(1);
    now += 5001;
    auth.mockImplementation(async () => Response.json({ message: 'Unavailable' }, { status: 503 }));
    const failure = await patch({ cookie, origin });
    expect(failure.statusCode).toBe(503);
    expect(failure.cookies).toHaveLength(0);
    expect(auth).toHaveBeenCalledTimes(2);
  } finally {
    auth.mockRestore();
    await app.close();
  }
});

it('charges one guest across room creation routes without blocking another guest', async () => {
  const first = await player(), second = await player();
  // Rotate lobby, solo and match routes: one guest may host only a few open lobbies at once.
  for (let i = 0; i < 15; i++) {
    const route = ['live/rooms', 'matches', 'quick-math/solo'][i % 3];
    const body = route === 'matches' ? { mode: 'solo' } : {};
    expect((await first.request('POST', route, body)).statusCode).toBe(200);
  }
  expect((await first.request('POST', 'visual-memory/solo', {})).statusCode).toBe(429);
  const created = await second.request('POST', 'live/rooms', { experienceVersion: 5 });
  expect(created.statusCode).toBe(200);
  const room = `live/rooms/${created.json<LiveSnapshot>().code}`;
  for (let i = 0; i < 20; i++)
    expect((await first.request('POST', `${room}/join`, { experienceVersion: 5 })).statusCode).toBe(200);
  expect((await first.request('POST', `${room}/join`, { experienceVersion: 5 })).statusCode).toBe(429);
});

it('releases per-player connection capacity when an authenticated client disconnects', async () => {
  const guest = await player();
  const peers = await Promise.all(Array.from({ length: 6 }, () => connect(guest.headers)));
  try {
    await expect(connect(guest.headers)).rejects.toThrow('Too many connections');
    peers.pop()!.disconnect();
    await expect.poll(() => server.io.sockets.sockets.size).toBe(5);
    peers.push(await connect(guest.headers));
  } finally {
    for (const peer of peers) peer.disconnect();
  }
});

it('closes idle lobbies in housekeeping without deleting their memberships', async () => {
  const host = await player();
  const created = (await host.request('POST', 'live/rooms', {})).json<LiveSnapshot>();
  const before = now;
  try {
    now = created.expiresAt;
    await server.live.tick();
    const result = await database.db.execute(sql`SELECT state->>'status' AS status, state->'players' AS players FROM live_rooms WHERE id = ${created.id}`);
    expect(result.rows).toEqual([{ status: 'closed', players: [expect.objectContaining({ id: host.id })] }]);
    expect((await host.request('GET', `live/rooms/${created.code}`)).json<LiveSnapshot>().status).toBe('closed');
  } finally {
    now = before;
  }
});

it('retires an abandoned untimed live round after the inactivity window, preserving locked answers', async () => {
  const host = await player(), guest = await player();
  const before = now;
  const live = server.live;
  const room = await live.create(host.id, { rulesVersion: 3, roundCount: 1 });
  await live.join(room.code, guest.id);
  for (const member of [host, guest]) {
    await live.watch(room.code, member.id, member.id);
    await live.command(room.code, member.id, { action: 'ready', ready: true });
  }
  const running = await live.command(room.code, host.id, { action: 'start' });
  expect(running.round?.deadline).toBeNull();
  try {
    now = running.round!.displayUntil;
    await live.command(room.code, host.id, { action: 'submit', round: 1, answer: 1, submissionId: randomUUID() });
    await live.disconnect(host.id);
    await live.disconnect(guest.id);
    now += 23 * 60 * 60 * 1000;
    await live.tick();
    expect((await live.view(room.code, host.id)).status).toBe('running');
    await live.watch(room.code, guest.id, guest.id);
    now += 2 * 60 * 60 * 1000;
    await live.tick();
    expect((await live.view(room.code, host.id)).status).toBe('running');
    await live.disconnect(guest.id);
    now += 60_000;
    await live.tick();
    const closed = await live.view(room.code, host.id);
    expect(closed.status).toBe('closed');
    expect(closed.round?.submitted).toEqual([host.id]);
  } finally {
    now = before;
  }
});

it('limits new provider guests across web and native routes and can still restore a guest', async () => {
  const authOrigin = 'https://auth.example.invalid';
  const origin = 'https://example.invalid';
  const users = new Map<string, string>();
  let providerLimited = false;
  const before = now;
  const auth = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === '/auth/v1/signup') {
      if (providerLimited) return Response.json({ message: 'Signup limit reached' }, { status: 429 });
      const id = randomUUID();
      const access = `fixture-${id}`;
      users.set(access, id);
      return Response.json({ access_token: access, refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'bearer', user: { id } });
    }
    expect(String(input)).toBe(`${authOrigin}/auth/v1/user`);
    const access = new Headers(init?.headers).get('Authorization')?.slice(7);
    return Response.json({ id: users.get(access ?? '') });
  });
  const { app } = await createApp({ db: database.db, origin, secret: randomUUID(), production: true,
    supabaseUrl: authOrigin, supabaseKey: 'sb_publishable_fixture', now: () => now });
  const signup = (native: boolean, remoteAddress = '127.0.0.1') => app.inject({
    method: 'POST', url: native ? '/api/native/session' : '/api/session', headers: { origin }, remoteAddress,
  });
  try {
    const first = await signup(true);
    expect(first.statusCode).toBe(200);
    for (let i = 1; i < 12; i++) expect((await signup(i % 2 === 0)).statusCode).toBe(200);
    for (const native of [true, false]) {
      const blocked = await signup(native);
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    }
    expect(auth).toHaveBeenCalledTimes(12);
    for (let i = 1; i <= 33; i++) expect((await signup(false, `192.0.2.${i}`)).statusCode).toBe(200);
    expect((await signup(true, '192.0.2.34')).statusCode).toBe(429);
    expect(auth).toHaveBeenCalledTimes(45);
    const restored = await app.inject({ method: 'POST', url: '/api/native/session',
      headers: { authorization: `Bearer ${first.headers['x-brain-session']}` } });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().id).toBe(first.json().id);
    now += 60_000;
    providerLimited = true;
    const upstreamLimit = await signup(true);
    expect(upstreamLimit.statusCode).toBe(429);
    expect(upstreamLimit.headers['retry-after']).toBe('60');
  } finally {
    now = before;
    auth.mockRestore();
    await app.close();
  }
});

it('requires a database on Render and selects certificate verification for hosted connections', () => {
  expect(() => databaseEnvironment({ RENDER: 'true' })).toThrow('DATABASE_URL');
  expect(databaseEnvironment({ RENDER: 'true', DATABASE_URL: 'postgres://example.invalid/brain', DATABASE_CA_FILE: '/tmp/test-ca.pem' }))
    .toMatchObject({ production: true, tls: { caFile: '/tmp/test-ca.pem' } });
  expect(databaseEnvironment({}).tls).toBeUndefined();
});

it('scores a valid shared Reaction Time tap only after the authoritative green time', () => {
  const state = startReaction(['one', 'two'], now, false, true);
  for (const [i, player] of state.players.entries()) {
    const attempt = player.active!;
    submitReaction(state, player.playerId, {
      action: 'reaction-submit', attempt: attempt.attempt, token: attempt.token,
      outcome: 'reaction', reactionMs: 80, submissionId: randomUUID(),
    }, attempt.greenAt! + (i === 0 ? -1 : 100));
  }
  expect(state.players[0].attempts[0].outcome).toBe('invalid');
  expect(state.players[1].attempts[0]).toMatchObject({ outcome: 'reaction', milliseconds: 80 });
});

it('preserves saved Visual Memory patterns, shares new patterns, and changes retries without exposing generation state', () => {
  const solo = startMemory(['solo'], now, true);
  const [first] = memoryView(solo).players;
  expect(first.highlighted).toHaveLength(first.targetCount);
  const restored = JSON.parse(JSON.stringify(solo));
  expect(memoryView(restored).players[0].highlighted).toEqual(first.highlighted);
  advanceMemory(solo, first.displayUntil);
  retryMemory(solo, 'solo', first.displayUntil);
  advanceMemory(solo, solo.players[0].nextAt!);
  expect(memoryView(solo).players[0].highlighted).not.toEqual(first.highlighted);

  const shared = startMemory(['one', 'two'], now, false, true);
  const publicView = memoryView(shared);
  expect(publicView.players[0].highlighted).toEqual(publicView.players[1].highlighted);
  expect(publicView).not.toHaveProperty('seed');
  expect(publicView).not.toHaveProperty('patternVersion');

  delete restored.patternVersion;
  expect(memoryView(restored).players[0].highlighted).toEqual(visualMemoryPattern(restored.seed, 1, 1));
});
