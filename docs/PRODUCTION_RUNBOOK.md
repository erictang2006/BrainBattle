# Brain Battle production release runbook

December 6, 2026. The candidate is ready for staged verification. Keep the public rollout on hold until the blocking checks below pass. The detailed provider settings are in the [hosted configuration checklist](SECURITY_RELEASE.md).

## P0 · Release blockers

- **Identify the deployed revision.** GitHub `main` was read remotely and still points to `03414f8a3da80eb42c4aa0450bc3a46eb6cb228c`. The security changes, migration files 0005–0008, workflow, and current gameplay code are local. The public health route does not disclose its revision. Record the actual live commit from Render before choosing a rollback target.
- **Verify real provider protection and availability.** Both read-only requests to the documented public `/api/health` timed out, at 20 and 70 seconds, without an HTTP response. This does not establish the cause or demonstrate an outage from other networks. Check Render Events and Logs and verify health from another network. Complete the Supabase, TLS, and burst checks on a disposable staging environment using the exact candidate. A local PostgreSQL or mocked Auth test does not prove hosted settings.
- **Have a verified backup and recovery point.** Record the database migration journal, backup location, restore verification, and last known working backend revision. Review the old and new client gates below before production changes.
- **Publish only a reviewed candidate with green checks.** Confirm the commit includes the new migration and workflow files, the pending gameplay changes are intentionally included, GitHub Actions passes, and production Auto-Deploy cannot release it before approval.

## Completed locally

- The independent security fixes remain in the candidate, including membership checks, per-player socket authorization, answer handling, patched dependencies, private database grants, strict PostgreSQL TLS, and bounded authentication operations.
- New anonymous provider accounts share a limit across web and native of 12 per immediate peer and 45 per API instance per minute. The quota applies before calling Supabase. Existing authenticated restores bypass the signup quota. Provider signup `429` remains `429` with a `Retry-After` header. Room allocations also have a pool of 60 per API instance per minute, in addition to the existing 15 per guest and 20 join requests per guest.
- Once per minute, housekeeping can close up to 50 unwatched lobbies past their existing expiry and unwatched legacy live rounds that have been idle for 24 hours while waiting for an untimed answer. The hot scheduler skips those unwatched untimed rounds. Watched rooms, existing solo progress, results, profiles, and locked answers are preserved. Socket presence is removed at disconnect and old offline tracking ages out. Closing a room keeps its database record.
- Permanent instructions are in [AGENTS.md](../AGENTS.md). The [workflow](../.github/workflows/security.yml) uses read-only permissions, scans the checked-out source and available change range with Gitleaks redaction, runs `npm audit` at high severity, typechecks, and tests authorization, rate limiting, persistence, and migrations. GitHub still needs to run it against the reviewed commit.
- The final backend suite passed 172 tests across 20 files. TypeScript checks passed. The working-source secret scan and current npm advisory scan reported zero findings. The workflow YAML parsed locally.
- The unchanged native source from GitHub `03414f8` passed three Simulator integrations against the updated API. They covered Counting Boxes session restore, disconnect and same-round completion, plus a Visual Memory duel and three-person party. Actual installed TestFlight build numbers and hosted compatibility still need the dashboard and device check below.
- Disposable PostgreSQL 17 rejected untrusted and wrong-host certificates, applied all eight migrations, preserved an existing 0004 profile and scored attempt on upgrade, and enforced private-table denials for the simulated Supabase roles. An encrypted production backup was not created. The local custom-format archive did restore the original profile, score and journal into a second disposable database.

## Pending migration inventory

The repository includes 0001–0008. Run this **read-only** in **Supabase → SQL Editor → New query** on the intended project. Expected after deployment is one row per version from 1 through 8. If the table is missing or the list has unexpected gaps, resolve the database target and migration history before starting the new API.

```sql
select version, applied_at from public.brain_migrations order by version;
```

| File | Compatibility with existing data |
| --- | --- |
| `0001_initial.sql` | Baseline profiles, async matches, rounds and attempts, with RLS. Confirm journal entry 1. |
| `0002_live_rooms.sql` | Baseline live room store with RLS. Confirm entry 2. |
| `0003_untimed_answers.sql` | Allows a null answer deadline. Existing deadlines remain. Confirm entry 3. |
| `0004_ten_rounds.sql` | Widens the round-number constraint to 10. Existing rounds remain. Confirm entry 4. |
| `0005_avatars.sql` | Adds a non-null avatar with the `fox` default. Existing names, IDs, and history remain. First migration absent from the remote branch. |
| `0006_private_tables.sql` | Enables RLS on the journal and revokes client and public grants on private tables. The API database role must still be able to migrate and read/write directly. |
| `0007_running_room_index.sql` | Adds a partial index on running rooms. |
| `0008_room_housekeeping_index.sql` | Adds a partial index for bounded housekeeping. The migration itself deletes or updates no rows. |

