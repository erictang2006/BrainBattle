/** Private, persisted with the game runner. Only the derived points are sent to clients. */
export type Ghost = { eliminatedTurn: number; rounds: number; accuracy: number };
export type GhostRunner = { playerId: string; ghost?: Ghost };

export function becomeGhost(turn: number): Ghost {
  return { eliminatedTurn: turn, rounds: 0, accuracy: 0 };
}

export function recordGhostRound(ghost: Ghost, turn: number, correct: number, possible = 1) {
  if (turn <= ghost.eliminatedTurn + ghost.rounds) return;
  ghost.rounds = turn - ghost.eliminatedTurn;
  ghost.accuracy += Math.round(1000 * Math.max(0, correct) / possible);
}

export function ghostPoints(ghost: Ghost) {
  return 80 * (ghost.eliminatedTurn - 1) + Math.round(ghost.accuracy / (5 * (ghost.rounds + 2)));
}
