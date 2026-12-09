import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Server } from 'socket.io';
import { z } from 'zod';
import { guestDigest, type Database } from '@brain/db';
import {
  attemptInput,
  createMatchInput,
  inviteInput,
  matchIdInput,
  profileInput,
  roundInput,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@brain/shared';
import { AppError, GameService, requireActiveGuest } from './service.js';
import { AccountDeletion } from './account-deletion.js';
import { LiveService } from './live-service.js';
import { liveCode, liveCommand, createLiveInput } from '@brain/shared/live';
import type { LiveAck } from '@brain/shared';

type Options = {
  db: Database;
  secret: string;
  origin: string;
  production?: boolean;
  supabaseUrl?: string;
  supabaseKey?: string;
  supabaseAdminKey?: string;
  now?: () => number;
  logger?: boolean;
};
type Session = {
  localId?: string;
  guestId?: string;
  access?: string;
  refresh?: string;
  transport?: 'native';
  expiresAt?: number;
};
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

function legacySupabaseRole(key: string) {
  try {
    const [header, payload, signature, extra] = key.split('.');
    if (header && payload && signature && !extra)
      return JSON.parse(Buffer.from(payload, 'base64url').toString()).role as string | undefined;
  } catch { /* Invalid legacy key. */ }
}

function sessionId(session: Session | null) {
  if (!session) return;
  if (session.localId || session.guestId) return session.localId ?? session.guestId;
  try {
    const subject = JSON.parse(Buffer.from(session.access!.split('.')[1], 'base64url').toString()).sub;
    if (z.uuid().safeParse(subject).success) return subject as string;
  } catch { /* Legacy credentials may have no readable subject. */ }
}

function isHttpsOrigin(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
}

// Bounded, process-local budgets. Never trust caller-supplied forwarding headers here.
function minuteBudget(now = Date.now) {
  const maxKeys = 20_000;
  const counts = new Map<string, number>();
  let minute = -1;
  return (key: string, limit: number) => {
    const current = Math.floor(now() / 60_000);
    if (current !== minute) {
      counts.clear();
      minute = current;
    }
    if (!counts.has(key) && counts.size >= maxKeys) return false;
    const count = counts.get(key) ?? 0;
    if (count >= limit) return false;
    counts.set(key, count + 1);
    return true;
  };
}

export function validateAppConfiguration(options: Omit<Options, 'db'>) {
  if (options.secret.length < 32)
    throw new Error('SESSION_SECRET must contain at least 32 characters.');
  if (!!options.supabaseUrl !== !!options.supabaseKey)
    throw new Error('Configure both SUPABASE_URL and SUPABASE_ANON_KEY.');
  if (options.supabaseKey && !options.supabaseKey.startsWith('sb_publishable_') &&
      legacySupabaseRole(options.supabaseKey) !== 'anon')
    throw new Error('SUPABASE_ANON_KEY must be a publishable or legacy anon key.');
  if (options.supabaseAdminKey && (!options.supabaseUrl ||
    (!options.supabaseAdminKey.startsWith('sb_secret_') && legacySupabaseRole(options.supabaseAdminKey) !== 'service_role')))
    throw new Error('Configure a separate Supabase backend key for account deletion.');
  if (
    options.production &&
    (!options.supabaseUrl || !isHttpsOrigin(options.supabaseUrl) ||
      !isHttpsOrigin(options.origin) || options.secret.startsWith('local-development') ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
  )
    throw new Error('Production requires verified HTTPS origins, Supabase Auth and a unique SESSION_SECRET.');
}

export async function createApp(options: Options) {
  validateAppConfiguration(options);
  const app = Fastify({
    logger: options.logger ? { serializers: { req: (req) => ({ method: req.method }) } } : false,
    bodyLimit: 8192,
    requestTimeout: 15_000,
  });
  app.server.headersTimeout = 10_000;
  const service = new GameService(options.db, options.origin, options.now);
  const live = new LiveService(options.db, options.now);
  await app.register(cookie, { secret: options.secret });
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  const handshakeBudget = minuteBudget(options.now);
  const socketEventBudget = minuteBudget(options.now);
  const gameplayBudget = minuteBudget(options.now);
  const admissionBudget = minuteBudget(options.now);
  const signupBudget = minuteBudget(options.now);
  const now = options.now ?? Date.now;
  const limitAdmission = (id: string, action: 'create' | 'join') => {
    if (!admissionBudget(`${action}:${id}`, action === 'create' ? 15 : 20) ||
        (action === 'create' && !admissionBudget('create:instance', 60)))
      throw new AppError(429, 'Too many room requests. Try again in a minute.');
  };
  const limitGameplay = (id: string) => {
    if (!gameplayBudget(id, 600)) throw new AppError(429, 'Too many room events.');
  };
  const authClient = () =>
    createClient(options.supabaseUrl!, options.supabaseKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const timeout = AbortSignal.timeout(4000);
        return fetch(input, {
          ...init,
          redirect: 'error',
          signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
        });
      } },
    });
  const adminClient = options.supabaseAdminKey ? createClient(options.supabaseUrl!, options.supabaseAdminKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, redirect: 'error', signal: AbortSignal.timeout(5000),
    }) },
  }) : null;
  const deletion = new AccountDeletion(options.db, live, adminClient ? async (id) => {
    const { error } = await adminClient.auth.admin.deleteUser(id, false);
    if (error && error.code !== 'user_not_found') throw error;
  } : options.supabaseUrl ? undefined : async () => {}, now);
  let pendingAuth = 0;
  async function providerCall<T>(operation: () => Promise<T>): Promise<T> {
    if (pendingAuth >= 64) throw new AppError(503, 'Guest sign-in is busy. Please retry.');
    pendingAuth++;
    try {
      return await operation();
    } finally {
      pendingAuth--;
    }
  }
  const credentialKey = (credential: string) => createHash('sha256').update(credential).digest('base64url');
  const verifiedAccess = new Map<string, { id: string; until: number }>();
  const accessChecks = new Map<string, Promise<string | undefined>>();
  function providerExpiry(access: string) {
    try {
      const { exp } = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString());
      return Number.isFinite(exp) ? exp * 1000 : Infinity;
    } catch {
      return Infinity;
    }
  }
  async function verifyAccess(access: string) {
    const key = credentialKey(access);
    const cached = verifiedAccess.get(key);
    if (cached && cached.until > now()) return cached.id;
    const pending = accessChecks.get(key);
    if (pending) return pending;
    const check = providerCall(async () => {
      const { data, error } = await authClient().auth.getUser(access);
      if (data.user) {
        verifiedAccess.delete(key);
        if (verifiedAccess.size >= 4096) verifiedAccess.delete(verifiedAccess.keys().next().value!);
        verifiedAccess.set(key, { id: data.user.id, until: Math.min(now() + 5000, providerExpiry(access)) });
        return data.user.id;
      }
      if (error && (!error.status || error.status >= 500 || error.status === 429))
        throw new AppError(503, 'Guest sign-in is temporarily unavailable. Please retry.');
    }).finally(() => accessChecks.delete(key));
    accessChecks.set(key, check);
    return check;
  }
  const refreshes = new Map<string, ReturnType<ReturnType<typeof authClient>['auth']['refreshSession']>>();
  function refreshAccess(refresh: string) {
    const key = credentialKey(refresh);
    const pending = refreshes.get(key);
    if (pending) return pending;
    const result = providerCall(() => authClient().auth.refreshSession({ refresh_token: refresh }))
      .finally(() => refreshes.delete(key));
    refreshes.set(key, result);
    return result;
  }
  const isNative = (req: FastifyRequest) =>
    req.headers.authorization !== undefined || req.routeOptions?.url === '/api/native/session';
  const writeSession = (req: FastifyRequest, reply: FastifyReply, session: Session) => {
    const expiresAt = (options.now ?? Date.now)() + SESSION_MS;
    if (isNative(req)) {
      const credential = {
        ...session,
        transport: 'native',
        expiresAt,
      };
      reply.header('X-Brain-Session', app.signCookie(JSON.stringify(credential)));
      return;
    }
    reply.setCookie('bb-session', JSON.stringify({ ...session, expiresAt }), {
      path: '/',
      httpOnly: true,
      secure: options.production ?? false,
      sameSite: 'lax',
      signed: true,
      maxAge: 60 * 60 * 24 * 30,
    });
  };
  const readSession = (req: FastifyRequest) => {
    const native = isNative(req);
    const authorization = req.headers.authorization;
    if (native && authorization && !authorization.startsWith('Bearer ')) return null;
    const value = native ? authorization?.slice(7) : req.cookies['bb-session'];
    if (!value) return null;
    const unsigned = req.unsignCookie(value);
    if (!unsigned.valid || !unsigned.value) return null;
    try {
      const session = JSON.parse(unsigned.value) as Session;
      if (session.expiresAt !== undefined &&
          (!Number.isFinite(session.expiresAt) || session.expiresAt <= (options.now ?? Date.now)()))
        return null;
      if (
        native &&
        (session.transport !== 'native' ||
          !session.expiresAt ||
          session.expiresAt <= (options.now ?? Date.now)())
      )
        return null;
      if (!native && session.transport === 'native') return null;
      return session;
    } catch {
      return null;
    }
  };
  async function identify(
    req: FastifyRequest,
    reply?: FastifyReply,
    create = false,
    rotate = true,
  ): Promise<string> {
    const session = readSession(req);
    const enrolledId = sessionId(session);
    if (enrolledId) await requireActiveGuest(options.db, enrolledId);
    if (req.headers.authorization !== undefined && !session)
      throw new AppError(401, 'Your native session is invalid or expired.');
    if (options.supabaseUrl) {
      if (session?.access) {
        const id = await verifyAccess(session.access);
        if (id) {
          if (id !== enrolledId) await requireActiveGuest(options.db, id);
          if (rotate && reply && session.expiresAt === undefined) writeSession(req, reply, { ...session, guestId: id });
          return id;
        }
        if (session.refresh && reply) {
          const { data: refreshed } = await refreshAccess(session.refresh);
          if (refreshed.session && refreshed.user) {
            await requireActiveGuest(options.db, refreshed.user.id);
            if (rotate) writeSession(req, reply, {
              guestId: refreshed.user.id,
              access: refreshed.session.access_token,
              refresh: refreshed.session.refresh_token,
            });
            return refreshed.user.id;
          }
        }
        // Preserve the existing identity when the provider is unavailable. A transient
        // refresh failure must not replace an established guest with a new account.
        throw new AppError(401, 'Could not restore your guest session. Please retry.');
      }
      if (create && reply) {
        // Count only new provider users. Restoring a guest does not consume signup capacity.
        if (!signupBudget(`peer:${req.ip}`, 12) || !signupBudget('instance', 45)) {
          reply.header('Retry-After', String(Math.ceil((60_000 - now() % 60_000) / 1000)));
          throw new AppError(429, 'Too many new guests. Please try again shortly.');
        }
        const { data, error } = await providerCall(() => authClient().auth.signInAnonymously());
        if (error?.status === 429) {
          reply.header('Retry-After', '60');
          throw new AppError(429, 'Guest signup is temporarily limited. Try again later.');
        }
        if (error || !data.user || !data.session)
          throw new AppError(
            503,
            'Guest sign-in is unavailable. Check Supabase anonymous sign-ins.',
          );
        writeSession(req, reply, {
          guestId: data.user.id,
          access: data.session.access_token,
          refresh: data.session.refresh_token,
        });
        return data.user.id;
      }
    } else {
      if (session?.localId && z.uuid().safeParse(session.localId).success) return session.localId;
      if (create && reply) {
        const id = randomUUID();
        writeSession(req, reply, { localId: id });
        return id;
      }
    }
    throw new AppError(401, 'Your guest session has expired. Return home to sign in again.');
  }
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      (req.headers.origin || (options.production && req.cookies['bb-session'] && !isNative(req))) &&
      req.headers.origin !== options.origin
    )
      throw new AppError(403, 'Origin is not allowed.');
  });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof z.ZodError)
      return reply
        .code(400)
        .send({ error: 'Invalid request.', details: error.issues.map((i) => i.message) });
    const typed = error as { statusCode?: number; message?: string };
    const cause = error as { code?: string; cause?: { code?: string } };
    if (cause.code === '23505' || cause.cause?.code === '23505')
      return reply.code(409).send({ error: 'This submission ID has already been used.' });
    const status = typeof typed.statusCode === 'number' ? typed.statusCode : 500;
    if (status >= 500) app.log.error({ status }, 'Request failed');
    return reply.code(status).send({
      error: status >= 500 ? 'The server could not complete this request.' : typed.message,
    });
  });
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(app.server, {
    path: '/socket.io',
    addTrailingSlash: false,
    serveClient: false,
    maxHttpBufferSize: 8192,
    connectTimeout: 10_000,
    cors: { origin: options.origin, credentials: true },
    allowRequest: (req, done) => done(null,
      (!req.headers.origin || req.headers.origin === options.origin) &&
      handshakeBudget(req.socket.remoteAddress ?? 'unknown', 180)),
  });
  const socketRequest = (request: IncomingMessage) => ({
    cookies: app.parseCookie(request.headers.cookie ?? ''),
    headers: { authorization: request.headers.authorization },
    unsignCookie: app.unsignCookie,
  }) as unknown as FastifyRequest;
  const changed = (matchId: string) => {
    for (const socketId of io.sockets.adapter.rooms.get(matchId) ?? []) {
      const client = io.sockets.sockets.get(socketId);
      if (!client) continue;
      if (readSession(socketRequest(client.request))) client.emit('match:changed', { matchId });
      else client.disconnect(true);
    }
  };
  const socketsByPlayer = new Map<string, number>();
  let authenticatedSockets = 0;
  io.use(async (socket, next) => {
    try {
      const identity = await identify(socketRequest(socket.request));
      if (socket.conn.readyState !== 'open') return next(new Error('Connection closed'));
      const count = socketsByPlayer.get(identity) ?? 0;
      if (count >= 8 || authenticatedSockets >= 1024) return next(new Error('Too many connections'));
      socketsByPlayer.set(identity, count + 1);
      authenticatedSockets++;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        socket.conn.off('close', release);
        const remaining = (socketsByPlayer.get(identity) ?? 1) - 1;
        if (remaining) socketsByPlayer.set(identity, remaining);
        else socketsByPlayer.delete(identity);
        authenticatedSockets--;
      };
      socket.conn.once('close', release);
      socket.once('disconnect', release);
      socket.data.playerId = identity;
      next();
    } catch {
      next(new Error('Authentication required'));
    }
  });
  // Schedule puzzle reveals at the server boundary, with a 500ms recovery sweep.
  // Future puzzles stay private during preparation.
  const numberTimers = new Map<string, ReturnType<typeof setTimeout>>();
  live.onChanged = (state) => {
    const previous = numberTimers.get(state.code);
    if (previous) clearTimeout(previous);
    numberTimers.delete(state.code);
    if (state.status === 'running' && (state.numberMemory || state.odd)) {
      const boundaries =
        state.numberMemory?.players.flatMap((p) => {
          if (p.phase === 'prepare') return [p.startsAt];
          if (p.phase === 'display') return [p.displayUntil];
          if (p.phase === 'cleared' && p.nextAt !== undefined) return [p.nextAt];
          if (p.phase === 'recall' && p.answerDeadline !== null) return [p.answerDeadline];
          return [];
        }) ?? [];
      if (state.numberMemory?.endsAt != null) boundaries.push(state.numberMemory.endsAt);
      if (state.odd) {
        const odd = state.odd;
        boundaries.push(odd.nextAt ?? (odd.puzzle ? odd.deadline : odd.startsAt));
      }
      const next = Math.min(...boundaries);
      if (Number.isFinite(next)) {
        const timer = setTimeout(
          () => {
            numberTimers.delete(state.code);
            void live.tickRoom(state.code).catch(() => app.log.error('Scheduled room update failed'));
          },
          Math.max(1, next - (options.now ?? Date.now)()),
        );
        timer.unref();
        numberTimers.set(state.code, timer);
      }
    }
    const room = `live:${state.code}`;
    for (const socketId of io.sockets.adapter.rooms.get(room) ?? []) {
      const client = io.sockets.sockets.get(socketId);
      if (client) {
        if (!readSession(socketRequest(client.request))) client.disconnect(true);
        else if (!state.players.some((p) => p.id === client.data.playerId)) {
          live.unwatch(state.code, client.data.playerId, socketId);
          void client.leave(room);
        }
        else client.emit('room:state', live.forPlayer(state, client.data.playerId));
      }
    }
  };
  // One scheduler per API process. State and original deadlines survive process restarts.
  let ticking = false;
  const ticker = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      await live.tick();
    } catch {
      app.log.error('Live room update failed');
    } finally {
      ticking = false;
    }
  }, 500);
  ticker.unref();
  let retryingDeletions = false;
  const deletionTimer = setInterval(async () => {
    if (retryingDeletions) return;
    retryingDeletions = true;
    try {
      await deletion.retryPending();
    } catch {
      app.log.error('Account deletion retry failed');
    } finally {
      retryingDeletions = false;
    }
  }, 15_000);
  deletionTimer.unref();
  app.addHook('onClose', async () => {
    clearInterval(ticker);
    clearInterval(deletionTimer);
    for (const timer of numberTimers.values()) clearTimeout(timer);
    numberTimers.clear();
  });
  io.on('connection', (socket) => {
    const request = socketRequest(socket.request);
    const playerId: string = socket.data.playerId;
    let pendingEvents = 0;
    const pendingSubscriptions = new Set<string>();
    const subscribe = async (room: string, action: () => Promise<LiveAck>) => {
      if (pendingSubscriptions.has(room)) throw new AppError(409, 'Subscription already in progress.');
      if (!socket.rooms.has(room) && socket.rooms.size + pendingSubscriptions.size >= 17)
        throw new AppError(429, 'Too many active subscriptions. Reconnect to start again.');
      pendingSubscriptions.add(room);
      try {
        return await action();
      } finally {
        pendingSubscriptions.delete(room);
      }
    };
    let verifying: Promise<string> | undefined;
    const verify = async () => {
      verifying ??= identify(request).finally(() => { verifying = undefined; });
      if (await verifying !== playerId) throw new AppError(401, 'Authentication required.');
    };
    const revalidate = setInterval(() => {
      void verify().catch(() => socket.disconnect(true));
    }, 30_000);
    revalidate.unref();
    const handle = async (
      ack: ((result: LiveAck) => void) | undefined,
      action: () => Promise<LiveAck>,
    ) => {
      if (pendingEvents >= 16) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Too many pending events.', status: 429 });
        return;
      }
      pendingEvents++;
      try {
        if (!socketEventBudget(playerId, 600)) throw new AppError(429, 'Too many room events.');
        await verify();
        if (!socket.connected) return;
        const result = await action();
        if (socket.connected && typeof ack === 'function') ack(result);
      } catch (error) {
        const message =
          error instanceof z.ZodError
            ? 'Invalid room event.'
            : error instanceof AppError
              ? error.message
              : 'Could not update this room.';
        if (typeof ack === 'function')
          ack({
            ok: false,
            error: message,
            status:
              error instanceof AppError
                ? error.statusCode
                : error instanceof z.ZodError
                  ? 400
                  : 500,
          });
      } finally {
        pendingEvents--;
      }
    };
    socket.on(
      'room:watch',
      (payload, ack) =>
        void handle(ack, async () => {
          const { code } = z.object({ code: liveCode }).strict().parse(payload);
          return subscribe(`live:${code}`, async () => {
            const state = await live.watch(code, playerId, socket.id);
            if (!socket.connected) {
              live.unwatch(code, playerId, socket.id);
              throw new AppError(409, 'Reconnect to watch this room.');
            }
            await socket.join(`live:${code}`);
            return { ok: true, state };
          });
        }),
    );
    socket.on(
      'room:command',
      (payload, ack) =>
        void handle(ack, async () => {
          const { code, command } = z
            .object({ code: liveCode, command: liveCommand })
            .strict()
            .parse(payload);
          limitGameplay(playerId);
          if (command.action === 'rematch') limitAdmission(playerId, 'create');
          return { ok: true, state: await live.command(code, playerId, command) };
        }),
    );
    socket.on(
      'clock:sync',
      (payload, ack) =>
        void handle(ack, async () => {
          z.object({}).strict().parse(payload);
          return { ok: true, serverNow: (options.now ?? Date.now)() };
        }),
    );
    socket.on('disconnect', () => {
      clearInterval(revalidate);
      void live.disconnect(socket.id).catch(() => app.log.error('Room disconnect update failed'));
    });
    socket.on('match:watch', (payload, ack) => void handle(ack, async () => {
      const { matchId } = z.object({ matchId: matchIdInput }).strict().parse(payload);
      return subscribe(matchId, async () => {
        await service.view(matchId, playerId);
        if (!socket.connected) throw new AppError(409, 'Reconnect to watch this match.');
        await socket.join(matchId);
        return { ok: true };
      });
    }));
  });
  app.addHook('preClose', async () => {
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  const createRoom = async (req: FastifyRequest, reply: FastifyReply, input: Parameters<LiveService['create']>[1]) => {
    const id = await identify(req, reply);
    limitAdmission(id, 'create');
    return live.create(id, input);
  };
  app.post('/api/live/rooms', async (req, reply) => {
    const input = createLiveInput.parse(req.body ?? {});
    return createRoom(req, reply, input);
  });
  app.get('/api/counting-boxes/history', async (req, reply) =>
    live.boxesHistory(await identify(req, reply)),
  );
  app.post('/api/counting-boxes/solo', async (req, reply) => {
    const input = z.object({ experienceVersion: z.union([z.literal(3),z.literal(4),z.literal(5)]).optional() }).strict().parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'counting-boxes', solo: true, experienceVersion: input.experienceVersion ?? 2,
    });
  });
  app.post('/api/odd-one-out/solo', async (req, reply) => {
    const input = z.object({experienceVersion:z.literal(4).optional()}).strict().parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'odd-one-out',
      experienceVersion: input.experienceVersion,
      solo: true,
      capacity: 1,
    });
  });
  app.get('/api/odd-one-out/history', async (req, reply) =>
    live.oddHistory(await identify(req, reply)),
  );
  app.post('/api/reaction-time/solo', async (req, reply) => {
    z.object({})
      .strict()
      .parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'reaction-time',
      solo: true,
      capacity: 1,
      roundCount: 1,
    });
  });
  app.get('/api/reaction-time/history', async (req, reply) =>
    live.reactionHistory(await identify(req, reply)),
  );
  app.post('/api/number-memory/solo', async (req, reply) => {
    z.object({})
      .strict()
      .parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'number-memory',
      solo: true,
      capacity: 1,
      roundCount: 1,
    });
  });
  app.get('/api/number-memory/history', async (req, reply) =>
    live.numberHistory(await identify(req, reply)),
  );
  app.post('/api/visual-memory/solo', async (req, reply) => {
    const input = z.object({experienceVersion:z.union([z.literal(4),z.literal(5)]).optional()}).strict().parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'visual-memory',
      experienceVersion: input.experienceVersion,
      solo: true,
      capacity: 1,
      roundCount: 1,
    });
  });
  app.get('/api/visual-memory/history', async (req, reply) =>
    live.memoryHistory(await identify(req, reply)),
  );
  app.post<{ Params: { code: string } }>(
    '/api/live/rooms/:code/command',
    { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const id = await identify(req, reply);
      limitGameplay(id);
      const command = liveCommand.parse(req.body);
      if (command.action === 'rematch') limitAdmission(id, 'create');
      return live.command(liveCode.parse(req.params.code), id, command);
    },
  );
  app.post<{ Params: { code: string } }>('/api/live/rooms/:code/join', async (req, reply) => {
    const input = z
      .object({ experienceVersion: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional() })
      .strict()
      .parse(req.body ?? {});
    const id = await identify(req, reply);
    limitAdmission(id, 'join');
    return live.join(
      liveCode.parse(req.params.code),
      id,
      input.experienceVersion ?? 0,
    );
  });
  app.get<{ Params: { code: string } }>('/api/live/rooms/:code', async (req, reply) =>
    live.view(liveCode.parse(req.params.code), await identify(req, reply)),
  );
  app.get('/api/health', async () => ({
    ok: true,
    auth: options.supabaseUrl ? 'supabase' : 'local-development',
  }));
  app.post(
    '/api/session',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => service.profile(await identify(req, reply, true)),
  );
  // Native clients retain this signed credential in Keychain and send Bearer auth.
  // Existing web clients continue to use the unchanged HttpOnly cookie contract.
  app.post(
    '/api/native/session',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => service.profile(await identify(req, reply, true)),
  );
  app.get('/api/profile/summary', async (req, reply) =>
    service.profileSummary(await identify(req, reply)),
  );
  app.patch('/api/profile', async (req, reply) => {
    const id = await identify(req, reply);
    const input = profileInput.parse(req.body);
    return service.rename(id, input.name, input.avatarId);
  });
  app.delete('/api/profile', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { receipt } = z.object({ receipt: z.uuidv4() }).strict().parse(req.body);
    let entry = await deletion.receipt(receipt);
    let id = sessionId(readSession(req));
    if (!entry && id) entry = await deletion.revokedSession(id);
    if (!entry) {
      id = await identify(req, reply, false, false);
      const result = await deletion.begin(id, receipt);
      entry = result.entry;
      for (const socket of io.sockets.sockets.values())
        if (socket.data.playerId === id) socket.disconnect(true);
      for (const [key, access] of verifiedAccess)
        if (access.id === id) verifiedAccess.delete(key);
      live.forgetGuestPresence(id);
      // A slow or disconnected opponent can refresh the committed state independently.
      for (const code of result.rooms)
        void live.publishScrubbedRoom(code).catch(() => app.log.error('Could not publish updated room'));
    }
    const complete = await deletion.process(entry);
    if (complete && id && guestDigest(id) === entry.guestDigest && !isNative(req))
      reply.clearCookie('bb-session', { path: '/', httpOnly: true, secure: options.production ?? false, sameSite: 'lax' });
    if (!complete) reply.code(202).header('Retry-After', '60');
    return { status: complete ? 'deleted' : 'pending' };
  });
  app.get('/api/matches', async (req, reply) => service.list(await identify(req, reply)));
  app.post('/api/matches', async (req, reply) => {
    const id = await identify(req, reply);
    const input = createMatchInput.parse(req.body);
    limitAdmission(id, 'create');
    return service.create(id, input.mode, input.rulesVersion, input.roundCount);
  });
  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) =>
    service.view(matchIdInput.parse(req.params.id), await identify(req, reply)),
  );
  app.post<{ Params: { id: string; round: string } }>(
    '/api/matches/:id/rounds/:round/start',
    async (req, reply) => {
      const result = await service.start(
        matchIdInput.parse(req.params.id),
        await identify(req, reply),
        roundInput.parse(req.params.round),
      );
      changed(result.id);
      return result;
    },
  );
  app.post<{ Params: { id: string; round: string } }>(
    '/api/matches/:id/rounds/:round/attempt',
    async (req, reply) => {
      const input = attemptInput.parse(req.body);
      const result = await service.submit(
        matchIdInput.parse(req.params.id),
        await identify(req, reply),
        roundInput.parse(req.params.round),
        input.answer,
        input.submissionId,
      );
      changed(result.id);
      return result;
    },
  );
  app.post<{ Params: { id: string } }>('/api/matches/:id/rematch', async (req, reply) => {
    const id = await identify(req, reply);
    limitAdmission(id, 'create');
    return service.rematch(matchIdInput.parse(req.params.id), id);
  });
  app.get<{ Params: { token: string } }>('/api/invitations/:token', async (req) =>
    service.invitation(inviteInput.parse(req.params.token)),
  );
  app.post<{ Params: { token: string } }>('/api/invitations/:token/claim', async (req, reply) => {
    const result = await service.claim(
      inviteInput.parse(req.params.token),
      await identify(req, reply),
    );
    changed(result.id);
    return result;
  });
  return { app, service, live, io };
}
