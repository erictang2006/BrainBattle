# Brain Battle production release runbook

Use the [final release checklist](FINAL_RELEASE_CHECKLIST.md) to record ownership, verification evidence and approvals for the public launch.

December 9, 2026. Guest account deletion and native release preparation are implemented in this workspace. Keep public submission on hold pending the signed-device and disposable hosted checks in this runbook and the readiness audit. The detailed provider settings are in the [hosted configuration checklist](SECURITY_RELEASE.md).

## P0 · Release blockers

- **Identify the deployed revision.** The latest public GitHub commit and Security checks are recorded in the final release checklist. Record the candidate and independently check the current Render revision. The public health route does not disclose its revision. Record the actual live commit from Render before choosing a rollback target.
- **Verify real provider protection and availability.** On December 9, public HTTPS returned 200 for health and readiness. Health took 42.75 seconds on the first request. The provider configuration, WSS and backup controls still need direct evidence. Check Render Events and Logs and verify health from another network. Complete the Supabase, TLS, and burst checks on a disposable staging environment using the exact candidate. A local PostgreSQL or mocked Auth test does not prove hosted settings.
- **Have a verified backup and recovery point.** Record the database migration journal, backup location, restore verification, and last known working backend revision. Review the old and new client gates below before production changes.
- **Publish only a reviewed candidate with green checks.** Confirm the commit includes the new migration and workflow files, the pending gameplay changes are intentionally included, GitHub Actions passes, and production Auto-Deploy cannot release it before approval.

## Completed locally

- The December 9 native release-preparation candidate passed 212 backend tests and eight Chrome scenarios. TypeScript and the production build passed. npm audit and the redacted working-source secret scan returned zero findings. Standalone Swift checks covered guest restore and offline retry. The signed iOS and hosted gates remain open.
- The independent security fixes remain in the candidate, including membership checks, per-player socket authorization, answer handling, patched dependencies, private database grants, strict PostgreSQL TLS, and bounded authentication operations.
- New anonymous provider accounts share a limit across web and native of 12 per immediate peer and 45 per API instance per minute. The quota applies before calling Supabase. Existing authenticated restores bypass the signup quota. Provider signup `429` remains `429` with a `Retry-After` header. Room allocations also have a pool of 60 per API instance per minute, in addition to the existing 15 per guest and 20 join requests per guest. A new multiplayer lobby allocation is refused when the guest already hosts five unexpired lobbies. Solo play, idempotent allocation retries, host transfer, and party rematches that reopen the same room stay available. At the cap, new allocation returns `429` with a message to leave a room. Each guest can hold six authenticated sockets inside the 1,024-socket instance cap. When `BRAIN_TRUST_PROXY_HOPS` is set, each public client address can also hold at most 64. Unset, there is no per-address socket cap, because the TCP peer may be a proxy carrying many users. Private and loopback addresses are always exempt from it. IPv6 addresses share per-address budgets by /64. When a minute's 20,000-key budget table fills, new keys share one overflow allowance instead of all being refused.
- Once per minute, housekeeping can close up to 50 unwatched lobbies past their existing expiry and unwatched legacy live rounds that have been idle for 24 hours while waiting for an untimed answer. The hot scheduler skips those unwatched untimed rounds. Watched rooms, existing solo progress, results, profiles, and locked answers are preserved. Socket presence is removed at disconnect and old offline tracking ages out. Closing a room keeps its database record.
- Permanent instructions are in [AGENTS.md](../AGENTS.md). The [workflow](../.github/workflows/security.yml) uses read-only permissions, scans the checked-out source and available change range with Gitleaks redaction, runs `npm audit` at high severity, typechecks, and tests authorization, rate limiting, persistence, and migrations. GitHub still needs to run it against the reviewed commit.
- The initial security audit backend suite passed 172 tests across 20 files. TypeScript checks passed. The working-source secret scan and current npm advisory scan reported zero findings. The workflow YAML parsed locally.
- The unchanged native source from GitHub `03414f8` passed three Simulator integrations against the updated API. They covered Counting Boxes session restore, disconnect and same-round completion, plus a Visual Memory duel and three-person party. Actual installed TestFlight build numbers and hosted compatibility still need the dashboard and device check below.
- Disposable PostgreSQL 17 rejected untrusted and wrong-host certificates, applied all eight migrations, preserved an existing 0004 profile and scored attempt on upgrade, and enforced private-table denials for the simulated Supabase roles. An encrypted production backup was not created. The local custom-format archive did restore the original profile, score and journal into a second disposable database.

## Pending migration inventory

The repository includes 0001–0016. Run this **read-only** in **Supabase → SQL Editor → New query** on the intended project. Expected after deployment is one row per version from 1 through 16. If the table is missing or the list has unexpected gaps, resolve the database target and migration history before starting the new API.

```sql
select version, applied_at from public.brain_migrations order by version;
```

