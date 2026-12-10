# Multiplayer performance and progression

## Visual Memory

The v10 client held the first tap in each burst for 35 ms. After a socket submission, it decoded a full personalized snapshot even when the answer only changed that player's tiles. Each mutation also broadcast another personalized snapshot to every watcher. The native tile waited near the middle of its flip for authority. That combination delayed both the first submission and the visible result.

In v11 standalone Friends rooms, the client collects taps for 8–30 ms depending on measured round-trip time and keeps up to four ordered prefixes in flight. A pending tile has a neutral border. Its correct or incorrect face animates after the server accepts the tap. The same-turn receipt includes the player's accepted tiles, errors, lives, and revision. Only the submitting player and their other authorized sessions receive that receipt. A phase change, a terminal selection, or a shared update still sends the full room projection. The client maintains a separate receipt revision so a fast ACK cannot discard an older full snapshot with a roster or phase update. Recovery replays the same ordered prefix against the same match, level and attempt.

The server still serializes edits under the room lock, checks active membership and authorization, and persists scoring before acknowledging. It avoids the roster profile query on steady v11 recall input, where no player profile is edited. The payload contains no seed or hidden pattern. Previous clients and Mixed Battle keep their existing message contract.

### Local measurements

`scripts/multiplayer-timing.ts` uses a new in-memory PGlite database for each sample group, a real local Fastify and Socket.IO server, and two or eight guests. Each cell covers four Visual Memory levels and 52 or 208 scheduled taps, respectively. The harness adds symmetric software delays to command and ACK delivery to model the specified round-trip times. It keeps the same four-in-flight limit as the native client. HTTP timings use Fastify injection with the same modeled delays. A complete turn or a phase boundary can still produce a full snapshot.

| Players | Added RTT (ms) | v10 p50 / p95 / max (ms) | v11 p50 / p95 / max (ms) |
| ---: | ---: | ---: | ---: |
| 2 | 0 | 35.8 / 47.3 / 50.4 | 14.8 / 16.5 / 16.6 |
| 2 | 50 | 93.1 / 106.8 / 107.9 | 68.9 / 74.0 / 85.4 |
| 2 | 100 | 145.6 / 153.8 / 154.8 | 123.9 / 134.3 / 135.6 |
| 2 | 220 | 262.7 / 275.0 / 275.8 | 260.5 / 269.0 / 269.4 |
| 8 | 0 | 53.2 / 62.6 / 63.9 | 23.2 / 29.2 / 38.0 |
| 8 | 50 | 110.2 / 126.6 / 133.2 | 82.7 / 97.7 / 114.3 |
| 8 | 100 | 155.1 / 165.1 / 167.1 | 132.4 / 145.2 / 147.5 |
| 8 | 220 | 283.6 / 301.1 / 303.4 | 269.4 / 284.2 / 286.9 |

| Players on loopback | Full state events per burst (median) | Full state JSON bytes per burst (median) | ACK JSON bytes over four rounds | Commands over four rounds |
| ---: | ---: | ---: | ---: | ---: |
| 2 | 8 → 4 | 15,698 → 8,496 | 39,162 → 33,660 | 20 → 44 |
| 8 | 128 → 64 | 739,376 → 384,432 | 460,533 → 255,171 | 80 → 168 |

| Eight players on loopback | v10 p50 / p95 / max (ms) | v11 p50 / p95 / max (ms) |
| --- | ---: | ---: |
| Batch scheduler | 37.13 / 38.06 / 38.16 | 9.21 / 10.46 / 11.00 |
| Transaction entry | 0.08 / 0.11 / 0.79 | 0.07 / 0.09 / 1.21 |
| Guest fence and authorization | 0.42 / 0.53 / 0.64 | 0.38 / 0.47 / 1.07 |
| Room row query and lock | 0.24 / 0.33 / 0.39 | 0.22 / 0.26 / 0.31 |
| Roster and pre-mutation serialization | 0.26 / 0.35 / 0.85 | 0.01 / 0.01 / 0.02 |
| Engine and command | 0.03 / 0.05 / 0.06 | 0.02 / 0.03 / 0.04 |
| Serialize and persist | 0.35 / 0.46 / 0.58 | 0.30 / 0.38 / 0.79 |
| Snapshot projection | 0.11 / 0.15 / 0.18 | 0.10 / 0.12 / 0.15 |
| Transaction commit | 0.08 / 0.10 / 0.11 | 0.07 / 0.08 / 0.10 |
| Broadcast authorization query | 0.28 / 0.37 / 0.73 | 0.25 / 0.28 / 0.31 |
| Personalize and emit broadcast | 0.28 / 0.35 / 0.38 | 0.25 / 0.30 / 0.35 |
| Socket submission to ACK | 22.33 / 26.12 / 26.58 | 13.93 / 20.25 / 28.31 |

