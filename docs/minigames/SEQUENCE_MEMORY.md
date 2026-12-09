# Sequence Memory

**Status: planned / Coming Soon.** Checked against the local repository on
November 14, 2026. The native Games screen lists Sequence Memory with a grid icon
and Coming Soon label. There is no playable engine, native sequence input view,
dedicated server contract or game-specific regression suite.

Sequence Memory is its own planned mini-game. This guide does not document or
change the separately maintained Visual Memory game.

## Existing code and reusable foundation

The placeholder lives in
[`HomeView.swift`](../../apps/ios/BrainBattle/Views/HomeView.swift). The Counting
Boxes registry and match creation contracts currently describe cube puzzles and
numeric answers; they cannot directly validate an ordered sequence.

Existing guest sessions, Keychain storage, native HTTP services, live rooms,
invitations, saved attempts, results and rematches can support a later extension.
The engine, public puzzle type, answer type, validators and native gameplay still
need to be implemented for this game.

## Proposed experience — not implemented

Show an ordered series of highlighted targets and ask the player to reproduce
the sequence after playback ends. The defining property is **order**: tapping
the right targets in the wrong order would not be a correct response under this
proposal.

A provisional round flow:

1. Show the target layout and start instructions.
2. Play the sequence with clearly separated highlights.
3. Remove the highlights and enable response entry.
4. Record the ordered taps without exposing the expected sequence.
5. Submit/finalize according to the selected rules.
6. Reveal permitted feedback, award server-computed points and advance.

Retain the pastel design and large touch targets. Support Reduce Motion while
keeping the sequence distinguishable. Use cues beyond color alone. Input should
stay disabled during playback so players cannot enter or buffer an answer early.

## Rules that still need decisions

| Decision                                         | Current state                 |
| ------------------------------------------------ | ----------------------------- |
| Game identifier / initial rules version          | Not registered                |
| Layout dimensions and target identifiers         | Not specified                 |
| Sequence length by difficulty                    | Not specified                 |
| Repeated targets and consecutive-repeat rules    | Not specified                 |
| Highlight duration and gaps                      | Not specified                 |
| Answer timeout and maximum input length          | Not specified                 |
| Auto-submit versus explicit Done                 | Not specified                 |
| Mistakes, correction, retries and partial credit | Not specified                 |
| Score formula and speed weighting                | Not specified                 |
| Five-/ten-round or mixed-game scheduling         | Not implemented for this game |

Do not infer these rules from Counting Boxes or another mini-game. They need a
separate published version before saved matches depend on them.

## Generation and answer integrity

The server should generate and persist a private seed with the game/rules
version, then validate the ordered response. A public target identifier is not a
score, player identity or trusted validation result.

The playback protocol requires care: the client must receive enough information
to display each cue, and a modified client can record what it receives. Server
authority does not make a displayed sequence unknowable to that client.

- Separate playback state from answer-entry state. Do not return an explicit
  answer key to players who have not earned access to feedback.
- Decide whether playback is streamed or sent as a scheduled sequence, and
  document its privacy and synchronization limits.
- Validate target bounds, response length, order and attempt identity on the
  server. Compute points there; never trust a submitted score or winner.
- Define how a refresh or reconnect resumes playback without granting extra
  scored attempts or resetting a deadline.
- In live modes, withhold solution feedback until the required players have
  finalized, so an early submitter cannot obtain the shared answer.
- Async participants should receive the same versioned puzzle, with independent
  persisted timing if that mode is adopted.

## Suggested implementation sequence

1. Agree on the sequence rules, input/retry policy and scoring.
2. Add a deterministic pure engine and versioned puzzle/answer DTOs.
3. Extend shared validation and authenticated server attempt orchestration.
4. Build reusable SwiftUI target, playback and ordered-response components.
5. Complete one mode through feedback, final results and rematch before adding
   other multiplayer flows.

Keep changes additive. Do not replace the existing game registry or modify
Counting Boxes match history to accommodate a new answer shape.

## Required future tests

- Seed determinism and sequence-generation bounds.
- Repeated targets, exact ordered matches and wrong-order responses.
- Playback input locking and the playback-to-answer boundary.
- Wrong-length, invalid-target, empty and oversized responses.
- Duplicate submissions, concurrent retries and unauthorized players.
- Saved timing across refresh, reconnect, backgrounding and server restart.
- Feedback privacy, cumulative scoring and final-round progression.
- Reduce Motion, readable cues and supported iPhone sizes.

There are no Sequence Memory-specific test commands yet. Existing shared tests
do not establish that this proposed game works. See the
[guide index](README.md) and [Counting Boxes guide](COUNTING_BOXES.md) for the
implemented architecture. Writing this guide does not implement or deploy the
game.
