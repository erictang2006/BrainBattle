# Number Memory

Current rules and adaptive 2s/6s shared reviews: [Number Memory guide](../../docs/minigames/NUMBER_MEMORY.md).
Current navigation, room selection, same-code rematches and verification:
[multiplayer polish](MULTIPLAYER_POLISH.md). The implementation/testing record below
predates the November 24 refinements; older mode-picker/timing descriptions apply
to saved formats, not new experience-v4 rooms.


Current November 22 rules for new native rooms: [shared elimination and answer reveals](../../docs/minigames/NUMBER_MEMORY.md). New rooms end at one survivor after a shared reveal; the implementation history below describes older rooms where noted. Solo timing remains unchanged.

Number Memory v1 is integrated into the native Games menu, Solo, live 1v1, and 3–8-player Party Mode. Existing guest identities, six-character room codes, readiness, private socket delivery, standings, reconnects, and shared rematch lobbies are reused. These changes are local source changes; nothing was pushed or deployed.

## Rules and timing

- Start at level 1 with one digit. A correct submission adds exactly one digit; the first incorrect submission ends the run. There are no hearts or retries.
- Memorization lasts **(digits + 1) × 1,000 milliseconds**: levels 1–10 use 2–11 seconds, and the formula continues afterward.
- Numbers are strings throughout generation, validation, transport, entry, and comparison. They never pass through JavaScript `Number` or Swift `Int`. The first digit is 1–9; later digits can include zero.
- A horizontal bar shrinks against the stored server deadline. At that deadline, native presentation immediately removes the number and opens numeric entry, even if a socket update is delayed. No number is sent during preparation, recall, or success feedback.
- Correct answers show a one-second success panel, then prepare the next level for 350ms. Solo's initial preparation is one second; live games start after a shared four-second countdown.
- Answers are explicitly submitted. The editable iPhone number pad supports deletion and leading zeros; extra or missing digits count as incorrect. Failure shows the original and submitted strings, highlighting differences and reporting length mismatches.
- Final performance is the **highest successfully completed level**, starting at zero if level 1 fails. Each completed level scores 1,000 points. Partial recall and speed award no points.

The written request supplies the timing formula. No video attachment was available in the workspace, so frame-by-frame comparison to the recording was not possible. The configured deadlines match the supplied timing table exactly. Numbers are revealed by a boundary scheduler rather than the existing 500ms recovery sweep; network transport can consume part of the visible window, as in existing live games.

## Modes, ties, and interruptions

**Solo:** no match cap and no answer deadline. Continue until a mistake or explicitly end the run. Server-backed personal bests count completed levels across all modes; the latest 20 games can be reopened from the menu. Closing the screen, relaunching, or reconnecting restores the saved run and its original deadlines.

**Live 1v1 and Party:** every participant gets the same cryptographically seeded number at a given level, with the same display duration. Players memorize and answer each level together. Correct players wait until all remaining players have answered, timed out, or left, then survivors start the next level on the same clock. Each level has a 30-second answer window following memorization, and the overall match lasts at most five minutes from its shared start. Inactivity ends a player's run; the overall cutoff awards only previously completed levels. The match ends early if all players finish.

Highest completed level wins. Equal completed levels share a rank and victory, matching the application's existing tied-rank convention. There is no latency-sensitive speed tiebreaker. Explicitly leaving a running room forfeits placement. Offline players retain their original per-level and match deadlines, including after server restart, rather than extending the lobby indefinitely.

Eliminated players see their saved results and public progress while others finish. They may go back to Games and reopen history instead of waiting on the screen. Final leaderboards announce the winner or shared victory. Rematch creates one fresh shared lobby with the same mode and capacity; Solo Play Again immediately starts a fresh run at level 1.

Backgrounding hides the number and disconnects the native socket. Foregrounding reauthenticates the same guest and reads authoritative progress. A missed display cannot be replayed. Draft input survives ordinary reconnection within the screen; the target number is never persisted by the native app. An uncertain submission retains the exact answer and UUID for confirmation, with editing locked until its outcome is known.

## Authority and privacy

- `packages/games/src/number-memory.ts` contains version 1 timing and HMAC-based deterministic generation. The secret seed remains on the server. Digits use rejection sampling to avoid modulo bias.
- `apps/api/src/number-memory.ts` owns progression, answer validation, deadlines, and scoring. `LiveService` serializes commands using the existing PostgreSQL room-row lock. Turn-level and phase guards make repeated or stale submissions immutable, including retransmissions with different bodies or IDs.
- `numberMemory` in a `LiveSnapshot` contains only public progress plus the viewer's permitted number/feedback. Other players' displayed numbers, submitted answers, and failure reveals are removed from HTTP responses, socket ACKs, and every broadcast, including after completion. Client-supplied scores or unknown command fields are rejected.
- Displayed digits are necessarily available to their own rendering client during memorization. This follows the existing friendly-competition security model; client automation or recording cannot be prevented by server validation alone.
- Number Memory v1 is stored in the existing private `live_rooms.state` JSON aggregate. **No database schema change or migration is required.** Profiles, existing rooms, Counting Boxes rules versions, and Visual Memory rules stay compatible.