The tap metric runs from scheduled input to the first ACK that records that tile. It excludes device touch dispatch, paint, display refresh, animation, Wi-Fi variance, and hosted PostgreSQL. The transaction-entry and row-query timings measure local queue entry and the complete `SELECT … FOR UPDATE` round trip. They cannot isolate the lock wait from the database query, and they do not establish that hosted locks are cheap. Receipt bytes and room-state event counts measure application JSON before WebSocket framing. A fixed 8 ms window cut local delay but filled all four in-flight slots at 220 ms and delayed some taps by a second round trip. The final window varies with the measured RTT. On faster links the shorter batch can produce more commands while sending fewer bytes. The server-side engine and serialization measurements are in each JSON line produced by the harness.

```sh
node --import tsx scripts/multiplayer-timing.ts 10
node --import tsx scripts/multiplayer-timing.ts 11
```

## Launch and room entry

On launch the app checks the local deletion record and Keychain, then restores the guest. The first successful session response supplies the profile. Home renders after verification. Home still loads the legacy challenge feed independently. The individual game histories now load from Battle History, where they are used, or from each game's own screen.

A normal Friends entry already creates or joins the room before navigation. The room view now opens the socket using the existing credential, watches the room and samples the clock concurrently. The watch ACK confirms the authenticated viewer and membership. A rejected or missing credential uses the existing guest recovery flow and verifies the same identity before retrying. Reopening a room or recovering a socket uses the same membership check. If the lobby removed an offline member, one authenticated join can restore the seat when the lobby still admits players. A phase or round update that arrives ahead of the watch ACK is applied after the viewer is confirmed.

| Eight players | Added RTT (ms) | v10 p50 (ms) | v11 p50 (ms) |
| --- | ---: | ---: | ---: |
| Host after create | 0 | 7.6 | 5.5 |
| Guest after join | 0 | 7.2 | 4.9 |
| Host after create | 50 | 289.3 | 125.1 |
| Guest after join | 50 | 299.1 | 123.0 |
| Host after create | 100 | 552.7 | 224.3 |
| Guest after join | 100 | 547.2 | 223.9 |
| Host after create | 220 | 1152.8 | 468.2 |
| Guest after join | 220 | 1159.0 | 463.8 |

On loopback, the final harness measured 0.3 / 1.0 / 2.2 / 2.4 / 1.5 / 3.3 ms respectively for the first health request, verified profile, room creation, initial join, socket handshake, and room watch. API and database initialization for that run took 251 ms. The room-entry table begins after the initial create or join and ends after both watch and clock sync. It includes the repeated verification and join from the v10 native room orchestration model.

Debug signposts cover app initialization, local credential checks, guest verification and rotation, history, room creation and joining, socket connection, the initial room projection, and the Visual Memory path from pressed-state update and tap action through batching, socket send, ACK receipt, decoding, reconciliation, interactive view update, and flip completion. They contain event names and timings only. The pressed-state and interactive-view events are SwiftUI update markers. A device recording is needed to measure first visible pixels.

## Hosted API

Public read-only health and readiness probes returned HTTP 200. Warm health responses took about **135–178 ms** end to end and readiness responses about **168–175 ms**. These are single public requests from the development machine. The previously observed **43-second** cold request came from the supplied playtest. The observed Free service in Virginia had one instance, roughly 0.15 CPU, 512 MiB RAM, roughly 229 MiB resident memory, and recent sampled CPU below about 10% of its limit. The dashboard observation reported commit `b45f3ed` and Auto-Deploy disabled. CPU saturation, hosted room-command latency, PostgreSQL region and pool waits remain unverified.

