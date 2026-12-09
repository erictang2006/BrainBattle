# Brain Battle local performance verification

December 9, 2026. Tests used disposable fixtures on an 18-core Apple M5 Pro with 48 GiB RAM and Node 24.18.0. The load sample used in-memory PGlite. A separate PostgreSQL 17.12 fixture verified migrations, permissions, TLS and backup restore.

## Results

Run the local fixture from the repository root.

~~~sh
node --import tsx scripts/verify-local-performance.ts
~~~

The fixture creates 241 idle Solo Number Memory sessions, 5,000 historical rooms for one account, and eight active rooms with 40 distinct participants. Four two-player rooms release Counting Boxes simultaneously. Four eight-player rooms start their Mixed Battle stages in a separate deadline pass. The fixture uses a controlled server clock and direct service calls.

| Measurement | Local result |
| --- | --- |
| Idle scheduler pass | 241 candidate room transactions in the scan-and-visit comparison versus zero on the indexed pass. Measured 133.34 ms versus 0.26 ms. Both comparisons use the current per-room transaction, so the baseline omits the earlier roster read. |
| History across 5,000 archived rooms | 20 recent results and a lifetime best. Twelve serial reads took 11.62–14.72 ms with a median of 12.46 ms. Two queries replace the previous full JSONB read and one room transaction per Number Memory result. The lifetime aggregate still reads matching historical rows. |
| Active deadlines | Four Counting Boxes and four Mixed rooms processed in two passes with eight room publications, no missed controlled-clock deadlines, and 16.73 ms of process CPU across both passes. |
| Process memory | 701 MiB RSS at the end of the PGlite fixture, including the in-memory database, synthetic history and test harness. |
| Transport | A separate Socket.IO fixture uses real loopback connections with delayed sends, delayed acknowledgment handling, and reconnection. Browser tests use the production Next.js build over the local proxy. [Socket.IO fixture](../tests/room-responsiveness.test.ts) |

These figures describe one local fixture. WAN latency, hosted Postgres pool occupancy, Supabase capacity and peak Render memory require staging measurements.

## Initial staging envelope

Rehearse eight active rooms and 40 players on a single disposable Render/Supabase staging instance. Repeat under a shared proxy and from separate networks. For the initial public cohort, use four concurrent rooms and roughly 24 concurrent players as rollout checkpoints after staging passes. Increase gradually using actual resource and quota measurements.

- Record readiness failures, scheduler lag and room updates, request p50/p95, published frames, memory, CPU and database connections during play and after guests leave. Compare PostgreSQL query plans for the deadline scan and for a high-history account. Sample locks and pool saturation on staging.
- Investigate repeated readiness failures, peak scheduler lag over 250 ms for several intervals during play, repeated HTTP 429 responses from an ordinary group, sustained CPU above 70%, or memory above 75% of the provisioned limit. Confirm thresholds on staging before widening access.
- Exercise reconnect bursts, a process restart during a reveal, 2–8-player rooms, and deletion or blocking while a lobby is changing. The app's minute budgets cover the immediate peer and guest. Direct provider and distributed traffic controls depend on the provider or a correctly configured trusted edge.

## Implementation inventory

- API scheduling, projection, authorization, retries and startup live in app.ts, index.ts, live-service.ts, box-survival.ts, reaction-time.ts, service.ts and allocation-retries.ts under apps/api/src.
- Database and wire changes include the deadline column and indexes, the private allocation retry table and grants, async history indexes, database schema/startup, and shared live and Reaction Time contracts. [Migration 0011](../packages/db/migrations/0011_room_deadlines_and_allocations.sql)
- Native changes cover the live room model and views, Reaction Time rendering and DTOs, API retry handling and session cleanup. Web changes cover keyed retry handling and a bounded HTTP API proxy.
- Verification includes release-hardening.test.ts, migration and compatibility tests, the local performance script, the multiplayer fixture and read-only security CI. Operational guidance is in the readiness, production, security, moderation and gameplay documents.
