# Odd One Out

Current native behavior includes the experience-v10 formats. Solo, Friends (2–8), and Mixed Battle
are implemented locally. Hosted use requires the matching API and native build.

## Play and scoring

Tap the only different tile. Seeded grids contain one distinct glyph/rotation
and otherwise identical descriptors. Shapes, symbols, letters, expressions and
orientations avoid color-only distinctions. Seeds and future answers stay private.

New experience-v4 runs use scoring v2:

`correct ? 1000 + floor(500 × clamp(1 − elapsedMs / timeLimitMs, 0, 1)) : 0`

The server measures first accepted receipt from the scheduled shared start; clients
cannot supply elapsed time, points or correctness. Wrong/missed/forfeited answers
score zero. Each correct answer has a large base plus a smooth speed bonus. Total
points determine rank; this formula does not impose a separate correctness-first
ranking across the whole match. Exact totals tie; explicit forfeits rank behind
eligible players. Saved v1 rooms retain their original maximum 199-point bonus.

One accepted answer per round is immutable. Commands include round and match number;
room locks reject duplicate scoring and stale rematch packets. The native client
locks the selection immediately and retains its UUID for uncertain retries.

## Solo and live

Saved legacy Solo runs start with three hearts: wrong/time-out costs one heart and retries the
same difficulty with a new puzzle. Correct advances; zero hearts or level 30 ends
the run. Grid progression remains 3×3 (1–2), 4×4 (3–5), 5×5 (6–10), 6×6 (11–30).
The limit starts at 10s and shrinks 0.4s per level to 4s. Existing best/history
records and internal difficulty are preserved.

New v10 Solo and Friends matches have 5, 10, 15, or 20 rounds. The default is 10.
Solo remembers its selection and keeps the level after a wrong answer. Fixed
formats run to their selected count and track separate Solo personal bests.
Friends uses the same difficulty step of three levels per round, starting at
level 1. The host can change the count before Start and this resets Ready.
Same-game replay keeps the selection. Switching away and back resets it to 10.
Old Friends rooms and Mixed Battle retain five shared rounds. Everyone
remains eligible regardless of mistakes. All grids, starts and deadlines agree.
Correctness, points and outlined answers stay hidden until everyone locks or the
deadline expires. V4 preparation is 1s; review is 2s if everyone is correct, 4s
otherwise. Legacy rooms retain their saved 1.8s feedback and preparation.

Feedback shows points and response time. Final results show winner/tie, avatars,
names, total points, correct answers out of rounds, average response time and
rankings. The average includes settled submitted answers (correct or wrong), and
excludes missed/forfeited rounds. Ambiguous “Level 13 reached” text is removed.
Finals persist until an explicit action; same-code rematches archive prior results.

Mixed retains the same five-round challenge and equal placement normalization;
the larger raw bonus does not increase this game's weight.

## Recovery and accessibility

State, deadlines and history use the existing locked `live_rooms` JSON aggregate.
Reconnection restores the current phase without a fresh clock. Backgrounding hides
the grid; unanswered rounds time out. Server recovery finalizes unattended rounds.
Native result sharing, dark/light colors, row/column VoiceOver labels, minimum
44-point tiles and Reduce Motion are retained. No schema migration is added.

See [multiplayer verification and two-Simulator setup](../../apps/ios/MULTIPLAYER_POLISH.md)
for current executed checks and limitations. The isolated legacy game fixture is
`node --import tsx scripts/odd-one-out-fixture.ts` on 4021. Current v4 UI tests use
`multiplayer-fixture.ts` on 4024/4025, without loading `.env` or player data.