Render Free services spin down after 15 minutes without traffic and can take about a minute to wake up. A paid Render service is justified if avoiding those idle wakeups is worth the recurring cost. It would improve launch, creation, and joining when those requests otherwise wake an idle API. The warm probes and local multiplayer tests do not justify an upgrade to improve active Visual Memory or concurrent capacity. Use hosted command distributions, pool waits, database and API regions, and utilization during a representative workload before sizing compute. [Render Free service behavior](https://render.com/docs/free#spinning-down-on-idle) · [Render service metrics](https://render.com/docs/service-metrics)

## Reaction Time

The server scores exactly five attempts and fills missing attempts on deadline or departure. Early taps, timeouts, interruptions and rejected timings each score 1,000 ms. The rank calculation compares exact totals, then fastest valid reaction. Equal totals and equal fastest valid reactions share placement. Personal bests use completed Solo attempts. Mixed Battle converts the authoritative placements with its existing points formula.

The controlled example reproduces a valid result. A's 200, 210, 190, 220 and 1,000 ms produce a 364 ms average. B's 250, 240, 260, 250 and 240 ms produce 248 ms and first place. Changing one of B's 250 ms attempts to 251 ms produces 248.2 ms. Both averages previously displayed as 248 ms. Native result cards, rankings, history, personal bests and sharing now preserve the decimal where present. Attempt rows distinguish the 1,000 ms penalty from a measured reaction, and result cards label the average and fastest valid reaction separately.

UIKit timestamps the first green drawing on the monotonic clock and reads touch-down from the recognizer. The server checks current attempt authorization, token, clock bounds and prior submissions. Display scanout remains unmeasured. Delayed green frames, recovery after the cue, or excessive shared-clock uncertainty can yield an interruption penalty. In particular, a stable 220 ms RTT can exceed the existing 100 ms half-RTT limit. The audit preserved that fairness rule.

## Progression

The host sets progression in **Game Settings** between the selected game and player list. Guests can read the setting. A change resets lobby readiness before the first game. A running match, reconnect, service restart, or same-room replay uses the saved configuration.

| Game | Standalone Friends default | Everyone Ready behavior |
| --- | --- | --- |
| Counting Boxes | Everyone Ready | After the reveal, survivors have the existing 30 seconds to ready. Inactive players forfeit. |
| Visual Memory | Automatic | The completed board stays visible. Automatic still uses the four-second transition. |
| Number Memory | Automatic | The previous number and answer results stay visible until the next release. |
| Odd One Out | Automatic, 10 rounds | The round results stay visible. The host can select 5, 10, 15, or 20 rounds. |
| Reaction Time | Automatic | The gate opens between attempts. The existing cue preparation and measurement are unchanged. |
| Object Memory | Automatic | The gate opens after the level's feedback. The next collection stays private until study begins. |
| Quick Math | Continuous 30-second sprint | — |
| Mixed Battle | Existing seven bounded stages | — |

Apart from Counting Boxes, the server waits up to 60 seconds for eligible players. It then starts one three-second countdown, either when all are ready or when the review deadline expires. A missed Ready adds no new penalty in these games. An offline player can rejoin during review and faces the game's usual penalties once active play resumes. Exits, elimination, moderation and guest deletion remove ineligible players. A match-wide cap can end the match during review. Match and turn checks reject stale, duplicate, or unauthorized actions without scheduling a second countdown.

## Verification and rollout

- Backend first, then iOS. Experience 11 enables the lobby controls and private Visual Memory receipts. Verify the backend with version 10 and version 11 clients before releasing the app. A v10 client receives an update-required response when it tries to enter a v11 room. Existing rooms keep their stored experience version.
- No migration is required for progression or the receipt protocol. A later avatar retirement is tracked separately in the [production runbook](PRODUCTION_RUNBOOK.md#retired-avatar-storage).
- TypeScript checking and all 261 Vitest cases passed. All eight Chrome tests passed against a local production-mode build. The development-mode browser run hit a Next.js router initialization error. A Swift 6 smoke check on macOS verified reordered receipts, terminal reconciliation, decimal average formatting and penalty labels using platform adapters for iOS-only views.
- The workstation has Swift and the macOS SDK but no full Xcode installation or Simulator runtime. The signed iPhone build, Xcode XCTest/XCUITest, two-Simulator and physical-device runs are pending.
- On two physical devices, time the local neutral border and first authoritative flip with Instruments and a high-frame-rate recording. Include an immediate-response fixture, real reconnects, the four latency conditions, eight simultaneous players, Reduce Motion, terminal animations and both themes. Measure a clean launch and room entry on warm and idle infrastructure separately. Check green draw, display scanout and touch-down with a stable and a high-uncertainty connection.
