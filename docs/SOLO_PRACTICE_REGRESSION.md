# Solo Practice regression

The failure reproduced with the native v12 request contract from
`854bfbb` and the pre-Ghost API at `f7dff9e`. The latter recognized
experience headers 8 through 11. It interpreted 12 as an unknown
capability. All seven Solo creation endpoints still returned a running
session. The failure happened afterward.

| Action on the pre-Ghost API | Native v11 requests | Native v12 requests before this fix |
| --- | --- | --- |
| Open Visual Memory, Object Memory, Odd One Out or Quick Math | HTTP view and Socket.IO watch succeed | HTTP view returns 409 and watch returns `client_update_required` |
| Open Counting Boxes, Number Memory or Reaction Time | HTTP view and Socket.IO watch succeed | HTTP view and Socket.IO watch succeed |
| Join the Solo replay using the multiplayer endpoint | Accepted for the existing member | The join body returns 400 for all seven games |

The loopback comparison used a fresh in-memory database. The current API
recognized v12 for all seven Solo views and watches. This isolates the
reproduced startup failure to version negotiation. Solo gameplay engines
never enter the Ghost Mode or Friends progression branches.

## Fix

Native Solo navigation carries the run's mode from creation, history and
Home recovery. Solo HTTP and Socket.IO use experience 10, which covers
all seven Solo formats on both tested backends. A saved room whose mode is
unknown gets one read-only fallback on an explicit capability error.
The normal authentication and membership checks still apply.

Play Again opens the already-owned Solo replay directly. Solo reconnects
watch the existing run. Both creation and replay now initialize the single
runner and its wake deadline before inserting the room. Counting Boxes
keeps its local Next Level control. Completed runs offer Back to Home in
all seven games.

## Verification

`tests/solo-lifecycle.test.ts` drives native enrollment, each public Solo
creation endpoint, authenticated watch and reconnect, authoritative study
and answer windows, correct and incorrect feedback, life loss where
applicable, subsequent rounds, completion, personal bests, and replay.
It checks single-player state with no Friends readiness or ghost role. The
suite also verifies that five occupied Friends lobbies leave Solo available,
and that another guest cannot open a private run.

The regression uses disposable databases with the current migrations.
There is no schema change. Match identity, allocation idempotency, request
budgets, authentication, and moderation continue through the existing
server paths.

All 335 Vitest tests and eight Chrome regressions passed. TypeScript, the
production-mode local web build, Swift source parsing, adapted Swift 6
typechecking on macOS, and Xcode project lint also passed.

On an Xcode-equipped Mac, start the isolated API with
`node --import tsx scripts/visual-memory-fixture.ts`. Run the BrainBattle
scheme's native tests, including
`VisualMemoryUITests.testSoloPracticeStartsAllSevenGamesFromHome` and
`NetworkingTests.testSavedSoloRoomRetriesOnlyAnExplicitCapabilityRejection`.
The Home test checks entry to each game's first playable screen and Back
to Home. The backend tests cover play through final results for all seven.
Simulator and device presentation still need verification.
