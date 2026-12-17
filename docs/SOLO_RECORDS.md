# Solo records

Each Solo run has one private room in `live_rooms`. The server owns the
room, records eligible results and returns statistics for the signed-in
guest.

## Table

Migration `0016_solo_runs.sql` adds `solo_runs`, with one row per
eligible completed Solo run.

| Column | Meaning |
| --- | --- |
| `room_id` | The Solo room (primary key, cascades with the room) |
| `guest_id` | The player (cascades with the profile on account deletion) |
| `format` | One of the seven single games |
| `score`, `level`, `correct`, `incorrect` | Server result, or null when the metric does not apply |
| `average_ms`, `fastest_ms` | Reaction Time only |
| `round_count` | Odd One Out's chosen round count |
| `completed_at` | Server time when the run finished |

The table is private like every other table (RLS on, no grants to
`anon`/`authenticated`). `requiredMigration` is 16, so an API whose
database lacks the table refuses to report ready.

## Recording and recovery

The transaction that completes the room inserts the result in a savepoint.
The room ID is the idempotency key. A player who leaves, a Reaction Time
run that expires, and Mixed Battle do not qualify.

If the insert fails, the transaction saves the original completion time and
retry deadline in private room state. The existing bounded room scheduler
uses the indexed next wake time and retries after one second, doubling the
delay up to five minutes. Retries survive a service restart and stop on
success, room deletion, or a day after the run finished. Each failure logs
`Solo run record deferred: <code>`; giving up logs
`Solo run record dropped after retries: <code>`.
Investigate database access or schema errors if these continue. Statistics
may lag during recovery. This mechanism requires a successful room commit.

Migration 0016 uses the last room update as an estimate when no original
finish time exists. It checks types and ranges before converting JSON
numbers, omits malformed optional metrics and skips ambiguous or incomplete
results. Replay preserves existing records and leaves source rooms intact.
Verify the journal and compare eligible rooms against recorded IDs after
the switch, including any rooms completed by an old API during rollout.

## Profile and resume

- `GET /api/solo/summary` returns a total, the 20 newest results and
  statistics grouped by game and round count. Odd One Out has distinct
  5, 10, 15 and 20-round records. A null length keeps legacy runs separate.
- `GET /api/profile/summary` retains the existing games-played total
  (including ongoing games), and adds completed live Friends matches and
  the subset with at least one settled ghost turn for this player.
  Forfeited players receive no Ghost Mode credit. Never add the ghost
  count to the Friends count.
- The Profile records are Solo only. Existing per-game history keeps
  combined Solo and Friends records for Counting Boxes, Visual Memory,
  Number Memory and Reaction Time. Ghost points remain a separate
  multiplayer result. The other three games show Solo bests.
- `GET /api/solo/active` finds the caller's newest running Solo room
  touched in the last day. Home prefers a valid local run or a retained
  Quick Math or Object Memory result. Otherwise it revalidates the server
  candidate against a live snapshot before offering Resume Solo Game.
  A saved Friends room can coexist with a Solo run.
