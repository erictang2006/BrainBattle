import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  guestEnrollments,
  guestRestrictions,
  liveRooms,
  moderationActions,
  openDatabase,
  playerBlocks,
  playerReports,
  profiles,
} from '@brain/db';
import { createApp } from '../apps/api/src/app.js';
import { acceptedDisplayName } from '../apps/api/src/display-names.js';
import { ModerationService } from '../apps/api/src/moderation.js';

let db: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
const origin = 'http://localhost:3000';
let now = 1_801_000_000_000;
beforeAll(async () => {
  db = await openDatabase();
  server = await createApp({ db: db.db, secret: randomUUID(), origin, now: () => now });
});
afterAll(async () => {
  await server.app.close();
  await db.close();
});

let address = 0;
async function guest() {
  const response = await server.app.inject({ method: 'POST', url: '/api/native/session',
    remoteAddress: `192.0.2.${++address}` });
  expect(response.statusCode).toBe(200);
  return {
    id: response.json().id as string,
    headers: { authorization: `Bearer ${response.headers['x-brain-session']}` },
  };
}
type Guest = Awaited<ReturnType<typeof guest>>;
const request = (
  user: Guest,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: object,
) => server.app.inject({ method, url: `/api/${path}`, headers: user.headers, payload });
const interaction = (peer: Guest, id: string, contextKind: 'room' | 'match' = 'room') => ({
  targetId: peer.id,
  contextId: id,
  contextKind,
});

it('normalizes names and filters whole-word abuse and common disguises while preserving multilingual names', async () => {
  for (const name of [
    'José',
    'Jose\u0301',
    '山田 太郎',
    'Ирина',
    'محمد',
    'किरण',
    'Dick',
    'Scunthorpe',
    'Cassidy',
  ])
    expect(acceptedDisplayName(name)).toBeTruthy();
  for (const name of [
    'ＦＵＣＫ',
    'sh1t',
    's-h-i-t',
    'sh\u200Bit',
    'kill_yourself',
    'аsshole',
    'p-o-r-n',
    'puta',
  ])
    expect(acceptedDisplayName(name)).toBeUndefined();
  const player = await guest();
  expect((await request(player, 'PATCH', 'profile', { name: 'ＦＵＣＫ' })).statusCode).toBe(400);
  const normalized = await request(player, 'PATCH', 'profile', {
    name: 'Jose\u0301',
    avatarId: 'crown',
  });
  expect(normalized.json()).toMatchObject({ name: 'José', avatarId: 'crown' });
});

it('filters historical names in legacy previews, lists, room copies and match results', async () => {
  const host = await guest(),
    other = await guest();
  await db.db.update(profiles).set({ name: 'sh1t' }).where(eq(profiles.id, host.id));
  const room = await server.live.create(host.id);
  await server.live.join(room.code, other.id, 0);
  expect(
    (await server.live.view(room.code, other.id)).players.find((p) => p.id === host.id)?.name,
  ).toBe('Player');
  const created = await server.service.create(host.id, 'challenge');
  const token = created.inviteUrl!.split('/').at(-1)!;
  expect((await server.service.invitation(token)).hostName).toBe('Player');
  await server.service.claim(token, other.id);
  expect((await server.service.view(created.id, other.id)).opponent?.name).toBe('Player');
  expect((await server.service.list(other.id))[0].opponent).toBe('Player');
});

