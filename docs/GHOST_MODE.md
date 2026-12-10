# Ghost Mode

Ghost Mode is on by default in new experience 12 Friends matches for Counting
Boxes, Visual Memory, Number Memory, and Object Memory. Elimination moves a
player into the ghost competition for the rest of that match. The same player
can answer the shared puzzles while their windows remain open. Ghosts have
unlimited lives and advance with the survivors. Their answers and readiness
never enter the conditions that settle a level, change difficulty, or end a
match.

Reaction Time, Odd One Out, Quick Math, Mixed Battle, and Solo Practice use
their existing game rules.

## Server rules and persistence

The four engines share a persisted ghost record in the existing live-room JSONB
runner. That record holds the elimination turn, settled ghost opportunities,
and accumulated normalized accuracy. There is no schema change. The API
derives `ghostPoints`, placement and final `topGhost` recognition
from that state. Clients keep sending the existing authenticated,
match-tagged commands. The room transaction uses the existing locks, checks
membership and moderation, advances the clock, and validates the current
turn before accepting an answer. A valid retry changes neither the answer
nor the score. Hidden puzzle data uses the existing phase-gated projections.

An ordinary gameplay miss, including a missed answer window that costs a life,
can cause elimination. Leaving, a readiness forfeit, a safety removal,
account deletion, or a lobby kick cannot grant the ghost role. Temporary
disconnects preserve membership and restore the server's current turn and
ghost points. Former ghosts who forfeit appear with the other forfeits. A
same-code rematch archives the settled result and starts with fresh runners.
The exclusions imposed by lobby kicks still apply to that room. Taking over as
host grants the same lobby controls to a living player or a ghost.

Versions 11 and earlier retain spectator behavior in their saved rooms and
rematches. Experience 12 requires a compatible client for join, view,
watch and commands. The update prompt applies throughout the room so a host
can change games between matches without stranding part of the roster. A
version 12 client can still play in an older room. A prior-version HTTP and
Socket.IO capability handshake is covered locally. The signed prior iOS
binary remains part of device verification.

## Scoring and placement

For a player eliminated on shared turn `e`, let `r` be the number of
subsequent settled turns and `q` be the sum of turn accuracy, with each
turn's accuracy rounded to thousandths before accumulation.

```text
ghost points = 80 × (e − 1) + round(200 × q / (r + 2))
```

A shared Visual Memory attempt counts as a turn, including a retry at the
same level. The other three games count levels. Each later available turn
contributes to the denominator. An unanswered puzzle adds zero accuracy.
A partial Visual or Object Memory submission can earn partial credit when
the survivors close the window. Points update when the turn settles, so
accuracy remains private during play.

The two initial zero-weight opportunities in the denominator reduce the
reward for one lucky guess. The accuracy bonus approaches 200 points for
consistent play. One additional ghost opportunity adds at most 67 points.
Surviving that same turn earns 80, so intentionally dropping a turn cannot
improve the player's score if subsequent performance stays the same. A
strong ghost can still pass a ghost who survived a little longer and
answered few subsequent puzzles. A long survival lead takes more than
accuracy alone to overcome. Survival credit carries forward the shared
progress reached while alive. Accuracy uses the current puzzle's own number
of targets or prompts. An additional difficulty multiplier would make the
value of surviving a turn depend on which puzzle happens to come next.

Survivors retain each engine's placement rules. Ghosts follow them by
points, then by later elimination turn, then by original roster order.
If the final survivors fall together, their original game rules resolve the
overall win or tie. Earlier ghosts stay below that final cohort. The
highest-placed eligible ghost with positive ghost accuracy earns Top Ghost
at final results. Players who share the overall win stay in the overall
outcome.

### Deterministic scoring simulations

Run `node --import tsx scripts/ghost-mode-balance.ts`. The fixture applies
the production formula to a fixed sequence of correct, incorrect, and
missing answers, then compares pairs of otherwise identical early and
later eliminations over a range of match lengths. Engine tests separately
exercise actual puzzles and authoritative progression.

| Players | Turns | Representative ghost outcomes |
| --- | ---: | --- |
| 2 | 1 | Simultaneous elimination yields the existing shared win. Both have 0 ghost points and no subsequent opportunity. |
| 4 | 5 | Early and perfect afterward 133, midway guesser 160, last-turn elimination 320. The sole survivor wins. |
| 6 | 8 | Intentional first-turn loss followed by seven correct answers earns 156. Surviving one more turn and then answering six correctly earns 230. The skilled midway ghost earns 373, compared with 240 for a ghost who stops at that same turn. |
| 8 | 8 | The early perfect ghost scores 156, the early guesser 44, and the early inactive ghost 80. Midway perfect and guessing players score 373 and 273. A late inactive ghost earns 480. The final two fall together and tie under the original rules. |

## Game behavior and native UI

| Game | Ghost input and accuracy | Survivor rules |
| --- | --- | --- |
| Counting Boxes | The same timed 3D structure, Quick Count and typed input, plus the same round reveal. Accuracy is 1 for the exact count and 0 otherwise. | Only survivor answers settle the level or advance lives. Only survivors can Ready. |
| Visual Memory | The same phased grid, tile flips, sounds and shakes. Accuracy is `max(0, correct tiles − wrong tiles) / target tiles`. Ghost mistakes never spend a heart or lock the grid. | Only survivor performance sets the next level, retry, and review timing. Same-turn ghost tile feedback and completion use the existing private receipt path. |
| Number Memory | The same number, study timing, answer input, and per-digit review. Accuracy is 1 for an exact string and 0 otherwise. | Ghosts have no effect on the next number length, delivery allowance, or review timing. |
| Object Memory | The same study artwork and remaining recognition prompts. Accuracy is correct recognitions divided by all prompts in each full level played as a ghost. | Only survivor prompts and the original loss-of-life feedback govern review or completion. Ghost feedback and pending prompts never extend the level. |

