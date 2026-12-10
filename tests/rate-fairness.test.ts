import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '@brain/db';
import type { LiveSnapshot } from '@brain/shared';
import { createApp, socketLimits, validateAppConfiguration } from '../apps/api/src/app.js';
import { clientAddress, isIntermediaryAddress, minuteBudget, peerKey } from '../apps/api/src/fairness.js';
import { openLobbyLimit } from '../apps/api/src/live-service.js';
import { GET as proxyGet } from '../apps/web/src/app/api/[...path]/route.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
let server: Awaited<ReturnType<typeof createApp>>;
let now = 1_900_000_000_000;
const sockets: Socket[] = [];

beforeAll(async () => {
  database = await openDatabase();
  server = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID(), now: () => now });
  await server.app.ready();
});

// Start every test in a fresh minute so the per-instance allocation backstop never carries over.
beforeEach(() => { now += 60_000; });

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await server?.app.close();
  await database?.close();
});

type App = Awaited<ReturnType<typeof createApp>>['app'];

async function player(app: App = server.app) {
  const session = await app.inject({ method: 'POST', url: '/api/native/session' });
  expect(session.statusCode).toBe(200);
  const headers = { authorization: `Bearer ${session.headers['x-brain-session']}` };
  return {
    id: session.json<{ id: string }>().id,
    headers,
    request: (method: 'POST' | 'GET', path: string, payload?: object, extra: Record<string, string> = {}) =>
      app.inject({ method, url: `/api/${path}`, headers: { ...headers, ...extra }, payload }),
  };
}

const openLobby = async (host: Awaited<ReturnType<typeof player>>, body: object = {}) => {
  const created = await host.request('POST', 'live/rooms', body);
  expect(created.statusCode).toBe(200);
  return created.json<LiveSnapshot>();
};

describe('minuteBudget', () => {
  it('keeps admitted keys and shares one overflow allowance once the key table is full', () => {
    let clock = 0;
    const budget = minuteBudget(() => clock, 3);
    for (const key of ['a', 'b', 'c']) expect(budget(key, 2)).toBe(true);
    // Before the fix any unseen key was refused for the rest of the minute.
    expect(budget('d', 2)).toBe(true);
    expect(budget('e', 2)).toBe(true);
    expect(budget('f', 2)).toBe(false);
    // Keys admitted before the table filled keep their own allowance.
    expect(budget('a', 2)).toBe(true);
    expect(budget('a', 2)).toBe(false);
    clock += 60_000;
    expect(budget('f', 2)).toBe(true);
    expect(budget('a', 2)).toBe(true);
  });
});