it('authorizes reports from an interaction, deduplicates submissions and keeps evidence private', async () => {
  const [host, other, outside] = await Promise.all([guest(), guest(), guest()]);
  const room = await server.live.create(host.id);
  await server.live.join(room.code, other.id, 0);
  const input = { ...interaction(other, room.id), category: 'name' };
  expect((await request(outside, 'POST', 'safety/reports', input)).statusCode).toBe(409);
  expect((await request(other, 'POST', 'safety/reports', input)).statusCode).toBe(400);
  expect(
    (await request(host, 'POST', 'safety/reports', { ...input, text: 'free text' })).statusCode,
  ).toBe(400);
  for (let i = 0; i < 2; i++)
    expect((await request(host, 'POST', 'safety/reports', input)).json()).toEqual({
      received: true,
    });
  expect(
    (await db.db.select().from(playerReports).where(eq(playerReports.reporterId, host.id))).length,
  ).toBe(1);
  expect((await request(other, 'GET', 'safety/reports')).statusCode).toBe(404);
  expect((await request(other, 'POST', 'safety/decide', {})).statusCode).toBe(404);
  const operator = new ModerationService(db.db, server.live, () => now);
  expect(JSON.stringify(await operator.review())).not.toContain(host.id);
  const second = await server.service.create(host.id, 'challenge');
  const token = second.inviteUrl!.split('/').at(-1)!;
  await server.service.claim(token, other.id);
  const extra = await guest(),
    fourth = await server.live.create(host.id);
  await server.live.join(fourth.code, extra.id, 0);
  const extraInputs = [
    ...['abuse', 'disruption', 'other'].map((category) => ({
      ...interaction(other, room.id),
      category,
    })),
    ...['name', 'abuse', 'disruption', 'other'].map((category) => ({
      ...interaction(other, second.id, 'match'),
      category,
    })),
    ...['name', 'abuse', 'disruption'].map((category) => ({
      ...interaction(extra, fourth.id),
      category,
    })),
  ];
  for (const [index, report] of extraInputs.entries())
    expect((await request(host, 'POST', 'safety/reports', report)).statusCode).toBe(
      index === extraInputs.length - 1 ? 429 : 200,
    );
});

it.each([
  ['mixed-battle', true], ['mixed-battle', false], ['counting-boxes', true],
  ['number-memory', false], ['visual-memory', true], ['reaction-time', false], ['odd-one-out', true],
] as const)(
  'exits an active %s game and prevents rejoin (host=%s)',
  async (format, asHost) => {
    const [first, second, friend] = await Promise.all([guest(), guest(), guest()]);
    const actor = asHost ? first : second,
      peer = asHost ? second : first;
    const room = await server.live.create(first.id, {
      experienceVersion: 5,
      format,
    });
    await server.live.join(room.code, second.id, 5);
    for (const user of [first, second]) {
      await server.live.watch(room.code, user.id, user.id);
      await server.live.command(room.code, user.id, {
        action: 'ready',
        ready: true,
        matchNumber: 1,
      });
    }
    const start = await server.live.command(room.code, first.id, {
      action: 'start',
      matchNumber: 1,
    });
    if (start.mixed?.nextAt) now = start.mixed.nextAt;
    await server.live.view(room.code, second.id);
    const block = await request(actor, 'POST', 'safety/blocks', interaction(peer, room.id));
    expect(block.json()).toMatchObject({ blocked: true, exitedRooms: [room.code] });
    expect((await server.live.view(room.code, peer.id)).hostId).toBe(peer.id);
    await expect(server.live.join(room.code, actor.id, 5)).rejects.toMatchObject({
      statusCode: 409,
    });
    await expect(server.live.watch(room.code, actor.id, actor.id)).rejects.toMatchObject({
      statusCode: 409,
    });

    const later = await server.live.create(friend.id, { experienceVersion: 5 });
    await server.live.join(later.code, peer.id, 5);
    await expect(server.live.join(later.code, actor.id, 5)).rejects.toMatchObject({
      statusCode: 409,
    });
    expect((await request(peer, 'GET', 'safety/blocks')).json()).toEqual([]);
    expect((await request(actor, 'GET', 'safety/blocks')).json()).toMatchObject([{ id: peer.id }]);
    expect((await request(actor, 'DELETE', `safety/blocks/${peer.id}`)).statusCode).toBe(200);
    await expect(server.live.join(later.code, actor.id, 5)).resolves.toMatchObject({
      status: 'lobby',
    });
    now += 60_001;
  },
);

it('serializes a block against admission, forbids legacy previews and claims, and preserves settled history', async () => {
  const [actor, peer, friend] = await Promise.all([guest(), guest(), guest()]);
  const context = await server.live.create(actor.id);
  await server.live.join(context.code, peer.id, 0);
  const room = await server.live.create(friend.id, { experienceVersion: 5 });
  await server.live.join(room.code, peer.id, 5);
  const legacy = await server.service.create(peer.id, 'challenge');
  const token = legacy.inviteUrl!.split('/').at(-1)!;
  const shared = await server.service.create(actor.id, 'challenge');
  await server.service.claim(shared.inviteUrl!.split('/').at(-1)!, peer.id);
  await server.service.start(shared.id, peer.id, 1);
  await Promise.allSettled([
    request(actor, 'POST', 'safety/blocks', interaction(peer, context.id)),
    server.live.join(room.code, actor.id, 5),
  ]);
  expect((await server.live.view(room.code, peer.id)).players.some((p) => p.id === actor.id)).toBe(
    false,
  );
  expect((await request(actor, 'GET', `invitations/${token}`)).statusCode).toBe(404);
  expect((await request(actor, 'POST', `invitations/${token}/claim`)).statusCode).toBe(409);
  expect((await server.service.view(shared.id, actor.id)).yoursComplete).toBe(true);
  expect((await server.service.view(shared.id, peer.id)).rounds[0].state).toBe('display');
  await expect(server.service.rematch(shared.id, actor.id)).rejects.toMatchObject({
    statusCode: 409,
  });
});

