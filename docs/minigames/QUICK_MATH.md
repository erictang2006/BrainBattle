# Quick Math

Quick Math is a 30-second arithmetic sprint for Solo and two to eight players in a Friends room. A shared three-second countdown shows 3, 2, 1, and GO. Pick one of four answers per question. A correct answer earns one point and advances immediately after confirmation. An incorrect answer earns zero, reveals the selected and correct choices, and locks input for 1,000 ms before the next question. The match clock runs during the lock. There are no lives, eliminations, skips, or per-question readiness steps.

The score is the number correct. Accuracy is correct divided by total submitted, displayed as 0% when there are no submissions. Rankings compare correct count first, then exact accuracy by integer cross multiplication. Equal values share a place. Explicit forfeits follow the existing room policy. Solo records completed runs and a lifetime best. Multiplayer results retain the same room code when the host replays or changes games. Solo replay uses the existing fresh-run flow.

## Generation and difficulty

Version 1 derives the operator, operands, distractors, and choice layout from HMAC-SHA256 over the private room-run seed, rules version, and one-based question index. The same seed and index produce identical choices in multiplayer irrespective of arrival time or the player's score. Each new run receives a new seed. Consecutive matching candidate prompts are resampled with a bounded per-index salt.

| Questions | Difficulty | Examples and limits |
| --- | --- | --- |
| 1–5 | Easy | Small addition and subtraction. Addition uses 3–10, subtraction stays positive and uses a minuend no higher than 20. |
| 6–10 | Moderate | Two-digit addition/subtraction, multiplication through the 9 tables, and exact division. |
| 11–15 | Intermediate | Larger addition/subtraction, factors through 12, and dividends from exact products. |
| 16–20 | Hard | Larger two-to-three-digit operands, up to 17 × 9, and division with divisors through 12. |
| 21+ | Advanced | Up to 19 × 12, exact division, multiplication followed by addition or subtraction, and parenthesized sums divided by a factor. |

Addition/subtraction use nearby and place-value mistakes. Multiplication uses adjacent table products. Division uses nearby quotients. Combined questions use plausible intermediate mistakes. Distractors are filtered for positivity and uniqueness. Where plausible, the generator mixes options above and below the answer, then deterministically shuffles all four choices. Positive integer answers and explicit operators keep the expressions unambiguous. VoiceOver uses a spoken expression supplied alongside the display string.

`quickMathRules` in [the generator](../../packages/games/src/quick-math.ts) owns the countdown, duration, cooldown, and difficulty bands. Keep the published v1 generator stable when tuning future versions and store the selected rules version in new matches.

## Authority, privacy, and recovery

- The existing locked room aggregate owns the question index, scores, start, deadline, and cooldown. Only a participant in a running match can submit, and the command must carry the current match number and question index plus an option position from 0 to 3. The server uses its own clock after obtaining the room lock.
- The authoritative index advances once per settled answer. An identical retry of the most recent selection returns current state without scoring again. Stale indices, conflicting repeats, early/late answers, and requests during a cooldown are rejected. The HTTP and Socket.IO handlers reuse guest verification, membership, command validation, rate limits, and pending-event limits.
- The room projection carries aggregate leaderboard counts. The server then attaches only each recipient's currently authorized question and last receipt. An incorrect receipt can reconstruct the already answered question during reconnect. The next question is withheld until cooldown expiry. The seed, future questions, opponent receipts, and answers to unsettled questions stay server-side.
- The native client paints neutral tap feedback immediately. Confirmation carries the next turn in the same acknowledgement, and score or cooldown-release events use a compact revisioned update. The board holds confirmed correct feedback for about 90 ms. An indexed start/release/deadline wake-up supplies authoritative state without client timer polling; reconnect uses the regular personalized room snapshot.
- Persistence uses the existing JSONB room with one seed, the two counts per runner, and at most the latest receipt per runner. Receipts are erased at finalization and on applicable departures/deletion. An active run survives server restart, and a disconnected player never holds up the other participants. Solo and multiplayer use the existing history/archive and guest deletion paths. Shared deleted-player results retain anonymous aggregate scores under the existing policy.
- A correct turn costs one round trip. Time spent carrying a question or answer over the network leaves less time for subsequent questions. A packet processed after the deadline cannot count, even if the player tapped earlier. There is no millisecond tiebreak, future-question prefetch, or trusted client timestamp. This is a casual competition. A player or external solver can still calculate any question they have legitimately received.

