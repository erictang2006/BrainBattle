import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '@brain/db';
import { getGame, readableColumnTops, oddScore, oddScoreV2 } from '@brain/games';
import { startMemory, advanceMemory, tapMemory, retryMemory, memoryView } from '../apps/api/src/visual-memory.js';
import { startNumberMemory, advanceNumberMemory, submitNumberMemory, numberMemoryView } from '../apps/api/src/number-memory.js';
import { startBoxes, advanceBoxes, submitBoxes, boxesRound, readyBoxes } from '../apps/api/src/box-survival.js';
import { startOdd, advanceOdd, submitOdd, oddView } from '../apps/api/src/odd-one-out.js';
import { oddPuzzle } from '@brain/games';
import { GameService } from '../apps/api/src/service.js';
import { LiveService } from '../apps/api/src/live-service.js';
import type { LiveCommand } from '@brain/shared';

it('generates wide, fully supported v7 puzzles with an exposed top for every counted stack',()=>{
 const engine=getGame('counting-boxes',7);
 for(let level=1;level<=30;level++)for(let sample=0;sample<20;sample++){
  const {puzzle,answer}=engine.generate(`refine-${sample}`,level);
  expect(puzzle.columnSpacing).toBe(1.4);expect(answer).toBe(puzzle.cubes.length);
  expect(new Set(puzzle.cubes.map(c=>`${c.x}:${c.y}:${c.z}`)).size).toBe(answer);
  const columns: {x:number;z:number;height:number}[]=[];
  for(const c of puzzle.cubes){
   expect(c.x).toBeGreaterThanOrEqual(0);expect(c.x).toBeLessThan(puzzle.gridSize!);
   expect(c.z).toBeGreaterThanOrEqual(0);expect(c.z).toBeLessThan(puzzle.gridSize!);
   expect(c.y).toBeLessThan(level<=3?2:3);
   if(c.y)expect(puzzle.cubes).toContainEqual({...c,y:c.y-1});
   const p=columns.find(p=>p.x===c.x&&p.z===c.z);
   if(p)p.height=Math.max(p.height,c.y+1);else columns.push({x:c.x,z:c.z,height:c.y+1});
  }
  expect(readableColumnTops(columns)).toBe(true);
  expect(columns.length).toBeGreaterThanOrEqual(Math.floor(answer*0.75));
  // On the camera's central strip, other diagonals cannot occlude the top corner.
  // Collinear stacks must leave >=0.5 vertical cube units of projected exposure.
  for(const back of columns)for(const front of columns){
   if(back.x<=front.x||back.x-back.z!==front.x-front.z)continue;
   const clearance=(back.height-front.height)*0.855186+(back.x-front.x)*2*0.366508*1.4;
   expect(clearance).toBeGreaterThan(0.5*0.855186);
  }
 }
});
it('uses separate balanced observation/answer clocks and bounded post-animation review without next-ready',()=>{
 const engine=getGame('counting-boxes',7);
 expect(Array.from({length:10},(_,i)=>engine.rules(i+1).displayMs)).toEqual([2000,2000,2500,3000,3000,3500,4000,4000,4500,5000]);
 const s=startBoxes(['a','b'],0,false,7);let last=0;
 for(let level=1;level<=12;level++){
  const answer=engine.generate(s.seed,s.level).answer;expect(answer).toBeGreaterThan(last);last=answer;
  expect(s.deadline-s.displayUntil).toBe(30000);
  for(const id of['a','b'])submitBoxes(s,id,s.level,answer,s.displayUntil);
  const closed=s.displayUntil;advanceBoxes(s,closed);
  expect(s.nextAt).toBe(closed+s.revealDurationMs!+5000);
  const next=s.nextAt!;readyBoxes(s,'a',level);readyBoxes(s,'b',level);
  advanceBoxes(s,next-1);expect(s.level).toBe(level);
  advanceBoxes(s,next);expect(s.startsAt).toBe(next+1000);
 }
 expect(getGame('counting-boxes',6).rules(1).displayMs).toBe(4000);
});
it('locks cube reveals and final submissions before exposing exact supported geometry',()=>{
 const s=startBoxes(['a','b'],0,false,7);const answer=getGame('counting-boxes',7).generate(s.seed,1).answer;
 submitBoxes(s,'a',1,answer,s.displayUntil);advanceBoxes(s,s.displayUntil);
 expect(boxesRound(s,s.displayUntil).reveal).toBeUndefined();
 submitBoxes(s,'a',1,0,s.displayUntil);submitBoxes(s,'b',1,0,s.displayUntil);advanceBoxes(s,s.displayUntil);
 expect(s.results[0].submittedAnswer).toBe(answer);
 expect(boxesRound(s,s.displayUntil).reveal!.puzzle.columnSpacing).toBe(1.4);
 expect(s.finished).toBe(true);
});
it('uses two-second shared Number success reviews and six-second elimination reviews',()=>{
 for(const failure of[false,true]){
  const s=startNumberMemory(['a','b','c'],0,false,true,true);advanceNumberMemory(s,s.startsAt);
  const number=numberMemoryView(s).players[0].number!;const now=s.players[0].displayUntil;advanceNumberMemory(s,now);
  submitNumberMemory(s,'a',1,number,randomUUID(),now);advanceNumberMemory(s,now);
  expect(s.reveal).toBeUndefined();
  submitNumberMemory(s,'b',1,number,randomUUID(),now);submitNumberMemory(s,'c',1,failure?'0':number,randomUUID(),now);advanceNumberMemory(s,now);
  expect(s.reveal!.nextAt-now).toBe(failure?6000:2000);
  const next=s.reveal!.nextAt;advanceNumberMemory(s,next-1);expect(s.players[0].level).toBe(1);
  advanceNumberMemory(s,next);expect(s.players[0].level).toBe(2);expect(s.players[0].startsAt).toBe(next+1000);
  expect(s.players[2].phase==='finished').toBe(failure);
 }
});
function memoryRound(mistakes:number){
 const s=startMemory(['a','b'],0,false,true,true);advanceMemory(s,s.startsAt);
 const pattern=memoryView(s).players[0].highlighted!,wrong=Array.from({length:9},(_,i)=>i).filter(i=>!pattern.includes(i));
 const now=s.players[0].displayUntil;advanceMemory(s,now);
 for(const tile of wrong.slice(0,mistakes))tapMemory(s,'b',tile,now);
 for(const id of['a','b'])for(const tile of pattern)tapMemory(s,id,tile,now);
 advanceMemory(s,now);return {s,now};
}
it('adapts Visual review to success, mistakes and heart loss while preserving synchronized barriers',()=>{
 for(const [mistakes,review]of[[0,2000],[1,4000],[3,6000]]){
  const {s,now}=memoryRound(mistakes);expect(s.reveal!.nextAt-now).toBe(review);
  expect(s.reveal!.players[1].mistakes).toBe(mistakes);
  expect(s.reveal!.players[1].hearts).toBe(mistakes===3?2:3);
  const next=s.reveal!.nextAt;advanceMemory(s,next-1);expect(s.players[0].phase).toBe('cleared');
  advanceMemory(s,next);expect(s.players.every(p=>p.startsAt===next+1000)).toBe(true);
 }
});
it('removes manual heart retries from refined Solo and penalizes only distinct wrong taps',()=>{
 const s=startMemory(['a'],0,true,false,true);advanceMemory(s,s.startsAt);
 const pattern=memoryView(s).players[0].highlighted!,wrong=Array.from({length:9},(_,i)=>i).filter(i=>!pattern.includes(i));
 const now=s.players[0].displayUntil;advanceMemory(s,now);retryMemory(s,'a',now);expect(s.players[0].lives).toBe(3);
 for(let i=0;i<20;i++)tapMemory(s,'a',wrong[0],now);expect(s.players[0].totalMistakes).toBe(1);
 for(const tile of wrong.slice(1,3))tapMemory(s,'a',tile,now);
 expect(s.players[0].lives).toBe(2);expect(s.players[0].totalMistakes).toBe(3);
 advanceMemory(s,now+700);expect(s.players[0].attempt).toBe(2);expect(s.endsAt).toBeNull();
});
it('awards the smooth 500-point Odd bonus only once and exposes accurate settled response averages',()=>{
 expect(oddScoreV2(true,0,10000)).toBe(1500);expect(oddScoreV2(true,1200,10000)).toBe(1440);
 expect(oddScoreV2(true,10000,10000)).toBe(1000);expect(oddScoreV2(false,0,10000)).toBe(0);
 expect(oddScore(true,0,10000)).toBe(1199);
 const s=startOdd(['a','b'],0,false,true);const answer=oddPuzzle(s.seed,1,1).answer;
 const submit={action:'odd-submit' as const,round:1,tile:answer,submissionId:randomUUID()};
 submitOdd(s,'a',submit,s.startsAt+1200);submitOdd(s,'a',{...submit,submissionId:randomUUID()},s.startsAt+2000);
 expect(oddView(s,s.startsAt+2000).reveal).toBeUndefined();
 submitOdd(s,'b',submit,s.startsAt+6000);advanceOdd(s,s.startsAt+6000);
 expect(s.players.map(p=>p.score)).toEqual([1440,1200]);expect(oddView(s,s.startsAt+6000).players.map(p=>p.averageResponseMs)).toEqual([1200,6000]);
 expect(s.nextAt).toBe(s.startsAt+8000);
});
it('runs v4 rooms securely, retains the code and rejects removed actions without changing player data',async()=>{
 const db=await openDatabase();let now=1800000000000;
 try{
  const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
  const ids=[randomUUID(),randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
  let s=await live.create(ids[0],{experienceVersion:4,format:'visual-memory'});
  expect(s.experienceVersion).toBe(4);expect(s.capacity).toBe(8);
  await expect(live.join(s.code,ids[1],3)).rejects.toThrow('Update');
  for(const id of ids){if(id!==ids[0])await live.join(s.code,id,4);await live.watch(s.code,id,id);await live.command(s.code,id,{action:'ready',ready:true,matchNumber:1});}
  await expect(live.command(s.code,ids[1],{action:'select-game',format:'number-memory',matchNumber:1})).rejects.toThrow('host');
  s=await live.command(s.code,ids[0],{action:'start',matchNumber:1});now=s.memory!.players[0].displayUntil;s=await live.view(s.code,ids[0]);
  await expect(live.command(s.code,ids[0],{action:'memory-retry',level:1,attempt:1,matchNumber:1})).rejects.toThrow('no longer');
  expect(s.memory!.players[0].lives).toBe(3);
  await expect(live.command(s.code,ids[0],{action:'select-game',format:'number-memory',matchNumber:1})).rejects.toThrow('lobby');
 }finally{await db.close();}
});
it('keeps every refined Mixed game bounded and equally weighted with five-second shared introductions',async()=>{
 const db=await openDatabase();let now=1800000000000;
 try{
  const games=new GameService(db.db,'http://localhost:3000',()=>now),live=new LiveService(db.db,()=>now);
  const ids=[randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
  let s=await live.create(ids[0],{experienceVersion:4,format:'mixed-battle'});
  for(const id of ids){if(id!==ids[0])await live.join(s.code,id,4);await live.watch(s.code,id,id);await live.command(s.code,id,{action:'ready',ready:true,matchNumber:1});}
  s=await live.command(s.code,ids[0],{action:'start',matchNumber:1});expect(s.mixed!.nextAt).toBe(now+5000);
  const seen=new Set<string>();
  for(let i=0;i<100&&s.status!=='completed';i++){
   if(s.mixed!.phase==='playing'){seen.add(s.mixed!.game);if(s.memory)expect(s.memory.refined).toBe(true);}
   now+=10000;s=await live.view(s.code,ids[0]);
  }
  expect([...seen]).toEqual(['counting-boxes','visual-memory','number-memory','reaction-time','odd-one-out']);expect(s.status).toBe('completed');
  expect(s.standings.every(p=>p.totalScore===500&&p.rank===1)).toBe(true);
  const code=s.code;s=await live.command(code,ids[0],{action:'rematch',matchNumber:1});expect(s.code).toBe(code);expect(s.experienceVersion).toBe(4);expect(s.matchNumber).toBe(2);
 }finally{await db.close();}
});
it('keeps eliminated spectators from blocking or lengthening perfect Visual reviews',()=>{
 const s=startMemory(['a','b','c'],0,false,true,true);
 s.players[2].phase='finished';s.players[2].lives=0;s.players[2].finishReason='eliminated';s.baseline![2].eligible=false;
 advanceMemory(s,s.startsAt);const pattern=memoryView(s).players[0].highlighted!,now=s.players[0].displayUntil;advanceMemory(s,now);
 for(const id of['a','b'])for(const tile of pattern)tapMemory(s,id,tile,now);
 advanceMemory(s,now);expect(s.reveal!.nextAt-now).toBe(2000);
 const old=s.players[2].totalMistakes;tapMemory(s,'c',0,now);expect(s.players[2].totalMistakes).toBe(old);
 advanceMemory(s,s.reveal!.nextAt);expect(s.players[0].level).toBe(2);expect(s.players[2].phase).toBe('finished');
});
it('keeps refined Odd incorrect and timed-out submissions at zero without revealing an early opponent answer',()=>{
 const s=startOdd(['a','b'],0,false,true),answer=oddPuzzle(s.seed,1,1).answer;
 submitOdd(s,'a',{action:'odd-submit',round:1,tile:(answer+1)%9,submissionId:randomUUID()},s.startsAt+100);
 expect(oddView(s,s.startsAt+100).reveal).toBeUndefined();advanceOdd(s,s.deadline);
 expect(s.players.every(p=>p.score===0)).toBe(true);expect(s.results.map(r=>r.score)).toEqual([0,0]);
 expect(oddView(s,s.deadline).players[1].averageResponseMs).toBeNull();
});
it('adapts shared Reaction feedback without changing the five-attempt contract or local measurement',async()=>{
 const {startReaction,submitReaction,advanceReaction}=await import('../apps/api/src/reaction-time.js');
 for(const penalty of[false,true]){
  const s=startReaction(['a','b'],0,false,true,true),green=s.players[0].active!.greenAt!;
  for(const p of s.players)submitReaction(s,p.playerId,{action:'reaction-submit',attempt:1,token:p.active!.token,submissionId:randomUUID(),outcome:penalty?'early':'reaction',reactionMs:penalty?null:200},green+200);
  advanceReaction(s,green+200);expect(s.sharedNextAt).toBe(green+200+(penalty?4000:2000));
 }
});

it('restores a v4 shared review and its original next-level deadline after a database restart',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'brain-refinement-'));
 let database=await openDatabase({directory:join(directory,'postgres')});
 let now=1800000000000;
 try {
  const games=new GameService(database.db,'http://localhost:3000',()=>now);
  let live=new LiveService(database.db,()=>now);
  const ids=[randomUUID(),randomUUID(),randomUUID()];for(const id of ids)await games.profile(id);
  let state=await live.create(ids[0],{experienceVersion:4,format:'number-memory'});
  for(const id of ids){
   if(id!==ids[0])await live.join(state.code,id,4);
   await live.watch(state.code,id,id);
   await live.command(state.code,id,{action:'ready',ready:true,matchNumber:1});
  }
  state=await live.command(state.code,ids[0],{action:'start',matchNumber:1});
  now=state.numberMemory!.startsAt;state=await live.view(state.code,ids[0]);
  const number=state.numberMemory!.players.find(p=>p.playerId===ids[0])!.number!;
  now=state.numberMemory!.players[0].displayUntil;
  for(const id of ids)state=await live.command(state.code,id,{action:'number-submit',level:1,answer:number,submissionId:randomUUID(),matchNumber:1});
  const reveal=state.numberMemory!.reveal!;expect(reveal.nextAt-now).toBe(2000);
  await database.close();database=await openDatabase({directory:join(directory,'postgres')});
  live=new LiveService(database.db,()=>now);now=reveal.nextAt-500;
  state=await live.view(state.code,ids[1]);
  expect(state.experienceVersion).toBe(4);expect(state.numberMemory!.reveal).toEqual(reveal);
  now=reveal.nextAt;state=await live.view(state.code,ids[0]);
  expect(state.numberMemory!.reveal).toBeUndefined();
  expect(state.numberMemory!.players.every(p=>p.level===2&&p.startsAt===reveal.nextAt+1000)).toBe(true);
 } finally {await database.close();await rm(directory,{recursive:true,force:true});}
});
