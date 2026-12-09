import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getGame } from '@brain/games';
import { openDatabase, liveRooms } from '@brain/db';
import { liveCommand, createLiveInput, type LiveCommand } from '@brain/shared/live';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';
import { startBoxes, submitBoxes, advanceBoxes, readyBoxes, boxesRound } from '../apps/api/src/box-survival.js';
import { startMemory, advanceMemory, tapMemory, retryMemory, memoryView } from '../apps/api/src/visual-memory.js';

it('balances v6 gradually while leaving v5 intact and counting supported cubes exactly', () => {
  const e = getGame('counting-boxes', 6);
  const ranges = [[3,5],[5,7],[6,9],[8,11],[10,13],[12,16],[14,18],[16,21],[19,24]];
  for (let level = 1; level <= 30; level++) for (let i = 0; i < 8; i++) {
    const { puzzle, answer } = e.generate('balanced'+i, level);
    expect(puzzle.gridSize).toBe(level <= 3 ? 4 : level <= 7 ? 5 : 6);
    expect(answer).toBe(puzzle.cubes.length);
    expect(new Set(puzzle.cubes.map(c => `${c.x}:${c.y}:${c.z}`)).size).toBe(answer);
    if (level <= 9) { expect(answer).toBeGreaterThanOrEqual(ranges[level-1][0]); expect(answer).toBeLessThanOrEqual(ranges[level-1][1]); }
    for (const c of puzzle.cubes) if (c.y) expect(puzzle.cubes).toContainEqual({...c,y:c.y-1});
    expect(e.rules(level).displayMs).toBeGreaterThanOrEqual(4000);
  }
  expect(getGame('counting-boxes',5).rules(6).displayMs).toBe(4900);
  expect(e.rules(6).displayMs).toBe(6000);
});
it('locks v6 cube answers, gives five seconds after a three-second reveal and ignores spectators for readiness', () => {
  const s = startBoxes(['a','b','c'], 0, false, 6);
  const answer = getGame('counting-boxes',6).generate(s.seed,1).answer;
  for (const id of ['a','b']) submitBoxes(s,id,1,answer,s.displayUntil);
  advanceBoxes(s,s.displayUntil);
  expect(boxesRound(s,s.displayUntil).reveal).toBeUndefined();
  submitBoxes(s,'c',1,0,s.displayUntil);
  advanceBoxes(s,s.displayUntil);
  const min = s.reviewUntil!, max = s.nextAt!;
  expect(min-s.displayUntil).toBe(8000);
  readyBoxes(s,'a',1);readyBoxes(s,'a',1);readyBoxes(s,'b',1);
  readyBoxes(s,'c',1);
  expect(s.ready).toEqual(['a','b']);
  advanceBoxes(s,min-1);expect(s.level).toBe(1);
  advanceBoxes(s,min);expect(s.level).toBe(2);expect(s.startsAt).toBe(min+3000);
  const t = startBoxes(['a','b'],0,false,6);
  const n = getGame('counting-boxes',6).generate(t.seed,1).answer;
  for (const id of ['a','b']) submitBoxes(t,id,1,n,t.displayUntil);
  advanceBoxes(t,t.displayUntil);const auto=t.nextAt!;
  advanceBoxes(t,auto);expect(t.level).toBe(2);
  expect(max-min).toBe(6000);
});
it('shares Visual Memory turns, waits for slow peers, preserves hearts and reviews for five seconds', () => {
  const s = startMemory(['a','b','c'],0,false,true);
  advanceMemory(s,s.startsAt);
  const targets = memoryView(s).players[0].highlighted!;
  expect(memoryView(s).players.every(p => JSON.stringify(p.highlighted)===JSON.stringify(targets))).toBe(true);
  const at=s.players[0].displayUntil;advanceMemory(s,at);
  for(const tile of targets) tapMemory(s,'a',tile,at);
  advanceMemory(s,at+3000);expect(s.players[0].level).toBe(1);expect(s.reveal).toBeUndefined();
  const wrong=Array.from({length:9},(_,i)=>i).filter(i=>!targets.includes(i));
  tapMemory(s,'b',wrong[0],at);tapMemory(s,'b',wrong[0],at);
  for(const tile of targets) tapMemory(s,'b',tile,at);
  for(const tile of wrong.slice(0,3)) tapMemory(s,'c',tile,at);
  advanceMemory(s,at+3000);
  expect(s.reveal!.players[1]).toMatchObject({completed:true,mistakes:1,heartsLost:0,hearts:3});
  expect(s.reveal!.players[2]).toMatchObject({completed:false,mistakes:3,heartsLost:1,hearts:2});
  expect(memoryView(s).players[2].highlighted).toBeUndefined();
  advanceMemory(s,s.reveal!.nextAt-1);expect(s.players[0].phase).toBe('cleared');
  const next=s.reveal!.nextAt;advanceMemory(s,next);
  expect(s.level).toBe(1);expect(s.attempt).toBe(2);
  expect(s.players.every(p=>p.startsAt===next+3000)).toBe(true);
  // The shared retry has a fresh puzzle, and nobody advances independently.
  expect(memoryView(s).players[0].highlighted).not.toEqual(targets);
});
it('bounds Visual Memory slow players, spectators, simultaneous elimination and solo transitions', () => {
  const s=startMemory(['a','b'],0,false,true);
  for(let i=0;i<3;i++) {
    advanceMemory(s,s.players[0].displayUntil);
    retryMemory(s,'a',s.players[0].displayUntil);retryMemory(s,'b',s.players[0].displayUntil);
    advanceMemory(s,s.players[0].displayUntil);
    expect(s.reveal!.players.every(p=>p.hearts===2-i)).toBe(true);
    advanceMemory(s,s.reveal!.nextAt);
  }
  expect(s.finished).toBe(true);
  const slow=startMemory(['a','b'],0,false,true);
  advanceMemory(slow,slow.deadline!);expect(slow.reveal).toBeDefined();
  expect(slow.players.every(p=>p.lives===2)).toBe(true);
  const solo=startMemory(['a'],0,true);
  expect(solo.endsAt).toBeNull();expect(solo.shared).toBe(false);
  advanceMemory(solo,solo.players[0].displayUntil);retryMemory(solo,'a',20000);
  advanceMemory(solo,21500);expect(solo.players[0].startsAt).toBe(21750);
});

