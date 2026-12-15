# Solo records

Solo play itself runs in `live_rooms`: one private room per run, with
`state.mode = 'solo'`. Before this change, nothing stored a Solo result
apart from that room's JSONB. Every personal best was a fresh scan of the
player's rooms. The app had no Solo totals, and the Profile tab's
"games played" and bests were never filled in.

## Table

Migration `0016_solo_runs.sql` adds `solo_runs`, with one row per
completed Solo run:

| Column | Meaning |
| --- | --- |
| `room_id` | The Solo room (primary key, cascades with the room) |
| `guest_id` | The player (cascades with the profile on account deletion) |
| `format` | One of the seven single games |
| `score`, `level`, `correct`, `incorrect` | What the game reports; null when the game has no such number |
| `average_ms`, `fastest_ms` | Reaction Time only |
| `round_count` | Odd One Out's chosen round count |
| `completed_at` | Server time when the run finished |

The table is private like every other table (RLS on, no grants to
`anon`/`authenticated`). `requiredMigration` is 16, so an API whose
database lacks the table refuses to report ready.

## Writing

`LiveService.mutate` records a run in the transaction that moves a Solo
room to `completed`. The insert runs in a savepoint, so a failure there
can never stop the game from finishing. A run the player left, a Reaction
Time run that ran out of time, and Mixed Battle are not recorded. Every
value comes from server state; none comes from a request body.

The migration backfills runs that finished before it existed, using the
same field choices. `tests/solo-lifecycle.test.ts` asserts that the
backfill produces exactly the rows that live play recorded. It also checks
that malformed legacy rooms are skipped and do not abort the migration.

## Reading

- `GET /api/solo/summary` returns `totalRuns`, then one entry per game
  played (`runs`, `lastPlayedAt`, `bestScore`, `bestLevel`, `bestCorrect`,
  `bestAverageMs`), then the 20 most recent runs. Types are in
  `packages/shared/src/solo.ts`.
- `GET /api/solo/active` returns the caller's newest unfinished Solo run
  touched in the last day, or `{ room: null }`.

The iOS Profile tab shows games played (from `/api/profile/summary`) and
one Solo best per game (from `/api/solo/summary`).

## Not changed

The per-game `/api/<game>/history` bests keep their current rules. For
Reaction Time, Number Memory, Visual Memory and Counting Boxes, those bests
also count Friends and Ghost runs, as `tests/ghost-mode.test.ts` expects.
The bests for the other three games, and the new Profile bests, count Solo
runs only.
