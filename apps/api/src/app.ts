import { OBJECT_MEMORY_EXPERIENCE, QUICK_MATH_EXPERIENCE, oddRoundCount } from '@brain/shared';
import { inArray, sql } from 'drizzle-orm';
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { guestDigest, guestRestrictions, type Database } from '@brain/db';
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
import { ModerationService, interactionInput, reportInput, requireGuest, restricted } from './moderation.js';
import { acceptedDisplayName } from './display-names.js';
import { pruneAllocationRetries } from './allocation-retries.js';
import { clientAddress, isIntermediaryAddress, maxTrustProxyHops, minuteBudget, peerKey } from './fairness.js';
import { GuestEnrollment } from './guest-enrollment.js';
import { AccountDeletion } from './account-deletion.js';
import { LiveService } from './live-service.js';
import { PhotoAvatars, avatarMaxBytes, supabaseAvatarStorage, type AvatarStorage } from './photo-avatars.js';
import { liveCode, liveCommand, createLiveInput, liveExperience, POLISH_EXPERIENCE, PROGRESSION_EXPERIENCE } from '@brain/shared/live';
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
  multiplayerTrace?: (name: string, elapsed: number) => void;
  avatarPhotosEnabled?: boolean;
  avatarStorage?: AvatarStorage;
  avatarCapacity?: number;
  /**
   * Opt-in count of trusted reverse proxies in front of the API. Unset means X-Forwarded-For is
   * ignored and the immediate TCP peer is the client address. Setting it without a proxy that
   * appends the real client address lets any client choose its own rate-limit identity.
   */
  trustProxyHops?: number;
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
const SOCKET_REVALIDATION_MS = 30_000;
const SOCKET_AUTH_GRACE_MS = 3 * SOCKET_REVALIDATION_MS;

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

/** Per-guest and per-address shares of the 1,024 authenticated socket slots on one instance. */
export const socketLimits = { perGuest: 6, perPeer: 64, instance: 1024 } as const;