| File | Compatibility with existing data |
| --- | --- |
| `0001_initial.sql` | Baseline profiles, async matches, rounds and attempts, with RLS. Confirm journal entry 1. |
| `0002_live_rooms.sql` | Baseline live room store with RLS. Confirm entry 2. |
| `0003_untimed_answers.sql` | Allows a null answer deadline. Existing deadlines remain. Confirm entry 3. |
| `0004_ten_rounds.sql` | Widens the round-number constraint to 10. Existing rounds remain. Confirm entry 4. |
| `0005_avatars.sql` | Adds a non-null avatar with the `fox` default. Existing names, IDs, and history remain. |
| `0006_private_tables.sql` | Enables RLS on the journal and revokes client and public grants on private tables. The API database role must still be able to migrate and read/write directly. |
| `0007_running_room_index.sql` | Adds a partial index on running rooms. |
| `0008_room_housekeeping_index.sql` | Adds a partial index for bounded housekeeping. The migration itself deletes or updates no rows. |
| `0009_guest_deletions.sql` | Adds the private deletion ledger, an alias marker on profiles, and host/guest indexes. Applying the migration does not delete player data. |
| `0010_guest_safety.sql` | Adds private moderation and signup retry tables plus a room membership index. |
| `0011_room_deadlines_and_allocations.sql` | Adds indexed room deadlines and private retry records for idempotent allocations. |
| `0012_photo_avatars.sql` | Historical migration for the retired upload feature. Retained for existing journals. |
| `0013_integrity_and_index_cleanup.sql` | Drops six unused indexes, adds NOT VALID integrity checks on settled attempts, a trigger that makes settled attempts immutable, and revokes default client privileges. After auditing, run `ALTER TABLE attempts VALIDATE CONSTRAINT attempts_settled_together;` |
| `0014_live_room_deletion_lookups.sql` | Adds two expression indexes on `live_rooms` (`state->>'hostId'`, and `state->>'rematchCode'` where the key exists) so account deletion finds rooms without scanning every room. No rows change. The transactional runner cannot use `CREATE INDEX CONCURRENTLY`, so each build reads the whole table and blocks `live_rooms` writes (all live gameplay) until it finishes: time it on a staging copy, and deploy in a quiet window. |
| `0015_retire_photo_avatars.sql` | Drops the unused media schema when the legacy media inventory is empty. Preset selections and report and decision rows are preserved. |
| `0016_solo_runs.sql` | Creates private Solo records and backfills eligible results. Time the scan on staging, check the journal and grants, and compare counts with completed rooms. See [Solo records](SOLO_RECORDS.md). |

The actual unapplied list is the difference between that journal and the repository inventory. Startup applies missing migrations transactionally. PostgreSQL index builds and schema changes can wait on locks, so verify migration time on staging and use a quiet deployment window.

### Rehearsal: 25ee562 to 7b041c3 (0012–0016 in one startup)

The live API on December 17 was 25ee562, whose journal ends at 0011, so the next deploy applies 0012–0016 in one startup transaction. This was rehearsed on disposable PostgreSQL 16.16 with the `anon` and `authenticated` roles. 25ee562 created the schema through 0011 and played real Solo runs of all seven games through its own API, including one run per game that the player left. Seven malformed legacy rows were added, and the rooms were copied up to 196,035 `live_rooms` rows (284 MB). Then 7b041c3's `npm run db:migrate` ran while a gameplay-style client wrote to `live_rooms` every 50 ms.

- **Result.** The upgrade took 4.2 s. The journal shows 1–16, all fourteen private relations have RLS with no `anon` or `authenticated` grants, and the `pg_temp.solo_value` helper is gone. Every one of the 63,021 eligible runs was backfilled, and no left run was recorded. Six of the seven malformed rows were skipped. The seventh listed two room-level players, which Solo capacity rules out, and was recorded. Legacy Odd One Out runs get a null `round_count`, matching the legacy, level-based records.
- **Lock window.** A `live_rooms` write waited up to 3.5 s. Profile reads were not blocked. The wait grows with the table, so read the size first: `select count(*), pg_size_pretty(pg_total_relation_size('public.live_rooms')) from public.live_rooms;`
- **0012 precondition.** 0012 expects exactly one unique constraint on `player_reports` and aborts the whole startup otherwise. Expect `1` from `select count(*) from pg_constraint where conrelid = 'public.player_reports'::regclass and contype = 'u';`
- **Runs finished during the switch.** Render keeps the old instance serving until the new one is healthy, so Solo runs that finish on it after the migration commits are not recorded. Once the new deploy is live, run the contents of `0016_solo_runs.sql` once in the SQL Editor. It is idempotent. In the rehearsal a second run took 3.6 s and added only the one run completed after the first, with no duplicates.
- **Not covered.** Hosted Supabase settings, TLS, PostgreSQL 15 or 17, and room shapes written by builds older than 25ee562.

## Operator checklist before deployment

