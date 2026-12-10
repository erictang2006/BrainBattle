# Counting Boxes

Current native behavior: December 3, 2026. New experience-v5 Solo/Friends rooms
use connected generator v8. Existing puzzles, async challenges and v1–v7 rooms keep their
saved geometry, scoring and clocks.

## Generation and difficulty

Every counted cube is an actual coordinate in the generated structure. Pillars
start on the floor and contain every support, with no gaps or floating cubes.
The same coordinates drive rendering, validation and the explanatory reveal.

V8 grows each new floor position from an existing edge neighbor, forming one
four-connected footprint. Diagonal-only contact never qualifies. Random frontier
growth permits branches, L shapes, concave edges and irregular outlines. Stacks
remain contiguous from the floor; the answer is exactly `puzzle.cubes.length`.
At least 75% of cubes occupy ground positions. Height stays at most two in levels
1–3 and three later. New columns touch at spacing 1, with full cube faces. A
fixed-camera visibility constraint leaves each stack top inferable. V7 and older
saved geometry are unchanged.

| Level | Grid | Cubes | Observation |
| --- | --- | --- | --- |
| 1 | 4×4 | 4–5 | 2s |
| 2 | 4×4 | 6–7 | 2s |
| 3 | 4×4 | 8–9 | 2.5s |
| 4 | 5×5 | 10–11 | 3s |
| 5 | 5×5 | 12–13 | 3s |
| 6 | 5×5 | 14–15 | 3.5s |
| 7 | 6×6 | 16–18 | 4s |
| 8 | 6×6 | 19–21 | 4s |
| 9 | 6×6 | 22–24 | 4.5s |
| 10 | 6×6 | 25–27 | 5s |
| 11+ | 6×6 through 12; 7×7 through 20; then 8×8 | 28–30 at 11, +2 per level | +0.1s per level, capped at 6s |

Counts strictly increase between levels within the bands. New random private
seeds are persisted; no client-provided seed or answer key is accepted.

## Play and shared lifecycle

Home → Practice Solo → Counting Boxes starts survival. Play with Friends creates
a 2–8-player room; Home → Join with Code joins its six-character code. The host
chooses the game in the lobby, everyone readies, then the host starts.

Observation and answer entry are separate: after viewing ends the board shows
Quick Count/Type Answer, both editing one count with a remembered preference.
Done stays above the numeric keyboard. Answer entry remains 30s. Preparation is
2s initially. Multiplayer uses a shared 3s countdown after readiness; Solo uses 1s preparation after Next Level. All players see identical geometry and
authoritative clocks. First accepted submissions are immutable.

Live reveals stay private until every active answer locks or times out. Correct
players advance; wrong/time-out players spectate. One survivor wins; equal
completed levels tie, including simultaneous elimination. Standalone safety limits
remain 30 levels/10 minutes. Solo continues until failure. Explicit leavers forfeit
placement while keeping recorded progress. Spectators never block the barrier.

In experience 12 Friends matches, gameplay elimination opens ghost play on
the next structure. Ghost answers and Ready eligibility are separate from
survivor progression. [Ghost Mode](../GHOST_MODE.md)

## Reveal and results

The original structure returns. Cubes count upward in support-first/layer order;
unaccounted cubes fade so each highlighted support is visible. Labels identify
the current layer and its count. “See each layer” expands separate ground/second/
third-layer diagrams from the exact original coordinates, laid flat for inspection.
Submitted counts, avatars, names and advance/elimination status remain visible.

The complete server-scheduled count animation lasts
`clamp(cubeCount × 100ms, 1200ms, 3500ms)`. New standalone runs have no Skip action;
Ready/Next Level is pinned above the bottom safe area and appears only after the local reveal finishes and the server's
minimum reveal time has elapsed. Backgrounding cannot skip that reveal. Reduce
Motion may display the final count immediately, but cannot bypass server readiness.

Surviving multiplayer players press **Ready for Next Level**. Everyone sees the
same ready count; spectators do not participate. All survivors ready schedules one
shared 3s countdown, then the next puzzle starts together. Duplicate/stale Ready
commands cannot reschedule it. Ready resets per level. Reconnect restores the
existing barrier and clocks. A visible 30s ready deadline warns players that
inactivity leaves the match; unready players explicitly forfeit on expiry, retain
recorded progress and never get silently marked ready. Remaining ready survivors
continue, or the last survivor wins. Existing 30-level/10-minute safety caps remain.

Solo waits for **Next Level** without a readiness counter or a 30s ready timeout.
Final results remain visible, with an inspectable Review the count disclosure.
Same-code rematches archive prior results and retain eligible members.

Mixed Battle uses one connected v8 puzzle in new v5 rooms and keeps bounded
automatic progression: animation + 5s review, then its existing next-game flow.
It does not acquire a mandatory Ready barrier. Other games' readiness is unchanged.

## Compatibility and integrity

| Saved version | Retained format |
| --- | --- |
| v1/v2 | Fixed timed rounds and original scoring |
| v3/v4 | Five/ten-round solo/async/live; untimed answers; speed points |
| v5 | Experience-v2 survival, earlier grids/clocks, 4s review |
| v6 | Experience-v3 survival; 8s minimum review, optional survivor Ready, 14s automatic fallback |
| v7 | Experience-v4 outward structures and automatic animation + review |
| v8 | Experience-v5 connected geometry; standalone Ready/Next Level; automatic Mixed |

Do not rebalance a published version in place. Async APIs and historical invitation
links remain supported even though new async creation is hidden in native Home.
Their point totals/ranking rules are distinct from survival's completed levels.

The server owns seeds, deadlines, submissions, standings and winners. Personalized
snapshots withhold unfinished answers. Public viewing geometry can necessarily be
counted by a modified client; server attempt restrictions still apply. Native
uncertain submissions retain the captured count/UUID, including across relaunch.
Backgrounding hides geometry; reconnect restores the original phase and clocks.
Legacy untimed rooms retain their explicit offline-forfeit continuation flow.

## Source and verification

- Rules: `packages/games/src/counting-boxes.ts` (v7), `index.ts` (older versions).
- Survival/lifecycle: `apps/api/src/box-survival.ts`, `live-service.ts`.
- Native geometry/reveal: `Games/CountingBoxes/CubeSceneView.swift`; live controls:
  `Live/LiveViews.swift`, `LiveRoomModel.swift`; legacy async: `Views/MatchView.swift`.
- Regression: `tests/refinement.test.ts`, `overhaul.test.ts`, existing live/async tests;
  native `RefinementTests`, `RefinementUITests` and existing game tests.

See [current verification and local two-Simulator steps](../../apps/ios/MULTIPLAYER_POLISH.md)
and [native setup](../../apps/ios/README.md). No new gameplay migration is required.
Render must receive the matching API before a rebuilt TestFlight client is shared.
Existing migrations 0003/0004 and the separate avatar migration remain applicable;
no player data, credentials or room codes are reset.
