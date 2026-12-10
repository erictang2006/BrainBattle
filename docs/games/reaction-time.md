# Reaction Time

## Native synchronized multiplayer — November 24, 2026

Current Play with Friends rooms use experience version 4 and retain shared synchronization. Every player receives a private,
one-use authorization for the same future green timestamp: a 2.5-second preparation
lead plus one shared cryptographic 2–6-second wait. Attempts advance automatically
only after every active participant finalizes the same attempt. Feedback lasts 2s when all are valid, 4s when any player receives a penalty/interruption, with an integrated countdown. Older v2/v3 rooms retain 2s review and their original preparation. There are five scored attempts, including
existing 1,000 ms penalties, with the existing server safety cap. Mixed Battle
uses the same synchronization inside its bounded 60-second stage. Older rooms
and Solo keep their saved independent authorization behavior.

The client converts the server timestamp through the synchronized monotonic clock.
UIKit draws green at that target and starts measurement at its actual drawing
callback; touch timestamps measure response locally. Network receipt time is not
the reaction metric. The server validates authorization, attempt index, duration
bounds and causal elapsed time. Clock uncertainty above 100 ms, recovered attempts
past the scheduled start, or green presentation over 150 ms late are handled as
interrupted attempts, without claiming a precise reflex measurement. Background
interruptions retain existing durable retry/penalty handling. Hardware scanout and
input latency still need real-phone validation; scheduled times do not guarantee
identical physical display times.

### Shared-mode latency bound (reaction rules v2) — December 10, 2026

Rooms and matches created after this change store reaction rules version 2 on the
server. In those shared (Play with Friends and Mixed Battle) attempts, the server also
requires `(server receipt time − greenAt) − reactionMs` to be at most **1,000 ms**;
otherwise the attempt is `invalid` (1,000 ms penalty). That gap is cue delivery plus
result upload, never reaction time. The allowance covers both cue paths on a slow
mobile link: a server-released remote cue (up to 250 ms scheduler lag plus a downlink
leg) or a locally scheduled cue (up to 100 ms clock uncertainty plus 150 ms late
presentation), client draw delay, an HTTP upload that may need a fresh connection at
220 ms RTT, and room-lock queueing in an eight-player room. The derivation is in
`REACTION_LATENCY_ALLOWANCE_MS` in `apps/api/src/reaction-time.ts`. Maximum reaction plus
the allowance stays inside the 2,000 ms shared attempt expiry. A forged short claim must
now arrive within its claimed duration plus 1,000 ms of green, instead of at any point
before expiry.

The request payload is unchanged, so existing iOS clients need no update. Rooms saved
before this change (no stored reaction rules version), including matches already in
progress, keep their original validation; the next match in a reused room code starts on
v2. Solo and other independent attempts have no server green time, so this bound does
not apply to them; they keep only the wait + reaction elapsed-time check (see
Limitations).

Standalone screens emphasize milliseconds, average, fastest, five attempts and
final ranks. Lower average wins; the existing fastest-valid tie-break remains.
The reaction area uses more height, the overall countdown is hidden, and shared
attempts show automatic coordination instead of a misleading Next Attempt button.


Implemented locally in native iOS, with the existing authenticated Fastify live-room
service. Game ID `reaction-time`, rules version 1. No deployment is implied.

## Rules and modes

- Exactly **five scored attempts**, including penalties. Press Start/Next Attempt,
  wait on red (“Wait for green.”), then tap the green “TAP!” area.
- Every authorization gets a fresh cryptographic random integer wait of
  **2,000–6,000 ms**, independently per player/attempt. No green animation or
  advance haptic cue. The wait starts when red first draws on the device.
- Early taps show **Too Soon!** and cost **1,000 ms**. The green response window is
  one second; a missed window, interrupted attempt, or invalid measurement also
  costs 1,000 ms. Server attempt expiry is 20 seconds from authorization, allowing
  time for request delivery and rendering. No free retries.
- Each result has a separate Next Attempt button; a 600 ms server feedback gate,
  one-shot native touch handler, attempt index and authorization token prevent
  duplicate scoring or accidental double taps.
- Final average includes all five values. Fastest uses valid reactions only; an
  all-penalty game has no fastest valid tap. Displayed averages round to whole ms;
  rankings compare the exact sum, then the fastest valid reaction. Exact ties share
  a rank. Forfeits rank last and cannot win against a non-forfeiting player.
- **Solo:** Games → Reaction Time → Solo. Five-minute overall deadline; persistent
  personal best, recent history, resume/results and Play Again. Personal best is
  the lowest completed five-attempt average across modes; partial runs, deadline
  fills and forfeits are excluded. Penalties in a completed run still count.
- **Live 1v1 / Party (3–8):** existing six-character codes, host, ready checks,
  lobby and reconnect flow. Everyone starts attempts independently. Opponents see
  only completed-attempt counts until the entire match ends. Once everyone finishes
  or the **two-minute deadline** passes, show averages and the server's final ranks.
  Rematch creates one shared fresh lobby with the same game/mode/capacity.