describe('peer addresses', () => {
  it('groups IPv6 sources by /64 and folds IPv4-mapped addresses', () => {
    expect(peerKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(peerKey('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(peerKey('2001:DB8:1:2:a::b%eth0')).toBe('2001:db8:1:2::/64');
    expect(peerKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(peerKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(peerKey('203.0.113.7')).toBe('203.0.113.7');
    expect(peerKey('::')).toBe('0:0:0:0::/64');
    for (const invalid of [undefined, '', 'not-an-ip', '1.2.3', '2001:db8::1::2'])
      expect(peerKey(invalid)).toBe('unknown');
  });

  it('reads X-Forwarded-For only with an opt-in hop count, like Fastify trustProxy', () => {
    const forwarded = '198.51.100.1, 203.0.113.5';
    expect(clientAddress('10.0.0.2', forwarded)).toBe('10.0.0.2');
    expect(clientAddress('10.0.0.2', forwarded, 1)).toBe('203.0.113.5');
    expect(clientAddress('10.0.0.2', forwarded, 2)).toBe('198.51.100.1');
    expect(clientAddress('10.0.0.2', forwarded, 5)).toBe('198.51.100.1');
    expect(clientAddress('10.0.0.2', undefined, 1)).toBe('10.0.0.2');
    expect(clientAddress('10.0.0.2', ['198.51.100.1', '203.0.113.5'], 1)).toBe('203.0.113.5');
  });

  it('treats private, loopback and local peers as intermediaries', () => {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1',
      '100.64.0.1', '169.254.1.1', 'fd00::1', 'fe80::1', undefined, 'garbage'])
      expect(isIntermediaryAddress(address), String(address)).toBe(true);
    for (const address of ['203.0.113.7', '8.8.8.8', '172.32.0.1', '2001:db8::1', '2606:4700::1'])
      expect(isIntermediaryAddress(address), address).toBe(false);
  });
});

describe('trusted proxy hops', () => {
  const echo = async (trustProxyHops?: number) => {
    const { app } = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID(), trustProxyHops });
    app.get('/test/ip', async (req) => ({ ip: req.ip }));
    return app;
  };

  it('ignores X-Forwarded-For by default and uses the configured hop when opted in', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.9, 203.0.113.5' };
    for (const [hops, expected] of [[undefined, '10.0.0.2'], [1, '203.0.113.5'], [2, '198.51.100.9']] as const) {
      const app = await echo(hops);
      try {
        const response = await app.inject({ method: 'GET', url: '/test/ip', remoteAddress: '10.0.0.2', headers });
        expect(response.json()).toEqual({ ip: expected });
      } finally {
        await app.close();
      }
    }
  });

  it('rejects an invalid hop count at startup', () => {
    for (const trustProxyHops of [0, -1, 1.5, 99, Number.NaN])
      expect(() => validateAppConfiguration({ secret: randomUUID(), origin: 'http://localhost:3000', trustProxyHops }))
        .toThrow('BRAIN_TRUST_PROXY_HOPS');
  });
});

