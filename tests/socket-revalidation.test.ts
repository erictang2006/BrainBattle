import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../apps/api/src/app.js';

let database: Awaited<ReturnType<typeof openDatabase>>;
beforeAll(async () => { database = await openDatabase(); });
afterAll(async () => { await database?.close(); });

it('bounds Auth outages for passive sockets and rejects revoked and deleted sessions', async () => {
  const origin = 'http://localhost:3000';
  const authOrigin = 'https://socket-auth.example.invalid';
  let now = 1_803_000_000_000;
  let upstream: 'healthy' | 'timeout' | 'unavailable' | 429 | 500 | 503 | 401 | 403 = 'healthy';
  let observedTimeout = false;
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(authOrigin);
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      return init?.method === 'DELETE' ? Response.json({}) :
        Response.json({ user: { id: url.pathname.split('/').pop() } });
    }
    expect(url.pathname).toBe('/auth/v1/user');
    if (upstream === 'timeout') {
      const signal = init!.signal!;
      return await new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => {
          observedTimeout = true;
          reject(signal.reason);
        }, { once: true });
      });
    }
    if (upstream === 'unavailable') throw new TypeError('Fixture provider unreachable');
    if (upstream !== 'healthy') return Response.json({ message: 'Fixture Auth response' }, { status: upstream });
    return Response.json({ id: new Headers(init?.headers).get('Authorization')?.slice(7) });
  });
  const intervals = vi.spyOn(globalThis, 'setInterval');
  const { app, io: serverSockets, service } = await createApp({
    db: database.db, origin, secret: randomUUID(), now: () => now,
    supabaseUrl: authOrigin, supabaseKey: 'sb_publishable_fixture', supabaseAdminKey: 'sb_secret_fixture',
  });
  const sockets: Socket[] = [];
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const connect = async () => {
      const id = randomUUID();
      await service.profile(id);
      const credential = app.signCookie(JSON.stringify({
        access: id, guestId: id, transport: 'native', expiresAt: now + 3_600_000,
      }));
      const headers = { authorization: `Bearer ${credential}` };
      const socket = io(address, { transports: ['websocket'], extraHeaders: headers, forceNew: true, reconnection: false });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      const idAtConnect = socket.id!;
      const tick = [...intervals.mock.calls].reverse().find(([, delay]) => delay === 30_000)![0] as () => Promise<void>;
      return { socket, headers, tick, connected: () => serverSockets.sockets.sockets.has(idAtConnect) };
    };
    const retained = await connect();
    for (const failure of [429, 500, 503, 'unavailable', 'timeout'] as const) {
      upstream = failure;
      now += 30_000;
      await retained.tick();
      expect(retained.connected()).toBe(true);
      // A transient failure preserves the connection, while each command still needs verification.
      if (failure !== 'timeout')
        expect(await retained.socket.timeout(3000).emitWithAck('clock:sync', {}))
          .toMatchObject({ ok: false, status: 503 });
      upstream = 'healthy';
      now += 30_000;
      await retained.tick();
      expect(await retained.socket.timeout(3000).emitWithAck('clock:sync', {})).toMatchObject({ ok: true });
    }
    expect(observedTimeout).toBe(true);
    for (const rejection of [401, 403] as const) {
      const rejected = await connect();
      upstream = rejection;
      now += 30_000;
      await rejected.tick();
      expect(rejected.connected()).toBe(false);
      upstream = 'healthy';
    }
    const expiring = await connect();
    upstream = 503;
    for (let retry = 0; retry < 2; retry++) {
      now += 30_000;
      await expiring.tick();
      expect(expiring.connected()).toBe(true);
    }
    now += 30_000;
    await expiring.tick();
    expect(expiring.connected()).toBe(false);

    upstream = 'healthy';
    const deleted = await connect();
    const response = await app.inject({
      method: 'DELETE', url: '/api/profile', headers: deleted.headers, payload: { receipt: randomUUID() },
    });
    expect(response.json()).toEqual({ status: 'deleted' });
    expect(deleted.connected()).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/native/session', headers: deleted.headers })).statusCode).toBe(401);
  } finally {
    for (const socket of sockets) socket.disconnect();
    await app.close();
    intervals.mockRestore();
    fetch.mockRestore();
  }
});
