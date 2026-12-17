import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  attempts,
  guestDeletions,
  guestDigest,
  liveRooms,
  openDatabase,
  profiles,
  rounds,
  soloRuns,
} from '@brain/db';
import { getGame } from '@brain/games';
import type { LiveCommand, LiveSnapshot, MatchView } from '@brain/shared';
import { createApp } from '../apps/api/src/app.js';
import { AccountDeletion } from '../apps/api/src/account-deletion.js';

const origin = 'http://localhost:3000';
let now = 1_800_000_000_000;
let db: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  db = await openDatabase();
  server = await createApp({ db: db.db, origin, secret: randomUUID(), now: () => now });
  url = await server.app.listen({ host: '127.0.0.1', port: 0 });
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await server?.app.close();
  await db?.close();
});

async function guest(app = server.app, native = true) {
  const session = await app.inject({
    method: 'POST',
    url: native ? '/api/native/session' : '/api/session',
  });
  expect(session.statusCode).toBe(200);
  const headers: Record<string, string> = native
    ? { authorization: `Bearer ${session.headers['x-brain-session']}` }
    : {
        cookie: String(session.headers['set-cookie']).split(';')[0],
      };
  const id = session.json<{ id: string }>().id;
  return { id, headers, receipt: randomUUID() };
}
type Guest = Awaited<ReturnType<typeof guest>>;

function remove(user: Guest, app = server.app) {
  return app.inject({
    method: 'DELETE',
    url: '/api/profile',
    headers: user.headers,
    payload: { receipt: user.receipt },
  });
}