export function validateAppConfiguration(options: Omit<Options, 'db'>) {
  if (options.trustProxyHops !== undefined &&
      (!Number.isInteger(options.trustProxyHops) || options.trustProxyHops < 1 || options.trustProxyHops > maxTrustProxyHops))
    throw new Error(`BRAIN_TRUST_PROXY_HOPS must be a whole number from 1 to ${maxTrustProxyHops}.`);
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
    logger: options.logger ? { serializers: { req: (req) => ({ method: req.method }), err: () => ({ type: 'Error', message: 'Request failed', stack: '' }) } } : false,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    bodyLimit: 8192,
    requestTimeout: 15_000,
    // Off by default: req.ip is the TCP peer and X-Forwarded-For is never read. When opted in,
    // trust exactly the configured number of hops (proxy-addr hop index 0 is the TCP peer).
    trustProxy: options.trustProxyHops ? (_address: string, hop: number) => hop < options.trustProxyHops! : false,
  });
  app.server.headersTimeout = 10_000;
  app.addHook('onResponse', async (req, reply) => {
    req.log.info({ method: req.method, status: reply.statusCode, elapsedMs: Math.round(reply.elapsedTime) }, 'HTTP response');
  });
  const service = new GameService(options.db, options.origin, options.now);
  const live = new LiveService(options.db, options.now, undefined, options.multiplayerTrace);
  const liveCapability = (value: unknown) =>
    [PROGRESSION_EXPERIENCE, POLISH_EXPERIENCE, OBJECT_MEMORY_EXPERIENCE, QUICK_MATH_EXPERIENCE]
      .find(version => String(version) === value) ?? 0;
  const moderation = new ModerationService(options.db, live, options.now);
  await app.register(cookie, { secret: options.secret });
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' });
  const handshakeBudget = minuteBudget(options.now);
  const socketEventBudget = minuteBudget(options.now);
  const gameplayBudget = minuteBudget(options.now);
  const admissionBudget = minuteBudget(options.now);
  const signupBudget = minuteBudget(options.now);
  const moderationBudget = minuteBudget(options.now);
  const joinBudget = minuteBudget(options.now);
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
  const photoStorage = options.avatarStorage ?? (adminClient ? supabaseAvatarStorage(adminClient) : undefined);
  if (options.avatarPhotosEnabled && !photoStorage) throw new Error('Photo avatars require server-side private Storage access.');
  const avatars = new PhotoAvatars(options.db, photoStorage, options.avatarPhotosEnabled === true, now, options.avatarCapacity);
  const avatarBudget = minuteBudget(options.now);
  // Retiring a photo takes an exclusive per-guest lock, so bound how often one guest can.
  const avatarChangeBudget = (id: string, action: 'preset' | 'clear') => {
    if (!avatarBudget(`${action}:${id}`, 10)) throw new AppError(429, 'Too many avatar changes. Try again in a minute.');
  };
  let activeUploads = 0;
  const deletion = new AccountDeletion(options.db, live, adminClient ? async (id) => {
    const { error } = await adminClient.auth.admin.deleteUser(id, false);
    if (error && error.code !== 'user_not_found') throw error;
  } : options.supabaseUrl ? undefined : async () => {}, now, id => avatars.cleanup(id));
  const enrollment = new GuestEnrollment(options.db, service, options.secret, options.now, adminClient ? async (id) => {
    const { error } = await adminClient.auth.admin.deleteUser(id, false);
    if (error && error.code !== 'user_not_found') throw error;
  } : undefined);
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
  const refreshedCredential = z.object({
    access_token: z.string().min(1),
    refresh_token: z.string().min(1),
    user: z.object({ id: z.uuid() }),
  });
  async function fetchProviderRefresh(refresh: string) {
    // Use one bounded exchange. SDK-managed retries can keep a request alive
    // beyond the native client's deadline during a provider outage.
    try {
      const response = await fetch(new URL('/auth/v1/token?grant_type=refresh_token', options.supabaseUrl!), {
        method: 'POST',
        headers: {
          apikey: options.supabaseKey!,
          Authorization: `Bearer ${options.supabaseKey!}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: refresh }),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const parsed = refreshedCredential.safeParse(payload);
        return parsed.success ? { session: parsed.data } : { temporary: true };
      }
      const rejection = z.object({ code: z.string().optional(), error_code: z.string().optional() }).safeParse(payload);
      const code = rejection.success ? rejection.data.code ?? rejection.data.error_code : undefined;
      const terminal = ['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found',
        'session_expired', 'user_not_found', 'user_banned', 'bad_jwt'].includes(code ?? '');
      return { limited: response.status === 429, temporary: !terminal };
    } catch { return { temporary: true }; }
  }
  type RefreshResult = Awaited<ReturnType<typeof fetchProviderRefresh>>;
  const refreshes = new Map<string, Promise<RefreshResult>>();
  const completedRefreshes = new Map<string, { result: RefreshResult; until: number }>();
  function refreshAccess(refresh: string) {
    const key = credentialKey(refresh);
    const recent = completedRefreshes.get(key);
    if (recent && recent.until > now()) return Promise.resolve(recent.result);
    const pending = refreshes.get(key);
    if (pending) return pending;
    const result = providerCall(() => fetchProviderRefresh(refresh)).then((value) => {
      if (value.session) {
        if (completedRefreshes.size >= 512) completedRefreshes.delete(completedRefreshes.keys().next().value!);
        completedRefreshes.set(key, { result: value, until: now() + 5000 });
      }
      return value;
    }).finally(() => refreshes.delete(key));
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
      maxAge: 60 * 60 * 24 * (options.supabaseUrl ? 60 : 30),
    });
  };
  const readSession = (req: FastifyRequest, allowExpired = false) => {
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
          (!Number.isFinite(session.expiresAt) || (!allowExpired && session.expiresAt <= now())))
        return null;
      if (
        native &&
        (session.transport !== 'native' ||
          !session.expiresAt)
      )
        return null;
      if (!native && session.transport === 'native') return null;
      return session;
    } catch {
      return null;
    }
  };
  const hasCredential = (req: FastifyRequest) => req.headers.authorization !== undefined || req.cookies['bb-session'] !== undefined;
  async function createGuest(req: FastifyRequest, reply: FastifyReply): Promise<Session> {
    if (!options.supabaseUrl) return { localId: randomUUID() };
    if (!signupBudget(`peer:${peerKey(req.ip)}`, 12) || !signupBudget('instance', 45)) {
      reply.header('Retry-After', String(Math.ceil((60_000 - now() % 60_000) / 1000)));
      throw new AppError(429, 'Too many new guests. Please try again shortly.');
    }
    const { data, error } = await providerCall(() => authClient().auth.signInAnonymously());
    if (error?.status === 429) {
      reply.header('Retry-After', '60');
      throw new AppError(429, 'Guest signup is temporarily limited. Try again later.');
    }
    if (error || !data.user || !data.session) throw new AppError(503, 'Guest sign-in is unavailable.');
    return { guestId: data.user.id, access: data.session.access_token, refresh: data.session.refresh_token };
  }
  async function identify(
    req: FastifyRequest,
    reply?: FastifyReply,
    create = false,
    rotate = true,
    allowRestricted = false,
  ): Promise<string> {
    const session = readSession(req, Boolean(reply && options.supabaseUrl));
    const enrolledId = sessionId(session);
    if (enrolledId) await requireGuest(options.db, enrolledId, allowRestricted);
    if (hasCredential(req) && !session)
      throw new AppError(401, 'Your guest session is invalid or expired.', 'guest_terminal');
    if (options.supabaseUrl && session?.access) {
      const expired = session.expiresAt !== undefined && session.expiresAt <= now();
      const id = expired ? undefined : await verifyAccess(session.access);
      if (id) {
        if (id !== enrolledId) await requireGuest(options.db, id, allowRestricted);
        if (rotate && reply && session.expiresAt === undefined) writeSession(req, reply, { ...session, guestId: id });
        return id;
      }
      if (session.refresh && reply) {
        const { session: refreshed, limited, temporary } = await refreshAccess(session.refresh);
        if (refreshed && (!enrolledId || enrolledId === refreshed.user.id)) {
          await requireGuest(options.db, refreshed.user.id, allowRestricted);
          if (rotate) writeSession(req, reply, {
            guestId: refreshed.user.id,
            access: refreshed.access_token,
            refresh: refreshed.refresh_token,
          });
          return refreshed.user.id;
        }
        if (limited) {
          reply.header('Retry-After', '60');
          throw new AppError(429, 'Guest sign-in is temporarily limited. Try again later.');
        }
        if (temporary)
          throw new AppError(503, 'Guest sign-in is temporarily unavailable. Please retry.');
      }
      throw new AppError(401, 'This guest session could not be restored.', 'guest_terminal');
    }
    if (!options.supabaseUrl && session?.localId && z.uuid().safeParse(session.localId).success)
      return session.localId;
    if (!hasCredential(req) && create && reply) {
      const fresh = await createGuest(req, reply);
      const id = fresh.guestId ?? fresh.localId!;
      await service.profile(id);
      writeSession(req, reply, fresh);
      return id;
    }
    throw new AppError(401, 'Create or restore a guest profile first.', 'guest_missing');
  }
  async function signIn(req: FastifyRequest, reply: FastifyReply) {
    const { signupProof, name } = z.object({ signupProof: z.uuidv4().optional(), name: z.string().max(96).optional() })
      .strict().parse(req.body ?? {});
    if (!signupProof || hasCredential(req)) return service.profile(await identify(req, reply, true));
    const safe = name === undefined ? undefined : acceptedDisplayName(name);
    if (name !== undefined && !safe) throw new AppError(400, 'Choose a respectful display name using 2–24 characters.');
    const result = await enrollment.start(signupProof, isNative(req) ? 'native' : 'web', () => createGuest(req, reply), safe);
    await requireGuest(options.db, result.profile.id);
    writeSession(req, reply, result.session);
    return result.profile;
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
      ...(error instanceof AppError && error.publicCode ? { code: error.publicCode } : {}),
      error: status >= 500 ? 'The server could not complete this request.'
        : error instanceof AppError ? error.message : 'Invalid request.',
    });
  });
  // Socket.IO requests bypass Fastify, so resolve the client with the same opt-in hop count.
  const socketPeer = (request: IncomingMessage) =>
    clientAddress(request.socket.remoteAddress, request.headers['x-forwarded-for'], options.trustProxyHops);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(app.server, {
    path: '/socket.io',
    addTrailingSlash: false,
    serveClient: false,
    maxHttpBufferSize: 8192,
    connectTimeout: 10_000,
    cors: { origin: options.origin, credentials: true },
    allowRequest: (req, done) => done(null,
      (!req.headers.origin || req.headers.origin === options.origin) &&
      handshakeBudget(peerKey(socketPeer(req)), 180)),
  });
  const socketRequest = (request: IncomingMessage) => ({
    cookies: app.parseCookie(request.headers.cookie ?? ''),
    headers: { authorization: request.headers.authorization },
    unsignCookie: app.unsignCookie,
  }) as unknown as FastifyRequest;
  const socketAuthorized = (client: Socket<ClientToServerEvents, ServerToClientEvents>) =>
    now() < client.data.authenticatedUntil && !!readSession(socketRequest(client.request));
  const socketAuthDeadline = () => options.supabaseUrl ? now() + SOCKET_AUTH_GRACE_MS : Infinity;
  const authorizationRejected = (error: unknown) =>
    error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403);
  const changed = (matchId: string) => {
    for (const socketId of io.sockets.adapter.rooms.get(matchId) ?? []) {
      const client = io.sockets.sockets.get(socketId);
      if (!client) continue;
      if (socketAuthorized(client))
        void restricted(options.db, client.data.playerId).then((blocked) => {
          if (blocked || !socketAuthorized(client)) client.disconnect(true);
          else if (client.connected) client.emit('match:changed', { matchId });
        }).catch(() => client.disconnect(true));
      else client.disconnect(true);
    }
  };
  const socketsByPlayer = new Map<string, number>();
  const socketsByPeer = new Map<string, number>();
  let authenticatedSockets = 0;
  const releaseCount = (counts: Map<string, number>, key: string) => {
    const remaining = (counts.get(key) ?? 1) - 1;
    if (remaining) counts.set(key, remaining);
    else counts.delete(key);
  };
  io.use(async (socket, next) => {
    try {
      const identity = await identify(socketRequest(socket.request));
      if (socket.conn.readyState !== 'open') return next(new Error('Connection closed'));
      // A guest needs one socket per open room screen plus overlap while a dropped socket waits
      // for its heartbeat timeout after a reconnect, so six leaves headroom without letting one
      // guest hold more than a sliver of the instance. The address cap stops one source from
      // minting guests to pin the instance cap. It applies only when BRAIN_TRUST_PROXY_HOPS is
      // set: otherwise the TCP peer may be a load balancer or CDN edge (public or private)
      // carrying many users, and capping it would turn 64 into a service-wide limit. A private or
      // loopback resolved address is still exempt as defense in depth against a short chain.
      const address = options.trustProxyHops ? socketPeer(socket.request) : undefined;
      const peer = address && !isIntermediaryAddress(address) ? peerKey(address) : undefined;
      const count = socketsByPlayer.get(identity) ?? 0;
      const peerCount = peer ? socketsByPeer.get(peer) ?? 0 : 0;
      if (count >= socketLimits.perGuest || peerCount >= socketLimits.perPeer ||
          authenticatedSockets >= socketLimits.instance) {
        if (peerCount >= socketLimits.perPeer) app.log.warn('Socket address connection cap reached');
        return next(new Error('Too many connections'));
      }
      socketsByPlayer.set(identity, count + 1);
      if (peer) socketsByPeer.set(peer, peerCount + 1);
      authenticatedSockets++;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        socket.conn.off('close', release);
        releaseCount(socketsByPlayer, identity);
        if (peer) releaseCount(socketsByPeer, peer);
        authenticatedSockets--;
      };
      socket.conn.once('close', release);
      socket.once('disconnect', release);
      socket.data.playerId = identity;
      socket.data.authenticatedUntil = socketAuthDeadline();
      next();
    } catch {
      next(new Error('Authentication required'));
    }
  });
  let roomBroadcasts = 0;
  let publication = 0;
  live.onChanged = (state, compact) => {
    const began = options.multiplayerTrace && state.memory ? performance.now() : undefined;
    const order = ++publication;
    const room = `live:${state.code}`;
    const recipients: Socket<ClientToServerEvents, ServerToClientEvents>[] = [];
    const memoryAudience = compact === 'visual-memory' ? live.memoryAudience(state) : undefined;
    for (const socketId of io.sockets.adapter.rooms.get(room) ?? []) {
      const client = io.sockets.sockets.get(socketId);
      if (!client) continue;
      if (memoryAudience && (client.data.playerId !== memoryAudience.viewerId || socketId === memoryAudience.sourceSocket))
        continue;
      if (!socketAuthorized(client)) client.disconnect(true);
      else if (!live.canWatch(state, client.data.playerId)) {
        live.unwatch(state.code, client.data.playerId, socketId);
        client.data.roomVersions?.delete(room);
        void client.leave(room);
      } else recipients.push(client);
    }
    if (!recipients.length) return;
    const ids = [...new Set<string>(recipients.map(client => client.data.playerId))];
    void options.db.select({ id: guestRestrictions.guestId }).from(guestRestrictions)
      .where(inArray(guestRestrictions.guestId, ids)).then((rows) => {
        if (began !== undefined) options.multiplayerTrace?.('broadcast-authorization', performance.now() - began);
        const emitting = began === undefined ? undefined : performance.now();
        const blocked = new Set(rows.map(row => row.id));
        for (const client of recipients) {
          if (blocked.has(client.data.playerId) || !socketAuthorized(client)) client.disconnect(true);
          else if (client.connected && client.rooms.has(room)) {
            const sent = client.data.roomVersions ??= new Map<string, { revision: number; order: number }>();
            const last = sent.get(room);
            if (last && (last.revision > state.revision ||
                (last.revision === state.revision && last.order >= order))) continue;
            // A tile-only receipt cannot supersede an outstanding full roster or phase update.
            if (!memoryAudience) sent.set(room, { revision: state.revision, order });
            roomBroadcasts++;
            if (memoryAudience) {
              const update = live.memoryUpdate(state, client.data.playerId);
              if (update) client.emit('room:memory', update);
              continue;
            }
            const projection = live.forPlayer(state, client.data.playerId);
            const quickMath = compact === 'quick-math' ? live.quickMathUpdate(projection) : undefined;
            const objectMemory = compact === 'object-memory' ? live.objectMemoryUpdate(projection) : undefined;
            if (objectMemory) client.emit('room:object-memory', objectMemory);
            else if (quickMath) client.emit('room:quick-math', quickMath);
            else client.emit('room:state', projection);
          }
        }
        if (emitting !== undefined) options.multiplayerTrace?.('personalize-and-emit', performance.now() - emitting);
      }).catch(() => recipients.forEach(client => client.disconnect(true)));
  };
  // Fast wakeups for known deadlines and a bounded recovery poll for external writes/restarts.
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let wakeAt = Infinity;
  let requestedAt = Infinity;
  let ticking = false;
  let closing = false;
  let nextReportAt = now() + 60_000;
  let passes = 0, processed = 0, peakLagMs = 0, peakPassMs = 0;
  function arm(at: number) {
    if (closing || (wakeTimer && at >= wakeAt)) return;
    if (wakeTimer) clearTimeout(wakeTimer);
    wakeAt = at;
    wakeTimer = setTimeout(runScheduler, Math.max(15, at - now()));
    wakeTimer.unref();
  }
  async function runScheduler() {
    wakeTimer = undefined;
    wakeAt = Infinity;
    ticking = true;
    requestedAt = Infinity;
    const started = performance.now();
    try {
      const batch = await live.tick();
      passes++;
      processed += batch.processed;
      if (batch.failed) app.log.warn({ failed: batch.failed }, 'Room scheduler deferred failed updates');
      peakLagMs = Math.max(peakLagMs, batch.lagMs);
      peakPassMs = Math.max(peakPassMs, performance.now() - started);
      if (now() >= nextReportAt) {
        app.log.info({ passes, processed, peakLagMs, peakPassMs: Math.round(peakPassMs), roomBroadcasts }, 'Room scheduler');
        passes = processed = peakLagMs = peakPassMs = roomBroadcasts = 0;
        nextReportAt = now() + 60_000;
      }
    } catch {
      app.log.error('Live room update failed');
      requestedAt = Infinity;
    } finally {
      ticking = false;
      arm(Math.min(requestedAt, now() + 500));
    }
  }
  live.onWake = (at) => {
    if (ticking) requestedAt = Math.min(requestedAt, at);
    else arm(at);
  };
  arm(now());
  let retryingDeletions = false;
  const deletionTimer = setInterval(async () => {
    if (retryingDeletions) return;
    retryingDeletions = true;
    try {
      await deletion.retryPending();
      await avatars.cleanup();
      await enrollment.prune();
      await pruneAllocationRetries(options.db, now());
      for (const [key, verified] of verifiedAccess)
        if (verified.until <= now()) verifiedAccess.delete(key);
      for (const [key, recent] of completedRefreshes)
        if (recent.until <= now()) completedRefreshes.delete(key);
    } catch {
      app.log.error('Account deletion retry failed');
    } finally {
      retryingDeletions = false;
    }
  }, 15_000);
  deletionTimer.unref();
  app.addHook('onClose', async () => {
    closing = true;
    if (wakeTimer) clearTimeout(wakeTimer);
    clearInterval(deletionTimer);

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
    let verifying: Promise<void> | undefined;
    const verify = async () => {
      if (now() >= socket.data.authenticatedUntil) throw new AppError(401, 'Reconnect to verify your guest session.');
      verifying ??= identify(request).then((id) => {
        if (id !== playerId || !socketAuthorized(socket))
          throw new AppError(401, 'Authentication required.');
        socket.data.authenticatedUntil = socketAuthDeadline();
      }).finally(() => { verifying = undefined; });
      await verifying;
    };
    const revalidate = setInterval(async () => {
      // Allow a short outage for established listeners. Commands still require a successful check.
      try {
        await verify();
      } catch (error) {
        if (authorizationRejected(error)) socket.disconnect(true);
      }
    }, SOCKET_REVALIDATION_MS);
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
            ...(error instanceof AppError && error.publicCode ? { code: error.publicCode } : {}),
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
            const state = await live.watch(code, playerId, socket.id, liveCapability(socket.request.headers['x-brain-live-experience']));
            if (!socket.connected) {
              live.unwatch(code, playerId, socket.id);
              throw new AppError(409, 'Reconnect to watch this room.');
            }
            await socket.join(`live:${code}`);
            return { ok: true, state, viewerId: playerId };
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
          const state = await live.command(code, playerId, command, liveCapability(socket.request.headers['x-brain-live-experience']), socket.id);
          const memoryUpdate = live.memoryUpdate(state, playerId);
          if (memoryUpdate) return { ok: true, memoryUpdate };
          if (command.action === 'object-memory-submit') {
            const objectMemoryUpdate = live.objectMemoryUpdate(state);
            return objectMemoryUpdate ? { ok: true, objectMemoryUpdate } : { ok: true, state };
          }
          const quickMathUpdate = command.action === 'quick-math-submit' ? live.quickMathUpdate(state) : undefined;
          return quickMathUpdate ? { ok: true, quickMathUpdate } : { ok: true, state };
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
  const allocationKey = (req: FastifyRequest) => z.uuidv4().optional().parse(req.headers['idempotency-key']);
  const createRoom = async (req: FastifyRequest, reply: FastifyReply, input: Parameters<LiveService['create']>[1]) => {
    const id = await identify(req, reply);
    limitAdmission(id, 'create');
    return live.create(id, input, allocationKey(req));
  };
  app.post('/api/live/rooms', async (req, reply) => {
    const input = createLiveInput.parse(req.body ?? {});
    return createRoom(req, reply, input);
  });
  app.get('/api/counting-boxes/history', async (req, reply) =>
    live.boxesHistory(await identify(req, reply)),
  );
  app.post('/api/counting-boxes/solo', async (req, reply) => {
    const input = z.object({ experienceVersion: z.union([z.literal(3),z.literal(4),z.literal(5),z.literal(7)]).optional() }).strict().parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'counting-boxes', solo: true, experienceVersion: input.experienceVersion ?? 2,
    });
  });
  app.post('/api/object-memory/solo', async (req, reply) => {
    const input = z.object({ experienceVersion: z.literal(POLISH_EXPERIENCE).optional() }).strict().parse(req.body ?? {});
    return createRoom(req, reply, { format: 'object-memory', solo: true, capacity: 1,
      experienceVersion: input.experienceVersion ?? OBJECT_MEMORY_EXPERIENCE });
  });
  app.get('/api/object-memory/history', async (req, reply) =>
    live.objectMemoryHistory(await identify(req, reply)),
  );
  app.post('/api/quick-math/solo', async (req, reply) => {
    z.object({}).strict().parse(req.body ?? {});
    return createRoom(req, reply, { format: 'quick-math', solo: true, capacity: 1,
      experienceVersion: QUICK_MATH_EXPERIENCE });
  });
  app.get('/api/quick-math/history', async (req, reply) => {
    const { excluding } = z.object({ excluding: liveCode.optional() }).strict().parse(req.query);
    return live.quickMathHistory(await identify(req, reply), excluding);
  });
  app.post('/api/odd-one-out/solo', async (req, reply) => {
    const input = z.object({
      experienceVersion: z.union([z.literal(4), z.literal(POLISH_EXPERIENCE)]).optional(),
      oddRoundCount: oddRoundCount.optional(),
    }).strict().refine(input => input.oddRoundCount === undefined || input.experienceVersion === POLISH_EXPERIENCE).parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'odd-one-out',
      oddRoundCount: input.oddRoundCount,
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
    const input = z.object({ experienceVersion: z.union([z.literal(6), z.literal(7)]).optional() }).strict().parse(req.body ?? {});
    return createRoom(req, reply, {
      format: 'number-memory',
      experienceVersion: input.experienceVersion,
      solo: true,
      capacity: 1,
      roundCount: 1,
    });
  });
  app.get('/api/number-memory/history', async (req, reply) =>
    live.numberHistory(await identify(req, reply)),
  );
  app.post('/api/visual-memory/solo', async (req, reply) => {
    const input = z.object({experienceVersion:z.union([z.literal(4),z.literal(5),z.literal(6),z.literal(7),z.literal(POLISH_EXPERIENCE)]).optional()}).strict().parse(req.body ?? {});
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
      return live.command(liveCode.parse(req.params.code), id, command, liveCapability(req.headers['x-brain-live-experience']));
    },
  );
  app.post<{ Params: { code: string } }>('/api/live/rooms/:code/join', async (req, reply) => {
    const input = z
      .object({ experienceVersion: liveExperience.optional() })
      .strict()
      .parse(req.body ?? {});
    const id = await identify(req, reply);
    limitAdmission(id, 'join');
    if (!joinBudget(`peer:${peerKey(req.ip)}`, 120) || !joinBudget('instance', 240))
      throw new AppError(429, 'Too many room requests. Try again in a minute.');
    try {
      return await live.join(liveCode.parse(req.params.code), id, input.experienceVersion ?? 0);
    } catch (error) {
      // Older clients retain their existing room errors and upgrade prompt.
      if ((input.experienceVersion ?? 0) >= 7 && error instanceof AppError && error.publicCode !== 'client_update_required' &&
          [403, 404, 409, 410].includes(error.statusCode))
        throw new AppError(404, 'This room is unavailable. Check the code with your host.');
      throw error;
    }
  });
  app.get<{ Params: { code: string } }>('/api/live/rooms/:code', async (req, reply) =>
    live.view(liveCode.parse(req.params.code), await identify(req, reply), false, liveCapability(req.headers['x-brain-live-experience'])),
  );
  let databaseProbe: Promise<boolean> | undefined;
  app.get('/api/ready', async (_req, reply) => {
    databaseProbe ??= options.db.execute(sql`select 1 from live_rooms limit 1`)
      .then(() => true, () => false).finally(() => { databaseProbe = undefined; });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const ready = await Promise.race([databaseProbe,
      new Promise<boolean>(resolve => { timeout = setTimeout(() => resolve(false), 1000); }),
    ]);
    if (timeout) clearTimeout(timeout);
    if (!ready) reply.code(503);
    return { ok: ready };
  });
  app.get('/api/health', async () => ({
    ok: true,
    auth: options.supabaseUrl ? 'supabase' : 'local-development',
  }));
  app.post(
    '/api/session',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    signIn,
  );
  // Native clients retain this signed credential in Keychain and send Bearer auth.
  // Existing web clients continue to use the unchanged HttpOnly cookie contract.
  app.post(
    '/api/native/session',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    signIn,
  );
  app.get('/api/session', async (req, reply) => service.profile(await identify(req, reply)));
  app.get('/api/native/session', async (req, reply) => service.profile(await identify(req, reply)));
  app.post('/api/session/end', async (req, reply) => {
    if (isNative(req)) throw new AppError(400, 'Use your device to end this session.');
    try {
      await identify(req, reply, false, false);
      throw new AppError(409, 'Your account can still be restored.');
    } catch (error) {
      if (!(error instanceof AppError) || !['guest_terminal', 'guest_missing'].includes(error.publicCode ?? '')) throw error;
    }
    reply.clearCookie('bb-session', { path: '/', httpOnly: true, secure: options.production ?? false, sameSite: 'lax' });
    return { ended: true };
  });
  const safetyBudget = (id: string) => {
    if (!moderationBudget(id, 20)) throw new AppError(429, 'Too many safety requests. Try again in a minute.');
  };
  app.get('/api/safety/blocks', async (req, reply) => moderation.blocks(await identify(req, reply)));
  app.post('/api/safety/reports', async (req, reply) => {
    const id = await identify(req, reply);
    safetyBudget(id);
    return moderation.report(id, reportInput.parse(req.body));
  });
  app.post('/api/safety/blocks', async (req, reply) => {
    const id = await identify(req, reply);
    safetyBudget(id);
    const result = await moderation.block(id, interactionInput.parse(req.body));
    for (const socket of io.sockets.sockets.values())
      if (socket.data.playerId === id && result.rooms.some((code) => socket.rooms.has(`live:${code}`))) socket.disconnect(true);
    for (const code of result.rooms)
      void live.publishScrubbedRoom(code).catch(() => app.log.error('Could not publish updated room'));
    return { blocked: true, exitedRooms: result.rooms };
  });
  app.delete<{ Params: { id: string } }>('/api/safety/blocks/:id', async (req, reply) => {
    const id = await identify(req, reply);
    safetyBudget(id);
    return moderation.unblock(id, z.uuid().parse(req.params.id));
  });
  app.get('/api/profile/identity', async (req, reply) => ({
    id: await identify(req, reply, false, true, true),
  }));
  app.get('/api/profile/summary', async (req, reply) =>
    service.profileSummary(await identify(req, reply)),
  );
  app.patch('/api/profile', async (req, reply) => {
    const id = await identify(req, reply);
    const input = profileInput.parse(req.body);
    // Charge only requests that pass validation and reach the locked write.
    if (input.usePreset === true && acceptedDisplayName(input.name)) avatarChangeBudget(id, 'preset');
    return service.rename(id, input.name, input.avatarId, input.usePreset);
  });
  app.get('/api/profile/avatar', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return avatars.status(await identify(req, reply));
  });
  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.put('/api/profile/avatar', { bodyLimit: avatarMaxBytes }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const owner = await identify(req, reply);
    if (req.headers['content-type'] !== 'image/jpeg' || !Buffer.isBuffer(req.body))
      throw new AppError(415, 'Upload a JPEG avatar.');
    const key = z.uuidv4().parse(req.headers['idempotency-key']);
    if (!avatarBudget(owner, 5) || !avatarBudget('upload:instance', 30) || activeUploads >= 4)
      throw new AppError(429, 'Photo uploads are busy. Try again in a minute.');
    activeUploads++;
    try { return await avatars.upload(owner, key, req.body); }
    finally { activeUploads--; }
  });
  app.delete('/api/profile/avatar', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const owner = await identify(req, reply);
    avatarChangeBudget(owner, 'clear');
    return avatars.clear(owner);
  });
  app.get<{ Params: { owner: string } }>('/api/profile/avatar/:owner', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
    const actor = await identify(req, reply);
    const owner = z.uuid().parse(req.params.owner);
    const context = z.object({ kind: z.enum(['room', 'match']), id: z.uuid() }).strict()
      .optional().parse(Object.keys(req.query as object).length ? req.query : undefined);
    if (!avatarBudget('read:' + actor, 100)) throw new AppError(429, 'Too many avatar requests.');
    const revision = await avatars.revision(actor, owner, context);
    if (!revision) return reply.code(404).send();
    const etag = `"${revision}"`;
    if (req.headers['if-none-match'] === etag) return reply.header('ETag', etag).code(304).send();
    const jpeg = await avatars.bytes(revision);
    if (!jpeg || await avatars.revision(actor, owner, context) !== revision) return reply.code(404).send();
    return reply.header('ETag', etag).type('image/jpeg').send(jpeg);
  });
  app.delete('/api/profile', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { receipt } = z.object({ receipt: z.uuidv4() }).strict().parse(req.body);
    let entry = await deletion.receipt(receipt);
    let id = sessionId(readSession(req));
    if (!entry && id) entry = await deletion.revokedSession(id);
    if (!entry) {
      id = await identify(req, reply, false, false, true);
      const result = await deletion.begin(id, receipt);
      entry = result.entry;
      for (const socket of io.sockets.sockets.values())
        if (socket.data.playerId === id) socket.disconnect(true);
      for (const [key, access] of verifiedAccess)
        if (access.id === id) verifiedAccess.delete(key);
      for (const [key, recent] of completedRefreshes)
        if (recent.result.session?.user.id === id) completedRefreshes.delete(key);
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
    return service.create(id, input.mode, input.rulesVersion, input.roundCount, allocationKey(req));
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
    return service.rematch(matchIdInput.parse(req.params.id), id, allocationKey(req));
  });
  app.get<{ Params: { token: string } }>('/api/invitations/:token', async (req, reply) =>
    service.invitation(inviteInput.parse(req.params.token), hasCredential(req) ? await identify(req, reply) : undefined),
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