The actual unapplied list is the difference between that journal and the repository inventory. Startup applies missing migrations transactionally. PostgreSQL index builds and schema changes can wait on locks, so verify migration time on staging and use a quiet deployment window.

## Operator checklist before deployment

1. **GitHub.** On [the repository](https://github.com/erictang2006/BrainBattle), open **Code → Commits** and record `main`. On Render, pause Auto-Deploy before pushing the release candidate. In **GitHub → Actions → Security checks**, confirm the exact release commit passed with no skipped security job. On this public repository, private-repository opt-in is unnecessary. Under **Settings → Rules → Rulesets**, you can require the `local-security` status check on `main` once it has run and is selectable. [GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)
2. **Supabase.** Use **Authentication → Sign In / Providers** to confirm anonymous sign-ins and **Authentication → Rate Limits** to inspect the anonymous signup limit. Use **Integrations → Data API** and **Database → Settings → SSL Configuration** as described in the [hosted checklist](SECURITY_RELEASE.md). Run its RLS and grant query after staging migration. It should return no client grants or unprotected app tables. Keep CAPTCHA off until both clients can supply a challenge token. [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
3. **Render.** In **API service → Deploys** (or the deploy entry in **Events**), open the current live deploy and record its commit and deploy time. In **Settings**, verify the repo, branch, commands, `/api/health`, and Auto-Deploy setting. Check **Environment** against the hosted checklist and use **Compute → Manual Scaling** to verify one instance with autoscaling off. Confirm the previous deploy is available as a recovery point before relying on it. [Render deploys](https://render.com/docs/deploys) · [Render rollbacks](https://render.com/docs/rollbacks)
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

Expect HTTP `200` for the first 12 and `429` with `Retry-After` for the last, provided the minute did not roll over and the requests share an immediate peer. If a provider quota triggers sooner, inspect **Supabase → Logs Explorer → Auth** and compare Render logs. Confirm an established guest can still restore the same profile during exhaustion. Repeat normal play from a second network and through the usual web proxy if enabled. The app does not trust client-supplied forwarding headers. Multiple users can share one immediate peer limit behind a proxy. Signups directly at Supabase are controlled by Supabase rather than the app budgets.

### Backup and restore rehearsal

1. Check **Supabase → Database → Backups**. Record the latest available restore point and coverage. Prefer a built-in backup already included on the plan. On plans without a suitable downloadable backup, take an encrypted logical copy of the app tables. Keep it outside Git and shared folders. The logical dump below leaves Supabase Auth identities, Storage and provider settings in the original project. It is appropriate for this schema release because this release does not change those services. For a disaster that loses the project, use a verified project-wide recovery plan. [Supabase backups](https://supabase.com/docs/guides/platform/backups)
2. From a private operator machine, set `PGHOST`, `PGPORT`, `PGUSER` and `PGDATABASE` from the **Connect** panel in the intended project. Use the verified direct or session pooler endpoint and CA. Use a `pg_dump` client compatible with the server version. At the password prompt, enter the database password locally. Do not put it in the command or in a shell export. Use separate shells for backup and restore.

```sh
umask 077
cd /absolute/path/on/your/encrypted/backup-volume || exit 1
export PGSSLMODE=verify-full
export PGSSLROOTCERT=/absolute/path/to/supabase-ca.pem
backup="brain-battle-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --password --format=custom --strict-names --file="$backup" \
  --table=public.profiles --table=public.matches --table=public.rounds \
  --table=public.attempts --table=public.live_rooms --table=public.brain_migrations
pg_restore --list "$backup"
shasum -a 256 "$backup"
```

3. Rehearse only on an empty disposable database with the relevant roles. In the restore shell, check the destination with `psql -X -c 'select current_database(), inet_server_addr();'`. Then run `pg_restore --exit-on-error --single-transaction --no-owner --dbname=DISPOSABLE_DB /absolute/path/to/backup.dump` with the disposable server's connection settings. Expect a successful restore, matching table counts and journal entries, and a sample saved result visible to its owner. In hosted staging also confirm RLS and client grant denials. Store the backup checksum, time, and restore result securely. Do not restore into production as a rehearsal.

### Deployment and rollback

1. Keep production Auto-Deploy off. Test the exact Git commit on staging with the intended database role and CA. Save evidence of the journal, grants, Auth quota behavior, old-client restore, and smoke tests. Commit and push only the approved candidate. Recheck backups and the rollback artifact before release approval.
2. Once production deployment is explicitly approved, deploy the API first using **Render → API service → Deploys → Manual Deploy → Deploy a specific commit**. Enter the reviewed SHA and click **Deploy Commit**. Wait for the service to show live. Use `curl --proto '=https' --max-time 60 -fsS https://brain-battle-api.onrender.com/api/health` and expect HTTP `200` with `{"ok":true,"auth":"supabase"}`. Confirm the exact commit in Deploys and versions 1–8 in the journal. Keep the existing cloud project, signing secret and mobile API hostname.
3. Run the post-deploy smoke test. Defer distributing the new iOS build until these checks pass. Already installed clients can keep using their supported room contracts. Experience-v5 rooms require a v5-capable app. An older app should get an update message when it attempts to join one.
4. If the service will not start, check the logs for database TLS and role or migration errors before retrying. For a failed release with no dependency on newer room state, use **Render → API service → Deploys → previous successful deploy → Rollback → Rollback to this deploy** if the artifact remains available. Render can reuse the older deploy's environment variables and instance count. Verify the settings on the resulting deploy, then repeat health, guest restore and grant checks. Leave additive migration entries in place. Hold public rollout if the rollback would reintroduce security gaps.
5. Old server releases do not understand all newly stored game types or rules. Before rolling back, check the shared database for room versions and formats newer than that artifact. If newer rooms or clients are in use, prefer a forward fix that preserves their data and state. Repair or restore production data only under separate approval after assessing data loss since the backup. Do not run down migrations or delete new rooms as a rollback shortcut. [Render rollbacks](https://render.com/docs/rollbacks)

```sql
select coalesce(state->>'experienceVersion', 'legacy') as experience,
       coalesce(state->>'format', 'counting-boxes') as format,
       state->>'rulesVersion' as rules_version, state->>'status' as status,
       count(*) as rooms
from public.live_rooms
group by 1, 2, 3, 4 order by 1, 2, 3, 4;
```

### Post-deployment multiplayer smoke test

- Check `/api/health`, Render Events and Logs, the migration journal, and Supabase grant queries. No unexpected `5xx`, Auth quota errors, database retries, or TLS errors.
- First resume an existing guest on the oldest supported installed app. Confirm the same name, avatar if supported, history and saved result. Create and complete a legacy two-player room with both devices on that app. Verify reconnect, unchanged round deadlines, and matching results.
- On the new app test a two-player room and an eight-player Mixed Battle in staging. Verify six-character join, ready/start authority, all five game transitions, leaderboard, and same-code rematch. Background one client during a round and reconnect it. Verify a third unjoined guest cannot watch or submit. Test Counting Boxes Ready and the shared countdown, plus a Visual Memory mistake and results transition.
- With production approval for test records, run `node --import tsx scripts/check-hosted-beta.ts https://brain-battle-api.onrender.com` for the legacy challenge and live API smoke test. It creates three fresh guests and test matches. On production keep the first manual pass to one small match. Run quota exhaustion and larger rehearsals in staging.
- Review Render CPU, memory and logs and Supabase Auth and database usage after the sessions. Verify resources settle when players leave. Investigate rising closed room counts or sustained throttling before widening access.
- If the optional web frontend is hosted, open Chrome **DevTools → Network** while using the challenge flow. Verify same-origin `/api` and `/socket.io` requests succeed. Under **Application → Storage → Cookies**, confirm the session cookie is Secure and HttpOnly. There is no need to deploy a web service for the native-only release.

## Remaining risks and optional improvements

- The release includes gradual logical closure of abandoned rooms, not physical deletion. Closed records and guest profiles still occupy storage. There is no automatic purge of anonymous accounts or saved games. Review aggregate Auth user counts and database growth in **Supabase → Authentication → Users** and **Database → Reports**. Agree on a retention and account-deletion policy before removing any existing data. Use aggregate-only reporting for that review.
- In-memory budgets reset on restart and group users behind the same immediate proxy. Single-instance operation is appropriate here. Add distributed limits or a trusted edge control only if measured volume or sustained abuse justifies it. Add a client-compatible CAPTCHA only if direct anonymous signup abuse persists.
- A room code can be shared and clients can automate taps or share puzzles. Keep scores informal. These limits do not block a casual release after staged checks pass.