async function connect(user: Guest) {
  const socket = io(url, {
    transports: ['websocket'],
    extraHeaders: user.headers,
    reconnection: false,
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

it('requires authentication for new deletions, ignores no client-selected target, and replays only the receipt status', async () => {
  const owner = await guest(),
    unrelated = await guest();
  const write = (payload: object, headers = {}) =>
    server.app.inject({ method: 'DELETE', url: '/api/profile', headers, payload });
  expect((await write({ receipt: owner.receipt })).statusCode).toBe(401);
  expect(
    (await write({ receipt: owner.receipt, id: unrelated.id }, owner.headers)).statusCode,
  ).toBe(400);
  expect(
    (await write({ receipt: owner.receipt, playerId: unrelated.id }, owner.headers)).statusCode,
  ).toBe(400);
  expect(
    (await write({ receipt: owner.receipt }, { authorization: 'Bearer invalid' })).statusCode,
  ).toBe(401);
  expect((await remove(owner)).json()).toEqual({ status: 'deleted' });
  const stored = await db.db
    .select()
    .from(guestDeletions)
    .where(eq(guestDeletions.guestDigest, guestDigest(owner.id)));
  expect(stored).toMatchObject([
    { pendingUserId: null, receiptDigest: guestDigest(owner.receipt), completedAt: now },
  ]);
  expect(JSON.stringify(stored)).not.toContain(owner.id);
  expect(JSON.stringify(stored)).not.toContain(owner.receipt);
  expect((await write({ receipt: owner.receipt })).json()).toEqual({ status: 'deleted' });
  expect((await remove({ ...unrelated, receipt: owner.receipt })).json()).toEqual({
    status: 'deleted',
  });
  expect(
    (
      await server.app.inject({
        method: 'GET',
        url: '/api/matches',
        headers: { authorization: `Bearer ${owner.receipt}` },
      })
    ).statusCode,
  ).toBe(401);
  expect(
    (
      await server.app.inject({
        method: 'POST',
        url: '/api/native/session',
        headers: owner.headers,
      })
    ).statusCode,
  ).toBe(401);
  expect(await db.db.select().from(profiles).where(eq(profiles.id, owner.id))).toEqual([]);
  expect(await db.db.select().from(profiles).where(eq(profiles.id, unrelated.id))).toHaveLength(1);
  const fresh = await guest();
  expect(fresh.id).not.toBe(owner.id);
});

it('clears only the deleted browser cookie on completion and checks the browser origin', async () => {
  const browser = await guest(server.app, false);
  const other = await guest(server.app, false);
  const denied = await server.app.inject({
    method: 'DELETE',
    url: '/api/profile',
    headers: { ...browser.headers, origin: 'https://example.invalid' },
    payload: { receipt: browser.receipt },
  });
  expect(denied.statusCode).toBe(403);
  const result = await remove(browser);
  expect(result.json()).toEqual({ status: 'deleted' });
  expect(result.headers['set-cookie']).toContain('bb-session=;');
  expect(
    (await remove({ ...other, receipt: browser.receipt })).headers['set-cookie'],
  ).toBeUndefined();
  expect(
    (await server.app.inject({ method: 'POST', url: '/api/session', headers: browser.headers }))
      .statusCode,
  ).toBe(401);
});

it('removes Solo, transfers a waiting lobby, removes the guest from other lobbies and terminates their socket', async () => {
  const user = await guest(),
    survivor = await guest();
  const hostRoom = await server.live.create(user.id, { experienceVersion: 5 });
  const guestRoom = await server.live.create(survivor.id, { experienceVersion: 5 });
  const empty = await server.live.create(user.id, { experienceVersion: 5 });
  const solo = await server.live.create(user.id, {
    format: 'counting-boxes',
    solo: true,
    experienceVersion: 5,
  });
  await server.live.join(hostRoom.code, survivor.id, 5);
  await server.live.join(guestRoom.code, user.id, 5);
  // A recorded Solo result is guest data too: deletion must leave none behind.
  const [soloRow] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, solo.code));
  await db.db.insert(soloRuns).values({ roomId: soloRow.id, guestId: user.id, code: solo.code,
    format: 'counting-boxes', level: 3, completedAt: now });
  const socket = await connect(user);
  expect(
    await socket.timeout(2500).emitWithAck('room:watch', { code: hostRoom.code }),
  ).toMatchObject({ ok: true });
  const disconnected = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
  const [_, result] = await Promise.all([
    server.live
      .command(guestRoom.code, user.id, { action: 'ready', ready: true, matchNumber: 1 })
      .catch(() => undefined),
    remove(user),
  ]);
  expect(result.json()).toEqual({ status: 'deleted' });
  await disconnected;
  expect(await server.live.view(hostRoom.code, survivor.id)).toMatchObject({
    status: 'lobby',
    hostId: survivor.id,
    players: [{ id: survivor.id }],
  });
  expect((await server.live.view(guestRoom.code, survivor.id)).players.map((p) => p.id)).toEqual([
    survivor.id,
  ]);
  for (const room of [solo, empty])
    expect(await db.db.select().from(liveRooms).where(eq(liveRooms.code, room.code))).toEqual([]);
  expect(await db.db.select().from(soloRuns).where(eq(soloRuns.guestId, user.id))).toEqual([]);
  await expect(server.service.profile(user.id)).rejects.toMatchObject({ statusCode: 401 });
  await expect(server.live.join(hostRoom.code, user.id, 5)).rejects.toMatchObject({
    statusCode: 401,
  });
});

it.each([
  'counting-boxes',
  'number-memory',
  'visual-memory',
  'reaction-time',
  'odd-one-out',
  'mixed-battle',
] as const)(
  'scrubs a running %s room and leaves its game playable by the survivor',
  async (format) => {
    now += 60_001;
    const player = await guest(),
      other = await guest();
    const host = ['visual-memory', 'odd-one-out'].includes(format) ? other : player;
    const guestPlayer = host === player ? other : player;
    const label = `Hidden ${player.id.slice(0, 8)}`;
    await server.service.rename(player.id, label, 'crown');
    const room = await server.live.create(host.id, { format, experienceVersion: 5 });
    await server.live.join(room.code, guestPlayer.id, 5);
    for (const user of [player, other]) {
      await server.live.watch(room.code, user.id, user.id);
      await server.live.command(room.code, user.id, {
        action: 'ready',
        ready: true,
        matchNumber: 1,
      });
    }
    const command = (user: Guest, action: LiveCommand) =>
      server.live.command(room.code, user.id, { ...action, matchNumber: 1 });
    let state = await command(host, { action: 'start' });
    if (state.mixed) {
      now = state.mixed.nextAt!;
      state = await server.live.view(room.code, other.id);
      expect(state.mixed?.phase).toBe('playing');
    }
    const submissionId = randomUUID();
    if (state.round) {
      now = state.round.displayUntil;
      await command(player, {
        action: 'submit',
        round: state.round.number,
        answer: 731,
        submissionId,
      });
    }
    if (state.numberMemory) {
      now = state.numberMemory.players[0].displayUntil;
      await command(player, {
        action: 'number-submit',
        level: 1,
        answer: '54321987651',
        submissionId,
      });
    }
    const reactionToken = state.reaction?.players.find((p) => p.playerId === player.id)?.active
      ?.token;
    expect((await remove(player)).json()).toEqual({ status: 'deleted' });
    const [record] = await db.db.select().from(liveRooms).where(eq(liveRooms.code, room.code));
    const recovered = await otherRequest(other, room.code);
    for (const payload of [JSON.stringify(record), JSON.stringify(recovered)]) {
      for (const privateValue of [
        player.id,
        label,
        submissionId,
        '54321987651',
        ...(reactionToken ? [reactionToken] : []),
      ])
        expect(payload).not.toContain(privateValue);
      expect(payload).not.toContain('"avatarId":"crown"');
      expect(payload).not.toContain('"submittedAnswer":731');
    }
    expect(recovered.hostId).toBe(other.id);
    expect(recovered.players).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: other.id }),
        expect.objectContaining({ name: 'Deleted player', forfeited: true }),
      ]),
    );
    expect(
      (
        await server.app.inject({
          method: 'GET',
          url: `/api/live/rooms/${room.code}`,
          headers: player.headers,
        })
      ).statusCode,
    ).toBe(401);
    // Survivor can still take a server-authoritative action after the scrub.
    await expect(command(other, { action: 'leave' })).resolves.toMatchObject({ code: room.code });
  },
);