describe('open lobby cap', () => {
  it('bounds one host without affecting solo rooms, idempotent replays or other guests', async () => {
    const host = await player(), other = await player();
    const key = randomUUID();
    const first = await host.request('POST', 'live/rooms', {}, { 'idempotency-key': key });
    expect(first.statusCode).toBe(200);
    for (let i = 1; i < openLobbyLimit; i++) await openLobby(host, { experienceVersion: 5 });
    const blocked = await host.request('POST', 'live/rooms', {});
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({ error: `You already have ${openLobbyLimit} open rooms. Leave one, or wait for an unused room to expire, before opening another.` });
    // A dropped response retried with the same key returns the room it already allocated.
    const replay = await host.request('POST', 'live/rooms', {}, { 'idempotency-key': key });
    expect(replay.statusCode).toBe(200);
    expect(replay.json<LiveSnapshot>().code).toBe(first.json<LiveSnapshot>().code);
    expect((await host.request('POST', 'quick-math/solo', {})).statusCode).toBe(200);
    expect((await host.request('POST', 'visual-memory/solo', {})).statusCode).toBe(200);
    await openLobby(other);
  });

  it('frees a slot when a lobby starts, closes or expires', async () => {
    const host = await player(), friend = await player();
    const lobbies = [];
    for (let i = 0; i < openLobbyLimit; i++) lobbies.push(await openLobby(host));
    expect((await host.request('POST', 'live/rooms', {})).statusCode).toBe(429);

    const started = lobbies[0];
    await server.live.join(started.code, friend.id);
    for (const member of [host, friend]) {
      await server.live.watch(started.code, member.id, `${member.id}-socket`);
      await server.live.command(started.code, member.id, { action: 'ready', ready: true });
    }
    expect((await server.live.command(started.code, host.id, { action: 'start' })).status).toBe('running');
    await openLobby(host);
    expect((await host.request('POST', 'live/rooms', {})).statusCode).toBe(429);

    const left = await host.request('POST', `live/rooms/${lobbies[1].code}/command`, { action: 'leave' });
    expect(left.json<LiveSnapshot>().status).toBe('closed');
    await openLobby(host);
    expect((await host.request('POST', 'live/rooms', {})).statusCode).toBe(429);

    // Expired lobbies stop counting even before housekeeping marks them closed.
    now += 2 * 60 * 60 * 1000;
    await openLobby(host);
  });

  it('admits concurrent creates only up to the cap', async () => {
    const host = await player();
    const results = await Promise.all(Array.from({ length: openLobbyLimit + 3 }, () =>
      host.request('POST', 'live/rooms', {})));
    expect(results.filter(result => result.statusCode === 200)).toHaveLength(openLobbyLimit);
    expect(results.filter(result => result.statusCode === 429)).toHaveLength(3);
  });

  it('lets a capped host reopen its party room and join an existing legacy rematch', async () => {
    const host = await player(), friend = await player();
    const complete = (id: string) => database.db.execute(
      sql`UPDATE live_rooms SET state = jsonb_set(state, '{status}', '"completed"') WHERE id = ${id}`);
    const party = await openLobby(host, { experienceVersion: 5 });
    const duel = await openLobby(host);
    for (const room of [party, duel]) {
      expect((await friend.request('POST', `live/rooms/${room.code}/join`, room === party ? { experienceVersion: 5 } : {})).statusCode).toBe(200);
      await complete(room.id);
    }
    for (let i = 0; i < openLobbyLimit; i++) await openLobby(host);

    // A v3+ rematch turns the finished room back into its lobby instead of allocating one.
    const reopened = await host.request('POST', `live/rooms/${party.code}/command`, { action: 'rematch', matchNumber: 1 });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.json<LiveSnapshot>()).toMatchObject({ code: party.code, status: 'lobby' });

    // A legacy rematch opens a new lobby for the requester, so the capped host is refused...
    const refused = await host.request('POST', `live/rooms/${duel.code}/command`, { action: 'rematch' });
    expect(refused.statusCode).toBe(429);
    expect(refused.json<{ error: string }>().error).toContain('wait for an unused room to expire');
    // ...but once the friend opens it, the host follows into that existing lobby.
    const opened = await friend.request('POST', `live/rooms/${duel.code}/command`, { action: 'rematch' });
    expect(opened.statusCode).toBe(200);
    const followed = await host.request('POST', `live/rooms/${duel.code}/command`, { action: 'rematch' });
    expect(followed.statusCode).toBe(200);
    const { rematchCode } = followed.json<LiveSnapshot>();
    expect(rematchCode).toBe(opened.json<LiveSnapshot>().rematchCode);
    expect((await host.request('POST', `live/rooms/${rematchCode}/join`, {})).statusCode).toBe(200);
  });
});

describe('socket caps', () => {
  let proxied: Awaited<ReturnType<typeof createApp>>;
  let url: string;

  beforeAll(async () => {
    proxied = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID(), now: () => now, trustProxyHops: 1 });
    url = await proxied.app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  afterAll(async () => {
    await proxied?.app.close();
  });

  async function connect(headers: Record<string, string>, address: string) {
    const socket = io(url, { transports: ['websocket'], reconnection: false,
      extraHeaders: { ...headers, 'x-forwarded-for': address } });
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }

  it('caps sockets per guest and per client address, grouping IPv6 by /64, and releases on disconnect', async () => {
    const guestCount = Math.ceil(socketLimits.perPeer / socketLimits.perGuest) + 1;
    const guests = await Promise.all(Array.from({ length: guestCount }, () => player(proxied.app)));
    // Each connection rotates within one /64, which must not mint a fresh address budget.
    const rotating = (n: number) => `2001:db8:5:6::${(n + 1).toString(16)}`;
    const connected: Socket[] = [];
    for (let n = 0; n < socketLimits.perPeer; n++)
      connected.push(await connect(guests[Math.floor(n / socketLimits.perGuest)].headers, rotating(n)));
    const last = guests.at(-1)!;
    await expect(connect(last.headers, rotating(socketLimits.perPeer))).rejects.toThrow('Too many connections');
    // The same guest from a different /64 still has room, so the address cap rejected it.
    const elsewhere = await connect(last.headers, '2001:db8:5:7::1');

    // The per-guest cap applies regardless of address.
    const solo = await player(proxied.app);
    for (let n = 0; n < socketLimits.perGuest; n++) await connect(solo.headers, `203.0.113.${n + 10}`);
    await expect(connect(solo.headers, '203.0.113.99')).rejects.toThrow('Too many connections');

    connected.pop()!.disconnect();
    elsewhere.disconnect();
    await expect.poll(() => proxied.io.sockets.sockets.size).toBe(socketLimits.perPeer - 1 + socketLimits.perGuest);
    await connect(last.headers, rotating(socketLimits.perPeer));
  });
});

