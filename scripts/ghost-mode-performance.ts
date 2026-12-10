/** Disposable Visual Memory load over real localhost sockets. No environment or hosted services. */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { io, type Socket } from 'socket.io-client';
import { openDatabase } from '@brain/db';
import { GHOST_EXPERIENCE, PROGRESSION_EXPERIENCE, type LiveAck, type LiveSnapshot } from '@brain/shared/live';
import { createApp } from '../apps/api/src/app.js';

const databasePhases = ['transaction-entry', 'guest-fence-and-auth', 'room-row-select-for-update',
  'roster-and-before-state', 'serialize-and-persist', 'transaction-commit'];
const enginePhases = ['engine-and-command', 'snapshot-projection'];
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const precision = (value: number) => Number(value.toFixed(2));
const p95 = (values: number[]) => precision(values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]);
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const groups = [[8], [4], [2], [8, 4, 2]];
const cycles = 5;
const simulatedRtt = 110;

for (const survivorsByRoom of groups) {
  for (const version of [PROGRESSION_EXPERIENCE, GHOST_EXPERIENCE] as const) {
    let now = 1_820_000_000_000;
    let collecting = false;
    const fullEvents: number[] = [];
    let outsiderSocketCount = 0;
    const sockets: Socket[] = [];
    const samples = new Map<string, number[]>();
    const survivorAcks: number[] = [];
    const ghostAcks: number[] = [];
    const receiptBytes: number[] = [];
    const fullAckBytes: number[] = [];
    let enrollmentAddress = 1;
    const db = await openDatabase();
    const { app, live } = await createApp({
      db: db.db, secret: randomUUID(), origin: 'http://localhost:3000', now: () => now,
      multiplayerTrace(name, value) {
        if (!collecting) return;
        if (!samples.has(name)) samples.set(name, []);
        samples.get(name)!.push(value);
      },
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });

    async function guest() {
      const signed = await app.inject({ method: 'POST', url: '/api/native/session', remoteAddress: '192.0.2.' + enrollmentAddress++,
        payload: { signupProof: randomUUID(), name: 'Timing player' } });
      if (signed.statusCode !== 200) throw new Error('Enrollment rejected ' + signed.statusCode);
      const socket = io(address, { transports: ['websocket'], forceNew: true, reconnection: false,
        extraHeaders: { authorization: 'Bearer ' + signed.headers['x-brain-session'],
          'x-brain-live-experience': String(version) } });
      sockets.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('connect_error', reject);
      });
      socket.on('room:state', (state: LiveSnapshot) => { if (collecting) fullEvents.push(bytes(state)); });
      socket.on('room:memory', () => { if (collecting) outsiderSocketCount++; });
      return { id: signed.json<{ id: string }>().id, socket };
    }
    async function ask(socket: Socket, event: string, payload: object) {
      const ack = await socket.timeout(8000).emitWithAck(event, payload).catch(error => {
        const command = (payload as { command?: { action: string } }).command?.action ?? '';
        throw new Error(`v${version} / ${survivorsByRoom.join(',')} ${event} ${command} (connected ${socket.connected})`,
          { cause: error });
      }) as LiveAck;
      if (!ack.ok) throw new Error(event + ' rejected ' + ack.error);
      return ack;
    }
    async function prepare(survivors: number) {
      const roster = await Promise.all(Array.from({ length: 8 }, () => guest()));
      const host = roster[0].id;
      const room = await live.create(host, { format: 'visual-memory', experienceVersion: version });
      for (const player of roster) {
        if (player.id !== host) await live.join(room.code, player.id, version);
        await ask(player.socket, 'room:watch', { code: room.code });
        await live.command(room.code, player.id, { action: 'ready', ready: true, matchNumber: 1 }, version);
      }
      const command = (player: typeof roster[number], level: number, attempt: number, tiles: number[]) =>
        ask(player.socket, 'room:command', { code: room.code,
          command: { action: 'memory-taps', matchNumber: 1, level, attempt, tiles } });
      return { room, host, roster, survivors, command };
    }

    try {
      const rooms: Awaited<ReturnType<typeof prepare>>[] = [];
      for (const size of survivorsByRoom) rooms.push(await prepare(size));
      for (const fixture of rooms) await live.command(fixture.room.code, fixture.host, { action: 'start', matchNumber: 1 }, version);
      for (let round = 0; round < 3 + cycles; round++) {
        const view = (fixture: typeof rooms[number]) => live.view(fixture.room.code, fixture.host, false, version);
        let states = await Promise.all(rooms.map(view));
        now = Math.max(now, ...states.map(state => state.memory!.players[0].startsAt));
        states = await Promise.all(rooms.map(view));
        now = Math.max(...states.map(state => state.memory!.players[0].displayUntil));
        await Promise.all(rooms.map(fixture => live.tickRoom(fixture.room.code)));
        await sleep(20);
        collecting = round >= 3;

        for (const prefixLength of collecting ? [1, 2, Infinity] : [Infinity]) {
          await Promise.all(rooms.flatMap((fixture, roomIndex) => {
            const turn = states[roomIndex].memory!.players[0];
            const correct = turn.highlighted!;
            const incorrect = Array.from({ length: turn.gridSize ** 2 }, (_, i) => i)
              .filter(i => !correct.includes(i)).slice(0, 3);
            return fixture.roster.flatMap((player, index) => {
              const alive = index < fixture.survivors;
              if (collecting && !alive && version === PROGRESSION_EXPERIENCE) return [];
              const warmupMistake = !collecting && (!alive ||
                (fixture.survivors === 8 && index === 7 && round < 2));
              const tiles = (warmupMistake ? incorrect : correct).slice(0, prefixLength);
              return [(async () => {
                const start = performance.now();
                if (collecting) await sleep(simulatedRtt / 2 + (alive ? 0 : -10));
                const ack = await fixture.command(player, turn.level, turn.attempt, tiles);
                if (collecting) {
                  await sleep(simulatedRtt / 2);
                  (alive ? survivorAcks : ghostAcks).push(performance.now() - start + (alive ? 0 : 10));
                  if (ack.memoryUpdate) receiptBytes.push(bytes(ack));
                  else fullAckBytes.push(bytes(ack));
                }
              })()];
            });
          }));
        }

        await sleep(30);
        collecting = false;
        const settled = await Promise.all(rooms.map(view));
        for (const [index, state] of settled.entries()) {
          if (!state.memory?.reveal) throw new Error('Survivors did not settle the round');
          if (round >= 3 && version === GHOST_EXPERIENCE &&
              state.standings.filter(p => p.ghostPoints !== undefined).length !== 8 - rooms[index].survivors)
            throw new Error('Unexpected ghost roster');
        }
        now = Math.max(...settled.map(state => state.memory!.reveal!.nextAt));
        await Promise.all(rooms.map(fixture => live.tickRoom(fixture.room.code)));
      }
      const meanPhases = (names: string[]) => names.reduce((total, phase) => total + mean(samples.get(phase)!), 0);
      console.log(JSON.stringify({
        version, survivorsByRoom, rounds: cycles, simulatedRtt,
        survivorCommands: survivorAcks.length, ghostCommands: ghostAcks.length,
        survivorAckP95: p95(survivorAcks), ghostAckP95: ghostAcks.length ? p95(ghostAcks) : null,
        dbAndTransactionMean: precision(meanPhases(databasePhases)),
        engineAndProjectionMean: precision(meanPhases(enginePhases)),
        commandOnServerMean: precision(meanPhases([...databasePhases, ...enginePhases])),
        fullStateEvents: fullEvents.length, meanFullStateBytes: Math.round(mean(fullEvents)),
        meanFullAckBytes: Math.round(mean(fullAckBytes)), meanTileReceiptBytes: Math.round(mean(receiptBytes)),
        extraSameGuestReceipts: outsiderSocketCount,
      }));
    } finally {
      sockets.forEach(socket => socket.disconnect());
      await app.close();
      await db.close();
    }
  }
}