async function otherRequest(user: Guest, code: string) {
  const response = await server.app.inject({
    method: 'GET',
    url: `/api/live/rooms/${code}`,
    headers: user.headers,
  });
  expect(response.statusCode).toBe(200);
  return response.json<LiveSnapshot>();
}

it.each([true, false])(
  'preserves async scores and blocks the old invite when the deleted player was host=%s',
  async (deleteHost) => {
    now += 60_001;
    const host = await guest(),
      joined = await guest();
    const removed = deleteHost ? host : joined,
      remaining = deleteHost ? joined : host;
    const created = await server.service.create(host.id, 'challenge');
    const token = new URL(created.inviteUrl!).pathname.split('/').at(-1)!;
    const pending = await server.service.create(removed.id, 'challenge');
    const pendingToken = new URL(pending.inviteUrl!).pathname.split('/').at(-1)!;
    await server.service.claim(token, joined.id);
    const [seed] = await db.db.select().from(rounds).where(eq(rounds.matchId, created.id));
    const answer = getGame('counting-boxes', created.rulesVersion).generate(seed.seed, 1).answer;
    const scoreId = randomUUID(),
      deletedScoreId = randomUUID();
    for (const user of [host, joined]) await server.service.start(created.id, user.id, 1);
    const started = await server.service.view(created.id, remaining.id);
    now = started.rounds[0].displayUntil!;
    await server.service.submit(created.id, remaining.id, 1, answer, scoreId);
    const before = await server.service.submit(created.id, removed.id, 1, answer, deletedScoreId);
    expect((await remove(removed)).statusCode).toBe(200);
    const survivors = await db.db.select().from(attempts).where(eq(attempts.matchId, created.id));
    const anon = survivors.filter((p) => p.playerId !== remaining.id);
    expect(anon[0]).toMatchObject({
      startedAt: 0,
      submittedAt: 0,
      answer: null,
      score: before.total,
      submissionId: null,
    });
    expect(survivors.find((row) => row.playerId === remaining.id)?.submissionId).toBe(scoreId);
    expect(JSON.stringify(survivors)).not.toContain(removed.id);
    const fromHttp = await server.app.inject({
      method: 'GET',
      url: `/api/matches/${created.id}`,
      headers: remaining.headers,
    });
    expect(fromHttp.statusCode).toBe(200);
    const projection = fromHttp.json<MatchView>();
    expect(projection.opponent?.name).toBe('Deleted player');
    expect(projection.rounds[0].finalized).toBe(true);
    expect(projection.opponent?.id).not.toBe(removed.id);
    for (const invite of [token, pendingToken]) {
      expect(
        (await server.app.inject({ method: 'GET', url: `/api/invitations/${invite}` })).statusCode,
      ).toBe(404);
    }
    now += 10_000;
    await expect(server.service.start(created.id, remaining.id, 2)).resolves.toMatchObject({
      id: created.id,
    });
    expect((await remove(remaining)).statusCode).toBe(200);
    expect(
      await db.db.select().from(profiles).where(eq(profiles.id, projection.opponent!.id)),
    ).toEqual([]);
  },
);