it('restricts and reverses accounts through the operator and scrubs moderation data on account deletion', async () => {
  const [actor, peer] = await Promise.all([guest(), guest()]);
  const room = await server.live.create(peer.id);
  await server.live.join(room.code, actor.id, 0);
  await request(actor, 'POST', 'safety/reports', {
    ...interaction(peer, room.id),
    category: 'abuse',
  });
  const operator = new ModerationService(db.db, server.live, () => now);
  const report = (await operator.review()).find((item) => item.targetId === peer.id)!;
  await operator.decide(report.id, 'operator_fixture', 'restrict', 'policy-violation');
  expect((await request(peer, 'GET', 'native/session')).json()).toMatchObject({
    code: 'guest_restricted',
  });
  expect((await request(peer, 'GET', 'profile/identity')).json()).toEqual({ id: peer.id });
  await operator.decide(report.id, 'operator_fixture', 'reverse', 'appeal');
  expect((await request(peer, 'GET', 'native/session')).statusCode).toBe(200);
  await request(actor, 'POST', 'safety/blocks', interaction(peer, room.id));
  expect((await request(peer, 'DELETE', 'profile', { receipt: randomUUID() })).statusCode).toBe(
    200,
  );
  for (const [table, column] of [
    [playerReports, playerReports.targetId],
    [playerBlocks, playerBlocks.blockedId],
    [moderationActions, moderationActions.targetId],
    [guestRestrictions, guestRestrictions.guestId],
  ] as const)
    expect((await db.db.select().from(table).where(eq(column, peer.id))).length).toBe(0);
});

it('requires explicit create and reuses one enrollment after a lost response', async () => {
  expect((await server.app.inject('/api/session')).json()).toMatchObject({ code: 'guest_missing' });
  expect((await server.app.inject('/api/native/session')).json()).toMatchObject({
    code: 'guest_missing',
  });
  const signupProof = randomUUID();
  const create = () =>
    server.app.inject({
      method: 'POST',
      url: '/api/native/session',
      payload: { signupProof, name: 'José' },
    });
  const [fresh, retry] = await Promise.all([create(), create()]);
  expect(fresh.statusCode).toBe(200);
  expect(fresh.json()).toEqual(retry.json());
  expect((await create()).json()).toEqual(fresh.json());
  const [stored] = await db.db
    .select()
    .from(guestEnrollments)
    .where(eq(guestEnrollments.guestId, fresh.json().id));
  expect(JSON.stringify(stored)).not.toContain(signupProof);
  expect(stored.sessionCiphertext).not.toContain(fresh.json().id);
  const bad = await server.app.inject({
    method: 'POST',
    url: '/api/native/session',
    headers: { authorization: 'Bearer invalid' },
    payload: { signupProof: randomUUID() },
  });
  expect(bad.json()).toMatchObject({ code: 'guest_terminal' });
});

