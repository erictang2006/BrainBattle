# Multiplayer experience polish

## Experience v9 and Object Memory

New v9 Friends rooms can select Object Memory and play it as the seventh Mixed Battle stage. Study and the next-level countdown are shared, and recognition turns are independent. The two-level Mixed format is capped at 60 seconds after the stage is created and uses the same placement weighting as other stages. V8 rooms keep six stages and v7 and earlier rooms keep five. See the [Object Memory specification](../../docs/minigames/OBJECT_MEMORY.md).

## Experience v8 and Quick Math

New v8 Friends rooms can select Quick Math and keep the same code when replaying or switching. Quick Math is an independent 30-second sprint after a shared three-second countdown. In v8 Mixed Battle it is the sixth stage, with the same placement-point weighting as the five existing stages. Older saved Mixed Battle rooms retain the original five-stage lineup described below. Prior clients get an update message for v8 rooms. See the [Quick Math spec](../../docs/minigames/QUICK_MATH.md) for eligibility, timing, and local test results.


Historical baseline implementation: November 24, 2026. Local changes only; nothing is
committed, pushed, deployed to Render or uploaded to TestFlight automatically.

## December 9 responsiveness and room continuity

Current Friends rooms and new Visual Memory and Number Memory runs use experience
version 6. Existing rooms keep their stored timing and scoring. Older clients
receive an update prompt when joining a v6 room. Ship the matching API before
distributing a v6 native build. No schema migration is required.

- Visual Memory batches ordered tile selections without delaying local feedback.
  The last finisher starts one shared three-second countdown while tile feedback
  completes. Earlier finishers see who is playing and how many have finished.
  For a continuing shared round, the scheduled gap from the last tile to the next
  pattern is 3.0 seconds. The v5 schedule was 7.15 seconds before any network or
  scheduler overhead.