it('scrubs a completed rematch archive without correlating aliases across rooms', async () => {
  now += 60_001;
  const host = await guest(),
    other = await guest();
  const rankBefore: number[] = [];
  const savedCodes: string[] = [];
  let pendingRematch = '';
  for (let i = 0; i < 3; i++) {
    const room = await server.live.create(host.id, {
      format: 'reaction-time',
      experienceVersion: 5,
    });
    await server.live.join(room.code, other.id, 5);
    const command = (user: Guest, action: LiveCommand) =>
      server.live.command(room.code, user.id, { ...action, matchNumber: 1 });
    for (const user of [host, other]) {
      await server.live.watch(room.code, user.id, user.id);
      await command(user, { action: 'ready', ready: true });
    }
    const started = await command(host, { action: 'start' });
    for (const [index, user] of [host, other].entries()) {
      const snapshot = await server.live.view(room.code, user.id);
      const active = snapshot.reaction?.players.find((p) => p.playerId === user.id)?.active;
      expect(active).toBeDefined();
      now = active!.greenAt! + 100 + index * 50;
      await command(user, {
        action: 'reaction-submit',
        attempt: 1,
        token: active!.token,
        submissionId: randomUUID(),
        outcome: 'reaction',
        reactionMs: 100 + index * 50,
      });
    }
    now = started.reaction!.endsAt;
    const complete = await server.live.view(room.code, other.id);
    expect(complete.status).toBe('completed');
    if (i === 2) {
      pendingRematch = room.code;
      break;
    }
    rankBefore.push(complete.standings.find((row) => row.playerId === other.id)!.rank);
    await command(host, { action: 'rematch' });
    const rows = await db.db.select().from(liveRooms);
    const archive = rows.find(
      (row) =>
        (row.state as LiveSnapshot).archived &&
        (row.state as LiveSnapshot).rematchCode === room.code,
    )!;
    savedCodes.push(archive.code);
  }
  expect((await remove(host)).json()).toEqual({ status: 'deleted' });
  const aliases: string[] = [];
  for (const [index, code] of savedCodes.entries()) {
    const snapshot = await otherRequest(other, code);
    expect(snapshot.archived).toBe(true);
    expect(snapshot.standings.find((rank) => rank.playerId === other.id)?.rank).toBe(
      rankBefore[index],
    );
    const alias = snapshot.players.find((player) => player.name === 'Deleted player')!.id;
    aliases.push(alias);
    expect(
      snapshot.reaction?.players.find((player) => player.playerId === alias)?.attempts,
    ).toBeUndefined();
    expect(JSON.stringify(snapshot)).not.toContain(host.id);
  }
  expect(aliases[0]).not.toBe(aliases[1]);
  const rematch = await server.live.command(pendingRematch, other.id, {
    action: 'rematch',
    matchNumber: 1,
  });
  expect(rematch.players.map((participant) => participant.id)).toEqual([other.id]);
});

