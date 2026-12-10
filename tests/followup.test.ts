import { expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { getGame, readableColumnTops } from '@brain/games';
import { openDatabase } from '@brain/db';
import { startBoxes, advanceBoxes, submitBoxes, readyBoxes, boxesRound } from '../apps/api/src/box-survival.js';
import { startMemory, advanceMemory, tapMemory, memoryView } from '../apps/api/src/visual-memory.js';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';

it('generates 3000 connected, supported, countable v8 structures with unchanged difficulty bands',()=>{
 const engine=getGame('counting-boxes',8);
 const generated=createHash('sha256');
 for(let level=1;level<=30;level++)for(let sample=0;sample<100;sample++){
  const {puzzle,answer}=engine.generate(`connected-${sample}`,level);
  generated.update(JSON.stringify({puzzle,answer}));
  expect(answer).toBe(puzzle.cubes.length);expect(puzzle.columnSpacing).toBe(1);
  const cells=new Map<string,{x:number;z:number;height:number}>();
  for(const c of puzzle.cubes){
   if(c.y)expect(puzzle.cubes).toContainEqual({...c,y:c.y-1});
   expect(c.y).toBeLessThan(level<=3?2:3);
   const key=`${c.x}:${c.z}`,old=cells.get(key);cells.set(key,{x:c.x,z:c.z,height:Math.max(old?.height??0,c.y+1)});
  }
  const reached=new Set<string>(),queue=[cells.values().next().value!];
  while(queue.length){const c=queue.pop()!,key=`${c.x}:${c.z}`;if(reached.has(key))continue;reached.add(key);
   for(const [dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const neighbor=cells.get(`${c.x+dx}:${c.z+dz}`);if(neighbor)queue.push(neighbor);}}
  expect(reached.size).toBe(cells.size);expect(cells.size).toBeGreaterThanOrEqual(Math.floor(answer*.75));
  expect(readableColumnTops([...cells.values()],1)).toBe(true);
  expect(engine.rules(level)).toEqual(getGame('counting-boxes',7).rules(level));
 }
 // V8 boards must stay reproducible for the same seed in previously saved games.
 expect(generated.digest('hex')).toBe('061f3edd6229f256f4400958e7d1eb0c56bccf61039f9a7de0dd73c861bd6b8c');
});
function settledBoxes(ids=['a','b','c'],solo=false){
 const state=startBoxes(ids,0,solo,8),answer=getGame('counting-boxes',8).generate(state.seed,1).answer;
 for(const id of ids)submitBoxes(state,id,1,id==='c'?0:answer,state.displayUntil);
 advanceBoxes(state,state.displayUntil);return state;
}
it('requires every survivor after the full reveal, ignores duplicate/stale Ready and resets the next level',()=>{
 const s=settledBoxes(),review=s.reviewUntil!;
 expect(boxesRound(s,review).results).toHaveLength(3);expect(s.nextAt).toBeUndefined();
 readyBoxes(s,'a',1,review-1);expect(s.ready).toEqual([]);
 readyBoxes(s,'c',1,review);expect(s.ready).toEqual([]);
 readyBoxes(s,'a',1,review);readyBoxes(s,'a',1,review);readyBoxes(s,'b',99,review);
 expect(s.ready).toEqual(['a']);advanceBoxes(s,review+1000);expect(s.level).toBe(1);
 readyBoxes(s,'b',1,review+1000);expect(s.nextAt).toBe(review+4000);
 advanceBoxes(s,review+3999);expect(s.level).toBe(1);
 advanceBoxes(s,review+4000);expect(s.level).toBe(2);expect(s.startsAt).toBe(review+4000);
 expect(s.ready).toEqual([]);expect(s.reviewUntil).toBeUndefined();expect(s.players[2].eliminated).toBe(true);
});
it('waits for Solo Next Level and explicitly removes inactive multiplayer survivors instead of marking them ready',()=>{
 const solo=settledBoxes(['a'],true),revealed=solo.reviewUntil!;
 advanceBoxes(solo,revealed+60000);expect(solo.level).toBe(1);
 readyBoxes(solo,'a',1,revealed+60000);advanceBoxes(solo,revealed+60000);expect(solo.level).toBe(2);
 const party=settledBoxes(['a','b','d']);readyBoxes(party,'a',1,party.reviewUntil!);readyBoxes(party,'b',1,party.reviewUntil!);
 advanceBoxes(party,party.readyDeadline!);expect(party.inactive).toEqual(['d']);expect(party.players[2].left).toBe(true);
 expect(party.ready).toEqual(['a','b']);expect(party.nextAt).toBe(party.readyDeadline!+3000);
 const duel=settledBoxes(['a','b']);readyBoxes(duel,'a',1,duel.reviewUntil!);advanceBoxes(duel,duel.readyDeadline!);
 expect(duel.finished).toBe(true);expect(duel.players[0].left).toBe(false);expect(duel.players[1].left).toBe(true);
});
it('retains shared readiness and reveal deadlines through serialized recovery',()=>{
 const original=settledBoxes(['a','b']);readyBoxes(original,'a',1,original.reviewUntil!);
 const recovered=JSON.parse(JSON.stringify(original));
 advanceBoxes(recovered,original.reviewUntil!+500);expect(recovered.level).toBe(1);expect(recovered.ready).toEqual(['a']);
 readyBoxes(recovered,'b',1,original.reviewUntil!+500);advanceBoxes(recovered,recovered.nextAt);
 expect(recovered.level).toBe(2);
});
function memoryRound(mistakes:number){
 const s=startMemory(['a','b'],0,false,true,true,true),pattern=memoryView(s).players[0].highlighted!;
 const time=s.players[0].displayUntil,wrong=Array.from({length:9},(_,i)=>i).filter(i=>!pattern.includes(i));advanceMemory(s,time);
 for(const tile of wrong.slice(0,mistakes))tapMemory(s,'b',tile,time);
 for(const id of['a','b'])for(const tile of pattern)tapMemory(s,id,tile,time);
 advanceMemory(s,time);return{s,time};
}
it('records completion immediately, preserves final-board feedback and then gives every outcome five seconds',()=>{
 for(const mistakes of[0,1,3]){
  const {s,time}=memoryRound(mistakes);
  expect(s.players[0].phase).toBe('cleared');expect(s.players[0].feedbackUntil).toBe(time+1150);
  expect(s.reveal!.startsAt).toBe(time+1150);expect(s.reveal!.nextAt-s.reveal!.startsAt!).toBe(5000);
  advanceMemory(s,time+6149);expect(s.players[0].level).toBe(1);
  advanceMemory(s,time+6150);expect(s.reveal).toBeUndefined();expect(s.players[0].startsAt).toBe(time+7150);
  expect(s.players[0].feedbackUntil).toBeUndefined();expect(s.players[1].lives).toBe(mistakes===3?2:3);
 }
});
it('keeps the last player feedback window when others finish early and restores it after recovery',()=>{
 const s=startMemory(['a','b'],0,false,true,true,true),pattern=memoryView(s).players[0].highlighted!,time=s.players[0].displayUntil;
 advanceMemory(s,time);for(const tile of pattern)tapMemory(s,'a',tile,time);
 advanceMemory(s,time);expect(s.reveal).toBeUndefined();
 for(const tile of pattern)tapMemory(s,'b',tile,time+2000);advanceMemory(s,time+2000);
 expect(s.players[0].completedLevel).toBe(1);expect(s.players[1].completedLevel).toBe(1);
 expect(s.reveal!.startsAt).toBe(time+3150);expect(s.reveal!.nextAt).toBe(time+8150);
 const restored=JSON.parse(JSON.stringify(s));advanceMemory(restored,time+4000);expect(restored.reveal).toEqual(s.reveal);
});
it('keeps Solo final feedback separate from its five-second review and preserves heart/duplicate rules',()=>{
 const s=startMemory(['a'],0,true,false,true,true),pattern=memoryView(s).players[0].highlighted!,time=s.players[0].displayUntil;
 advanceMemory(s,time);for(const tile of pattern)tapMemory(s,'a',tile,time);
 expect(s.players[0].nextAt).toBe(time+6150);advanceMemory(s,time+6149);expect(s.players[0].level).toBe(1);
 advanceMemory(s,time+6150);expect(s.players[0].level).toBe(2);
 const p=s.players[0],nextPattern=memoryView(s).players[0].highlighted!,wrong=Array.from({length:p.gridSize**2},(_,i)=>i).filter(i=>!nextPattern.includes(i));
 advanceMemory(s,p.displayUntil);for(let n=0;n<10;n++)tapMemory(s,'a',wrong[0],p.displayUntil);
 expect(p.totalMistakes).toBe(1);for(const tile of wrong.slice(1,3))tapMemory(s,'a',tile,p.displayUntil);
 expect(p.lives).toBe(2);expect(p.nextAt!-p.feedbackUntil!).toBe(5000);expect(memoryView(s).players[0].highlighted).toBeUndefined();
});
it('creates compatible v5 rooms and retains bounded automatic Mixed progression with connected geometry',async()=>{
 const db=await openDatabase();let now=1800000000000;
 try{
  const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
  const ids=[randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
  let room=await live.create(ids[0],{experienceVersion:5,format:'counting-boxes'});
  expect(room.rulesVersion).toBe(8);await expect(live.join(room.code,ids[1],4)).rejects.toThrow('Update');
  for(const id of ids){if(id!==ids[0])await live.join(room.code,id,5);await live.watch(room.code,id,id);await live.command(room.code,id,{action:'ready',ready:true,matchNumber:1});}
  room=await live.command(room.code,ids[0],{action:'start',matchNumber:1});expect(room.survival!.manualProgression).toBe(true);
  const mixed=await live.create(ids[0],{experienceVersion:5,format:'mixed-battle'});
  for(const id of ids){if(id!==ids[0])await live.join(mixed.code,id,5);await live.watch(mixed.code,id,id+'mixed');await live.command(mixed.code,id,{action:'ready',ready:true,matchNumber:1});}
  let state=await live.command(mixed.code,ids[0],{action:'start',matchNumber:1});const seen=new Set<string>();
  for(let i=0;i<120&&state.status!=='completed';i++){
   if(state.mixed!.phase==='playing'){seen.add(state.mixed!.game);if(state.memory)expect(state.memory.polished).toBe(true);}
   now+=10000;state=await live.view(mixed.code,ids[0]);
  }
  expect([...seen]).toEqual(['counting-boxes','visual-memory','number-memory','reaction-time','odd-one-out']);expect(state.status).toBe('completed');
  state=await live.command(state.code,ids[0],{action:'rematch',matchNumber:1});expect(state.experienceVersion).toBe(5);expect(state.code).toBe(mixed.code);
 }finally{await db.close();}
});

it('restores a v5 survivor barrier across a database restart without replaying readiness or clocks',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const directory=await mkdtemp(join(tmpdir(),'brain-ready-'));let db=await openDatabase({directory:join(directory,'postgres')}),now=1800000000000;
 try {
  const games=new GameService(db.db,'http://localhost:3000',()=>now);let live=new LiveService(db.db,()=>now);
  const ids=[randomUUID(),randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
  let state=await live.create(ids[0],{experienceVersion:5,format:'counting-boxes'});
  for(const id of ids){if(id!==ids[0])await live.join(state.code,id,5);await live.watch(state.code,id,id);await live.command(state.code,id,{action:'ready',ready:true,matchNumber:1});}
  state=await live.command(state.code,ids[0],{action:'start',matchNumber:1});const answer=state.round!.puzzle!.cubes.length;now=state.round!.displayUntil;
  for(const id of ids)state=await live.command(state.code,id,{action:'submit',round:1,answer,submissionId:randomUUID(),matchNumber:1});
  now=state.survival!.reviewUntil!;state=await live.command(state.code,ids[0],{action:'next-ready',level:1,matchNumber:1});
  const deadline=state.survival!.readyDeadline;await db.close();db=await openDatabase({directory:join(directory,'postgres')});live=new LiveService(db.db,()=>now);
  state=await live.view(state.code,ids[1]);expect(state.survival!.ready).toEqual([ids[0]]);expect(state.survival!.readyDeadline).toBe(deadline);expect(state.nextAt).toBeUndefined();
  for(const id of ids){await live.watch(state.code,id,id+'reconnected');state=await live.command(state.code,id,{action:'next-ready',level:1,matchNumber:1});}
  expect(state.survival!.ready).toHaveLength(3);expect(state.nextAt).toBe(now+3000);now+=3000;
  state=await live.view(state.code,ids[0]);expect(state.round!.number).toBe(2);expect(state.round!.startsAt).toBe(now);expect(state.survival!.ready).toEqual([]);
 }finally{await db.close();await rm(directory,{recursive:true,force:true});}
});

it('opens exactly one three-second countdown after eight survivors ready, with no duplicate extension',()=>{
 const ids=Array.from({length:8},(_,i)=>`p${i}`),s=startBoxes(ids,0,false,8),answer=getGame('counting-boxes',8).generate(s.seed,1).answer;
 for(const id of ids)submitBoxes(s,id,1,answer,s.displayUntil);advanceBoxes(s,s.displayUntil);
 const review=s.reviewUntil!;for(const id of ids.slice(0,7))readyBoxes(s,id,1,review);
 expect(s.ready).toHaveLength(7);expect(s.nextAt).toBeUndefined();readyBoxes(s,ids[7],1,review);
 const next=s.nextAt;readyBoxes(s,ids[7],1,review+500);expect(s.nextAt).toBe(next);expect(next).toBe(review+3000);
 advanceBoxes(s,next!);expect(s.level).toBe(2);expect(s.players.every(p=>!p.eliminated)).toBe(true);expect(s.ready).toEqual([]);
});