it.each([2,3,8])('unifies %i players, game selection, immutable history, same-code rematch and stale-packet rejection', async count => {
  const db=await openDatabase();let now=1800000000000;
  try {
    const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
    const ids=Array.from({length:count},()=>randomUUID());for(const id of ids)await games.profile(id);
    let s=await live.create(ids[0],createLiveInput.parse({experienceVersion:3}));
    expect(s.experienceVersion).toBe(3);expect(s.capacity).toBe(8);
    const code=s.code;
    const cmd=async(id:string,c:LiveCommand)=>s=await live.command(code,id,liveCommand.parse({...c,matchNumber:s.matchNumber}));
    for(const id of ids){if(id!==ids[0])await live.join(code,id,3);await live.watch(code,id,id);await cmd(id,{action:'ready',ready:true});}
    await expect(cmd(ids[1],{action:'select-game',format:'visual-memory'})).rejects.toThrow('host');
    await cmd(ids[0],{action:'select-game',format:'visual-memory'});expect(s.players.every(p=>!p.ready)).toBe(true);
    for(const id of ids)await cmd(id,{action:'ready',ready:true});
    await cmd(ids[0],{action:'start'});const start=s.memory!.players[0].startsAt;
    await cmd(ids[0],{action:'start'});expect(s.memory!.players[0].startsAt).toBe(start);
    for(let round=0;round<3;round++) {
      now=s.memory!.players[0].displayUntil;
      for(const id of ids) await cmd(id,{action:'memory-retry',level:1,attempt:round+1});
      expect(s.memory!.reveal!.players).toHaveLength(count);
      now=s.memory!.reveal!.nextAt; s=await live.view(code,ids[0]);
    }
    expect(s.status).toBe('completed');expect(s.standings.every(p=>p.rank===1)).toBe(true);
    await expect(cmd(ids[1],{action:'rematch'})).rejects.toThrow('host');
    const previous=s.matchNumber;
    await cmd(ids[0],{action:'rematch'});expect(s.code).toBe(code);expect(s.status).toBe('lobby');
    expect(s.players).toHaveLength(count);expect(s.players.every(p=>!p.ready)).toBe(true);
    await expect(live.command(code,ids[0],{action:'rematch',matchNumber:previous})).rejects.toThrow('match has changed');
    await expect(live.command(code,ids[0],{action:'memory-retry',level:1,attempt:1,matchNumber:previous})).rejects.toThrow('match has changed');
    await cmd(ids[0],{action:'rematch'});expect(s.matchNumber).toBe(previous!+1);
    const history=await live.memoryHistory(ids[0]);expect(history.games.some(g=>g.completed && g.code!==code)).toBe(true);
    const rows=await db.db.select().from(liveRooms);const archived=rows.find(r=>(r.state as any).archived)!;
    expect((await live.view(archived.code,ids[0])).status).toBe('completed');
    await cmd(ids[0],{action:'select-game',format:'counting-boxes'});expect(s.rulesVersion).toBe(6);
    for(const id of ids)await cmd(id,{action:'ready',ready:true});
    await cmd(ids[0],{action:'start'});expect(s.survival).toBeDefined();
    await expect(live.join(code,randomUUID(),2)).rejects.toThrow();
  }finally{await db.close();}
});
it('retains lobby members and transfers the host across service recovery at capacity eight', async()=>{
  const db=await openDatabase();let now=1800000000000;
  try{
    const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
    const ids=Array.from({length:9},()=>randomUUID());for(const id of ids)await games.profile(id);
    let s=await live.create(ids[0],{experienceVersion:3});
    for(const id of ids.slice(1,8))await live.join(s.code,id,3);
    await expect(live.join(s.code,ids[8],3)).rejects.toThrow('full');
    await expect(live.join(s.code,ids[8],2)).rejects.toThrow('Update');
    await live.watch(s.code,ids[0],'host');await live.watch(s.code,ids[1],'friend');
    await live.command(s.code,ids[0],{action:'leave',matchNumber:1});
    s=await new LiveService(db.db,()=>now).view(s.code,ids[1]);expect(s.hostId).toBe(ids[1]);
    expect(s.players).toHaveLength(7);
  }finally{await db.close();}
});
it('advances successful shared Visual levels together and carries independent hearts without leaking tiles',()=>{
  const s=startMemory(['a','b'],0,false,true);
  advanceMemory(s,s.startsAt);const pattern=memoryView(s).players[0].highlighted!;
  const t=s.players[0].displayUntil;advanceMemory(s,t);
  for(const id of ['a','b'])for(const tile of pattern)tapMemory(s,id,tile,t);
  advanceMemory(s,t);expect(s.reveal!.players.every(p=>p.completed)).toBe(true);
  advanceMemory(s,s.reveal!.nextAt);expect(s.level).toBe(2);
  expect(s.players.every(p=>p.level===2&&p.completedLevel===1)).toBe(true);
});
it('keeps every v3 Mixed stage bounded, resets game participation and preserves equal points',async()=>{
  const db=await openDatabase();let now=1800000000000;
  try{
    const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
    const ids=[randomUUID(),randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
    let s=await live.create(ids[0],{experienceVersion:3,format:'mixed-battle'});
    for(const id of ids){if(id!==ids[0])await live.join(s.code,id,3);await live.watch(s.code,id,id);await live.command(s.code,id,{action:'ready',ready:true,matchNumber:1});}
    s=await live.command(s.code,ids[0],{action:'start',matchNumber:1});
    const seen=new Set<string>();
    for(let i=0;i<90&&s.status!=='completed';i++){
      if(s.mixed!.phase==='playing'){
        seen.add(s.mixed!.game);
        if(s.memory)expect(s.memory.shared).toBe(true);
        if(s.numberMemory)expect(s.numberMemory.players.every(p=>p.level>=1)).toBe(true);
      }
      now+=10000;s=await live.view(s.code,ids[0]);
    }
    expect([...seen]).toEqual(['counting-boxes','visual-memory','number-memory','reaction-time','odd-one-out']);
    expect(s.status).toBe('completed');expect(s.mixed!.games).toHaveLength(5);
    for(const game of s.mixed!.games)expect(game.results.every(r=>r.points===200)).toBe(true);
    expect(s.standings.every(r=>r.totalScore===1000&&r.rank===1)).toBe(true);
  }finally{await db.close();}
});
it('persists same-code rematches and immutable prior results across an actual database close/reopen',async()=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const dir=await mkdtemp(join(tmpdir(),'brain-friends-'));let db=await openDatabase({directory:join(dir,'data')});let now=1800000000000;
  try{
    const games=new GameService(db.db,'http://localhost:3000',()=>now);let live=new LiveService(db.db,()=>now);
    const a=randomUUID(),b=randomUUID();await games.profile(a);await games.profile(b);
    let s=await live.create(a,{experienceVersion:3});await live.join(s.code,b,3);
    for(const id of[a,b]){await live.watch(s.code,id,id);await live.command(s.code,id,{action:'ready',ready:true,matchNumber:1});}
    s=await live.command(s.code,a,{action:'start',matchNumber:1});now=s.round!.displayUntil;
    for(const id of[a,b])s=await live.command(s.code,id,{action:'submit',round:1,answer:0,submissionId:randomUUID(),matchNumber:1});
    s=await live.command(s.code,a,{action:'rematch',matchNumber:1});const code=s.code;
    const history=await live.boxesHistory(a);const oldCode=history.games.find(g=>g.completed)!.code;
    await db.close();db=await openDatabase({directory:join(dir,'data')});live=new LiveService(db.db,()=>now+1000);
    s=await live.view(code,a);expect(s.status).toBe('lobby');expect(s.matchNumber).toBe(2);expect(s.players).toHaveLength(2);
    const saved=await live.view(oldCode,a);expect(saved.archived).toBe(true);expect(saved.status).toBe('completed');
    expect(saved.round!.results!.every(r=>r.submittedAnswer===0)).toBe(true);
    expect(saved.rematchCode).toBe(code);
  }finally{await db.close();await rm(dir,{recursive:true,force:true});}
});
it('reveals shared reaction attempt results only after every authorization has settled', async()=>{
  const {startReaction,advanceReaction,reactionView,submitReaction}=await import('../apps/api/src/reaction-time.js');
  const s=startReaction(['a','b'],0,false,true);
  const tokenA=s.players[0].active!.token,tokenB=s.players[1].active!.token;
  submitReaction(s,'a',{action:'reaction-submit',attempt:1,token:tokenA,submissionId:randomUUID(),outcome:'early',reactionMs:null},1000);
  advanceReaction(s,1000);expect(reactionView(s).reveal).toBeUndefined();
  submitReaction(s,'b',{action:'reaction-submit',attempt:1,token:tokenB,submissionId:randomUUID(),outcome:'early',reactionMs:null},1100);
  advanceReaction(s,1100);expect(reactionView(s).reveal!.players).toHaveLength(2);
  advanceReaction(s,3100);expect(reactionView(s).reveal).toBeUndefined();
  expect(s.players.every(p=>p.active?.attempt===2)).toBe(true);
});
it('transfers a disconnected results host through the scheduler so remaining friends can rematch',async()=>{
  const db=await openDatabase();let now=1800000000000;
  try{
    const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
    const a=randomUUID(),b=randomUUID();await games.profile(a);await games.profile(b);
    let s=await live.create(a,{experienceVersion:3});await live.join(s.code,b,3);
    for(const id of[a,b]){await live.watch(s.code,id,id);await live.command(s.code,id,{action:'ready',ready:true,matchNumber:1});}
    s=await live.command(s.code,a,{action:'start',matchNumber:1});now=s.round!.displayUntil;
    for(const id of[a,b])s=await live.command(s.code,id,{action:'submit',round:1,answer:0,submissionId:randomUUID(),matchNumber:1});
    expect(s.status).toBe('completed');await live.disconnect(a);
    const recovered=new LiveService(db.db,()=>now);await recovered.watch(s.code,b,'b-returned');now+=31000;
    let transferred=false;recovered.onChanged=next=>{if(next.hostId===b)transferred=true};
    await recovered.tick();expect(transferred).toBe(true);
    s=await recovered.command(s.code,b,{action:'rematch',matchNumber:1});expect(s.status).toBe('lobby');expect(s.hostId).toBe(b);
  }finally{await db.close();}
});
