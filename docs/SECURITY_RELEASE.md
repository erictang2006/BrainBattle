# Casual public release checklist

For the current release candidate, use the [production runbook](PRODUCTION_RUNBOOK.md) for blockers, migration inventory, backup, rollback, and smoke tests.

Use an existing disposable staging environment for the checks below. The API applies migrations automatically on startup. Keep staging credentials and database separate from production. Test with two independent guests and an eight-player room before approving a production deploy.

## Supabase dashboard

1. Open **Authentication → Sign In / Providers**. Confirm **Allow anonymous sign-ins** is enabled. Under **Authentication → Rate Limits**, check the anonymous signup limit and watch for `429` during a staging play session from a clean install. Provider limits can count signups from the shared API egress IP. Keep the existing limit unless measured legitimate traffic requires adjustment. CAPTCHA requires sending a challenge token from the clients, so enabling it now would interrupt guest signup. [Supabase Auth configuration](https://supabase.com/docs/guides/auth/general-configuration) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
2. Open **Integrations → Data API** and turn off **Enable Data API** if this project is dedicated to Brain Battle and no other consumers use it. Confirm **Database → Replication/Publications** has no Brain Battle private tables in the `supabase_realtime` publication. Open **Database → Tables** and verify RLS on all thirteen app tables listed below. Client roles need no policies or grants for them. [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)
3. Open **Database → Settings → SSL Configuration**. Download the server CA if needed by the connection shown in **Connect**. Use the DNS hostname from the direct or session pooler connection string. Confirm certificate-verified connections on staging before enabling **Enforce SSL on incoming connections**. Enabling that setting disconnects plaintext sessions. If another application shares the project, verify it before changing the setting. [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres) · [SSL enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)
4. After staging startup, open **SQL Editor → New query**. The first query should show versions 6 through 11. The second should return zero rows. Also confirm any existing views or RPCs in exposed schemas do not read or write the private tables on behalf of browser roles.

```sql
select version from public.brain_migrations where version between 6 and 11 order by version;

select r.rolname, c.relname
from pg_roles r
cross join pg_class c
join pg_namespace n on n.oid = c.relnamespace
where r.rolname in ('anon', 'authenticated')
  and n.nspname = 'public'
  and c.relname in ('profiles', 'matches', 'rounds', 'attempts', 'live_rooms', 'brain_migrations',
    'guest_deletions', 'player_blocks', 'player_reports', 'guest_restrictions', 'moderation_actions',
    'guest_enrollments', 'allocation_retries', 'photo_avatars')
  and (not c.relrowsecurity
    or has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'));
```

## Render dashboard

1. In **the API service → Settings**, check the linked branch and turn **Auto-Deploy** off while reviewing the candidate if a later push would otherwise release it. Keep the API start command `npm run start -w @brain/api`. Use `npm ci` in the build command. Under **Health Checks** verify `/api/ready` on staging before selecting it. Keep `/api/health` for process and Auth diagnostics. In **Compute → Manual Scaling**, keep one instance and leave autoscaling off. Room presence and budgets are held in process and reconnects can land on any instance when scaled out. [Render services](https://render.com/docs/web-services) · [WebSockets](https://render.com/docs/websocket) · [Scaling](https://render.com/docs/scaling)
2. In **Environment**, set `NODE_VERSION` to `24`, `NODE_ENV` to `production`, and `HOST` to `0.0.0.0`. Keep `DATABASE_URL` and `SESSION_SECRET` server-only, using the existing valid signing secret for the same environment. Set `SUPABASE_URL` to the HTTPS project origin. Get the publishable or legacy anon key from **Supabase → Settings → API Keys** and set `SUPABASE_ANON_KEY`. Set `WEB_ORIGIN` to the exact HTTPS web origin with no trailing slash. A native-only setup can use the HTTPS API origin as its legacy compatibility origin. Leave `PORT` to Render unless the service has a specific port requirement. Use **Save only** until release is approved. [Render environment settings](https://render.com/docs/configure-environment-variables) · [Node version](https://render.com/docs/node-version)
3. If the database needs a custom CA, use **Environment → Secret Files → Add Secret File** and name it `brain-db-ca.pem`. Paste the downloaded CA certificate, then set `DATABASE_CA_FILE=/etc/secrets/brain-db-ca.pem` on the API. The API requires TLS certificate and hostname verification in production. An insecure connection-string `sslmode` does not relax verification. [Render secret files](https://render.com/docs/configure-environment-variables)
4. In staging, verify HTTPS health reports `supabase`. Play and reconnect using the native client and use the browser if the web frontend is enabled. Check **Logs** for Auth `429`, database TLS errors, and WebSocket handshake errors. In **Metrics**, confirm CPU and memory settle after guests leave. Test refreshing an established guest across a provider token expiry and confirm the same profile and saved match return. Inspect any separate proxy access logs for invite path or credential exposure.
5. Measure quotas from independent networks and through the same web proxy path. By default the application keys its IP limits to the immediate peer. Use `BRAIN_TRUST_PROXY_HOPS` and `BRAIN_CLIENT_IP_HEADER` only after the spoofing check in the [runbook](PRODUCTION_RUNBOOK.md#client-addresses-behind-a-proxy). A shared proxy can concentrate traffic in that budget. Use a trusted edge rate limit if one is already available and has a verified client address. If normal staging traffic hits the shared budget, address the proxy or quota configuration before widening access. No additional service is needed for a small release that passes this check.

## Repository checks

The [security workflow](../.github/workflows/security.yml) scans checked-out source with redaction, checks npm advisories, typechecks, and runs focused local security and persistence tests. It uses read-only repository access, no cloud secrets, and has no deploy step. For a private repository, first check **GitHub account or organization → Settings → Billing and licensing → Usage** for included Actions minutes. Then open **repository Settings → Secrets and variables → Actions → Variables → New repository variable** and set `ENABLE_SECURITY_CI` to `true` only if desired. After pushing with approval, validate the first run under **Actions → Security checks**.

## Acceptable residual risks

These are casual invite-code games. A six-character code is a shareable invitation. Treat it like a link and start a new room if it was shared widely. Clients still render the puzzles and report Reaction Time timing. Players using automation or sharing answers can influence friendly scores. A single instance, local rate counters, and provider availability limit sustained abuse protection. Keep scores informational and verify capacity before a wider release.

Active provider verification is cached for at most five seconds and never beyond a known token expiry. Passive sockets revalidate every 30 seconds. Older signed browser cookies are upgraded after a successful HTTP verification and still depend on the provider accepting the session. Check real refresh and revocation on staging before opening access.

## Local follow-up evidence

- Auth requests time out at the fetch boundary, reject redirects and share a cap on concurrent provider operations. Simultaneous checks and refreshes for the same credential share an upstream operation. A provider failure returns a temporary error without issuing a replacement identity.
- Guest quotas cover room joins and creation across all supported entry points, including rematch. Socket limits account for concurrent subscriptions and release connection slots and presence when a client leaves. Idle rooms still expire on access. Running rooms remain eligible for scheduler recovery and use the index in migration 0007.
- New rooms enter the database with their format rules and version already set. Shared Reaction Time accepts a scored submission only once the common green time has arrived. Friendly scores still use the player's existing local timing measurement.
- The disposable PostgreSQL 17 run rejected an untrusted certificate and an incorrect hostname. It confirmed a TLS connection even with `sslmode=disable` in the test URL, applied seven migrations, verified private table denials for `anon` and `authenticated`, and reopened the database with the same profile and single migration journal. Hosted Supabase and Render settings were not exercised.
- The final backend suite passed 170 tests across 20 files. Three native Simulator Socket.IO integration tests passed. The production Next.js build passed two Chrome scenarios covering a complete two-guest challenge and authorized polling subscriptions. The npm registry scan reported zero known advisories and the redacted Gitleaks working-source scan reported zero findings. Static analysis checked 41 source files and flagged nine filesystem paths, all derived from fixed migration names or startup configuration. The workflow YAML parsed locally. GitHub Actions has not run it yet.


## Runtime role and indirect access

The default owner-run migrations remain compatible. For the optional distinct runtime role, apply journal entries 1–11 with the verified owner connection, then enable DATABASE_MIGRATIONS=external with the runtime login. Verify explicit RLS policies for the trusted runtime role, journal read access, ordinary DML, and denial of owner/DDL operations. Keep browser roles and PUBLIC outside that role and its policies. The operator uses a separate TLS-verified login and never needs access to signup session ciphertext. [Moderation role](MODERATION_RUNBOOK.md#operator-setup-and-commands)

Review all roles reachable by anon and authenticated through membership. Confirm the catalog query above returns zero rows. Inspect exposed views, security-definer functions, RPC grants, publication membership and Data API exposure. A zero-row direct grants check does not certify those paths. With disposable staging credentials, exercise actual anonymous/user JWT denials and inspect provider-side Auth and request limits. Preserve certificate and hostname checks even when the connection string includes its own SSL mode.

The API emits random request correlation IDs, status class and latency. Its room scheduler logs aggregate lag, work and fan-out. The web HTTP proxy omits raw private paths from upstream-failure logs. Verify public health output and every external ingress, socket proxy, provider and web log sink using synthetic markers for authorization, cookies, invite paths and deletion receipts. Operator reports are private output and belong in the approved operator environment.

Local PostgreSQL 17.12 verified thirteen private tables, explicit column grant revocation, strict TLS and recovery of a custom-format backup. The roles were simulated. Hosted access, provider token rotation and the exact iOS archive still require staged verification.

Verify the private Storage bucket and database permissions for migration 0012 with separate staging guests. Check rejection of direct Storage reads and writes, expired membership, blocked participants, conditional cache requests, approved-only delivery, and deletion recovery. [Photo avatar release checks](PHOTO_AVATARS.md)
