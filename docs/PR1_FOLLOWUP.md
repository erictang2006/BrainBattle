# Brain Battle PR #1 follow-up

This work was done locally on `main` after merge `35e5909`, with the in-progress lobby removal and preset-avatar changes in place. [PR #1](https://github.com/erictang2006/BrainBattle/pull/1)

## Reliability changes

- **Disconnect recovery.** Waking the scheduler alone could leave a disconnected host in charge because the failed transaction never saved the host-transfer deadline. The scheduler now retries the affected room directly, with one entry per room, five retries for a disconnect-only failure, and exponential backoff. The scheduler reserves up to eight retries within its 50-room pass. Presence is recomputed under the normal room transaction. The original offline timestamp stays intact, so reconnecting cancels the transfer when appropriate and a deleted room stops retrying.
- **Deadline recovery.** The final advance, including Mixed Battle's child stage, and the next-wake calculation use the same server timestamp. A failed scheduled mutation keeps the original deadline in storage. This preserves the identity of phase-only wakes as well as recovery across API restarts. An in-process retry delays the next attempt without blocking other due rooms and caps the delay at 30 seconds.
- **Native reconnect.** The room model checks task cancellation and connection ownership after credential retrieval, before socket replacement, after socket exit, and during the room watch handshake and command handling. Socket cancellation targets the WebSocket owned by that attempt. The shared URLSession and existing restore and rejoin paths are retained. The previous socket is closed when a new run starts so it cannot update connection state during the new credential lookup.
- **Socket Auth.** An established Supabase-backed socket can ride out a short provider failure. It revalidates every 30 seconds, and the last successful check permits at most 90 seconds of passive access before a fresh handshake is required. Existing credential expiry still applies. Commands continue to require verification. Definitive Auth rejection closes the connection on revalidation, and deletion closes the guest's sockets when the tombstone commits. Room and match fan-out check the lease after asynchronous authorization work.
- **SwiftUI updates.** Integrated the existing iOS performance follow-up. It pauses inactive Counting Boxes timelines, skips mounting the submitted player's redundant footer timer, simplifies the reveal-duration expression, and avoids rescheduling match boundaries on every small clock correction from polling. These changes were reviewed in source. Device rendering performance remains unmeasured. [Existing iOS performance follow-up](https://github.com/erictang2006/BrainBattle/commit/1b04d77dd9e8ca15a9cab8a6081e6407f92790a9)

## Counting Boxes investigation

The 3,000-board test is synchronous and runs without a database, socket, scheduler or advisory lock. Vitest is configured to run test files serially. The old v8 generator rechecked all column pairs for every candidate placement and revisited frontier cells reachable from multiple occupied cells. That repeated CPU work also runs during gameplay. The generator now checks pairs involving the changed column and evaluates each eligible frontier cell once. Assertions for all 3,000 boards are retained and their original seeded output is recorded as a digest.

| Local measurement | Baseline | Candidate |
| --- | ---: | ---: |
| Generate and hash the same 3,000 v8 boards | 2,716 ms | 387 ms |
| Isolated stress-test command, including runner startup | 4.65 s | 1.55 s |
| Full Vitest run, including all added cases | 264 passed in 68.47 s | 271 passed in 71.57 s |

The historical timeout did not recur in the baseline run. The measurements identify avoidable CPU work and preserve board identity. The historical machine load and any connection to Visual Memory input latency remain unverified.

## Additional review

| Area | Finding and disposition |
| --- | --- |
| Guest-data lock | Confirmed on PostgreSQL 17. Holding the same exclusive advisory fence used by moderation and deletion for 150 ms delayed an unrelated room write by 158 ms end to end. The existing lock-scope follow-up proposes keeping the deletion fence and narrowing routine safety writes to guest locks. It needs reconciliation with the current avatar removal and lobby transactions and cross-connection race testing before integration. |
| Deletion lookup | On 25,000 disposable completed rooms, the serialized-state scan took 8.147 ms and the existing roster GIN lookup took 0.450 ms, each returning one fixture row. The roster lookup alone misses references outside the roster. The existing deletion follow-up covers host and rematch references. Any adoption also needs to cover the current `kickedPlayers` representation, retained history and backup reconciliation. |
| Capacity and fairness | Current controls include 12 enrollments per immediate peer and 45 per instance per minute, 15 room creates and 20 joins per guest per minute, 60 creates per instance per minute, and eight sockets per guest with 1,024 per instance. Creation rate limits do not cap a guest's accumulated open rooms. Shared ceilings can constrain other guests under concentrated demand, and a shared web proxy can combine per-peer traffic. Review the existing fairness follow-up against native reconnect behavior and the actual proxy topology before enabling any forwarded-address trust. |
| Reaction Time | The server verifies the current attempt and token, cue timing, expiry and a plausible integer duration before accepting a result. Native measures rendering to touch against its monotonic clock. The server cannot verify the actual device-side interval. The existing latency follow-up remains separate and scoring stays unchanged here. VoiceOver speech is posted after the scoring timer starts, so speech scheduling and delivery may affect the measured score. Compare same-device results with VoiceOver on and off, verify direct interaction, and check that the cue leaves time to respond before claiming equivalent timing. |
| Indexes and constraints | The measured scheduler query used `live_rooms_due` (0.009 ms in the fixture). The roster index also has a confirmed reader. No other index was removed. The integrity branch uses journal version 0013, which the local photo-avatar retirement already uses. Reconcile and renumber any later migration, audit historical rows and verify account-deletion anonymization against any settled-attempt constraint before adopting it. |

## Verification and release gates

- **Backend.** TypeScript and all 271 Vitest tests passed. Added scheduler tests for disconnect failure, original host-transfer timing, another room progressing, reconnect, deleted rooms, retry limits, a clock boundary, and idempotent retries. Added real loopback Socket.IO tests with a mocked provider for upstream 429, 500 and 503, an actual fetch abort timeout, network unavailability, successful recovery, 401 and 403, lease expiration, account deletion, and credential revocation. Both new suites are included in the security workflow. GitHub's hosted workflow has not run for this local candidate.
- **Database and security.** A disposable PostgreSQL 17 container applied the current 13 migrations and verified host transfer, advisory-lock contention and query plans. The Vitest persistence, authorization, deletion and moderation suites used disposable fixtures. npm audit reported zero advisories. Gitleaks 8.30.1 passed a checksum-verified, redacted working-source scan. Hosted TLS, Supabase policy, provider quotas and the supported prior app binary remain unverified.
- **Web.** The production Next.js build, all eight Chrome/Playwright scenarios, and the static legal draft build passed. The legal production build still requires the configured publication date and operator contact. Browser gameplay and deployment configuration had no changes in this follow-up.
- **Native.** All Swift source parsed. Swift 6 typechecked the core model and networking sources with a stub for the app router. A macOS harness using those sources passed three connection lifecycle checks and two clock checks. Full Xcode is unavailable on this machine. Run a BrainBattle scheme build, BrainBattleTests and relevant UI tests on an Xcode-equipped Mac. Use two disposable guests for rapid retry, background and foreground, returning to an existing room, host transfer, and delayed Visual Memory input. Use a physical iPhone for the Reaction Time VoiceOver and timing checks.

No migration was added by this follow-up. The current branch's separate photo-avatar retirement migration still requires the normal staging checks. Production deployment remains a separate decision.

1. **Before the next native playtest.** Build with Xcode and run the native tests, then verify reconnect and room recovery with two devices and separate guests.
2. **Before public release.** Verify VoiceOver cue timing on a physical phone, hosted Auth recovery and revocation, and the supported prior iOS client. Measure Visual Memory input latency and initial loading on the intended network and device.
3. **Before scaling.** Validate the lock-scope and deletion-lookup follow-ups against current room and history formats. Measure shared budgets under staging traffic. Treat Reaction Time scores as casual, and tie index retirement to query evidence and historical migration checks.

## Changed files

- **Backend and game generator:** `apps/api/src/app.ts`, `apps/api/src/live-service.ts`, `packages/games/src/counting-boxes.ts`.
- **Native:** `apps/ios/BrainBattle/Live/LiveRoomModel.swift`, `LiveSocket.swift`, `LiveModels.swift`, `LiveViews.swift` in the same directory, plus `apps/ios/BrainBattle/Models/APIModels.swift` and `apps/ios/BrainBattle/Views/MatchView.swift`.
- **Tests and workflow:** `tests/live-scheduler.test.ts`, `tests/socket-revalidation.test.ts`, `tests/followup.test.ts`, `apps/ios/BrainBattleTests/LiveTests.swift`, and `.github/workflows/security.yml`.
- **Review record:** `docs/PR1_FOLLOWUP.md`.