it('retries temporary provider failures and rotates expired wrappers only after a verified refresh', async () => {
  let clock = now;
  let refreshes = 0;
  let mode: 'temporary' | 'valid' | 'terminal' = 'temporary';
  const owner = randomUUID();
  const tokens = (access: string) => ({
    access_token: access,
    refresh_token: 'fixture-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    user: { id: owner },
  });
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === '/auth/v1/signup') return Response.json(tokens('fixture-old'));
    if (path === '/auth/v1/token') {
      refreshes++;
      if (mode === 'temporary')
        return Response.json({ message: 'Service unavailable' }, { status: 503 });
      if (mode === 'terminal')
        return Response.json({ error_code: 'refresh_token_not_found' }, { status: 400 });
      return Response.json(tokens('fixture-new'));
    }
    return Response.json({ id: owner });
  });
  const api = await createApp({
    db: db.db,
    now: () => clock,
    secret: randomUUID(),
    origin,
    supabaseUrl: 'https://guest.example.invalid',
    supabaseKey: 'sb_publishable_fixture',
  });
  try {
    const fresh = await api.app.inject({
      method: 'POST',
      url: '/api/native/session',
      payload: { signupProof: randomUUID() },
    });
    expect(fresh.statusCode).toBe(200);
    const restore = () =>
      api.app.inject({
        url: '/api/native/session',
        headers: { authorization: `Bearer ${fresh.headers['x-brain-session']}` },
      });
    clock += 31 * 24 * 60 * 60_000;
    expect((await restore()).statusCode).toBe(503);
    mode = 'valid';
    const responses = await Promise.all([restore(), restore(), restore()]);
    expect(refreshes).toBe(2);
    for (const response of responses) {
      expect(response.statusCode).toBe(200);
      expect(response.headers['x-brain-session']).toBeTruthy();
      expect(response.json().id).toBe(owner);
    }
    mode = 'terminal';
    clock += 6000;
    expect((await restore()).json()).toMatchObject({ code: 'guest_terminal' });
  } finally {
    mock.mockRestore();
    await api.app.close();
  }
});

it('enables row-level security on every new private table', async () => {
  const rows = await db.db.execute(sql`select count(*)::int as count from pg_class
    where relname in ('player_blocks','player_reports','guest_restrictions','moderation_actions','guest_enrollments')
      and relrowsecurity`);
  expect(rows.rows).toEqual([{ count: 5 }]);
});

it('reuses an acquired provider guest after a failed profile commit and after reopening the app', async () => {
  const user = randomUUID(),
    proof = randomUUID(),
    config = {
      db: db.db,
      now: () => now,
      origin,
      secret: randomUUID(),
      supabaseUrl: 'https://enrollment.example.invalid',
      supabaseKey: 'sb_publishable_fixture',
    };
  let app = await createApp(config);
  let signups = 0;
  const provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    expect(new URL(String(input)).pathname).toBe('/auth/v1/signup');
    signups++;
    return Response.json({
      access_token: 'fixture-enrol-access',
      refresh_token: 'fixture-enrol-refresh',
      expires_in: 3600,
      token_type: 'bearer',
      user: { id: user },
    });
  });
  vi.spyOn(app.service, 'commitEnrollment').mockRejectedValueOnce(
    new Error('Disposable DB failure'),
  );
  const create = () =>
    app.app.inject({
      method: 'POST',
      url: '/api/native/session',
      payload: { signupProof: proof, name: 'Harper' },
    });
  try {
    expect((await create()).statusCode).toBe(500);
    const retry = await create();
    expect(retry.json()).toMatchObject({ id: user, name: 'Harper' });
    await app.app.close();
    app = await createApp(config);
    expect((await create()).json()).toMatchObject({ id: user, name: 'Harper' });
    expect(signups).toBe(1);
  } finally {
    provider.mockRestore();
    await app.app.close();
  }
});

it('denies a restricted account on an established websocket and on reconnect', async () => {
  const [reporter, target] = await Promise.all([guest(), guest()]);
  const room = await server.live.create(reporter.id);
  await server.live.join(room.code, target.id, 0);
  const url = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const connect = () =>
    io(url, { transports: ['websocket'], extraHeaders: target.headers, reconnection: false });
  const socket = connect();
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    expect(await socket.timeout(2000).emitWithAck('room:watch', { code: room.code })).toMatchObject(
      { ok: true },
    );
    await request(reporter, 'POST', 'safety/reports', {
      ...interaction(target, room.id),
      category: 'abuse',
    });
    const operator = new ModerationService(db.db, server.live, () => now);
    const report = (await operator.review()).find((entry) => entry.targetId === target.id)!;
    await operator.decide(report.id, 'socket_fixture', 'restrict', 'policy-violation');
    expect(await socket.timeout(2000).emitWithAck('clock:sync', {})).toMatchObject({
      ok: false,
      status: 403,
    });
    const reconnect = connect();
    try {
      await expect(
        new Promise((resolve) => reconnect.once('connect_error', resolve)),
      ).resolves.toMatchObject({ message: 'Authentication required' });
    } finally {
      reconnect.disconnect();
    }
  } finally {
    socket.disconnect();
  }
});
