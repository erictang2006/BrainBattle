/** Disposable data only. Opens an in-memory database without loading .env. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { cpus, platform, totalmem } from 'node:os';
import { liveRooms, openDatabase, profiles } from '@brain/db';
import { LiveService } from '../apps/api/src/live-service.js';

const database = await openDatabase();
let now = 1_804_000_000_000;
const rooms = new LiveService(database.db, () => now);
const idleCount = 240;
const archivedCount = 5000;
const timing = async (operation: () => Promise<unknown>) => {
  const started = performance.now();
  await operation();
  return Math.round((performance.now() - started) * 100) / 100;
};

try {
  const ids = Array.from({ length: 41 }, () => randomUUID());
  const owner = ids[0];
  await database.db.insert(profiles).values(ids.map(id => ({ id, name: 'Performance fixture', createdAt: now })));
  const solo = await rooms.create(owner, { format: 'number-memory', solo: true, experienceVersion: 7 });
  now = solo.numberMemory!.players[0].displayUntil + 10;
  await rooms.tick();
  const current = await rooms.view(solo.code, owner);
  now = current.numberMemory!.players[0].displayUntil;
  await rooms.tick();
  const [sample] = await database.db.select().from(liveRooms).where(eq(liveRooms.code, solo.code));
  const rows = Array.from({ length: idleCount + archivedCount }, (_, index) => {
    const id = randomUUID();
    const code = 'F' + index.toString(36).padStart(5, '0').toUpperCase();
    const idle = index < idleCount;
    const state = { ...sample.state as object, id, code, status: idle ? 'running' : 'completed' };
    return { id, code, state, updatedAt: now - index - 1, nextWakeAt: null };
  });
  for (let i = 0; i < rows.length; i += 250) await database.db.insert(liveRooms).values(rows.slice(i, i + 250));
  let baselineRooms = 0;
  const scanAndVisitMs = await timing(async () => {
    const oldCandidates = await database.db.select({ code: liveRooms.code }).from(liveRooms)
      .where(sql`state->>'status' = 'running'`);
    baselineRooms = oldCandidates.length;
    for (const candidate of oldCandidates) await rooms.tickRoom(candidate.code);
  });
  const idleTickStarted = performance.now();
  const idle = await rooms.tick();
  const idlePassMs = Math.round((performance.now() - idleTickStarted) * 100) / 100;
  const historyMs: number[] = [];
  for (let sample = 0; sample < 12; sample++) historyMs.push(await timing(async () => {
    if ((await rooms.numberHistory(owner)).games.length !== 20) throw new Error('History fixture was not bounded');
  }));
  const multiplayer = [
    ...Array(4).fill({ format: 'counting-boxes', size: 2 }),
    ...Array(4).fill({ format: 'mixed-battle', size: 8 }),
  ] as { format: 'counting-boxes' | 'mixed-battle'; size: number }[];
  let offset = 1;
  let publications = 0;
  for (const { format, size } of multiplayer) {
    const roster = ids.slice(offset, offset += size);
    const room = await rooms.create(roster[0], { format, experienceVersion: 7 });
    for (const player of roster) {
      if (player !== roster[0]) await rooms.join(room.code, player, 7);
      await rooms.watch(room.code, player, player);
      await rooms.command(room.code, player, { action: 'ready', matchNumber: 1, ready: true });
    }
    await rooms.command(room.code, roster[0], { action: 'start', matchNumber: 1 });
  }
  rooms.onChanged = () => { publications++; };
  const usage = process.cpuUsage();
  now += 2000;
  let counting = await rooms.tick();
  now += 3000;
  let mixed = await rooms.tick();
  if (counting.processed !== 4 || mixed.processed !== 4) throw new Error('Unexpected deadline fixture count');
  const work = process.cpuUsage(usage);
  console.log(JSON.stringify({
    platform: platform(), cpu: cpus()[0]?.model, cores: cpus().length, ramGiB: totalmem() / 2 ** 30,
    node: process.version, idleCount: idleCount + 1, archivedCount, multiplayerRooms: multiplayer.length,
    scanAndVisit: { visited: baselineRooms, ms: scanAndVisitMs },
    idleTick: { ...idle, ms: idlePassMs }, historyMs,
    simultaneousDeadlines: { counting, mixed, publications, processCpuMs: (work.system + work.user) / 1000 },
    processRssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
  }, null, 2));
} finally {
  await database.close();
}