## Compatibility and Mixed Battle

New native Friends rooms advertise **experience v8** so they can select Quick Math and switch games on the same code. Join, HTTP room access, and socket watch/commands gate v8 capability. A prior native client receives an update message for a v8 room. The updated client can still join rooms supported by the previous contract. Quick Math is omitted from the picker in v7 and older rooms. Old rooms retain their saved format, stage order, rule version, and stage count.

A v8 Mixed Battle adds Quick Math after the existing five stages. Each player runs independently until the common deadline. The stage contributes `100 × (roster size − rank)` through the existing placement conversion. The raw arithmetic score is shown as a stage result and contributes no extra Mixed points. v7 and older Mixed rooms keep five stages.

The backend must understand v8 before distributing the v8 client. Rehearse with the oldest supported installed TestFlight client and the new candidate on staging. Quick Math uses existing storage and requires no new schema migration.

## Balancing simulation

Run `node --import tsx scripts/quick-math-balance.ts`. Each profile uses 20,000 seeded synthetic sprints at 90 ms round-trip latency. The base time includes reading, solving/guessing, and selection. Skilled profiles get 1.00×, 1.15×, 1.28×, 1.42×, and 1.62× think-time multipliers across the five bands. Correct transitions use 90 ms. The model clips penalties at the match deadline and includes network delay. These are assumptions, not measurements of people.

Each cell is **mean correct / mean wrong / accuracy / mean penalty seconds**.

| Profile and baseline response time | 0.5 s | 1.0 s | 1.5 s | 2.0 s |
| --- | --- | --- | --- | --- |
| Slow accurate, 1.6–2.6 s | 11.32 / 0.17 / 98.5% / 0.08 | 11.30 / 0.17 / 98.5% / 0.17 | 11.26 / 0.17 / 98.5% / 0.25 | 11.23 / 0.17 / 98.5% / 0.33 |
| Casual, 0.95–1.7 s | 15.03 / 1.48 / 91.0% / 0.74 | 14.73 / 1.45 / 91.0% / 1.43 | 14.45 / 1.42 / 91.0% / 2.09 | 14.18 / 1.39 / 91.0% / 2.71 |
| Fast accurate, 0.40–0.78 s | 29.35 / 0.69 / 97.7% / 0.34 | 29.06 / 0.68 / 97.7% / 0.68 | 28.78 / 0.68 / 97.7% / 1.00 | 28.52 / 0.67 / 97.7% / 1.31 |
| Fast error-prone, 0.35–0.72 s | 16.24 / 11.73 / 58.0% / 5.82 | 13.91 / 10.06 / 58.0% / 9.91 | 12.18 / 8.82 / 58.0% / 12.93 | 10.77 / 7.86 / 57.8% / 15.23 |
| Random guess, 0.62–1.10 s | 5.54 / 16.57 / 25.1% / 8.21 | 4.37 / 13.06 / 25.1% / 12.84 | 3.61 / 10.81 / 25.0% / 15.81 | 3.09 / 9.24 / 25.1% / 17.88 |
| Rapid random tapping, 0.06–0.15 s | 12.74 / 38.19 / 25.0% / 18.94 | 7.86 / 23.58 / 25.0% / 23.19 | 5.70 / 17.12 / 25.0% / 25.07 | 4.50 / 13.54 / 24.9% / 26.11 |

