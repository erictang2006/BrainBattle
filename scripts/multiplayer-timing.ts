import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import { openDatabase } from '@brain/db';
import type { LiveAck, LiveSnapshot } from '@brain/shared';
import { createApp } from '../apps/api/src/app.js';

const version = Number(process.argv[2] ?? 10);
if (version !== 10 && version !== 11) throw new Error('Pass experience 10 or 11.');
const samples = new Map<string, number[]>();
const record = (name: string, value: number) => {
  const values = samples.get(name) ?? [];
  values.push(value);
  samples.set(name, values);
};
function summary(values: number[]) {
  values.sort((a, b) => a - b);
  const pick = (q: number) => +values[Math.max(0, Math.ceil(q * values.length) - 1)].toFixed(2);
  return { n: values.length, p50: pick(0.5), p95: pick(0.95), max: pick(1) };
}

for (const size of [2, 8]) {
  for (const rtt of [0, 50, 100, 220]) {
    samples.clear();
    let at = 1_815_000_000_000;
    let events = 0, bytes = 0, ackBytes = 0, commands = 0;
    const boot = performance.now();
    const database = await openDatabase();
    const { app, live } = await createApp({ db: database.db, origin: 'http://localhost:3000',
      secret: randomUUID(), now: () => at, multiplayerTrace: record });
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    record('local-api-and-database-start', performance.now() - boot);
    const sockets: Socket[] = [];
    const half = rtt / 2;
    const coalescingMs = version < 11 ? 35 : Math.min(30, Math.max(8, Math.ceil(rtt / 6)));
    const delay = () => half ? sleep(half) : Promise.resolve();
    const headers = { 'x-brain-live-experience': String(version) };
    const http = async (name: string, path: string, token?: string, payload?: object) => {
      const start = performance.now();
      await delay();
      const reply = await app.inject({ url: path, method: payload === undefined ? 'GET' : 'POST', payload,
        headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      await delay();
      record(name, performance.now() - start);
      if (reply.statusCode !== 200) throw new Error(`${path}: ${reply.statusCode}`);
      return reply;
    };
    const ask = async (client: Socket, event: string, payload: unknown): Promise<LiveAck> => {
      await delay();
      const ack = await client.timeout(8_000).emitWithAck(event, payload) as LiveAck;
      await delay();
      if (!ack.ok) throw new Error(event + ' rejected');
      return ack;
    };
    try {
      await http('initial-health', '/api/health');
      const guests = [];
      for (let i = 0; i < size; i++) {
        const signup = await http('local-guest-enrollment', '/api/native/session', undefined, {
          name: 'Timing fixture', signupProof: randomUUID(),
        });
        const token = String(signup.headers['x-brain-session']);
        const id = signup.json().id as string;
        await http('startup-guest-profile', '/api/native/session', token);
        guests.push({ token, id });
      }
      const room = (await http('room-create', '/api/live/rooms', guests[0].token, {
        experienceVersion: version, format: 'visual-memory',
      })).json<LiveSnapshot>();
      const roomPath = '/api/live/rooms/' + room.code;
      for (const [index, guest] of guests.entries()) {
        if (index) await http('admission-join', roomPath + '/join', guest.token, { experienceVersion: version });
        const entering = performance.now();
        if (version < 11) {
          await http('room-repeat-guest-profile', '/api/native/session', guest.token);
          await http('room-repeat-join', roomPath + '/join', guest.token, { experienceVersion: version });
        }
        const connecting = performance.now();
        await delay();
        const client = io(url, { transports: ['websocket'], forceNew: true, reconnection: false,
          extraHeaders: { ...headers, authorization: `Bearer ${guest.token}` } });
        sockets.push(client);
        await new Promise<void>((resolve, reject) => {
          client.once('connect', resolve); client.once('connect_error', reject);
        });
        await delay();
        record('socket-connect-model', performance.now() - connecting);
        const watch = async () => {
          const start = performance.now();
          await ask(client, 'room:watch', { code: room.code });
          record('socket-watch', performance.now() - start);
        };
        const clock = async () => {
          const start = performance.now();
          await Promise.all([1, 2, 3].map(() => ask(client, 'clock:sync', {})));
          record('socket-clock', performance.now() - start);
        };
        if (version < 11) { await clock(); await watch(); }
        else await Promise.all([clock(), watch()]);
        record(index ? 'participant-entry-model' : 'host-entry-after-create-model', performance.now() - entering);
        client.on('room:state', (state: LiveSnapshot) => {
          events++;
          bytes += Buffer.byteLength(JSON.stringify(state));
        });
        await ask(client, 'room:command', { code: room.code, command: { action: 'ready', ready: true, matchNumber: 1 } });
      }
      await ask(sockets[0], 'room:command', { code: room.code, command: { action: 'start', matchNumber: 1 } });
      for (let level = 1; level <= 4; level++) {
        let current = await live.view(room.code, guests[0].id, false, version);
        at = current.memory!.players[0].startsAt;
        current = await live.view(room.code, guests[0].id, false, version);
        const owner = current.memory!.players[0];
        const pattern = owner.highlighted!;
        const wrong = Array.from({ length: owner.gridSize ** 2 }, (_, i) => i).filter(i => !pattern.includes(i));
        at = owner.displayUntil;
        await live.tickRoom(room.code);
        const taps = [pattern[0], wrong[0], pattern[1], wrong[1], ...pattern.slice(2)];
        const burst = level === 1 ? [0, 8, 16, 48, 64] : [0, 8, 16, 48, 64, 75, 89, 101];
        await sleep(25);
        const counts = { events, bytes };
        await Promise.all(sockets.map(async (client, ix) => {
          const accepted = new Set<number>();
          const tapTimes: number[] = [];
          const inFlight = new Set<Promise<void>>();
          let scheduled: Promise<void> | undefined;
          let sentCount = 0;
          const schedule = () => {
            if (scheduled || inFlight.size >= 4 || sentCount === tapTimes.length) return;
            const batchStart = performance.now();
            scheduled = sleep(coalescingMs).then(() => {
              scheduled = undefined;
              record('coalescing', performance.now() - batchStart);
              sentCount = tapTimes.length;
              const prefix = taps.slice(0, sentCount);
              const start = performance.now();
              commands++;
              const pending = ask(client, 'room:command', { code: room.code, command: {
                action: 'memory-taps', matchNumber: 1, level, attempt: 1, tiles: prefix,
              } }).then(ack => {
                if (!ack.ok) throw new Error('Missing successful acknowledgement');
                const end = performance.now();
                record('socket-command-ack', end - start);
                ackBytes += Buffer.byteLength(JSON.stringify(ack));
                const memory = ack.memoryUpdate?.player ?? ack.state?.memory?.players.find(p => p.playerId === guests[ix].id);
                for (const tile of [...(memory?.correct ?? []), ...(memory?.wrong ?? [])]) {
                  if (accepted.has(tile)) continue;
                  accepted.add(tile);
                  record('scheduled-tap-to-authoritative-ack', end - tapTimes[taps.indexOf(tile)]);
                }
              }).finally(() => {
                inFlight.delete(pending);
                schedule();
              });
              inFlight.add(pending);
              // Preserve early failures for the final Promise.all drain.
              sent.push(pending);
              void pending.catch(() => {});
            });
          };
          const sent: Promise<void>[] = [];
          const mark = performance.now();
          for (let i = 0; i < taps.length; i++) {
            await sleep(Math.max(0, burst[i] - (performance.now() - mark)));
            tapTimes.push(performance.now());
            schedule();
          }
          while (scheduled || inFlight.size) await Promise.all([...inFlight, scheduled]);
          await Promise.all(sent);
          if (accepted.size !== taps.length) throw new Error('An authoritative tap was lost');
        }));
        await sleep(35);
        record('state-events-per-burst', events - counts.events);
        record('state-json-bytes-per-burst', bytes - counts.bytes);
        const settled = await live.view(room.code, guests[0].id, false, version);
        at = settled.memory!.reveal!.nextAt;
        await live.tickRoom(room.code);
      }
      console.log(JSON.stringify({ version, size, addedRttMs: rtt, commands, ackBytes,
        metrics: Object.fromEntries([...samples].map(([name, values]) => [name, summary(values)])) }));
    } finally {
      sockets.forEach(client => client.disconnect());
      await app.close();
      await database.close();
    }
  }
}