it('resumes after a failed provider delete and server restart, including a lost successful provider response', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'brain-deletion-test-'));
  const path = join(directory, 'db');
  const owner = randomUUID();
  const options = {
    origin: 'https://game.example.invalid',
    secret: randomUUID(),
    production: true,
    supabaseUrl: 'https://guest-auth.example.invalid',
    supabaseKey: 'sb_publishable_fixture',
    supabaseAdminKey: 'sb_secret_local_fixture',
    now: () => now,
  };
  let store = await openDatabase({ directory: path });
  let api = await createApp({ ...options, db: store.db });
  let authUserExists = true;
  let deletionCalls = 0;
  let adminLookups = 0;
  let refreshCalls = 0;
  const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const route = new URL(String(input)).pathname;
    if (route === '/auth/v1/signup') {
      return Response.json({
        access_token: 'fixture-access',
        refresh_token: 'fixture-refresh',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: owner },
      });
    }
    if (route === '/auth/v1/user') return Response.json({ id: owner });
    if (route === '/auth/v1/token') {
      refreshCalls++;
      throw new Error('A tombstoned session must never refresh');
    }
    expect(route).toBe(`/auth/v1/admin/users/${owner}`);
    expect(new Headers(init?.headers).get('apikey')).toBe(options.supabaseAdminKey);
    if (!init?.method || init.method === 'GET') {
      adminLookups++;
      return authUserExists
        ? Response.json({ user: { id: owner } })
        : Response.json(
            { error_code: 'user_not_found', message: 'User not found' },
            { status: 404 },
          );
    }
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(init?.body as string)).toMatchObject({ should_soft_delete: false });
    deletionCalls++;
    if (deletionCalls === 1)
      return Response.json(
        { code: 'unexpected_failure', message: 'fixture retry' },
        { status: 500 },
      );
    if (authUserExists) {
      authUserExists = false;
      // The upstream delete committed, but the confirmation never arrived.
      return Response.json(
        { code: 'unexpected_failure', message: 'fixture lost response' },
        { status: 502 },
      );
    }
    return Response.json(
      { error_code: 'user_not_found', message: 'User not found' },
      { status: 404 },
    );
  });
  try {
    const user = await guest(api.app);
    const first = await remove(user, api.app);
    expect(first.statusCode).toBe(202);
    expect(first.headers['retry-after']).toBe('60');
    expect(await store.db.select().from(profiles).where(eq(profiles.id, owner))).toEqual([]);
    expect((await store.db.select().from(guestDeletions))[0]).toMatchObject({
      pendingUserId: owner,
      completedAt: null,
    });
    expect(
      (await api.app.inject({ method: 'POST', url: '/api/native/session', headers: user.headers }))
        .statusCode,
    ).toBe(401);
    await api.app.close();
    await store.close();
    store = await openDatabase({ directory: path });
    api = await createApp({ ...options, db: store.db });
    const retry = () =>
      api.app.inject({ method: 'DELETE', url: '/api/profile', payload: { receipt: user.receipt } });
    expect((await retry()).statusCode).toBe(202);
    expect(deletionCalls).toBe(1);
    now += 60_001;
    expect((await retry()).statusCode).toBe(202);
    expect(authUserExists).toBe(false);
    now += 60_001;
    expect((await retry()).json()).toEqual({ status: 'deleted' });
    expect((await retry()).json()).toEqual({ status: 'deleted' });
    expect(deletionCalls).toBe(2);
    expect(adminLookups).toBe(3);
    expect(refreshCalls).toBe(0);
    expect((await store.db.select().from(guestDeletions))[0]).toMatchObject({
      pendingUserId: null,
      completedAt: now,
    });
  } finally {
    provider.mockRestore();
    await api.app.close();
    await store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('reconciles an older database against the completed external ledger before serving it', async () => {
  now += 60_001;
  const former = await guest(),
    survivor = await guest();
  const room = await server.live.create(former.id);
  await server.live.join(room.code, survivor.id, 0);
  await db.db.delete(profiles).where(eq(profiles.id, former.id));
  const ledger = [
    { guestDigest: guestDigest(former.id), receiptDigest: guestDigest(former.receipt) },
  ];
  const deletion = new AccountDeletion(db.db, server.live, undefined, () => now);
  expect(await deletion.reconcile(ledger)).toBe(1);
  expect(await deletion.reconcile(ledger)).toBe(0);
  expect((await otherRequest(survivor, room.code)).players.map((p) => p.id)).toEqual([survivor.id]);
  await expect(server.service.profile(former.id)).rejects.toMatchObject({ statusCode: 401 });
  expect((await remove(former)).json()).toEqual({ status: 'deleted' });
});

it('lets the background worker finish a committed deletion without another client request', async () => {
  now += 60_001;
  const user = await guest();
  const deleteAuthGuest = vi
    .fn<(id: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error('disposable provider unavailable'))
    .mockResolvedValueOnce(undefined);
  const worker = new AccountDeletion(db.db, server.live, deleteAuthGuest, () => now);
  await worker.begin(user.id, user.receipt);
  await Promise.all([worker.retryPending(), worker.retryPending()]);
  expect(deleteAuthGuest).toHaveBeenCalledExactlyOnceWith(user.id);
  expect((await worker.receipt(user.receipt))?.completedAt).toBeNull();
  now += 60_001;
  await worker.retryPending();
  expect(deleteAuthGuest).toHaveBeenCalledTimes(2);
  expect(await worker.receipt(user.receipt)).toMatchObject({
    completedAt: now,
    pendingUserId: null,
  });
});