describe('socket caps without trusted proxy hops', () => {
  it('does not cap a public TCP peer that may be a shared proxy', async () => {
    const { app, io: direct } = await createApp({ db: database.db, origin: 'http://localhost:3000', secret: randomUUID(), now: () => now });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    // Make every TCP peer look like one public load balancer or CDN edge address. The engine
    // connection fires before the namespace handshake middleware runs.
    direct.engine.on('connection', (raw: { request: { socket: object } }) =>
      Object.defineProperty(raw.request.socket, 'remoteAddress', { value: '203.0.113.200', configurable: true }));
    const opened: Socket[] = [];
    try {
      const guestCount = Math.ceil((socketLimits.perPeer + 1) / socketLimits.perGuest);
      const guests = await Promise.all(Array.from({ length: guestCount }, () => player(app)));
      for (let n = 0; n <= socketLimits.perPeer; n++) {
        const socket = io(address, { transports: ['websocket'], reconnection: false,
          extraHeaders: { ...guests[Math.floor(n / socketLimits.perGuest)].headers, 'x-forwarded-for': '198.51.100.1' } });
        opened.push(socket);
        await new Promise<void>((resolve, reject) => {
          socket.once('connect', resolve);
          socket.once('connect_error', reject);
        });
      }
      expect(direct.sockets.sockets.size).toBe(socketLimits.perPeer + 1);
    } finally {
      for (const socket of opened) socket.disconnect();
      await app.close();
    }
  });
});

describe('web proxy client address', () => {
  const upstream = vi.fn<typeof fetch>();
  beforeEach(() => {
    upstream.mockReset().mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const forward = async (headers: Record<string, string>) => {
    const request = new Request('http://web.example/api/health', { headers });
    expect((await proxyGet(request, { params: Promise.resolve({ path: ['health'] }) })).status).toBe(200);
    return new Headers(upstream.mock.calls[0][1]!.headers).get('x-forwarded-for');
  };

  it('forwards nothing unless a platform client-IP header is configured', async () => {
    expect(await forward({ 'x-forwarded-for': '198.51.100.66', 'true-client-ip': '203.0.113.5' })).toBeNull();
  });

  it('forwards only the configured platform header, never client X-Forwarded-For', async () => {
    vi.stubEnv('BRAIN_CLIENT_IP_HEADER', 'True-Client-IP');
    expect(await forward({ 'x-forwarded-for': '198.51.100.66', 'true-client-ip': '203.0.113.5' })).toBe('203.0.113.5');
    upstream.mockClear();
    expect(await forward({ 'x-forwarded-for': '198.51.100.66' })).toBeNull();
    upstream.mockClear();
    expect(await forward({ 'true-client-ip': 'not-an-address' })).toBeNull();
  });

  it('takes the edge-appended entry from a list-valued header', async () => {
    vi.stubEnv('BRAIN_CLIENT_IP_HEADER', 'x-real-forwarded');
    expect(await forward({ 'x-real-forwarded': '198.51.100.66, 2001:db8::7' })).toBe('2001:db8::7');
  });
});
