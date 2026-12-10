import type { ProgressionGate, ProgressionMode } from '@brain/shared/live';
import type { MemoryState } from './visual-memory.js';
import type { NumberState } from './number-memory.js';
import type { ReactionState } from './reaction-time.js';
import type { OddState } from './odd-one-out.js';
import type { ObjectMemoryState } from './object-memory.js';

export type ReadyBarrier = Omit<ProgressionGate, 'eligible'>;
type ProgressionState = {
  progressionMode?: ProgressionMode;
  progressionGate?: ReadyBarrier;
  memory?: MemoryState;
  numberMemory?: NumberState;
  odd?: OddState;
  reaction?: ReactionState;
  objectMemory?: ObjectMemoryState;
};
export function defaultProgression(format?: string): ProgressionMode | undefined {
  switch (format) {
    case 'counting-boxes': return 'ready';
    case 'visual-memory':
    case 'number-memory':
    case 'reaction-time':
    case 'odd-one-out':
    case 'object-memory': return 'automatic';
  }
}

function boundary(state: ProgressionState) {
  const { memory, numberMemory, odd, reaction, objectMemory } = state;
  if (memory?.reveal && !memory.reveal.final && !memory.finished) {
    const reveal = memory.reveal;
    return { turn: `memory:${reveal.level}.${reveal.attempt}`,
      eligible: memory.players.filter(p => !p.ghost && p.phase !== 'finished').map(p => p.playerId),
      minimum: 2, endAt: memory.endsAt, schedule: (at: number) => { reveal.nextAt = at; } };
  }
  if (numberMemory?.reveal && !numberMemory.finished) {
    const reveal = numberMemory.reveal;
    const survivors = numberMemory.players.filter(p => !p.ghost && p.phase !== 'finished');
    return { turn: `number:${reveal.level}`, eligible: survivors.map(p => p.playerId),
      minimum: 2, endAt: reveal.level >= 30 ? 0 : numberMemory.endsAt,
      schedule: (at: number) => { reveal.nextAt = at; } };
  }
  if (odd?.nextAt !== undefined && !odd.finished) {
    return { turn: `odd:${odd.round}`, eligible: odd.players.filter(p => !p.left).map(p => p.playerId),
      minimum: 1, endAt: null, schedule: (at: number) => { odd.nextAt = at; } };
  }
  if (reaction?.sharedNextAt !== undefined) {
    const remaining = reaction.players.filter(p => !p.finishReason);
    const attempt = remaining[0]?.attempts.length ?? 0;
    return { turn: `reaction:${attempt}`, eligible: remaining.map(p => p.playerId),
      minimum: 1, endAt: reaction.endsAt, schedule: (at: number) => { reaction.sharedNextAt = at; } };
  }
  if (objectMemory?.phase === 'review') {
    return { turn: `objects:${objectMemory.level}`,
      eligible: objectMemory.players.filter(p => p.lives > 0 && !p.left).map(p => p.playerId),
      minimum: 2, endAt: objectMemory.endsAt, schedule: (at: number) => { objectMemory.reviewUntil = at; } };
  }
}

export function openBarrier(state: ProgressionState, now: number) {
  if (state.progressionMode !== 'ready' || state.progressionGate) return;
  const next = boundary(state);
  if (!next || next.eligible.length < next.minimum || (next.endAt != null && now >= next.endAt)) return;
  state.progressionGate = { turn: next.turn, deadline: now + 60_000, ready: [] };
}

export function barrierView(state: ProgressionState): ProgressionGate | undefined {
  const gate = state.progressionGate;
  if (!gate) return;
  const next = boundary(state);
  if (!next || next.turn !== gate.turn) return;
  return { ...gate, ready: gate.ready.filter(id => next.eligible.includes(id)), eligible: next.eligible };
}

export function advanceBarrier(state: ProgressionState, now: number): 'hold' | 'release' | undefined {
  const gate = state.progressionGate;
  if (!gate) return;
  const next = boundary(state);
  if (!next || next.turn !== gate.turn) {
    delete state.progressionGate;
    return;
  }
  if (next.eligible.length < next.minimum || (next.endAt != null && now >= next.endAt)) {
    // Let each engine perform its usual survivor, forfeit, or time-limit finalization.
    next.schedule(now);
    if (state.odd && !next.eligible.length) state.odd.finished = true;
  } else {
    if (gate.countdownAt === undefined &&
        (now >= gate.deadline || next.eligible.every(id => gate.ready.includes(id))))
      gate.countdownAt = now + 3000;
    if (gate.countdownAt === undefined || now < gate.countdownAt) return 'hold';
    next.schedule(now);
  }
  delete state.progressionGate;
  return 'release';
}