New authenticated endpoints:

- `POST /api/number-memory/solo` with `{}`
- `GET /api/number-memory/history`
- Existing live room creation accepts `format: "number-memory"`.
- Existing HTTP/socket commands accept `{ action: "number-submit", level, answer: "digits", submissionId: "UUID" }`.

## Run locally in Xcode Simulator

1. Start the API from the repository root with `npm run dev -w @brain/api`. Keep the existing `.env` and database. Do not open the same PGlite directory in two processes.
2. Open `apps/ios/BrainBattle.xcodeproj`. Choose **BrainBattle**, **Debug**, and an installed iPhone Simulator, then press **Command-R**. Debug defaults to `http://localhost:4000`; use Development Server Settings if a previous override is saved.
3. Choose **Games → Play Number Memory → Solo · Start Playing**. Remember the first digit for two seconds, enter it, and Submit. Level 2 displays two digits for three seconds. Submit a wrong answer to check completed-level results, personal best, history, and Play Again.
4. For multiplayer, choose **Play Live · 1v1 or Party**, select the mode, and create a room. Join its code from separate Simulator guests, mark everyone Ready, and start as host. In Party Mode at least three players are required. Check synchronized progression (an early answer waits for the others), elimination, standings, and a shared Rematch.
5. Try backgrounding during display and returning after its deadline: the number must remain hidden. In Solo, wait as long as needed before submitting. In live games, wait 30 seconds after display to verify inactivity completion.

The existing TestFlight app cannot use the new endpoints until the **Render API is redeployed** with this source. An updated native build must also be distributed for the new screens. No environment variables or database migrations are added. The optional web client retains its existing game screens; it is not a native Number Memory renderer.

## Validation

Backend:

```sh
npm run typecheck
npm test
npm run build
```

`tests/number-memory.test.ts` covers exact timing boundaries, 1–1,000-digit generation, progression through level 31, a Solo answer after 24 hours, exact string comparison, first-mistake elimination, concurrent duplicates, stale commands, malformed/untrusted inputs, shared clocks/numbers, personalized HTTP and socket projections, eight-player parties, ties, forfeits, inactivity, disconnect/restart restoration, history, authorization, final results, and shared/Solo rematches. The full existing Counting Boxes and Visual Memory backend suite is also run.

Native isolated fixtures (two separate terminals, in-memory data only):

```sh
npx tsx scripts/number-memory-fixture.ts # port 4017
npx tsx scripts/visual-memory-fixture.ts # port 4016, for existing regression tests
```

Run `BrainBattleTests` and `BrainBattleUITests/NumberMemoryUITests` from Xcode, or:

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -derivedDataPath apps/ios/build/NumberMemory \
  -only-testing:BrainBattleTests -only-testing:BrainBattleUITests/NumberMemoryUITests \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES test
```

Keep Simulator signing enabled for Keychain access. The Number Memory native unit tests cover exact local deadline hiding, no Solo answer timeout, live cutoff behavior, 1,000-digit layout/encoding, and difference feedback. Native integration tests play actual Swift Socket.IO 1v1 and Party runs, verify privacy and rankings, and create rematches. UI tests exercise mode selection, numeric editing/deletion, correct progression, background/reconnect hiding, incorrect feedback, and Play Again. UI-test result bundles retain screenshots.

Verified locally on November 14, 2026:

- `npm run typecheck`: passed.
- `npm test`: **67 passed**, including 10 Number Memory tests and authenticated eight-player socket coverage.
- `npm run build`: passed, including the optional web production build. Its Webpack resolver now maps shared ESM `.js` specifiers to workspace TypeScript sources.
- iPhone 17 Pro Simulator: native unit suite passed (two Visual Memory fixture tests initially skipped), plus **2 Number Memory UI tests passed**.
- Compact iPhone Simulator with both isolated fixtures: **46 native unit/integration tests and 2 Number Memory UI tests passed; no skips or failures**. Includes real native Number Memory and Visual Memory duels and parties.
- Unsigned generic iOS **Release build passed**. Original app bundle identifier, development team, build number, and TestFlight configuration were preserved; no archive/upload was performed.
