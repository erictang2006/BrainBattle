# Brain Battle final release checklist

**December 9, 2026 · Public release on hold.** Use this document to record the exact source commit, production deploy, signed build and verification evidence. Linked runbooks supply procedures for individual systems. Use an isolated project and disposable accounts for staging. Production changes, costs, new test player records, Apple uploads and submission require owner authorization.

## 1. Completed and verified

| Scope | Evidence |
| --- | --- |
| Git history and GitHub | December 9 · Public `main` and local `HEAD` matched at `3a06536540178d120be7bc2e5e6e90ebf756804f` with a green Security checks run. Relative to the earlier local bundle, the committed differences are native appearance, navigation styling and its UI test. Backend, web, lockfile, migrations and native auth/game models match the earlier snapshot. The local Solo resume fix in this pass needs its own approved commit and CI run. The earlier bundle is historical. [Pushed commit](https://github.com/erictang2006/BrainBattle/commit/3a06536540178d120be7bc2e5e6e90ebf756804f) · [Security checks run](https://github.com/erictang2006/BrainBattle/actions/runs/48265304816) |
| Local backend and web | 212 backend tests across 24 files, eight Chrome scenarios, TypeScript and the Next.js production build passed. Coverage included deliberate signup/recovery, provider refresh against a mock, deletion and receipt retry, restrictions, reporting and blocking, HTTP and Socket.IO membership/host gates, old room contracts, stale command rejection and idempotent replay. All three legal routes returned 200 with the disposable gameplay API stopped. |
| Database, dependencies and secrets | Disposable PostgreSQL/PGlite verified migration journal 1–11, RLS and effective client-deny settings for 13 private relations, and 20 expected indexes. The suite also checks upgrade/persistence and the production TLS configuration guard. npm audit reported zero known vulnerabilities. Redacted Gitleaks scans of the pushed tree and its change range returned zero findings; the final local working source scan returned zero findings. |
| Native source checks | Swift source parsing, standalone core Swift 6 typechecking and optimized compilation, offline restore/retry, the Solo resume regression, plist/project lint, and the release verifier passed. Full Xcode, the iPhone SDK and Simulator were unavailable. Archive, signed tests, Keychain behavior on iPhone and the complete theme-switch UI flow are open. Release uses verified HTTPS networking and default ATS in source; the privacy manifest is included in the target, Debug LAN keys stay Debug-only, and `BRAIN_LEGAL_ORIGIN` is set to the published support site. |
| Production, read-only | December 9 · `GET /api/health` returned HTTP 200 with `{"ok":true,"auth":"supabase"}` in 42.75 seconds. `GET /api/ready` returned HTTP 200 with `{"ok":true}` in 0.46 seconds. Both used certificate-verified public HTTPS. The service now exposes readiness; record the exact live SHA, migration journal, upstream Auth behavior, end-to-end WSS, verified database TLS and backup plan separately. |
| Hosted staging and signed devices | No authorized disposable hosted environment or signed iPhone build was available. The product verification in this pass used local fixtures and public, read-only HTTPS probes. |

### Findings

| Category | Finding |
| --- | --- |
| Confirmed vulnerabilities | None found in the scoped regression pass. Existing defensive authorization and isolation tests passed. |
| Functional bug | Back navigation from a running Solo game cleared its saved room code before a player could change Appearance and return. The local fix preserves the shortcut across navigation. Ending the game or returning from a definitively closed room clears it, and Home still validates the saved code. The added native test covers retaining the code through Back and clearing it only for the matching explicit exit. Some older Simulator cases still reference retired controls such as `gamesMode` and `memoryRetry`. Treat those as test maintenance, and use the current refinement cases and physical-device matrix below to qualify the new UI. |
| Unverified hosted controls | Exact Render SHA and Auto-Deploy setting; Auth limits, guest refresh, actual hard deletion, strict database TLS, private grants and indirect Data API access on hosted roles; backup and deletion-aware restore; older signed client behavior; Release archive, public legal links and theme switching on devices. |
| Optional improvements | Record additional cold/warm startup timings on two networks during staging. Revisit the hosting tier only if the measured recovery is unsuitable for players or App Review. |

**Candidate sequence.** Start with Render R1, then read the Supabase state and recovery coverage. Authorize and rehearse staging, independently publish approved legal pages, verify the final exact source and GitHub checks, then authorize the API deploy. Confirm production readiness before assigning the new TestFlight build. Finish physical-device tests before submitting.

## 2. Supabase

| Task | Dashboard location and action | Expected result and evidence |
| --- | --- | --- |
| S1 · Identify the project | **Supabase Dashboard → Projects → production project → Settings → General**. Match the project ref with the API’s configured project, record whether it is active, and record the plan in **Organization → Billing**. | Correct, active project and recorded plan. If paused, obtain separate authorization to restore service, then confirm database and Auth reachability. Record only the project label and evidence, with no connection strings. |
| S2 · Backups | **Database → Backups → Scheduled** and **Point in Time** if available. Record latest successful backup, restore window, retention and allowed target. Use the backup procedure below for the observed plan. | Dated recovery point, off-site copy or authorized provider recovery capability, measured disposable restore and deletion-reconciliation evidence. |
| S3 · Anonymous Auth and quotas | **Authentication → Sign In / Providers → Anonymous Sign-Ins**. In **Authentication → Rate Limits**, record anonymous signup and token refresh limits. Read the provider abuse settings under **Authentication → Attack Protection** where available. | Anonymous sign-ins enabled, quota numbers recorded and compatible with shared Render egress. Rehearse eight guests and realistic bursts on staging, including friendly 429 and retry without a new profile. Verify any proposed CAPTCHA on actual clients before enabling it. |
| S4 · API key roles | **Settings → API Keys**. Confirm the publishable or legacy anon key and separate backend secret belong to this project. Compare source labels or intended project privately with Render. | Two correctly scoped keys; server startup and staging hard deletion pass. Log key type and presence only. |
| S5 · Catalog and access | **SQL Editor → New query**. Run the read-only checks below. Under **Integrations → Data API → Settings** record whether the API is enabled and which schemas are exposed. Under **Database → Publications** inspect Realtime membership. | Expected migrations, 13 private relations and no effective ordinary client privileges once 0011 is live. Confirm exposed views/RPCs/publications cannot return private app data and check API denial in staging. Inventory any other workloads before changing shared Data API or publications settings. [Detailed indirect-access checks](SECURITY_RELEASE.md#runtime-role-and-indirect-access) |
| S6 · Direct PostgreSQL TLS | **Connect → Direct** (if reachable) or **Session pooler**. Use its DNS hostname and **Database → Settings → SSL Configuration** to verify the CA and SSL enforcement setting. Test the operator connection with `sslmode=verify-full` and the matching CA. | `pg_stat_ssl` reports TLS on the operator connection, a bad CA or mismatched hostname fails on staging, and the Render candidate starts using the real provider cert. SQL Editor cannot prove TLS for the Render connection. |

[Supabase anonymous Auth](https://supabase.com/docs/guides/auth/auth-anonymous) · [Auth limits](https://supabase.com/docs/guides/auth/rate-limits) · [Data API security](https://supabase.com/docs/guides/api/securing-your-api) · [Database connections](https://supabase.com/docs/guides/database/connecting-to-postgres) · [SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)

### Read-only production SQL

Run the journal check first. A missing journal or unexpected gap requires confirming the database and restore history before deploy. The expected post-deploy journal is 1–11, once each. Before deployment the actual pending list is the difference between the journal and the candidate files.

```sql
BEGIN READ ONLY;
SELECT version, applied_at FROM public.brain_migrations ORDER BY version;
ROLLBACK;
```

Check catalog and effective grants, including inherited and column permissions. Missing rows before migration are expected only for tables not yet applied. After 0011, expect 13 rows, RLS true, and all four browser privilege columns false. Browser/API roles include authenticated anonymous guests; they still need no access to these relations.

```sql
BEGIN READ ONLY;
WITH private_relations AS (
  SELECT c.oid, c.relname, c.relrowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname IN (
    'brain_migrations', 'profiles', 'matches', 'rounds', 'attempts', 'live_rooms',
    'guest_deletions', 'player_blocks', 'player_reports', 'guest_restrictions',
    'moderation_actions', 'guest_enrollments', 'allocation_retries'
  )
)
SELECT relname, relrowsecurity AS rls_enabled,
       has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS anon_table,
       has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS anon_column,
       has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS authenticated_table,
       has_any_column_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, REFERENCES') AS authenticated_column
FROM private_relations ORDER BY relname;

SELECT table_name, privilege_type, 'table' AS grant_scope
FROM information_schema.table_privileges
WHERE table_schema = 'public' AND grantee = 'PUBLIC'
UNION
SELECT table_name, privilege_type, 'column'
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND grantee = 'PUBLIC'
ORDER BY 1, 2, 3;

SELECT tablename, policyname, roles, cmd
FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname;
SELECT pubname, tablename
FROM pg_publication_tables WHERE schemaname = 'public' ORDER BY pubname, tablename;

SELECT indexname, tablename
FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
  'guest_deletions_pending', 'matches_guest_deletion_host', 'matches_guest_deletion_guest',
  'player_blocks_reverse', 'player_reports_pending', 'player_reports_target',
  'player_reports_reporter_history', 'moderation_actions_target', 'moderation_actions_report',
  'guest_enrollments_expiry', 'guest_enrollments_guest', 'live_rooms_safety_members',
  'live_rooms_running_code', 'live_rooms_housekeeping_order',
  'live_rooms_due', 'live_rooms_history_recency', 'matches_host_recency',
  'matches_guest_recency', 'attempts_player_matches', 'allocation_retries_expiry'
) ORDER BY tablename, indexname;
ROLLBACK;
```

Run the aggregate checks only after the referenced tables exist. A new or quiet project may legitimately return zero. An increasing pending deletion age or backlog calls for operator review. Use synthetic records against staging to prove write/retry behavior, with no real player rows in screenshots or reports.

```sql
BEGIN READ ONLY;
SELECT count(*) FILTER (WHERE completed_at IS NULL) AS pending_deletions,
       min(to_timestamp(requested_at / 1000.0)) FILTER (WHERE completed_at IS NULL) AS oldest_pending,
       count(*) FILTER (WHERE completed_at IS NOT NULL) AS completed_deletions
FROM public.guest_deletions;

SELECT 'pending_reports' AS metric, count(*) AS entries FROM public.player_reports WHERE decision IS NULL
UNION ALL SELECT 'moderation_actions', count(*) FROM public.moderation_actions
UNION ALL SELECT 'player_blocks', count(*) FROM public.player_blocks
UNION ALL SELECT 'guest_restrictions', count(*) FROM public.guest_restrictions
UNION ALL SELECT 'signup_records', count(*) FROM public.guest_enrollments
UNION ALL SELECT 'allocation_retries', count(*) FROM public.allocation_retries;

SELECT count(*) FILTER (WHERE next_wake_at IS NOT NULL) AS scheduled,
       count(*) FILTER (WHERE next_wake_at <= extract(epoch FROM now()) * 1000) AS due
FROM public.live_rooms;
ROLLBACK;
```

From the external `psql` connection using the exact database host and verified CA, run `\conninfo` and `SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();`. Expect `ssl=true`. Keep the connection details in the operator’s private record.

### Migration and backup decisions

| Migrations | Compatibility and release check |
| --- | --- |
| 0001–0002 | Create the baseline player, challenge and live room tables with RLS. |
| 0003–0005 | Allow untimed attempts, widen rounds to 10, default existing avatar to `fox`. Prior scores and identifiers carry forward. |
| 0006–0008 | Restrict private grants and add partial live indexes. Confirm the trusted database login can still service the app. |
| 0009 | Adds the deletion ledger, match alias flag and lookup indexes. Migration itself removes no players or games. |
| 0010 | Adds block, report, restriction, audit and guest enrollment tables and GIN membership index. Existing accounts can continue their previous sign-in contract. |
| 0011 | Adds and backfills wake deadlines on existing rooms, creates scheduler/history indexes and private allocation retry records, and revokes remaining direct client/column grants. Rehearse startup duration and locks with realistic data volume. Compare prior profile, match, score and room state on the staged upgrade. |

- **Free plan.** Supabase recommends off-site logical exports. Use the owner-authorized database connection with certificate verification and the protected backup procedure in the production runbook. Capture encrypted storage location, checksum, timestamp, journal, and separate Auth and role recovery coverage. Build the dump table list from S5 and the actual pre-deploy journal. For example, if only 0001–0009 are live, omit the six tables added by 0010–0011 from that dump. A selected-table dump covers the Brain Battle app tables present at backup time. It does not recreate Supabase-managed Auth, secrets, or project settings. If the owner cannot establish a recovery path for existing Auth identities, keep that gap a release blocker.
- **Paid plan with backups already enabled.** Confirm the available recovery window and newest point in the dashboard. Check whether an authorized separate recovery target is available on the actual plan and budget. Capture the encrypted off-site app-data copy as appropriate. Preserve custom role/password recovery and service settings separately. Do not start a restore on production during preparation.
- **Rehearsal.** Use a disposable target and synthetic equivalent data. Record the backup timestamp, checksums, restoration time and data consistency. Reconcile the authoritative deletion ledger before opening any recovery environment. Verify deleted synthetic guests cannot be restored to live access, surviving profiles and scores still work, and restrictions/blocks are correct. Any real backup export or production recovery needs the owner’s explicit authority and controlled storage. [Backup and restore procedure](PRODUCTION_RUNBOOK.md#backup-and-restore-rehearsal) · [Deletion recovery](PRODUCTION_RUNBOOK.md#recover-a-backup-containing-deleted-guests) · [Supabase backup coverage and plans](https://supabase.com/docs/guides/platform/backups)

## 3. Render, staging and deployment

| Task | Dashboard location and action | Expected result and verification |
| --- | --- | --- |
| **R1 · First manual action** | **Render Dashboard → production service for `brain-battle-api.onrender.com` → Settings → Auto-Deploy**. Record the current value. If enabled, set **Off** and verify the saved value before pushing anything. | **Off** displayed. Perform this as a dedicated setting change outside the Environment and Manual Deploy screens. Confirm **Deploys** shows no new deployment and record the current live SHA and date. |
| R2 · Establish current state | **Deploys → current live deploy**, **Logs**, **Settings**, **Environment**, and **Scaling**. Record live SHA, branch, build/start commands, health path, last startup outcome, project match, API plan and one instance. | Compare the deployed SHA with GitHub history and the candidate. Look for prior paused-project, admin-key and TLS errors close to the last startup; seeing keys configured or `/api/health` return 200 is not evidence of a successful database/Auth exercise. |
| R3 · Configure and isolate staging | Use an authorized spare **Supabase project** and one **Render → New → Web Service** or equivalent approved staging service. Use separate project/DB/signing credentials, the staging branch/commit and the config below. Confirm quota and charges first. | HTTPS staging and WSS on default port with one instance. Free staging may sleep. If there is no sanctioned spare project or compute, keep these checks open. An owner-authorized local API to a disposable Supabase checks real Auth/TLS but leaves hosted Render edge, WebSockets and restart tests open. |
| R4 · Candidate CI | In **GitHub → Actions → Security checks**, filter by the candidate commit or use **Pull requests → Checks**. After R1 and push authorization, publish the reviewed commit to an unlinked branch and open its review PR. If publishing a merge commit, verify a successful candidate job for that exact SHA as well. | `local-security` is successful and ran for the exact commit intended for deployment. Record the run URL, SHA and local suite evidence. The existing workflow runs on PRs and pushes to `main`. A branch push by itself may not trigger it. |
| R5 · Authorized production deploy | After staging and the backup gate, use **Deploys → Manual Deploy → Deploy a specific commit**. Enter the recorded SHA and confirm. Deploy the API before shipping any dependent web gameplay or mobile client. | Startup connects with strict TLS and runs all missing migrations transactionally with normal startup credentials. Once the startup transaction commits, a failed canary or rollback does not reverse the schema. Confirm exact live SHA, journal 1–11 and HTTP 200 on both endpoints. Keep existing hostname/project/signing secret. Update **Settings → Health Checks** to `/api/ready` only after the live endpoint is proven. |
| R6 · Post-deploy and rollback | **Deploys → live service**, **Logs**, **Metrics** and the readiness checks below. If a rollback is required, inspect eligible artifacts and data versions before using the dashboard’s **Rollback** action. | Record two-network public HTTPS results, migration journal and sanitized log/metric evidence. After separate authorization for production synthetic tests, run a small guest/multiplayer smoke and verify the old signed build. Render rollback changes the app binary and leaves database writes/migrations in place. An artifact predating safety, deletion or v7 state support is unsuitable once those features are in use. Prefer a forward fix if no compatible candidate exists. |

[Render deployment controls](https://render.com/docs/deploys) · [Environment and secret files](https://render.com/docs/configure-environment-variables) · [Health checks](https://render.com/docs/health-checks) · [Free service behavior](https://render.com/docs/free) · [Rollbacks](https://render.com/docs/rollbacks)

### Exact API build, start and environment

At the repository root, **Build Command** is `npm ci`, **Start Command** is `npm run start -w @brain/api`. Leave **Root Directory** blank and use the one-instance Node Web Service. In **Environment** choose **Save only** where available until deployment is authorized. Record presence/expected values with secret values omitted.

| Variable or secret file | Required configuration and check |
| --- | --- |
| `NODE_VERSION`, `NODE_ENV`, `HOST`, `PORT` | Node 24, `production`, `0.0.0.0`. Let Render supply `PORT`. Confirm Node version, successful bind and runtime in the deploy log. |
| `DATABASE_URL` | Private verified PostgreSQL URI for the existing target. Keep the known working direct or session pooler endpoint and login. Confirm connect host and project privately. |
| `DATABASE_CA_FILE` | Owner previously set this to `/etc/secrets/brain-db-ca.pem`. Confirm **Secret Files** contains `brain-db-ca.pem` and the CA matches the actual connection. Keep certificate and hostname verification. Leave `NODE_TLS_REJECT_UNAUTHORIZED` unset. If `SELF_SIGNED_CERT_IN_CHAIN` returns, fix the CA or host and repeat the staging check. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_AUTH_ADMIN_KEY` | HTTPS project origin, matching publishable/legacy anon key, and matching backend secret/legacy service role key. The owner previously configured the last value. Candidate production startup requires it. Verify presence in Render and test real staged guest deletion without printing keys. |
| `SESSION_SECRET` | Keep the existing environment signing secret for upgrades so guest credentials can be restored. New isolated staging uses its own unique random value of at least 32 characters. |
| `WEB_ORIGIN` | Exact allowed web HTTPS origin without trailing slash, if shipping browser gameplay. For a native-only installation use the approved existing HTTPS compatibility origin. Check browser invites, CORS and legacy native invite parsing before changing a previously distributed origin. |
| `DATABASE_MIGRATIONS` | Leave unset for owner-based startup migrations. `external` is for a separately staged operator/migrator setup with all required journal rows and matching runtime privileges. Keep the existing rollout model and no manual production DDL. |
| `GUEST_DELETION_RESTORE_MODE`, `GUEST_DELETION_RESTORE_LEDGER_FILE` | Unset on normal deployment. An authorized, isolated restore uses mode `true` and a protected file containing the authoritative deletion ledger. |
| `PGLITE_DIRECTORY`, `BRAIN_MODERATION_*`, `API_URL`, `BRAIN_SUPPORT_EMAIL`, `BRAIN_PRIVACY_EFFECTIVE_DATE` | Keep local PGlite paths and operator credentials out of the API environment. `API_URL` belongs only to optional browser gameplay. The legal static site uses no API origin or credentials. |

```sh
curl --proto '=https' --max-time 60 -fsS https://brain-battle-api.onrender.com/api/health
curl --proto '=https' --max-time 60 -fsS https://brain-battle-api.onrender.com/api/ready
```

Expect HTTP 200 for both, with `auth:"supabase"` in health and `ok:true` in readiness. Record cold and warm times across two networks. Use health for process information, readiness for database availability, and the Render dashboard for the deployed Git SHA. Opening a WSS connection with a real synthetic guest and making or deleting test records need separate authorization in production.

### Disposable staging acceptance

Use the same rollout order on staging. Record the staging service URL, isolated Supabase project, deployed Git SHA, build and timestamp before running any write test. Import or prepare synthetic data on an older schema, verify the backup and migrate by normal candidate startup. Select the staging HTTPS origin in **Edit Profile → Development servers** in Debug, or in a separately signed staging configuration. Keep staging addresses and signing credentials out of the App Store archive.

1. In **Render → staging API → Settings/Environment**, compare R3 and the entire environment table, particularly the database DNS/CA file, key roles and one instance. In **Supabase → SQL Editor**, run S5 and the journal. Open the staging `/api/health` and `/api/ready` URLs after deployment. Record the HTTP codes and journal. Verify database TLS in a separate external connection per S6.
2. In **Supabase → Authentication → Settings → Sessions**, record the staging access-token lifetime. Create an isolated guest, save a result and reopen after that lifetime has elapsed. Confirm the original guest/history and a successful refresh in **Logs Explorer → Auth** while logging metadata only. Toggle Airplane Mode during restore, retry after reconnect, and verify the guest count before and after. Run signing-secret and key rotation rehearsals only if separately authorized for the disposable environment. Restore original staging settings when finished. [Supabase session and refresh behavior](https://supabase.com/docs/guides/auth/sessions)
3. With two separate guests, create and Ready a room, then verify an observer who has never joined remains unauthorized on HTTP and authenticated Socket.IO and the participant cannot perform a host-only action. Reconnect a player after a same-code game change and verify an old game action cannot overwrite the new stage, or double-score a replay. Use the UI for valid gameplay and the existing regression suite for protocol assertions. Check provider moderation and hard deletion with the disposable identities below.
4. Stop or restart only the disposable service for the availability rehearsal. Record provider and API status and timestamps. Capture reason codes and counts with credentials, invitation URLs, receipts and player data omitted.

| In authorized staging | Expected result and evidence |
| --- | --- |
| Supabase Auth, refresh and recovery | Create deliberate guests and save their history. Relaunch and exercise provider refresh, interruption during signup, offline restore, retries and quota responses. Same guest survives retries, temporary failures do not create accounts, and revoked credentials are rejected. Record redacted provider outcomes. |
| Deletion and moderation | Filter a rejected name, report and block from separate guests, unblock and exercise restriction/reversal with the named operator. Delete an active guest, observe removal from **Authentication → Users** for that synthetic account, and confirm no old credentials, sockets or restrictions reappear after the restore rehearsal. Save only redacted status and counts. [Moderation procedure](MODERATION_RUNBOOK.md#operator-setup-and-commands) |
| Rooms, timings and client compatibility | Play all seven Solo and Friends games and Mixed. Use two networks for a two-player room and eight accounts for full capacity. Change games and replay with one code, leave and rejoin, verify immediate Visual Memory feedback and synchronized three-second reviews, Number Memory display/submit windows, normal results and older room contracts. |
| Restart, backup, and hosted performance | **Render staging → Manual Deploy → Restart service** (or the equivalent staging restart action) during a round. Confirm reconnect restores authoritative state and no duplicated score; verify the old-schema backup into a disposable target. Use **Metrics** and **Logs**, validated HTTPS/WSS, and the initial eight-room/40-player envelope only after accounting for shared quotas and plan limits. Record scheduler lag, request metrics, CPU/memory, database connections, costs, and redaction. [Staging load envelope](PERFORMANCE_VERIFICATION.md#initial-staging-envelope) |

## 4. Website hosting

Deploy the standalone legal pages to a **Render Static Site**, using the dashboard settings in the [production runbook](PRODUCTION_RUNBOOK.md#render-static-site-settings). The build produces four HTML pages and local assets, using the canonical legal components shared with the Next.js routes. The static host serves landing, privacy, support and terms independently of gameplay. Local Chrome checks passed at 320, 390 and 1440 pixels with JavaScript disabled and the API stopped. Clean paths, navigation, the 404 response, synthetic legal settings and cookie-free requests passed. The existing Next.js production build, TypeScript and its three legal Chrome scenarios also passed. The public landing page and all three clean legal paths returned HTTP 200 with certificate verification and the expected titles.

| Task | Location and action | Expected result and verification |
| --- | --- | --- |
| W1 · Approve policy and support | Review [privacy disclosures](APP_STORE_PRIVACY_DISCLOSURES.md), [moderation obligations](MODERATION_RUNBOOK.md#review-practice-and-retention), and `apps/web/src/legal`. Use the approved operator Eric Tang, `etang.support@gmail.com`, the actual publication date, the 13+ audience, worldwide intent subject to local requirements, and the 48-hour report response target. Confirm provider protections and log/backup practices, operational retention, privacy rights handling, and moderation coverage and escalation. Update the canonical text with any approved details it still needs. | Approved content and verified support inbox. No placeholder or unapproved claim is public. |
| W2 · Configure the static deployment | **Render Dashboard → New → Static Site**. Use the exact repository, branch, build command, publish directory, environment and rewrites in the runbook. Approve the site and review the workspace allowance before deployment. Keep production API Auto-Deploy off before publishing any changes to its linked branch. | Build uses the approved commit and emits standalone HTML. No runtime start command, database credentials, API origin, or gameplay proxy. |
| W3 · Verify and connect URLs | Public HTTPS verification passed for all four routes. The iOS Release origin is configured in source. On a signed iPhone, open Privacy Policy, Support and Contact, and Terms of Use from onboarding and Edit Profile. Verify support email delivery before submission. | Each in-app link opens the expected page. Use the exact URLs below in App Store Connect. |

| Destination | Final URL |
| --- | --- |
| Privacy Policy (App Store Connect) | [https://brain-battle-support.onrender.com/privacy](https://brain-battle-support.onrender.com/privacy) |
| Support (App Store Connect) | [https://brain-battle-support.onrender.com/support](https://brain-battle-support.onrender.com/support) |
| Marketing (optional, App Store Connect) | [https://brain-battle-support.onrender.com/](https://brain-battle-support.onrender.com/) |
| Terms of Use (in app) | [https://brain-battle-support.onrender.com/terms](https://brain-battle-support.onrender.com/terms) |


[Render Static Sites](https://render.com/docs/static-sites) · [Render redirects and rewrites](https://render.com/docs/redirects-rewrites)

## 5. Xcode and TestFlight

Source records display name **Brain Battle**, bundle **`com.erictang.brainbattle`**, marketing version **0.1.0**, checked-in build **2**, iPhone family and **iOS 18.0** minimum. The Archive action is Release; Debug LAN keys and development server editing are absent from Release. Release uses default ATS, the iOS privacy manifest, an opaque 1024 × 1024 app icon, and `LaunchBackground`. The product ships with system frameworks; Simulator Keychain entitlements are conditional on the Simulator SDK. Release uses the existing Render API origin and the verified legal origin from W3.

| Task | Screen and required action | Expected result and verification |
| --- | --- | --- |
| X1 · Select SDK | Install a stable Xcode compatible with the Mac. **Xcode → Settings → Locations** select that Command Line Tools version. **Settings → Components** install an appropriate Simulator. Use a stable Xcode 27.x accepted by Apple for the iOS 27 SDK requirement starting April 2027. At this check current uploads require Xcode 26 and iOS 26 SDK or later. | `xcodebuild -version` and `xcrun --sdk iphoneos --show-sdk-version` report accepted tooling. Keep the deployment target iOS 18.0. [Upcoming requirements](https://developer.apple.com/support/upcoming-requirements/) · [Submission requirements](https://developer.apple.com/app-store/submitting/) · [Xcode compatibility](https://developer.apple.com/xcode/system-requirements/) |
| X2 · Confirm version and actual uploaded builds | **App Store Connect → Apps → Brain Battle → TestFlight → iOS Builds**. Expand versions and include builds in processing, expired or with issues. Record the highest uploaded build and the oldest supported build in active groups. In **Xcode → BrainBattle target → General → Identity**, choose the owner-approved marketing version and set **Build** to a number above the observed maximum and the local project value if an increment is needed. | Verified version and unique build number. Source build 2 does not establish what Apple has processed. Record the version/build commit. If pinning the same source for backend and iOS, fold these approved edits into the candidate before R4/R5. |
| X3 · Signing and tests | Open `apps/ios/BrainBattle.xcodeproj`. **Xcode → Settings → Accounts** sign in to the intended developer account. **Target → Signing & Capabilities** confirm the team and automatic signing; **Product → Scheme → Edit Scheme** confirm Run/Test Debug and Archive Release. Start the disposable API described in the native instructions and run **Product → Test** on an iPhone Simulator, including the redesign UI tests. | Signed identity matches the App Store record. Save the unit/UI result bundle with device and OS evidence. If staging builds use a separate configuration, test v7 with the staging API and links first. [Native test setup](../apps/ios/README.md#tests-and-builds) |
| X4 · Archive and validate | Archive using the legal origin configured in `apps/ios/Configuration/Release.xcconfig`. Choose **Any iOS Device (arm64) → Product → Archive**. In **Window → Organizer → Archives**, inspect the archive and its App Privacy Report, then click **Validate App** with an authorized account. | The signed Release archive passes the repository verifier and Organizer validation. Inspect identity, version/build, iOS SDK, min OS, signing entitlements, launch screen, privacy manifest, Release ATS, no unexpected permissions and correct legal URLs. Capture the archive and checksum. [Apple upload options](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/) |
| X5 · Upload and assign for internal testing | After production R5/R6 and explicit upload authorization, use **Organizer → Archives → Distribute App → App Store Connect → Upload** and select the regular distribution option usable for later App Store review. In **App Store Connect → Apps → Brain Battle → TestFlight → Internal Testing**, select the group, **Add Builds**, pick the processed build and complete export questions if prompted. | The exact archive appears with the verified version/build and is available to the approved internal group. Save upload/processing results and address warnings before assigning testers. The App Store submission build must be the exact verified binary. [Internal testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) |

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath /tmp/BrainBattle.xcarchive archive
python3 apps/ios/scripts/verify-release.py \
  --app /tmp/BrainBattle.xcarchive/Products/Applications/BrainBattle.app \
  --legal 'https://brain-battle-support.onrender.com'
```

## 6. Physical iPhone tests

These are manual signed-device checks. For the focused Simulator gate, start `node --import tsx scripts/multiplayer-fixture.ts` in one terminal. From another terminal, identify an installed iPhone Simulator UUID with `xcrun simctl list devices available`, then run:

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -configuration Debug -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' \
  -parallel-testing-enabled NO \
  -only-testing:BrainBattleTests/NetworkingTests \
  -only-testing:BrainBattleUITests/RefinementUITests/testAppearanceSwitchPersistsWithTheSameProfileAndRoom test
```

The fixture binds to loopback and supplies disposable players. Record the result bundle, then run the complete device matrix on the signed candidate. Record build numbers, iPhone models, iOS versions, network, backend SHA, and pass/fail per row. Use a small screen on iOS 18 where available and a recent large-screen iPhone, with separate Wi‑Fi and cellular paths. Use at least two phones plus staging fixtures or extra testers for eight players. Use an existing guest on an actual retained oldest supported TestFlight build, and a separate device or tester for clean install. An old TestFlight build pinned to production cannot be redirected to staging by editing this project. Test it on its real destination only with specific authorization, with safe checks on existing-device restores and isolated synthetic test records when authorized.

| Action on physical iPhone | Expected verification |
| --- | --- |
| Clean install and deliberate guest creation | New guest appears after **Create Guest Profile**, no email/password. Relaunch the same guest, review profile, avatar, bests and history, and confirm no unexpected Release permission prompts. |
| Theme switch with a saved game | On the staging build, begin a Solo Counting Boxes game, use the navigation Back button to reach Home, then tap the profile avatar. In **Edit Profile → Appearance**, choose **Game Night** and tap **Done**. Select **Resume Solo Game**. Confirm the same guest and server-owned round and deadline. Explicitly end the game and confirm that the shortcut disappears. Repeat with a Friends lobby while Ready and check **Return to Room**, the same code and ready state. Force-quit, relaunch, and switch back to **Social Rivalry**. Check theme persistence, profile/history, and that switching themes did not allocate a replacement room. |
| Upgrade older TestFlight build in place | In TestFlight, use the recorded oldest supported build on a retained test phone. Open prior history and a supported Solo/Friends flow first. In the same TestFlight app entry, install the approved newer build over it without erasing or uninstalling. Verify same guest identity, old history, scores and settings. Record which old features are supported and the update prompt when an old client is excluded from a v7 room. |
| Slow cold start and offline recovery | After idle, launch from Wi‑Fi and cellular, measure time to Home and error/retry. Turn on Airplane Mode during an existing guest restore; re-enable service, use retry and confirm the same guest and data. Lock, background, switch networks, then reopen an active room. Record time, recovery and authoritative result. |
| All Solo games | Play Counting Boxes, Visual Memory, Number Memory, Reaction Time, Odd One Out, Quick Math, and Object Memory to a result. Verify instructions, score/progress, personal best, **Play Again**, **Choose Another Game**, and **Resume Solo Game** when available from Home. |
| All Friends games and Mixed | **Home → Set up a room → Create Room**, pick a game, share code, **Join with Code** on another phone, both Ready, host **Start Game**. Confirm turn states, standings and saved results across all seven games and Mixed. Run a two-player room across separate networks and exercise eight players on staging. Verify Quick Math cooldown, Object Memory study/recognition boundaries, reconnect, same-code replay, seven v9 Mixed stages, six v8 stages, and five v7 stages with installed prior clients. |
| Timing and game changes | In Visual Memory tap and drag rapidly across tiles and verify immediate feedback and the synchronized three-second transition. In Number Memory check display/delivery timing, hidden answers, input and deadlines. Verify no blocking spinner on normal submissions, same-code replay and game change, leaving to Home and valid room resume. |
| Safety and permanent deletion | Report, block and unblock with synthetic participants, then verify prevention of joining blocked interactions and a restriction/reversal on disposable staging. Delete only a disposable guest and verify successful removal through the staged provider and stale session rejection. |
| Legal and Social Rivalry UI | Open privacy, terms and support from onboarding and via **Home → profile avatar → Privacy, Support and Account**. Verify the new Home, tabs, game cards, lobby/Ready, avatars, results and profile use the same design language, readable contrast and prominent main actions on both sizes. |
| Accessibility and presentation | Review Dynamic Type including accessibility sizes, VoiceOver focus order, button names, Voice Control, Reduce Motion, sound, light/dark, safe areas and keyboard. Check the authenticated recovery screen, layouts when names are long and dialogs for reporting/deletion. Record known visual/timing limits and claim Apple accessibility labels only for verified criteria. Check iPhone Duo presentation and screenshots if submitting under the April 2027 requirement. |

## 7. App Store Connect

Use [listing](APP_STORE_LISTING.md), [review notes](APP_REVIEW_NOTES.md), [privacy worksheet](APP_STORE_PRIVACY_DISCLOSURES.md) and [asset inventory](ASSET_LICENSE_INVENTORY.md) after physical tests. Enter details only with approval.

| Screen | Required action | Expected result and check |
| --- | --- | --- |
| **Apps → Brain Battle → App Information** | Confirm app record, bundle and legal copyright holder. Approve Brain Battle name and artwork rights. Enter approved name/subtitle and Games with Casual/Puzzle subcategories. Complete Age Rating and Content Rights based on actual moderated private names, user interaction and the assets used. | Approved rights and territory evidence, name/subtitle within limits, App Store Connect calculates rating using the current form. Avoid claims of affiliation, registered marks without evidence, or additional games. |
| **Apps → Brain Battle → App Privacy** | Enter the verified policy URL. Reconcile Name, User ID, Gameplay Content, Product Interaction, Other User Content, linkage, purpose and tracking. Confirm any support, partner logs and Apple diagnostics collection against the signed archive and actual settings. | App Privacy answers approved by the operator and consistent with the public policy and signed privacy report. |
| **Apps → Brain Battle → Distribution → iOS version** | Select the tested version/build. Enter description, promotional text, keywords, Support URL, copyright and approved screenshot sizes. If applicable complete encryption compliance on the selected build. | Playable features and actual Social Rivalry screenshots match the binary, with appropriate language and optional privacy choices page. Record the exact build; for April 2027 or later check required iPhone Duo screenshots. [App Store Connect release notes](https://developer.apple.com/help/app-store-connect/release-notes/) |
| **Apps → Brain Battle → Distribution → iOS version → App Review Information** | Enter a reachable reviewer contact, the verified notes, and practical access to two iPhones or a confirmed second participant. Supply any approved walkthrough under Attachment. | Reviewers can create guests, play all Solo and Friends games and Mixed, change games in-room, report/block and delete a disposable guest. Verify timings, paths and support availability during the review. A video supplements interactive access. |
| **Apps → Brain Battle → Pricing and Availability** and applicable **Business** or compliance screens | Confirm pricing, territories, audience and any trader or legal declarations for those storefronts. Have the owner choose release timing. | Storefront and release settings reflect the owner's actual approval; in-app and public privacy/safety information reflect the same audience and territories. |
| **Moderation operations and release authorization** | Assign the primary/backup operator, approved response times, escalation, retention and support access. In App Store Connect confirm candidate archive, CI, production and device evidence before requesting permission to submit. | A real support message and staging report were handled within approved targets; reviewer contact is reachable. The complete release decision remains with the owner. [Moderation runbook](MODERATION_RUNBOOK.md#review-practice-and-retention) · [Apple review guidelines](https://developer.apple.com/app-store/review/guidelines/) |

## 8. Final release blockers

- [ ] **Source and CI.** Approve the Solo resume fix, copy/config/version decisions and final commit. Confirm production Auto-Deploy is off before any authorized push and verify Security checks on the exact deployment commit.
- [ ] **Hosted assurance.** Identify the live Render revision, actual Supabase plan and recovery point. Verify hosted database grants, RLS, Auth (including signup recovery and hard deletion), TLS, migration compatibility, rollback coverage, cold/warm availability and logs on authorized disposable staging. Verify readiness on production after the approved deploy.
- [ ] **Public legal pages and moderation.** The public host is published and verified over HTTPS. Confirm provider safeguards, operational retention, storefront requirements, support inbox delivery and moderation coverage. Verify the three links on the signed Release build.
- [ ] **Signing and devices.** Confirm the approved marketing version, last uploaded build, oldest supported cohort and next build number. Run full Xcode and signed-device checks, fix blocking regressions, validate the archive and obtain upload authorization. Verify the oldest signed build and staging/device timings before release.
- [ ] **App Store decisions.** Confirm name, copyright, asset rights, optional accessibility claims, age/privacy/export/content-rights answers, availability/pricing, final screenshots, reachable App Review contacts, second-player access and release timing. Obtain explicit submission authorization.

**First manual action.** Open **Render Dashboard → brain-battle-api production service → Settings → Auto-Deploy**, check the current value, and set it to **Off** if enabled. Then confirm **Deploys** shows the same live deployment and record its commit before pushing the candidate.