- Number Memory starts the display clock at server release and allows up to
  1.25 seconds for delivery. A local absolute cutoff preserves the nominal
  digits-plus-one window within that allowance. The app reuses the cutoff after
  a disconnect or relaunch. [Number Memory timing](../../docs/minigames/NUMBER_MEMORY.md#memorization-timing)
- The bottom of results shows **Play Again**, **Choose Another Game**, and
  **Leave Room** as applicable. Choosing a game opens the next lobby atomically
  on the existing code. The server archives the completed match and advances the
  match number in the same transaction. Remaining members keep their avatars
  and identities, and readiness resets. Guests can finish reviewing results
  before returning to the new lobby. Leaving transfers the host if necessary.
  A finished room whose members all leave retains its result in history.

The local Socket.IO fixtures use delays of up to 160 ms before a send and 420 ms
before handling its acknowledgment. They exercise reordered and duplicate
prefixes, heart loss, disconnection and reconnection, and stale matches. The
Number Memory fixture delays server release by 875 ms and puzzle processing by
380 ms. The room fixture finishes and cycles through all five games and Mixed
Battle, replays one game, and verifies the code, roster, host succession and
archives. See `tests/room-responsiveness.test.ts`.

Verify native layout and actual rendering on small and large iPhones. On the
smaller phone, check that the next-game actions are visible above the home
indicator and that the Number Memory keyboard leaves Submit reachable for short
and long entries. On two devices, verify the last tile's flip and wrong-tile
shake under latency, the synchronized countdown, the offline waiting status, and
number visibility during reconnect. Verify a prior signed TestFlight client on
staging before rollout.

## December 3 follow-up — historical

That release introduced experience version 5.
Existing v1–v4 records, room codes, profiles, avatars and history retain saved rules.

- Home keeps its header/tabs and two primary choices. Play with Friends adds Create
  a room and removes the redundant small icon; Join with Code is a secondary lavender pill.
- Counting Boxes v8 grows one edge-connected, physically supported structure.
  Wider difficulty bands and exact geometry/count/reveal remain consistent.
- Standalone Counting Boxes completes its unskippable reveal, then pins Ready for
  Next Level at the bottom. Only survivors count. Everyone ready schedules one 3s
  shared countdown; duplicate/stale Ready cannot reschedule. A visible 30s deadline
  forfeits inactive players explicitly rather than silently marking them ready.
  Solo uses Next Level; Mixed keeps bounded automatic progression.
- Visual Memory uses silent synchronized 350ms/full-duration/250ms pattern fades.
  Mint correct tiles have no symbols; pink incorrect tiles keep an X and a 0.26s,
  up-to-6pt individual shake. Reduce Motion substitutes opacity feedback.
- Completion is authoritative immediately. A 1.15s final-board window precedes a
  separate fixed 5s review for every Visual outcome. The native board retains its
  identity so the final flip finishes, with an additional local hold for delayed ACKs.
- Five original synthesized sounds cover flip, correct, wrong, heart loss and
  completion. Sound Effects in Edit Profile defaults on and persists locally.
  Scoped playback, event deduplication and bounded voices prevent inappropriate
  replay/overlap; leaving/backgrounding stops it. Physical-phone audio needs listening checks.

Number Memory, Reaction Time and Odd One Out retain their prior rules/pacing.
Mixed remains five equally weighted bounded stages. No new schema migration,
production configuration or dependency is added. Deploy the API to Render before
shipping the new native TestFlight build; neither is done automatically.

See [Counting Boxes](../../docs/minigames/COUNTING_BOXES.md) and
[Visual Memory](VISUAL_MEMORY.md) for current details. The November 24 sections that follow
are historical baseline behavior and tests, including their former automatic cube
and adaptive Visual review policies.

### Follow-up verification executed locally

- Backend: 157/158 passed in the final full run; one Mixed Battle database setup
  exceeded the 30s hook timeout. All seven Mixed Battle tests passed on immediate
  isolated rerun. There were no assertion failures in those runs.
- All ten new follow-up tests passed, including 3,000 generated structures,
  eight-survivor readiness, stale/duplicate submissions, fixed Visual review
  clocks, heart loss, early/last completion, all five Mixed stages, same-code
  rematch and a real database restart during the Ready barrier.
- Native: 68 selected unit/integration tests passed, including two real Socket.IO
  clients completing Visual Memory at different times. Pixel, shake and generated
  audio-buffer checks passed. TypeScript checks, Simulator test build and unsigned
  device Release build passed.
- Simulator UI: two-player Counting Boxes reveal → Ready → next level → final
  results → same-code rematch passed. Home/audio-preference persistence across
  relaunch and Join with Code passed. Visual Memory perfect and mistake rounds
  both reached shared review and advanced correctly. The three focused native
  mint/shake/audio-buffer tests also passed again on the final source build.
  Home and pinned Ready screenshots were visually inspected.

Remaining manual validation: real-phone sound quality, silent switch, music mixing
and interruption behavior; two physical devices across network/background changes;
and the complete native five-stage Mixed Battle experience. The broader automated
UI batch has encountered Simulator Accessibility initialization and idle-wait
failures, so it is not reported as passing. Hosted Render/Supabase and TestFlight
were not changed or tested by deployment.

## November 24 baseline — historical

## Home, rooms and results

Home emphasizes Play with Friends, a small Join with Code action, and Practice
Solo. Recent Battles is removed from Home; Profile → Match History retains saved
history and bests. Return to Room appears only after validating a saved active
lobby/running membership, never a completed or forfeited room.

Creating reserves the existing six-character code immediately. New rooms support
2–8 people without a 1v1/Party selector. Home → Join with Code offers entry/Paste,
normalizes lowercase/whitespace and opens the existing lobby without asking for
a game. Invalid, expired, full and incompatible-room errors remain explicit.
Switching from an active room requires an explicit leave/switch choice.

Copy Code copies only six characters and briefly confirms. Share Invite opens the
native share sheet with `Join my Brain Battle room! 🎮` and `Code: ABC123` on the
next line. Existing native room links and old shared text remain parseable; no new
link system is added.

Only the host can open Choose a Game from the lobby. It reuses the Games tab's
artwork/cards, marks the current game, updates shared state, resets readiness and
dismisses directly. No tab bar or extra confirmation is shown. Nonhosts see a
passive game card; the server rejects nonhost/in-progress changes. All five games
and Mixed Battle are available. The lobby retains avatars, connection/ready states,
clear Start eligibility and protection against duplicate starts.

Final rankings remain visible until an explicit action. Tie headings distinguish a shared win from other players tying for first. The host can prepare the
next match in the same code; each guest retains the previous final screen until
Return to Room. Rematch archives the result transactionally before resetting the
room and retains eligible members. Match-number tags reject stale submissions.
Offline-host recovery and explicit host departure transfer controls safely.

## Automatic shared progression

The server locks every active submission before revealing, persists one results
deadline, and schedules the next level for everyone. Spectators never hold the
barrier. Reconnect/background recovery restores the current phase and clocks.
Ready is used in the initial/rematch lobby, not after ordinary v4 levels.

| Game/event | Shared review in new rooms |
| --- | --- |
| Number Memory, everyone correct | 2s |
| Number Memory, failure/time-out/elimination | 6s |
| Visual Memory, perfect / mistakes / heart loss or elimination | 2s / 4s / 6s |
| Reaction Time, all valid / penalty or interruption | 2s / 4s |
| Odd One Out, all correct / mistake or miss | 2s / 4s |
| Counting Boxes | Full 1.2–3.5s count animation, then 5s review (Solo 2s) |
| Mixed Battle, next mini-game introduction | 5s |

An integrated countdown signals the next level. Normal next-level preparation is
1s; initial cube preparation is 2s. Reaction retains its 2.5s scheduling lead for clock/presentation readiness. Final results do not automatically advance. New v4 Solo cube runs open their final screen after the animation + 2s review, then wait for explicit replay.
Number Memory keeps positional green/red/missing/extra-digit comparisons private
until the shared answer phase closes. Counting Boxes v7 uses wider readable,
fully supported structures and exact layer diagrams. Visual Memory removes manual
heart retry, preserves three distinct wrong tiles per heart, and uses upright
native symbols with responsive 0.36s two-face flips/Reduce Motion. Odd One Out
adds a smooth maximum 500-point speed bonus to the 1,000-point correct base and
shows points, correct answers and settled response averages. See individual guides.

## Mixed Battle

All playable mini-games participate in this fixed order:

| Stage | Bounded format |
| --- | --- |
| Counting Boxes | One v7 puzzle; 30s answer window |
| Visual Memory | Three-heart shared progression; 45s play window |
| Number Memory | Shared one-mistake elimination; 45s play window |
| Reaction Time | Five synchronized attempts; 60s play window |
| Odd One Out | Five synchronized rounds |

Shared results finish before the next stage. Other stages show the updated
leaderboard for 4s; the cube stage allows its animation + 5s review. The next
introduction is 5s. Stage participation resets so local elimination does not end
the whole Mixed Battle. Early finishers see remaining players and bounded waiting.
Sequence Memory remains unimplemented and is excluded.

For a frozen roster of N, placement R awards `100 × (N − R)` points per game.
Competition ties share points and skip subsequent places. Thus every game has the
same maximum, independent of raw scores or rounds. Forfeits retain earlier points
and earn zero later. Overall equal totals tie. Active raw points are not added
prematurely. Larger Odd One Out bonuses cannot dominate the match.

## Compatibility, data and deployment

The updated client creates/joins with `experienceVersion: 4`. V4 rooms require a
v4-capable client; older builds receive an update message. Existing v1/v2/v3 rooms
retain saved engines, deadlines, scoring and legacy actions; current clients can
resume them. V3 rooms retain cube v6 pacing/optional Ready and old review lengths.
New rules are opt-in flags/generator v7, never an in-place rebalance of old puzzles.

No new gameplay schema migration, dependency or environment variable is required.
The separately existing additive avatar migration `0005_avatars.sql` still applies
if not deployed. Guest accounts, authentication, avatars, history and saved room
codes remain intact. No database or Simulator reset is part of this work.

Deploy the matching API to Render before distributing a new TestFlight build.
The native navigation, rendering, animations and v4 protocol require that rebuild.
No web deployment is required for native room-code play.

## Verification — November 24

- Full backend suite: **142 passed / 17 files**. Coverage includes 600 v7 seed/level
  combinations, support/exposure/count constraints, adaptive reviews, locked reveals,
  duplicate/stale actions, spectators, ties, 2/3/8-player rooms, all Mixed stages,
  equal weights, disconnect/reconnect, persisted restart (including a v4 review across database close/reopen) and same-code rematches.
- Native unit/integration selection: **61 passed**, including the final-screen handoff regression across two rematches.
  Includes real independent native Socket.IO clients, legacy reconnect, v4 cube/
  number duels/rematches, DTOs, drafts, short sharing and Reduce Motion rendering.
  Four older game-specific integration classes are excluded from this selection.
- Two simultaneous Simulator interfaces passed shared Number Memory success,
  positional elimination reveal, tied final results and same-code rematch, including
  guest results staying visible after the host opens the next lobby.
- Compact Home UI passed direct Join/Paste, raw-code copy, native short share sheet,
  selected Games-style picker, focused navigation and Profile Match History.
- Complete eight-player flows passed for all five Mixed stages/results/rematch,
  Counting Boxes levels 1–9 (4×4/5×5/6×6) with inspectable layer diagrams/rematch,
  Number success/elimination/finals, Visual perfect/mistake/three-heart-loss
  reviews/rematch, and five correct Odd answers/statistics/rematch. Party tests use
  one SwiftUI Simulator plus seven authenticated peers, not eight physical devices.
- Screenshot review inspected compact dark cube geometry/layers and light Visual
  checkmarks/Odd results. Final contrast checks passed with full mint tiles/dark
  upright checks. Compact Solo input switching, keyboard-safe Done, automatic final
  results and replay with remembered Type Answer passed.
- In total, **10 distinct UI scenario/device cases passed across the recorded runs**;
  this is a selected regression set, not the full legacy UI suite.
- API/web and separate peer-helper TypeScript checks, Simulator build-for-testing,
  and unsigned generic iPhone Release compile passed.

Current ignored bundles: `apps/ios/build/Refinement-*.xcresult`; logs:
`/tmp/refinement-*.log`. Earlier failed/interrupted runs remain separate; only
completed successful cases are counted. UI checks use disposable in-memory API
4024 and peer helper 4025, without loading `.env` or touching normal player data:

```sh
node --import tsx scripts/multiplayer-fixture.ts
npm test
npm run typecheck
```

Initial party checks exposed an offscreen puzzle after a long lobby/review; new matches, memory turns and Odd rounds now reset to the top. The corrected scenarios passed.

The new UI class is `BrainBattleUITests/RefinementUITests`; paired host/guest tests
must run simultaneously on two dedicated Simulator destinations. Older UI suites
contain historical selectors/rules and are not claimed as rerun. Physical phones,
real weak-cellular conditions, hosted Render/Supabase/PostgreSQL, signing/archive
and TestFlight execution remain untested. Cube UI coverage ends at level 9; higher levels are covered by backend generation/clock checks, not a complete native playthrough. Reaction display/input precision still
requires physical-phone measurement. Automated screenshots supplement, but do not
replace, real-person usability testing.

## Local two-Simulator check

1. Reuse the local API on port 4000, or run `npm run dev -w @brain/api` from the
   repository root. Preserve `.env`, credentials and the persistent data directory;
   never run two APIs against the same embedded database.
2. Open `apps/ios/BrainBattle.xcodeproj`, choose BrainBattle / Debug, and Run on one
   iPhone Simulator. Choose a second Simulator and Run again without erasing either.
3. Both apps use `http://localhost:4000` in Profile → Edit Profile → Development
   servers. Remove stale scheme `-debug.apiOrigin` arguments. Each Simulator keeps
   its own guest credential; choose distinct names.
4. Host: Play with Friends → Create Room → choose a game. Guest: Home → Join with
   Code → enter/paste the host's six characters. Ready both; Start as host.
5. Check identical puzzles, phases, reviews, rankings and automatic next-level
   starts. Play Again as host; confirm the guest can finish reviewing before Return
   to Room. Confirm the code is unchanged, select another game and ready again.
6. Repeat for all five games and Mixed Battle. Background/reopen one app during
   play and confirm it restores the shared phase. Add Simulators for larger parties.

## Release candidate v7 puzzle delivery

New v7 Counting Boxes rounds release geometry at the display boundary. Visual
Memory patterns appear during display, including in Mixed Battle. Number Memory
retains its 1.25-second delivery allowance and the first saved display cutoff.
Shared Reaction Time sends an attempt authorization before green and withholds
the wait, cue time and expiry until green. The client measures from its rendered
green frame, with a fixed server acceptance window. A very delayed broadcast
can reduce the usable reply time. The server can validate bounds and phase
membership while accepting the client's elapsed duration for a casual score.
Odd One Out continues to score from server receipt, so delivery and upload delay
can influence rankings.

The matching API and migration 0011 must be ready before distributing v7.
Earlier rooms retain their existing preloaded-payload contracts. Validate the
prior signed TestFlight build against staging, then check v7 across two networks,
including reconnects, Mixed Battle and a process restart during a reveal.