Native results show survivors, ghosts, and any forfeits with their server
placements. A small ghost silhouette and text identify ghost points in
both themes, alongside preset avatars and the original game metrics.
The elimination notice appears for two seconds during settled play and
offers no blocking control. A resuming player enters the current phase and
keeps the badge. Study, game-color palettes, replay, changing games and
returning Home follow their existing flows.

## Visual Memory benchmark

Run `node --import tsx scripts/ghost-mode-performance.ts`. The fixture uses
an in-memory PGlite database, a fake gameplay clock, real loopback Socket.IO,
five measured turns, three batched commands per answering player per turn,
and 110 ms of added round-trip delay. The baseline runs version 11 with the
same eliminated roster positions as spectators. Version 12 answers with
all ghosts. Ghost batches are scheduled slightly ahead of survivor batches
so the fixture exercises terminal receipts while the phase is open. In the
three-room run the rooms are active concurrently.

Each cell gives v11 → v12. Post-transaction acknowledgement and all Socket.IO
work contribute to the client p95. The database column includes transaction
entry, auth and row locking, roster reads, serialization, persistence, and
commit. The engine column covers the command, progression and the server's
snapshot construction. Both timing columns are means per command. JSON byte
counts exclude WebSocket framing.

| Roster | Survivor ACK p95 ms | Database and transaction ms | Engine and projection ms | Server command ms | Full state bytes | Private tile ACK bytes | Full-state events |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 survivors | 151.10 → 152.82 | 1.94 → 1.92 | 0.24 → 0.24 | 2.17 → 2.15 | 5,999 → 5,999 | 456 → 456 | 320 → 320 |
| 4 survivors, 4 eliminated | 137.23 → 136.92 | 2.39 → 1.95 | 0.30 → 0.25 | 2.70 → 2.20 | 6,264 → 6,223 | 455 → 490 | 160 → 160 |
| 2 survivors, 6 eliminated | 127.97 → 133.75 | 2.98 → 1.92 | 0.38 → 0.25 | 3.37 → 2.16 | 6,604 → 6,541 | 455 → 503 | 80 → 80 |
| Three simultaneous rooms, one of each roster | 161.65 → 170.95 | 1.48 → 1.23 | 0.17 → 0.14 | 1.65 → 1.37 | 6,161 → 6,141 | 455 → 486 | 560 → 560 |

The largest observed survivor p95 increase was 9.3 ms in the three-room
fixture with 150 additional ghost commands. Full-state fan-out was unchanged.
Private ACK means include terminal ghost receipts, with their extra
feedback fields. This measures one local run and simulated delay. Production
PostgreSQL latency, Wi-Fi/cellular jitter, and rendering on older devices
can differ.

## Changed files

| Area | Files |
| --- | --- |
| Authoritative game rules | `apps/api/src/ghost-mode.ts`, `box-survival.ts`, `visual-memory.ts`, `number-memory.ts`, `object-memory.ts`, `progression.ts` |
| Room and transport | `apps/api/src/live-service.ts`, `app.ts`, plus `packages/shared/src/live.ts` and `object-memory.ts` |
| Native room | `apps/ios/BrainBattle/Live/LiveModels.swift`, `LiveRoomModel.swift`, `LiveViews.swift` |
| Native presentation | `apps/ios/BrainBattle/Design/ResultsComponents.swift`, `Games/VisualMemory/VisualMemoryModels.swift`, `Games/VisualMemory/VisualMemoryViews.swift`, `Games/NumberMemory/NumberMemoryViews.swift`, `Games/ObjectMemory/ObjectMemoryModels.swift`, `Games/ObjectMemory/ObjectMemoryViews.swift` |
| Tests and simulations | `tests/ghost-mode.test.ts`, `apps/ios/BrainBattleTests/VisualMemoryTests.swift`, `scripts/ghost-mode-balance.ts`, `scripts/ghost-mode-performance.ts` |
| Guides | `docs/GHOST_MODE.md`, `docs/minigames/COUNTING_BOXES.md`, `NUMBER_MEMORY.md`, `OBJECT_MEMORY.md`, `apps/ios/NEW_GAME_UI_GUIDE.md`, `apps/ios/VISUAL_MEMORY.md` |

## Verification

The existing room JSONB format stores the new optional fields. The change
requires zero database migrations. A compatible backend must be available
before distributing the v12 app.

- TypeScript and 327 Vitest tests passed across 35 files. The 12 Ghost Mode
  tests also passed against disposable PostgreSQL 17 with the current
  migration history.
- The local production-mode web build and all eight Chrome regressions
  passed. Gitleaks found no secrets in the working source and npm audit
  reported zero advisories.
- Swift sources parsed, the Xcode project passed plist lint, and the
  macOS-adapted Swift sources typechecked. A local model smoke test passed
  ghost decoding, input eligibility, private receipt handling, and
  reconnection presentation.

Full Xcode and Simulator were unavailable on the development Mac. On an
Xcode-equipped Mac, run the BrainBattle unit and UI tests. With two and eight
separate guests, verify all four games under both themes, one actual v11 build,
VoiceOver, large Dynamic Type, Reduce Motion, timing on a delayed network,
background/foreground reconnects, Home and resume, host transfer, and
same-code replay. Capture the elimination notice, active ghost play,
survivor/ghost rankings and Top Ghost results.