1. **GitHub.** On [the repository](https://github.com/erictang2006/BrainBattle), open **Code → Commits** and record `main`. On Render, pause Auto-Deploy before pushing the release candidate. In **GitHub → Actions → Security checks**, confirm the exact release commit passed with no skipped security job. On this public repository, private-repository opt-in is unnecessary. Under **Settings → Rules → Rulesets**, you can require the `local-security` status check on `main` once it has run and is selectable. [GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
2. **Supabase.** Use **Authentication → Sign In / Providers** to confirm anonymous sign-ins and **Authentication → Rate Limits** to inspect the anonymous signup limit. Use **Integrations → Data API** and **Database → Settings → SSL Configuration** as described in the [hosted checklist](SECURITY_RELEASE.md). Run its RLS and grant query after staging migration for all fourteen private relations after migration 0016. Expect no client grants or unprotected app tables. Keep CAPTCHA off until both clients can supply a challenge token. [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
3. **Render.** In **API service → Deploys** (or the deploy entry in **Events**), open the current live deploy and record its commit and deploy time. In **Settings**, verify the repo, branch, commands, `/api/health`, and Auto-Deploy setting. Check **Environment** against the hosted checklist and use **Compute → Manual Scaling** to verify one instance with autoscaling off. Confirm a recovery deployment that honors the deletion ledger before relying on it. [Render deploys](https://render.com/docs/deploys) · [Render rollbacks](https://render.com/docs/rollbacks)
4. **App Store Connect.** Open **Apps → Brain Battle → TestFlight → iOS Builds**, then check the build assigned to each internal and external group. Record the oldest installed build you intend to support. Confirm an existing guest can resume on it after the candidate backend changes. Verify the current build in staging separately, using a debug build or isolated build configuration that points at staging. Keep the existing Release API origin for the distributed version. [Apple TestFlight testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
5. **Cost and alarms.** In **Render Dashboard → Billing**, confirm the current service plan, usage and included bandwidth/build limits. Set a notification threshold if the workspace offers one. In **Supabase organization → Billing → Usage**, record the current database size, egress and Auth usage, and keep the Spend Cap enabled where the plan offers it. Check what the cap covers on that plan before treating it as a hard budget. In **GitHub account or organization → Settings → Billing and licensing → Budgets and alerts**, check Actions spending for private or otherwise billable workloads. Keep one API instance and avoid paying for extra infrastructure unless staged traffic shows a need. [Render billing](https://render.com/docs/billing) · [Supabase Spend Cap](https://supabase.com/docs/guides/platform/spend-cap) · [GitHub budgets](https://docs.github.com/en/billing/managing-your-billing/using-budgets-to-control-spending)

### Validate guest abuse protection on staging only

Use a fresh minute with at least 12 new sign-ins left in the Supabase staging provider quota. This creates up to 12 disposable auth users. It sends no session cookies or tokens and prints only status codes. Set `BRAIN_STAGING_ORIGIN` to an explicitly disposable staging origin, never a public production alias.

```sh
: "${BRAIN_STAGING_ORIGIN:?Set the disposable staging HTTPS origin}"
test "$BRAIN_STAGING_ORIGIN" != https://brain-battle-api.onrender.com || exit 1
for n in $(seq 1 13); do
  route=session
  if [ "$((n % 2))" = 1 ]; then route=native/session; fi
  curl --proto '=https' --max-time 10 -sS -o /dev/null \
    -w '%{http_code} retry=%header{retry-after}\n' \
    -X POST "$BRAIN_STAGING_ORIGIN/api/$route"
done
```

Expect HTTP `200` for the first 12 and `429` with `Retry-After` for the last, provided the minute did not roll over and the requests share an immediate peer. If a provider quota triggers sooner, inspect **Supabase → Logs Explorer → Auth** and compare Render logs. Confirm an established guest can still restore the same profile during exhaustion. Repeat normal play from a second network and through the usual web proxy if enabled. The app does not trust client-supplied forwarding headers. Multiple users can share one immediate peer limit behind a proxy unless the opt-in client address settings below are verified. Signups directly at Supabase are controlled by Supabase rather than the app budgets.

### Client addresses behind a proxy

By default the API ignores `X-Forwarded-For` and keys per-address budgets to the immediate TCP peer. On Render that peer is Render's load balancer, so every user shares one signup, join and handshake budget. The per-address socket cap of 64 applies only when `BRAIN_TRUST_PROXY_HOPS` is set, so an unset API never caps a shared proxy address. Two opt-in settings fix this. **Warning:** set them only when every request reaches the service through the edge described. If clients can reach the API or web service without passing that edge, or the hop count is too high, any client can choose its own address and evade per-address limits.

- **API `BRAIN_TRUST_PROXY_HOPS`.** This is the number of proxies in front of the API that append to `X-Forwarded-For`. Unset means no forwarding header is trusted. The API then takes the entry that many hops from the right, matching Fastify `trustProxy`. Leave this unset for hosted Brain Battle until staging confirms the exact chain and that the address used for limits is set by the trusted edge on every active route. Socket.IO handshakes use the same setting, and setting it also enables the 64-socket per-address cap.
- **Web `BRAIN_CLIENT_IP_HEADER`.** This applies only when the optional Next.js web service proxies `/api`. Unset forwards no client address. When set, the proxy reads the client IP only from that header and sends it to the API as the only `X-Forwarded-For` entry. Any `X-Forwarded-For` the browser supplied is dropped. On Render use `true-client-ip`, which Cloudflare overwrites at the edge. For a list-valued header, the last entry is used.
- **Render setup with the web proxy.** Set web `API_URL` to the API's private network address (for example `http://brain-battle-api:10000`), not its public `onrender.com` URL. The web proxy is then the API's only hop on that path and sends a single `X-Forwarded-For` entry. A smaller chain falls back to the leftmost entry. Treat that fallback as untrusted until the ingress guarantees that only the intended proxy can produce the header. Through a public `API_URL` the API would see the web service's egress address instead. The web `/socket.io` rewrite is not covered by `BRAIN_CLIENT_IP_HEADER`. Browser sockets through it keep whatever header the rewrite forwards, so verify that path before enabling the web socket rewrite with trusted hops.
- **Verify on disposable staging.** Run the signup quota check above from one network with the setting enabled. Expect `429` on the 13th signup. Repeat it with a random `X-Forwarded-For` (and `True-Client-IP` through the web proxy) on every request. The 13th must still be `429`, which shows the spoofed header changes nothing. A second network must still get `200`. If the first network is never limited, or the spoofed run is not limited, unset the variable and recheck the hop count.

### Backup and restore rehearsal

1. Check **Supabase → Database → Backups**. Record the latest available restore point and coverage. Prefer a built-in backup already included on the plan. On plans without a suitable downloadable backup, take an encrypted logical copy of the app tables. Keep it outside Git and shared folders. The logical dump below leaves Supabase Auth identities, Storage and provider settings in the original project. A project recovery that restores Supabase Auth must also reconcile deleted Auth users before opening traffic. For a disaster that loses the project, use a verified project-wide recovery plan. [Supabase backups](https://supabase.com/docs/guides/platform/backups)
2. Use the journal and catalog in the [final release checklist](FINAL_RELEASE_CHECKLIST.md#read-only-production-sql) to match the dump table flags to the schema that actually exists. A pre-0010 deployment has no safety, enrollment or allocation retry tables. From a private operator machine, set `PGHOST`, `PGPORT`, `PGUSER` and `PGDATABASE` from the **Connect** panel in the intended project. Use the verified direct or session pooler endpoint and CA. Use a `pg_dump` client compatible with the server version. At the password prompt, enter the database password locally. Do not put it in the command or in a shell export. Use separate shells for backup and restore.

```sh
umask 077
cd /absolute/path/on/your/encrypted/backup-volume || exit 1
export PGSSLMODE=verify-full
export PGSSLROOTCERT=/absolute/path/to/supabase-ca.pem
backup="brain-battle-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --password --format=custom --strict-names --file="$backup" \
  --table=public.profiles --table=public.matches --table=public.rounds \
  --table=public.attempts --table=public.live_rooms --table=public.brain_migrations \
  --table=public.guest_deletions --table=public.player_blocks --table=public.player_reports \
  --table=public.guest_restrictions --table=public.moderation_actions --table=public.guest_enrollments \
  --table=public.allocation_retries \
  --exclude-table-data=public.guest_enrollments --exclude-table-data=public.allocation_retries
pg_restore --list "$backup"
shasum -a 256 "$backup"
```

3. Rehearse only on an empty disposable database with the relevant roles. In the restore shell, check the destination with `psql -X -c 'select current_database(), inet_server_addr();'`. Then run `pg_restore --exit-on-error --single-transaction --no-owner --dbname=DISPOSABLE_DB /absolute/path/to/backup.dump` with the disposable server's connection settings. Expect a successful restore, matching table counts and journal entries, and a sample saved result visible to its owner. In hosted staging also confirm RLS and client grant denials. Store the backup checksum, time, and restore result securely. Do not restore into production as a rehearsal.

### Deployment and rollback

1. Keep production Auto-Deploy off. Test the exact Git commit on staging with the intended database role and CA. Save evidence of the journal, grants, Auth quota behavior, old-client restore, and smoke tests. Commit and push only the approved candidate. Recheck backups and the rollback artifact before release approval.
2. Once production deployment is explicitly approved, deploy the API first using **Render → API service → Deploys → Manual Deploy → Deploy a specific commit**. Enter the reviewed SHA and click **Deploy Commit**. Wait for the service to show live. Use `curl --proto '=https' --max-time 60 -fsS https://brain-battle-api.onrender.com/api/health` and expect HTTP `200` with `{"ok":true,"auth":"supabase"}`. Confirm the exact commit in Deploys and versions 1–16 in the journal. Keep the existing cloud project, signing secret and mobile API hostname.
3. Run the post-deploy smoke test. Defer distributing the new iOS build until these checks pass. Already installed clients can keep using their supported room contracts. A v7 room requires a v7-capable app. Earlier clients receive an update prompt when joining one.
4. If the service will not start, check the logs for database TLS and role or migration errors before retrying. For a failed release with a compatible, deletion-aware recovery build, use **Render → API service → Deploys → previous successful deploy → Rollback → Rollback to this deploy** if the artifact remains available. Render can reuse the older deploy's environment variables and instance count. Verify the settings on the resulting deploy, then repeat health, guest restore and grant checks. Leave additive migration entries in place. Hold public rollout if the rollback would reintroduce security gaps.
5. Old server releases do not understand all newly stored game types or rules. Before rolling back, check the shared database for room versions and formats newer than that artifact. If newer rooms or clients are in use, prefer a forward fix that preserves their data and state. Repair or restore production data only under separate approval after assessing data loss since the backup. Do not run down migrations or delete new rooms as a rollback shortcut. [Render rollbacks](https://render.com/docs/rollbacks)

```sql
select coalesce(state->>'experienceVersion', 'legacy') as experience,
       coalesce(state->>'format', 'counting-boxes') as format,
       state->>'rulesVersion' as rules_version, state->>'status' as status,
       count(*) as rooms
from public.live_rooms
group by 1, 2, 3, 4 order by 1, 2, 3, 4;
```

### Quick Math and experience v8 rollout

Deploy the API to staging before installing a v8 candidate. Quick Math reuses the existing live-room JSONB schema and needs no additional migration. Keep existing room records and their experience versions. Verify an installed older client can still create, join, and resume its own rooms, and that a v8 room gives it an update message. Verify both clients can join an eligible older room and see the original five Mixed stages. Exercise Quick Math’s shared deadline on two networks, including cooldown and disconnected finalization, before considering production. Use the [Quick Math spec](minigames/QUICK_MATH.md) for benchmark commands and the local results.

### Object Memory and experience v9 rollout

Stage the compatible API before distributing a v9 candidate. Use installed v8 and earlier clients to confirm their own rooms still work and a v9 join gives the update message. On v9 confirm the Object Memory study clock, private phase delivery, active deletion, and all seven Mixed stages. The six-stage v8 and five-stage v7 lineups stay available. Object Memory uses the existing JSONB room and indexed deadline storage. See [rules and verification](minigames/OBJECT_MEMORY.md).

### Post-deployment multiplayer smoke test

- Check `/api/health`, Render Events and Logs, the migration journal, and Supabase grant queries. No unexpected `5xx`, Auth quota errors, database retries, or TLS errors.
- First resume an existing guest on the oldest supported installed app. Confirm the same name, avatar if supported, history and saved result. Create and complete a legacy two-player room with both devices on that app. Verify reconnect, unchanged round deadlines, and matching results.
- On the new app test a two-player room and an eight-player Mixed Battle in staging. Verify six-character join, ready/start authority, all seven v9 stage transitions, leaderboard, and same-code rematch. Verify the six-stage v8 and five-stage v7 paths independently. Background one client during a round and reconnect it. Verify a third unjoined guest cannot watch or submit. Test Counting Boxes Ready and the shared countdown, plus a Visual Memory mistake and results transition.
- With production approval for test records, run `node --import tsx scripts/check-hosted-beta.ts https://brain-battle-api.onrender.com` for the legacy challenge and live API smoke test. It creates three fresh guests and test matches. On production keep the first manual pass to one small match. Run quota exhaustion and larger rehearsals in staging.
- Review Render CPU, memory and logs and Supabase Auth and database usage after the sessions. Verify resources settle when players leave. Investigate rising closed room counts or sustained throttling before widening access.
- If the optional web frontend is hosted, open Chrome **DevTools → Network** while using the challenge flow. Verify same-origin `/api` and `/socket.io` requests succeed. Under **Application → Storage → Cookies**, confirm the session cookie is Secure and HttpOnly. There is no need to deploy a web service for the native-only release.

## Remaining risks and optional improvements

- The release includes gradual logical closure of abandoned rooms, not physical deletion. Closed records and guest profiles still occupy storage. User-requested deletion removes or anonymizes associated data. Automatic retention purges are outside this release. Review aggregate Auth user counts and database growth in **Supabase → Authentication → Users** and **Database → Reports**. Agree on a retention and account-deletion policy before removing any existing data. Use aggregate-only reporting for that review.
- In-memory budgets reset on restart and group users behind the same immediate proxy unless the client address settings are verified and enabled. Single-instance operation is appropriate here. Add distributed limits or a trusted edge control only if measured volume or sustained abuse justifies it. Add a client-compatible CAPTCHA only if direct anonymous signup abuse persists.
- A room code can be shared and clients can automate taps or share puzzles. Keep scores informal. These limits do not block a casual release after staged checks pass.

## P0-01 guest account deletion

Local verification passed 187 backend tests, the production web build, three Chrome scenarios, and disposable PostgreSQL 17.12 checks for migration 0009, private grants, a two-connection race, and restore. The provider failure and hard-delete cases used a mock. Signed-device tests and real Supabase and Render verification remain open.

### Configure and stage the deployment

1. In the disposable Supabase project, confirm anonymous sign-in and create or select a **server-only** secret API key under **Project Settings → API Keys**. The API also supports a legacy service-role key. Keep it separate from the publishable key. In the staging Render API service, set `SUPABASE_AUTH_ADMIN_KEY` through **Environment**. Keep it out of web builds, iOS settings, support tickets, logs and CI. Hosted startup requires the value. The key grants broad Supabase privileges, although the app uses it only for Auth hard deletion. [Supabase admin deletion](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser)
2. Apply migration 0009 through normal backend startup on the disposable staging database. Keep the existing PostgreSQL role, verified TLS, Supabase project, API origin, and app session signing key for that environment. Verify the migration journal and effective denies for `anon`, `authenticated`, and `PUBLIC` on `guest_deletions`, including direct and indirect Data API or Realtime access. Inspect only aggregate status in operational dashboards. The API holds an exclusive database lock while scrubbing an account. Measure deletion with a large fixture and confirm unrelated match traffic recovers within the staging service target.
3. Stage the new backend before distributing native or web clients with the deletion button. The endpoints and response shapes used by older clients remain available for active guests. Test the oldest supported signed build and the new build against 0009. Once any deletion has been accepted, every serving API version must enforce the deletion ledger. For rollback, use a deletion-aware artifact or hold traffic until a forward fix is ready. Keep the additive migration.
4. Check the production key, migration sequence and rollout plan only after staging passes. Production deployments, migration application, provider configuration and changes to real guests require separate approval.

### Exercise the exact signed candidate

- [ ] Start two disposable guests and one unrelated guest, with separate devices or browser sessions. Build solo progress, an owned and a joined lobby, running and completed Friends games, a Mixed stage, a rematch archive, and async invites and scores.
- [ ] In Settings, select Delete Account. Cancel once, then confirm. Verify loading, confirmation wording, remaining players' scores, updated host and lobby state, anonymous results, removed invites and closed sockets. Inspect SQL and old/current API projections using test identities. Verify Supabase Auth contains no deleted test user and the old credentials cannot refresh or read/write app data.
- [ ] Interrupt a request and relaunch the same signed build. In disposable staging, exercise a provider failure and a backend restart. Confirm that progress is shown, the worker eventually finishes, and another request using the same receipt returns completion. Give the worker up to one minute between provider attempts, plus its scheduling interval. Use the aggregate pending count to detect jobs that are stuck.
- [ ] Confirm Keychain and account-specific resume/draft/history cleanup with the app relaunched. Verify that normal gameplay preferences survive. Wait on the onboarding screen and confirm no guest is created. Select Create Guest Profile and confirm a new identity. Exercise the web confirmation and stale tabs if the web app is deployed.
- [ ] Document support handling for people who lost the guest credential and deletion receipt. Staff must establish account ownership through the approved support process. A display name, public game code, or claim to be a guest does not establish ownership.

Use the following read-only aggregate when diagnosing worker backlog. Keep user IDs, session headers, receipt values, and invitation paths out of metrics and shared logs.

```sql
select count(*) as pending,
       count(*) filter (
         where requested_at < extract(epoch from now()) * 1000 - 120000
       ) as overdue
from public.guest_deletions
where completed_at is null;
```

### Recover a backup containing deleted guests

**Keep the destination isolated from app traffic, the public Data API, Realtime, and operator exports until reconciliation completes.** A database backup can predate a deletion. The current game database alone cannot attest to events that happened after its own snapshot.

1. Take a final ledger checkpoint from the authoritative live environment after writes are paused and pending deletion jobs have finished. Retain encrypted, access-controlled copies outside the database backup and its restore boundary. Store them as private files. Include all completed entries since the oldest retained backup, and record the covered cutoff and project. Update checkpoints as part of recovery planning and after deletion activity. If the authoritative store is lost and the most recent independently retained checkpoint cannot cover all accepted deletions, keep the restore isolated until the missing interval can be reconciled. An older or empty file cannot establish coverage.
2. Export the following JSON in a read-only transaction to the private checkpoint file. The query returns no row when work remains. Keep this file and any digest fields out of logs and tickets. It carries revocation/receipt digests and has no raw guest identifiers or credentials.

```sql
select jsonb_build_object(
  'version', 1,
  'entries', coalesce(
    jsonb_agg(jsonb_build_object('guestDigest', guest_digest, 'receiptDigest', receipt_digest)),
    '[]'::jsonb
  )
)
from public.guest_deletions
where completed_at is not null
having not exists (select 1 from public.guest_deletions where completed_at is null);
```

3. On the isolated restore set `GUEST_DELETION_RESTORE_MODE=true` and mount the reviewed checkpoint as a private file, then set `GUEST_DELETION_RESTORE_LEDGER_FILE` to that path. Start the deletion-aware API while the environment is still isolated. It applies migrations and imports revocations, re-scrubs matching profile and match data, and only then binds its listener. A missing, invalid, or failed ledger import stops startup. Retain any tombstones already newer than the backup; choose the checkpoint so the imported ledger covers every deletion up to the isolated restore cutoff.
4. If recovering Supabase Auth itself, verify or remove deleted Auth identities there as well. The database reconciliation step handles app records and does not operate on a restored provider copy. Verify this separately against the checkpoint with restricted tooling before exposing any traffic. Complete pending rows found in the restored database, including Auth hard deletion, and verify there are none before releasing the environment.
5. On disposable fixtures, restore a snapshot from before a deletion and verify the deleted profile, pending submissions, invite ownership, and names are absent from the restored read surfaces. Confirm tombstoned credentials remain unauthorized, the old receipt reports completion, and other players retain their results. Verify backend health and signed-device flows before directing traffic to the recovered service.

## P0-02 public privacy and support pages

1. Review and approve the drafts against [the App Store privacy disclosures](APP_STORE_PRIVACY_DISCLOSURES.md). Confirm the privacy operator identity, intended audience, storefront obligations, provider protections, logging and retention, and the policy effective date. Verify a monitored public support mailbox and its handling for privacy, account ownership, abuse and security requests.
2. Publish the approved standalone website using the [Render Static Site settings](#render-static-site-settings). The site needs only the public legal build settings.
3. Set the iOS Release build setting `BRAIN_LEGAL_ORIGIN` to that HTTPS origin. Keep the API origin and existing web invitation compatibility origin independently configured. For an xcconfig assignment use Xcode's existing slash convention, `https:/$()/` followed by the approved hostname. Inspect `BrainLegalOrigin` in the signed archive's Info.plist.
4. On the signed device, open Privacy Policy, Terms of Use and Support and Contact before creating a guest and from Settings afterward. Verify URLs and browser behavior on a clean network and verify that the browser shows a recoverable offline state. Test an actual support message to the monitored inbox. Confirm the Privacy and Support URLs in an unsigned-in browser, including after interrupting access to the gameplay API.
5. Once approved, use the public `/privacy` and `/support` URLs in App Store Connect. Review the archived privacy report against the proposed questionnaire and actual provider settings before submitting. Publication and App Store Connect edits require separate authorization.

### Render Static Site settings

The build uses the canonical privacy, support and terms components under `apps/web/src/legal/`. The separate Next.js gameplay deployment can keep serving its existing routes. The static site does not proxy gameplay or include its JavaScript.

1. Use the approved public operator Eric Tang and `etang.support@gmail.com`. Set the effective date to the actual publication date. Check local requirements for the intended audience of 13+ and worldwide distribution. Guest profiles and game history are kept until deletion, with shared-result and operational exceptions. Confirm retention for deletion ledgers, moderation, support, logs and backups. Confirm Render and Supabase protections and retention, as well as any email provider. Finalize privacy-rights handling and moderation ownership, response coverage and escalation. Edit the shared legal content with approved details. [Privacy disclosures](APP_STORE_PRIVACY_DISCLOSURES.md) · [Moderation runbook](MODERATION_RUNBOOK.md)
2. After approval, open **Render Dashboard → New → Static Site** and connect the reviewed GitHub source. Review the workspace’s bandwidth and build-minute allowances and confirm the existing API’s Auto-Deploy policy before pushing to a shared branch. Use the included Render hostname or an approved domain.
3. Enter the following dashboard settings. Apply only after authorization, since creating the site starts its first deployment.

| Setting | Value |
| --- | --- |
| Repository | `https://github.com/erictang2006/BrainBattle` |
| Branch | `main`, after the approved site commit is present |
| Root Directory | Leave blank (repository root, for the workspace lockfile and shared components) |
| Build Command | `npm ci --include=dev && npm run build:legal -w @brain/web` |
| Publish Directory | `apps/web/legal-site/dist` |
| Auto-Deploy | Off, so reviewed legal changes can be published intentionally |
| Environment | `NODE_VERSION=24`, `SKIP_INSTALL_DEPS=true`, `BRAIN_SUPPORT_EMAIL=etang.support@gmail.com` (approved default), `BRAIN_PRIVACY_EFFECTIVE_DATE` = actual publication date in `YYYY-MM-DD` (required), `BRAIN_PRIVACY_OPERATOR=Eric Tang` (approved default) |

4. In **Redirects/Rewrites**, add three exact **Rewrite** rules. The root is served from `index.html` and unknown paths should return 404.

   | Source | Destination | Action |
   | --- | --- | --- |
   | `/privacy` | `/privacy.html` | Rewrite |
   | `/support` | `/support.html` | Rewrite |
   | `/terms` | `/terms.html` | Rewrite |

5. Verify each exact route in a private browser on mobile and desktop. Check HTTP 200 with a verified certificate, verify the distinct document titles and send a test email from the support link. Rebuild after changing any legal build variable. Use `npm run build:legal -w @brain/web -- --draft` for a local preview with missing values. The draft includes a visible banner and `noindex` and is for local preview only.
6. In `apps/ios/Configuration/Release.xcconfig`, set `BRAIN_LEGAL_ORIGIN = https:/$()/APPROVED_HOST` after verifying the public origin. Supply the origin without a page path. Leave native API and invitation origins as configured. Verify all three in-app links during onboarding and via **Edit Profile → Privacy, Support and Account** from the signed release. In **App Store Connect → Apps → Brain Battle → App Privacy**, use the verified full HTTPS `/privacy` URL. In **Distribution → iOS version → Version Information**, set the Support URL to the verified full HTTPS `/support` URL. Review the current disclosures before publication.

[Render Static Sites](https://render.com/docs/static-sites) · [Render routing](https://render.com/docs/redirects-rewrites) · [Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/)

## P0-03 and P1-06 safety and session rollout

- Migration `0010_guest_safety.sql` follows 0009 and adds blocks, reports, restrictions, operator actions and short-lived guest signup retry records. It adds one room membership index. Existing profiles, games and deletion records keep their data. Verify migration duration, private RLS and effective default denies for `anon`, `authenticated` and `PUBLIC` on the five new tables. On a staged intermediate upgrade, confirm 0001–0010 before continuing to 0011.
- Deploy the API first on disposable staging, then build the website and iOS candidate. The old session POST contract still serves older clients. Current clients restore via GET and use a proof only during deliberate signup. Test the oldest signed TestFlight build against the new server. Older released binaries retain their own automatic-onboarding and recovery behavior until updated. Keep one API instance for presence and concurrent signup coordination. Keep the existing signing secret and provider settings. New operator connection settings belong only in authorized operator shells, as described in the [moderation runbook](MODERATION_RUNBOOK.md).
- Stage real provider refresh with valid, expired and revoked access and application wrappers, provider throttling and temporary outages. Verify retry reuse after a dropped response, Secure cookie and Keychain handling, app upgrade/reinstall, websocket reconnect, account restriction, and signed device deletion while restricted. Confirm privacy pages work without signup, that a recovered identity keeps its history, and that Start Fresh requires explicit confirmation.
- Signup stores a hashed proof and an encrypted session wrapper for up to ten minutes to recover lost responses, including after an API restart once persistence completes. Failed profile commits reuse the acquired provider session within the same process when the signup proof is retried. A provider success lost before the API receives or durably records it can still create an Auth-only orphan. Review aggregate Auth/profile discrepancies in isolated staging. Age or an absent profile alone is insufficient to delete a real account. Establish an approved reconciliation policy before any cleanup.
- After restoring a backup, replay the authoritative deletion ledger as before and verify that safety records belonging to deleted guests do not return. Check restrictions and blocks against the recovery cutoff with the authorized operator. A pre-0010 server ignores the safety rules, so once moderation is live, roll back only to a safety-aware server or hold traffic for a forward fix. Billing, deployment and production configuration remain separately authorized.

## Release hardening and recovery

### Version and deployment order

Use Node 24 in Render. The lockfile supports Node 22.12+, 24.x and 26 or later. Keep the API on one instance and preserve its HTTPS origin, database URL and signing secret for the environment. Required hosted configuration includes NODE_ENV=production, HOST=0.0.0.0, DATABASE_URL, SESSION_SECRET, WEB_ORIGIN, SUPABASE_URL, SUPABASE_ANON_KEY and the server-only SUPABASE_AUTH_ADMIN_KEY. Keep DATABASE_CA_FILE configured when the verified endpoint needs its own CA. [Hosted checks](SECURITY_RELEASE.md)

On disposable staging, restore the fixture and reconcile the authoritative deletion ledger before opening traffic. Apply additive migration 0011 after 0010. Roll out the API first, then the optional web build and the v7 signed iOS candidate. Verify journal entries 1–11, private grants, /api/ready and the existing /api/health response. Use /api/ready for the Render readiness probe after staging verification. It makes a shared one-second database probe and returns only an availability boolean. /api/health retains its process and Auth-mode contract.

The default startup still runs migrations with the existing database account. To separate roles, run npm run db:migrate with the TLS-verified database owner connection. Set DATABASE_MIGRATIONS=external on the API and switch DATABASE_URL to the runtime login only after the staged grant checks pass. Startup verifies journal read access and all required entries. Grant the runtime role schema USAGE, journal SELECT, and table/column operations needed by the API with policies explicitly scoped to that trusted role. Keep journal writes and schema creation/ownership with the migrator. Keep moderation-only actions and review out of routine operator access to production unless authorized. [Runtime privilege verification](SECURITY_RELEASE.md#runtime-role-and-indirect-access)

Keep backups compatible with the queue column and allocation table schema. Allocation retry rows are transient. A full dump can exclude their data with --exclude-table-data=public.allocation_retries. A table-selected dump must include their schema. Follow the deletion reconciliation procedure before permitting traffic against an isolated restore. If a previously approved rollback build lacks the queue update logic, pause traffic and reseed live deadlines before moving forward again. Set next_wake_at to 0 for running rows and to expiresAt for lobby rows while quiesced. The next startup recomputes deadlines in batches. The rollback target must also honor account deletion and moderation. [Existing restore and rollback procedures](PRODUCTION_RUNBOOK.md#backup-and-restore-rehearsal)

### Aging and retries

The API accepts an Idempotency-Key UUIDv4 for live and async allocations and async rematches. It binds the key to the guest and operation for one hour and returns the existing resource on retry. The clients retain one pending allocation per configured origin or browser. Changing the operation is a new request. Legacy callers can omit the key. Live replay and game selection in persistent rooms still use their match-number fence and archive transaction.

Expired async challenges cannot claim new seats or open new rounds. Started timed attempts settle from the stored deadlines when accessed. Started untimed attempts can still finish, and incomplete results remain in history. Expired public previews use a generic host name. Idle untimed live legacy rooms close under the existing inactivity rule. Saved match, round and score records remain available. The bounded cleanup removes only expired allocation retry records. A general history retention policy requires owner approval.

### Incident and credential rotation

1. Record the UTC time, exact deployed revision, endpoint class, sanitized error counts and the affected feature. Use readiness and aggregate scheduler logs to distinguish a provider, database or application failure. Stop rollout while failures or exposure are unresolved.
2. If information was exposed, isolate the affected ingress or service and preserve a restricted copy of the minimum evidence needed. Remove credentials, cookies, invitation URLs, receipts and player evidence from tickets and exports. Confirm the affected log sinks and account for copies held by the providers.
3. With owner authorization, rotate each affected secret at its source. Coordinate Render and Supabase changes before revoking an old database or provider credential. A SESSION_SECRET rotation invalidates existing device sessions, so plan the communication and lost-history support path. Preserve the authoritative deletion ledger and complete any pending hard deletions. Verify the new credentials only with synthetic staging guests before applying the approved change.
4. Rehearse restore and rollback with the current deletion and moderation controls. Verify old credentials cannot resume, new guests can sign in, historical results and privacy settings survive, and readiness is stable. Record ownership and close the incident after the staging and production checks authorized for that incident.

Use [local performance evidence and initial alert thresholds](PERFORMANCE_VERIFICATION.md) for the rollout plan.


## iOS public submission sign-off

- Record the archive identity and SDK, the exact release revision, the oldest supported signed TestFlight build and the signed-device evidence. The shared scheme archives Release, targeting iPhone and iOS 18. The checked-in build is 0.1.0 (2). Current Apple uploads require iOS 26 SDK or later. Use iOS 27 SDK or later from April 2027 and keep the iOS 18 deployment target. [iOS release checklist](IOS_RELEASE_CHECKLIST.md)
- Before archiving, verify the approved HTTPS API and WSS and configure the owner-approved public legal HTTPS origin. Verify Release omits Debug LAN keys and Simulator entitlements. Compare Xcode’s archive privacy report, the approved public privacy policy and the App Store questionnaire. Provider and support data need owner sign-off. [Privacy worksheet](APP_STORE_PRIVACY_DISCLOSURES.md)
- Confirm moderation operations and review access, including how Apple can run a room with two players, plus support inbox delivery. Confirm rights and age/export/privacy answers before selecting metadata and capturing final screenshots. [Review notes](APP_REVIEW_NOTES.md) · [Listing](APP_STORE_LISTING.md) · [Asset inventory](ASSET_LICENSE_INVENTORY.md)
- Complete the signed-device and disposable hosted gates before requesting separate approval for production deployment, App Store Connect edits, upload or submission.

## Retired avatar storage

Preset avatars use the existing `profiles.avatar_id` field and the artwork bundled with each client. Supabase requirements are anonymous authentication, PostgreSQL with verified TLS and appropriate roles, and the existing server-side Auth credential for hard account deletion. The retired `avatars` bucket, Storage policies and avatar-specific environment settings are unnecessary for new installations.

The hosted migration journal and bucket inventory are a separate read-only check before authorizing any cleanup. Check the journal above and the table presence with `select to_regclass('public.photo_avatars');`. If the table exists, check aggregate counts in that table and in `profiles` where `photo_avatar_id is not null`. If an old project has an `avatars` bucket, inventory it through the provider with authorized read access. Confirm the bucket and its keys belong to this feature before any separately approved data or policy changes. For a disposable environment, use a fresh fixture database or reconcile its old objects and rows before upgrading.

Migration 0013 refuses to erase managed records or active photo references. If the old feature collected files, review retention and authorization, stop the old writer, reconcile the Storage objects with their database references, and then apply the prepared migration. The migration acts on PostgreSQL app tables and does not mutate Supabase Storage or its policies. Roll back to a preset-only API if needed after cleanup. Older preset clients keep their profile and room contracts. Old upload routes are retired.
