import { PROGRESSION_EXPERIENCE } from '@brain/shared/live';
/** Isolated native multiplayer test API and official Socket.IO peers. No .env or player data. */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '@brain/db';
import { type LiveCommand, type LiveSnapshot } from '@brain/shared';
import { liveCommand } from '@brain/shared/live';
import { io, type Socket } from 'socket.io-client';
import { createApp } from '../apps/api/src/app.js';
const base = 'http://127.0.0.1:4024';
const database = await openDatabase();
const { app } = await createApp({
  db: database.db,
  secret: 'isolated-multiplayer-polish-test-secret',
  origin: base,
});
await app.listen({ host: '127.0.0.1', port: 4024 });
const sockets = new Set<Socket>();
const observedRounds = new Map<string, LiveSnapshot['round']>();
const observedMemory = new Map<string,{level:number;attempt:number;gridSize:number;highlighted:number[]}>();
const observedOdd = new Map<string,LiveSnapshot["odd"]>();
const failAfter = new Map<string,number>();
const pairNumbers = new Map<string,string>();
const observedNumbers = new Map<string,{level:number;number:string}>();
const timers = new Set<ReturnType<typeof setInterval>>();
async function guest() {
  const response = await fetch(`${base}/api/native/session`, { method: 'POST' });
  const profile = (await response.json()) as { id: string };
  return {
    id: profile.id,
    headers: {
      authorization: `Bearer ${response.headers.get('x-brain-session')}`,
      'content-type': 'application/json',
      'x-brain-live-experience': String(PROGRESSION_EXPERIENCE),
    },
  };
}
async function peers(
  code: string,
  count: number,
  host = false,
  first?: Awaited<ReturnType<typeof guest>>,
  failCubes = false,
  perfect = false,
  holdMemory = false,
) {
  for (let index = 0; index < count; index++) {
    const player = index === 0 && first ? first : await guest();
    const joined = await fetch(`${base}/api/live/rooms/${code}/join`, {
      method: 'POST',
      headers: player.headers,
      body: JSON.stringify({ experienceVersion: PROGRESSION_EXPERIENCE }),
    });
    if (!joined.ok) throw new Error('Peer join failed: ' + joined.status + ' ' + await joined.text());
    const socket = io(base, { transports: ['websocket'], extraHeaders: player.headers });
    sockets.add(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    let state: LiveSnapshot | undefined,
      busy = false;
    let answer = 0;
    const patterns = new Map<string,number[]>();
    const numbers = new Map<number,string>();
    socket.on('room:state', (next: LiveSnapshot) => {
      state = next;
      const memory=next.memory?.players.find(p=>p.playerId===player.id);
      if(memory?.highlighted){patterns.set(`${memory.level}.${memory.attempt}`,memory.highlighted);observedMemory.set(code,{level:memory.level,attempt:memory.attempt,gridSize:memory.gridSize,highlighted:memory.highlighted});}
      const number=next.numberMemory?.players.find(p=>p.playerId===player.id);
      if(number?.number){numbers.set(number.level,number.number);observedNumbers.set(code,{level:number.level,number:number.number});}
      if(next.odd?.puzzle)observedOdd.set(code,next.odd);
      if (next.round) observedRounds.set(code, next.round);
      if (next.round?.puzzle) answer = next.round.puzzle.cubes.length;
    });
    const watched = await socket.emitWithAck('room:watch', { code });
    if (!watched.ok) throw new Error(watched.error);
    state = watched.state;
    async function command(command: LiveCommand) {
      const ack = await socket.emitWithAck('room:command', {
        code,
        command: liveCommand.parse({ ...command, matchNumber: state?.matchNumber }),
      });
      if (!ack.ok) throw new Error(ack.error);
      state = ack.state;
    }
    await command({ action: 'ready', ready: true });
    const timer = setInterval(async () => {
      if (!state || busy || !socket.connected) return;
      busy = true;
      try {
        if (state.status === 'completed' && (state.experienceVersion ?? 0) >= 3) return;
        if (state.status === 'completed' || state.status === 'closed') {
          clearInterval(timer);
          timers.delete(timer);
          socket.disconnect();
          sockets.delete(socket);
          return;
        }
        if (state.status === 'lobby') {
          if (!state.players.find(p => p.id === player.id)?.ready) await command({ action: 'ready', ready: true });
          if (
            host &&
            index === 0 &&
            state.players.length >= ((state.experienceVersion ?? 0) >= 3 ? 2 : state.mode === 'party' ? 3 : 2) &&
            state.players.every((p) => p.ready && p.connected)
          )
            await command({ action: 'start' });
          return;
        }
        if (state.mixed && state.mixed.phase !== 'playing') return;
        const now = Date.now();
        if (state.survival?.manualProgression && state.survival.reviewUntil && now >= state.survival.reviewUntil &&
          state.survival.players.some(p=>p.playerId===player.id && !p.eliminated && !p.left) &&
          !state.nextAt && !state.survival.ready?.includes(player.id)) {
          await command({action:'next-ready',level:state.survival.level});
        }

        if ((state.experienceVersion ?? 0) < 4 && state.survival?.reviewUntil && state.survival.players.some(p => p.playerId === player.id && !p.eliminated) && !state.survival.ready?.includes(player.id)) {
          await command({ action: 'next-ready', level: state.survival.level });
        }
        if (
          state.round &&
          !state.round.results &&
          now >= state.round.displayUntil &&
          !state.round.submitted.includes(player.id)
        ) {
          await command({
            action: 'submit',
            round: state.round.number,
            answer: failCubes || (state.round.number >= (failAfter.get(code) ?? Infinity)) ? 0 : answer,
            submissionId: randomUUID(),
          });
        }
        const memory = state.memory?.players.find((p) => p.playerId === player.id);
        if (!holdMemory && memory?.phase === 'recall') {
          const pattern=patterns.get(`${memory.level}.${memory.attempt}`);
          if(pattern){
            const tile=perfect ? pattern.find(t=>!memory.correct.includes(t))
              : Array.from({length:memory.gridSize**2},(_,i)=>i).find(t=>!pattern.includes(t)&&!memory.wrong.includes(t));
            if(tile!==undefined)await command({action:'memory-tap',level:memory.level,attempt:memory.attempt,tile});
          }
        }
        const number = state.numberMemory?.players.find((p) => p.playerId === player.id);
        if (number?.phase === 'recall')
          await command({
            action: 'number-submit',
            level: number.level,
            answer: perfect && number.level < (failAfter.get(code) ?? Infinity) ? numbers.get(number.level) ?? '0' : '0',
            submissionId: randomUUID(),
          });
        const reaction = state.reaction?.players.find((p) => p.playerId === player.id);
        if (reaction && reaction.phase !== 'finished') {
          if (reaction.active)
            await command({
              action: 'reaction-submit',
              attempt: reaction.active.attempt,
              token: reaction.active.token,
              submissionId: randomUUID(),
              outcome: 'early',
              reactionMs: null,
            });
          else if (now >= (reaction.nextAt ?? 0))
            await command({ action: 'reaction-start', attempt: reaction.completedAttempts + 1 });
        }
        if (
          state.odd?.puzzle &&
          now >= state.odd.startsAt &&
          now < state.odd.deadline &&
          !state.odd.submitted.includes(player.id)
        ) {
          const tiles = state.odd.puzzle.tiles.map((t) => JSON.stringify(t));
          const tile = tiles.findIndex((t) => tiles.filter((v) => v === t).length === 1);
          await command({
            action: 'odd-submit',
            round: state.odd.round,
            tile,
            submissionId: randomUUID(),
          });
        }
      } catch (error) {
        process.stderr.write(`Test peer: ${String(error)}\n`);
      } finally {
        busy = false;
      }
    }, 250);
    timers.add(timer);
  }
}
let pairedCode: string | undefined;
let pairedLobby=false;
const helper = createServer(async (req, res) => {
  try {
    if(req.url==='/pair-lobby/ready'){pairedLobby=true;res.end('{}');return;}
    if(req.url==='/pair-lobby'){res.end(JSON.stringify({ready:pairedLobby}));return;}
    const observationPair=/^\/pair-number\/(host|guest)\/(\d+)$/.exec(req.url??'');
    if(observationPair){pairNumbers.set(observationPair[1],observationPair[2]);res.end(JSON.stringify(Object.fromEntries(pairNumbers)));return;}
    if(req.url==='/pair-numbers'){res.end(JSON.stringify(Object.fromEntries(pairNumbers)));return;}
    const failure=/^\/fail-after\/([A-HJ-NP-Z2-9]{6})\/(\d+)$/.exec(req.url??'');
    if(failure){failAfter.set(failure[1],Number(failure[2]));res.end('{}');return;}
    const pair = /^\/pair\/([A-HJ-NP-Z2-9]{6})$/.exec(req.url ?? '');
    if (pair) { pairedCode = pair[1]; res.end(JSON.stringify({ code: pairedCode })); return; }
    if (req.url === '/pair') { res.end(JSON.stringify({ code: pairedCode ?? null })); return; }
    const observation=/^\/observation\/([A-HJ-NP-Z2-9]{6})$/.exec(req.url??'');
    if(observation){res.setHeader('content-type','application/json');res.end(JSON.stringify({memory:observedMemory.get(observation[1]),number:observedNumbers.get(observation[1]),odd:observedOdd.get(observation[1])}));return;}
    const view = /^\/view\/([A-HJ-NP-Z2-9]{6})$/.exec(req.url ?? '');
    if (view) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(observedRounds.get(view[1]) ?? null));
      return;
    }
    const match = /^\/join\/([A-HJ-NP-Z2-9]{6})\/(duel|party|party-fail|party-perfect|duel-perfect|duel-hold)$/.exec(req.url ?? '');
    let code: string;
    if (match) {
      code = match[1];
      await peers(code,match[2].startsWith('duel')?1:7,false,undefined,match[2]==='party-fail',match[2].endsWith('perfect'),match[2] === 'duel-hold');
    } else {
      const host = await guest();
      const response = await fetch(`${base}/api/live/rooms`, {
        method: 'POST',
        headers: host.headers,
        body: JSON.stringify({ format: req.url === '/mixed' ? 'mixed-battle' : 'counting-boxes' }),
      });
      if (!response.ok) throw new Error('Create failed');
      code = ((await response.json()) as { code: string }).code;
      await peers(code, 1, true, host);
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ code }));
  } catch (error) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: String(error) }));
  }
});
helper.listen(4025, '127.0.0.1', () =>
  process.stdout.write('Isolated multiplayer API :4024; peer helper :4025\n'),
);
async function close() {
  for (const timer of timers) clearInterval(timer);
  for (const s of sockets) s.disconnect();
  helper.close();
  await app.close();
  await database.close();
}
process.once('SIGINT', () => {
  void close();
});
process.once('SIGTERM', () => {
  void close();
});