At 500 ms the rapid random profile beat the slow accurate profile on mean score. At one second the modeled slow, casual, and fast accurate players all beat it on mean. A lucky sprint can still beat a slower player. The slow-to-fast skill difference and occasional-error cost support keeping the 1,000 ms default. At 15/220 ms RTT the casual profile averaged 15.28/13.90 correct and the fast accurate profile averaged 31.08/26.12. Physical-device playtesting should check these ranges with real players.

## Local verification and performance

Run `node --import tsx scripts/quick-math-performance.ts` for three simultaneous eight-player rooms using real localhost WebSockets and a disposable PGlite database. The fixture sends one choice at a time per player and simulates transport delay in the test process. Measurements include server authentication, serialized writes, command validation, projection and local socket overhead. A local macOS run with Node 24.18.0 gave:

| Added RTT | Accepted answers | ACK p50 / p95 | Full events | Compact events |
| --- | ---: | ---: | ---: | ---: |
| 0 ms | 232 | 11.9 / 21.8 ms | 116 | 2,568 |
| 90 ms | 224 | 100.7 / 108.7 ms | 116 | 2,464 |
| 220 ms | 184 | 230.7 / 240.7 ms | 116 | 2,064 |

That is 640 accepted submissions in 30 seconds across 24 players, with zero rejected/late answers in this run. The scheduler processed 253 due rooms at a 29 ms peak lag and recorded zero failures. The single benchmark process used 4.8 CPU seconds and ended at 650 MiB RSS including the in-process database and all clients. The compact envelopes averaged 1,055–1,059 JSON bytes. The full snapshots averaged 2,026 bytes. Moving pure cooldown releases to compact updates lowered full events from 2,484 in the first sampled run to 348 in the second, including setup and completion events. The attempts and seeds varied between runs. Each accepted answer settles in one existing room write transaction; no per-frame client updates write the database.

PGlite is in-process. This benchmark does not measure hosted connection-pool behavior, Render CPU/RSS, carrier loss, or native frame time. The local regression run passed 221 Vitest tests and eight Chrome Playwright tests. TypeScript checking and a macOS Swift compile/smoke run also passed. The automated tests cover 9,600 generated prompts, 2/3/8-player runs, exact deadline and cooldown boundaries, duplicate/reordered updates, throttling, old protocol gates, deletion, and database close/reopen. Native test source covers both appearances, rapid selections, resume, results, and the Mixed stage. Run those tests on iPhone Simulators or physical devices, and capture comparable Home, catalog, lobby, timed board and results screenshots. Check small and large iPhones, Dynamic Type, VoiceOver and Voice Control, Reduce Motion, sound/haptics, cellular handoffs, and an actual prior signed client.

## Implementation files

- Server and shared contracts — `apps/api/src/{app,live-service,quick-math}.ts`, `packages/games/src/{index,quick-math}.ts`, and `packages/shared/src/{index,live,quick-math}.ts`.
- Native — `BrainBattle/App/BrainBattleApp.swift`, `Design/{SocialComponents,Theme}.swift`, `Games/QuickMath/{QuickMathModels,QuickMathViews}.swift`, `Live/{LiveModels,LiveRoomModel,LiveSocket,LiveViews}.swift`, `Networking/APIClient.swift`, `ViewModels/AppModel.swift`, and `Views/{BattleHistoryView,GameSelectionView,HomeView}.swift`, plus the generated Xcode project under `apps/ios`.
- Tests and measurements — `tests/{quick-math,room-responsiveness}.test.ts`, `apps/ios/BrainBattleTests/LiveTests.swift`, `apps/ios/BrainBattleUITests/RedesignUITests.swift`, and `scripts/{live-ui-fixture,multiplayer-fixture,quick-math-balance,quick-math-performance}.ts`.
- Documentation — the mini-game index and this spec, `apps/ios/{README,NEW_GAME_UI_GUIDE,MULTIPLAYER_POLISH}.md`, and `docs/{APP_REVIEW_NOTES,APP_STORE_LISTING,FINAL_RELEASE_CHECKLIST,IOS_RELEASE_CHECKLIST,PRODUCTION_RUNBOOK}.md`.