- At the match deadline, all missing attempts receive 1,000 ms. A player who leaves
  forfeits and receives penalties for missing attempts. Disconnecting never resets
  an authorization or extends its original deadlines.

## Implementation and integrity

- Shared schemas: `packages/shared/src/reaction-time.ts`; scoring/comparison:
  `packages/games/src/reaction-time.ts`; server lifecycle:
  `apps/api/src/reaction-time.ts` and `live-service.ts`.
- Native game code: `apps/ios/BrainBattle/Games/ReactionTime/`. A UIKit drawing
  surface inside SwiftUI commits color and text together with no animation.
  `CADisplayLink` requests the green draw; `CACurrentMediaTime()` records that draw,
  and `UITouch.timestamp` measures touch-down on the same monotonic clock. A delayed
  draw starts the reaction clock later instead of consuming reaction time. Extra
  redraws do not reset it. Device wall-clock changes do not affect local scoring.
- Network time is not added to reaction measurements. The authenticated server owns
  progression, one-use random authorization tokens, penalties, aggregation, ranks
  and persisted outcomes. Bounds reject reactions below 80 ms or at/above 1,000 ms;
  submissions must allow at least the authorized wait + reaction duration on the
  server, with 100 ms scheduling tolerance. Unexpected timings receive penalties.
  Requests cannot supply a score/rank. Opponents never receive another player's
  authorization, random wait, or intermediate durations.
- Backgrounding, navigating away or losing connection during an active attempt
  invalidates it. Captured results (including their token and submission UUID) are
  durably queued for exact HTTP retry. Recovered active attempts without local
  timing evidence receive an interruption penalty. The server consumes missing
  active attempts on expiry even if the app never returns. Retry Saving handles
  uncertain submissions without creating a new scored attempt.
- API additions: `POST /api/reaction-time/solo`, `GET /api/reaction-time/history`.
  Existing room HTTP/socket commands add `reaction-start` and `reaction-submit`.
  Persistent state uses existing `live_rooms.state` JSON; **no migration** needed.
  **Render API redeployment is required** before an updated iOS app can use this
  game on the production API. No web deployment is needed for native play.

## Testing

```sh
npm run typecheck
npm test
node --import tsx scripts/reaction-time-fixture.ts
```

The last command runs an isolated in-memory API on `http://127.0.0.1:4018`, without
loading `.env` or changing the normal database. Keep it running for native Reaction
Time integration/UI tests. In Xcode open `apps/ios/BrainBattle.xcodeproj`, choose
BrainBattle and an iPhone Simulator. Run `ReactionTimeTests`,
`ReactionTimeIntegrationTests` and `ReactionTimeUITests` from the Test navigator.
The UI suite selects port 4018 with Debug launch arguments.

For manual play, run `npm run dev` (or `npm run dev -w @brain/api` for API only).
Debug iOS defaults to `http://localhost:4000`; use Profile → Settings to choose a
server. Open Games → Reaction Time. Verify a normal tap, a tap on red, all five
attempts, average/fastest/PB/history and Play Again. Background during red or green
and return: the attempt costs 1,000 ms. Two Simulator guests can create/join a 1v1
room; three or more can test a Party. Ready everyone, start, finish independently,
check progress privacy and final ranks, then rematch. Leave a guest idle to verify
the two-minute deadline. Different Simulator installations retain distinct guests.

Automated backend coverage includes scoring, randomized bounds, impossible timings,
false starts, five-attempt completion, stale/skipped/duplicate commands, PB/history,
independent duel tie-breaks, eight-player party ties/forfeits, native auth,
HTTP/socket privacy, recovery, deadlines and rematches. Native tests cover delayed
rendering, monotonic touch timing, false starts, one-second expiry, duplicate taps,
interruptions, durable command encoding, native duel/party transport, and UI play.

Local verification: `npm run typecheck` and all **81 backend tests** passed,
including 14 Reaction Time tests. On iPhone 17 Simulator, **54 native unit/integration
tests and six UI tests** passed, covering Reaction Time plus Number Memory and
Visual Memory regressions. Counting Boxes has backend and native unit regression
coverage; its full UI suite was not rerun for this change. Simulator signing must
retain the existing Keychain entitlements (do not disable code signing).

## Limitations

A modified client can read its own authorized wait and fabricate a plausible local
measurement. The shared-mode latency bound only limits how late a claim may
arrive; a modified client that submits a fabricated duration promptly is still accepted.
Solo and independent attempts have no server green timestamp, so their submissions are
bounded only by the authorized wait + reaction elapsed time and the 20-second attempt
expiry; a late, short claim there is not detected. Bounds and progression checks are reasonable casual-game protections,
not proof of an honest human tap or hardware attestation. The renderer timestamps
CPU drawing, not the physical display's photon output; refresh rate, display scanout,
input hardware and OS scheduling still affect millisecond precision. Simulator
checks cannot certify physical-device timing accuracy. A total network outage may
cause a server deadline penalty before a queued local result arrives. Solo requires
an API connection. Reaction Time is native-only; legacy web/async challenges remain
Counting Boxes. Validate physical iPhones before release.
