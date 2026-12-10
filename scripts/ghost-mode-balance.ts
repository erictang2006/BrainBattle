/** Replays deterministic per-round performance through the production scoring formula. */
import { becomeGhost, ghostPoints, recordGhostRound } from '../apps/api/src/ghost-mode.js';

type Player = { name: string; eliminated?: number; followup: 'perfect' | 'random' | 'stops'; winner?: true };
const scenarios: { rounds: number; players: Player[] }[] = [
  { rounds: 1, players: [
    { name: 'Simultaneous elimination A', eliminated: 1, followup: 'stops', winner: true },
    { name: 'Simultaneous elimination B', eliminated: 1, followup: 'stops', winner: true },
  ] },
  { rounds: 5, players: [
    { name: 'Early, perfect afterward', eliminated: 1, followup: 'perfect' },
    { name: 'Eliminated midway, guesses', eliminated: 3, followup: 'random' },
    { name: 'Eliminated on last turn', eliminated: 5, followup: 'stops' },
    { name: 'Sole survivor', followup: 'perfect', winner: true },
  ] },
  { rounds: 8, players: [
    { name: 'Early, perfect afterward', eliminated: 1, followup: 'perfect' },
    { name: 'Intentionally lost on turn 1, then perfect', eliminated: 1, followup: 'perfect' },
    { name: 'Matched player survives turn 1', eliminated: 2, followup: 'perfect' },
    { name: 'Skilled, eliminated midway', eliminated: 4, followup: 'perfect' },
    { name: 'Stopped after elimination', eliminated: 4, followup: 'stops' },
    { name: 'Sole survivor', followup: 'perfect', winner: true },
  ] },
  { rounds: 8, players: [
    { name: 'Early, perfect afterward', eliminated: 1, followup: 'perfect' },
    { name: 'Intentionally lost early, then guesses', eliminated: 1, followup: 'random' },
    { name: 'Early, stops answering', eliminated: 2, followup: 'stops' },
    { name: 'Skilled, eliminated midway', eliminated: 4, followup: 'perfect' },
    { name: 'Eliminated midway, guesses', eliminated: 4, followup: 'random' },
    { name: 'Late, stops answering', eliminated: 7, followup: 'stops' },
    { name: 'Simultaneous elimination A', eliminated: 8, followup: 'stops', winner: true },
    { name: 'Simultaneous elimination B', eliminated: 8, followup: 'stops', winner: true },
  ] },
];

function simulate(player: Player, rounds: number) {
  if (player.eliminated === undefined) return { name: player.name, overallWinner: true };
  const ghost = becomeGhost(player.eliminated);
  let correct = 0;
  for (let turn = player.eliminated + 1; turn <= rounds; turn++) {
    // One fixed sequence of guesses for each player, independent of elimination timing.
    const success = player.followup === 'perfect' || (player.followup === 'random' && turn % 3 === 0);
    correct += Number(success);
    recordGhostRound(ghost, turn, Number(success));
  }
  return { name: player.name, eliminated: player.eliminated, correct, opportunities: ghost.rounds,
    points: ghostPoints(ghost), overallWinner: player.winner === true };
}

for (const { rounds, players } of scenarios) {
  console.log(JSON.stringify({ size: players.length, rounds, players: players.map(p => simulate(p, rounds)) }));
}
// Extending the same subsequent performance by an earlier elimination never makes it pay.
for (let first = 1; first <= 12; first++) {
  for (let total = first + 1; total <= 16; total++) {
    for (const followup of ['perfect', 'random', 'stops'] as const) {
      const earlier = simulate({ name: '', eliminated: first, followup }, total);
      const later = simulate({ name: '', eliminated: first + 1, followup }, total);
      if ((earlier.points ?? 0) >= (later.points ?? 0)) throw new Error('Early elimination outscored survival');
    }
  }
}
