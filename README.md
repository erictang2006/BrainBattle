# Brain Battle

An iOS-first collection of cognitive mini-games for solo practice and friendly competition. The native app supports guest play, Practice Solo and unified Play with Friends rooms for 2–8 players. Historical asynchronous records remain saved; new async creation is hidden from native navigation. The existing Next.js web client remains available.

The native iOS client now lives in [`apps/ios`](apps/ios/README.md). It uses SwiftUI, native Core Animation 3D graphics, URLSession, and Keychain with the same Fastify game service. The existing web application remains available and interoperable with iOS challenges.

To let friends install and play on their iPhones, follow the [native-only TestFlight guide](TESTFLIGHT.md): the hosted API, native codes, Release configuration, signing and uploads. No website deployment is required for the iOS beta.

For a detailed implementation outline, architecture, API/database reference, teammate setup, validation history, and remaining work, see [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md).

For this workspace's local data-store recovery and preserved backups, see the [recovery note](apps/ios/RECOVERY-NOTE.md).

## Games

This table describes the local source, not a guarantee that the same changes are already deployed to Render or available in TestFlight.

| Game            | Status      | Native modes                                                            | Documentation                                                   |
| --------------- | ----------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| Counting Boxes  | Playable    | Practice Solo and Play with Friends (2–8); progressive survival; historical async retained | [Game guide](docs/minigames/COUNTING_BOXES.md)                  |
| Visual Memory   | Playable    | Practice Solo, Play with Friends (2–8)                                              | [Separately maintained guide](apps/ios/VISUAL_MEMORY.md)        |
| Number Memory | Playable | Practice Solo, Play with Friends (2–8) | [Game guide](docs/minigames/NUMBER_MEMORY.md) |
| Odd One Out | Playable locally | Practice Solo, Play with Friends (2–8); five-round battles | [Rules and testing](docs/minigames/ODD_ONE_OUT.md) |
| Mixed Battle | Playable locally | Play with Friends (2–8); five equally weighted stages | [Multiplayer guide](apps/ios/MULTIPLAYER_POLISH.md) |
| Reaction Time   | Playable locally | Practice Solo, Play with Friends (2–8); five attempts | [Rules and testing](docs/games/reaction-time.md) |
| Sequence Memory | Coming Soon | Not implemented                                                         | [Status and proposed design](docs/minigames/SEQUENCE_MEMORY.md) |

Start with the [mini-game documentation index](docs/minigames/README.md) for rules, implementation references, and planned-game boundaries. Visual Memory's guide is maintained separately; this README links to it without duplicating its rules.

New native Counting Boxes Solo/1v1/Party play uses progressive outward survival levels (4×4→5×5→6×6, then controlled larger grids), secure shared reveals, and level-based results. Async challenges and saved fixed-round matches keep their existing versioned rules. Number Memory uses shared elimination and positional answer comparisons; Reaction Time schedules shared future green timestamps and measures touch response locally. Games now chooses the game before its supported modes; Home offers Play with Friends, Join with Code and Practice Solo; Match History lives in Profile. Friends rooms retain their code for rematches and let the host change games in the lobby. Mixed Battle remains a bounded five-game competition. See the linked game guides for timing, safety limits and compatibility.


## Run locally

Use a supported Node.js version from `package.json` and npm. Verification runs on Node.js 24. Native iOS development also requires Xcode and an iPhone Simulator runtime. Local backend development uses embedded PostgreSQL and development guest sessions.

### Native iOS

From the repository root:

```sh
npm install
# First setup only, if there is no existing .env:
# cp .env.example .env
npm run dev -w @brain/api
```

Keep any existing `.env` and database directory. API startup applies pending migrations; run only one API process against an embedded database directory.

Open **`apps/ios/BrainBattle.xcodeproj`** in Xcode, select the **BrainBattle** scheme, choose an iPhone Simulator, and press **Command-R**. Debug normally uses `http://localhost:4000`; the app's development settings can override it. Release uses the configured HTTPS Render API. See the [native README](apps/ios/README.md) for physical-iPhone networking, signing, and detailed setup.

To try Counting Boxes:

1. Complete guest onboarding. Choose Practice Solo → Counting Boxes, or Play with Friends → Create Room.
2. In a Friends lobby, the host can choose a game using the same cards as Games. Copy the six-character code or share the short native invite.
3. On a second Simulator select Home → Join with Code, paste/enter the code, ready everyone and Start as host.
4. Count the supported 3D stacks; after observation use Quick Count or Type Answer and Done. Shared results reveal each cube and explain its layers before automatic advancement.
5. Final rankings stay visible. Play Again keeps the same room code; guests choose Return to Room after reviewing. Profile → Match History preserves previous results.

See [current timing, compatibility, executed tests and two-Simulator setup](apps/ios/MULTIPLAYER_POLISH.md). Saved fixed-round/async matches retain their rules; new async creation is hidden in native navigation. Visual Memory, Number Memory, Reaction Time, Odd One Out and Mixed Battle use their linked guides.

### Optional web client

To run the API and web client together, use `npm run dev` instead of the backend-only command. Open **http://localhost:3000**. Fastify listens on `127.0.0.1:4000`; Next.js proxies `/api` and `/socket.io`. Use `localhost:3000`, matching `WEB_ORIGIN`.

The web client retains its Counting Boxes async/solo flow. Share an invitation link with a private browser window or another browser for a second guest; two ordinary tabs share the same browser identity. Native-only modes do not automatically have equivalent web screens.

Local profiles, matches, seeds, attempts, and timing persist in the configured PGlite directory, defaulting to `.data/brain-battle`. Browser guests use a signed HttpOnly cookie; native guests keep their authenticated credential in Keychain. Retain the configured database directory and `SESSION_SECRET` across restarts. No public website is required for native play.

## Workspaces

| Directory         | Responsibility                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `apps/ios`        | SwiftUI screens, Core Animation cube rendering, native networking, Keychain and live gameplay                 |
| `docs/minigames`  | Current game guides and explicitly labeled planned-game designs                                               |
| `apps/web`        | Next.js App Router, Tailwind CSS, responsive home/invitation/play/results screens, React Three Fiber renderer |
| `apps/api`        | Fastify routes, authentication, transactional challenge service, Socket.IO subscriptions                      |
| `packages/shared` | Zod request/event schemas, public DTOs, protocol constants                                                    |
| `packages/games`  | Pure, versioned mini-game interface, registry, seeded generator and scoring                                   |
| `packages/db`     | PostgreSQL schema, Drizzle connections, SQL migrations, local PGlite adapter                                  |
| `tests`           | Vitest engine/API/persistence tests and Playwright browser tests                                              |

Authoritative state lives in the database and game services. SwiftUI and React state control presentation and local input drafts. Authenticated HTTP and Socket.IO transport commands and snapshots; the server validates actions and computes scores, standings and winners.

## Historical fixed-round Counting Boxes rules and fairness

New native experience-v4 runs use generator v7 and completed-level survival rankings; see the [current guide](docs/minigames/COUNTING_BOXES.md). The following rules apply to retained fixed-round/async formats.

- Five-round matches default to `counting-boxes@3`; ten-round matches use `@4`. Existing `@1` and `@2` matches keep their saved generation, deadlines and scoring. New balance changes require a new rules version.
- V3 uses Easy rounds 1–2, Medium 3–4 and Hard 5. V4 uses Easy 1–3, Medium 4–7 and Hard 8–10. Viewing times are 3, 2.5 and 2 seconds respectively. V3/v4 answer entry is untimed; legacy versions retain their answer deadlines.
- The server creates a private random seed per round. Players receive the same versioned puzzle; async participants retain independent clocks. Seeds stay server-only. Display geometry is necessarily inspectable by a modified client.
- Starting a round persists its timing. Refreshes, retries and reconnects retain that state. Starting the following async round requires the previous attempt to be finalized and its feedback window to have elapsed. Live progression follows the server's shared schedule.
- A correct v3/v4 answer earns 1,000 points plus up to 500 for speed, measured from the end of viewing to server receipt. The bonus decays over six seconds for Easy/Medium and five for Hard; a correct answer still earns 1,000 afterward. Wrong answers score zero. Per-round scoring remains authoritative.
- Database constraints and transactions enforce one scored attempt per player per round. Retries cannot apply a second score. Native uncertain submissions retain the captured answer and UUID, reconcile with the server, and expose retry/refresh errors.
- Solo/async reveal data is returned after that player's attempt is finalized. Live reveal data and results wait for all players' attempts to finalize. Opponent async results remain hidden until the appropriate corresponding finalization; final totals/winner require both players to finish all rounds.
- Native reveals count every actual cube, including supports, with Skip and Reduce Motion support. Overall live rankings compare cumulative `totalScore`; round wins and legacy placement points do not determine that leaderboard.
- Async invitation tokens contain 192 bits of randomness, are claimable by one challenger, and expire after 48 hours. An expired unfinished challenge has no final winner. Native sharing uses the token/code without opening a website; legacy web links remain compatible.
- Legacy timed async attempts finalize lazily on an authenticated read/action. Live room scheduling handles shared timing; untimed Counting Boxes rooms wait for remaining answers or forfeits. Reconnecting does not create extra viewing time or scored attempts.
- Async Socket.IO notifications invalidate an authorized match snapshot. Live rooms use authenticated, authorized room subscriptions and snapshots. Do not broadcast private seeds or unfinished answer keys.

See the [Counting Boxes guide](docs/minigames/COUNTING_BOXES.md) for the source map, API contracts and tests. Other games use their own rules; see the games table above.

## PostgreSQL and Supabase

Set `DATABASE_URL` to use a PostgreSQL server instead of PGlite. For example:

```sh
docker run --name brain-battle-db -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=brain_battle -p 5432:5432 -d postgres:17
```

```dotenv
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/brain_battle
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-publishable-or-anon-key
SESSION_SECRET=replace-with-at-least-32-random-characters
```

Enable **anonymous sign-ins** in the Supabase Auth dashboard. With both Supabase values configured, the backend calls `signInAnonymously()`, verifies sessions using `getUser()`, and refreshes them through HttpOnly cookies. The same authentication verification accepts registered Supabase users, but account registration/linking UI is still an MVP task. The anon key is not a service-role key. Supabase may be used for Auth with either local PostgreSQL or Supabase-hosted PostgreSQL.

The database URL is a **backend-only** credential for a database role that can run migrations and access the app tables. These tables use RLS with no browser policies. Migration 0006 revokes direct grants to `PUBLIC`, `anon` and `authenticated` for the game tables and migration journal. See the [security review and staging checklist](docs/SECURITY_REVIEW.md) before releasing to a hosted environment.

`npm run db:migrate` applies pending journaled migrations from `packages/db/migrations/`. Startup does the same. The migrations include the initial tables, live room storage, nullable untimed-answer deadlines, and the additive ten-round constraint expansion. The `brain_migrations` journal tracks applied versions; migration execution is transactional, and external PostgreSQL migration runners are serialized by a journal-table lock. Keep applied SQL files immutable; add new versions to the runner for future changes. Drizzle's TypeScript schema defines the application's queries; SQL migrations also include foreign keys, checks, indexes, and RLS.

For the native-only beta, deploy the API with the production environment and use `npm run start -w @brain/api`. Follow [TestFlight setup](TESTFLIGHT.md); the iPhone app connects directly to that API.

For an optional API-and-web production smoke run after configuring real services:

```sh
npm run build
NODE_ENV=production npm start
```

The frontend uses Next.js's supported Webpack production builder. The backend runs TypeScript via `tsx`; runtime tooling is included in dependencies. Production startup refuses local development authentication, the default session secret, and an absent PostgreSQL URL. Deploy these two Node processes behind HTTPS on one public origin and forward `/api` and `/socket.io` to Fastify. This repository is a local/server deployment foundation; it is not published to Sites hosting, whose Worker runtime does not support this Fastify/PostgreSQL architecture.

## Environment variables

Copy `.env.example` to the repository root. The API and Next configuration load it directly.

| Variable            | Default / purpose                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `NODE_ENV`          | `development`; `production` enforces cloud Auth, PostgreSQL, a custom secret, and secure cookies |
| `PORT`              | `4000`, backend port; frontend uses port 3000                                                    |
| `HOST`              | `127.0.0.1`, backend bind address                                                                |
| `WEB_ORIGIN`        | `http://localhost:3000`; exact allowed browser origin and invitation base URL                    |
| `API_URL`           | `http://127.0.0.1:4000`; Next.js server-to-server proxy target, read during build/configuration  |
| `SESSION_SECRET`    | Development fallback only; use 32+ random characters and retain across restarts                  |
| `DATABASE_URL`      | Omit for local PGlite; set for PostgreSQL and all production runs                                |
| `PGLITE_DIRECTORY`  | Optional local-only directory relative to the repository root; defaults to `.data/brain-battle`  |
| `SUPABASE_URL`      | Supabase project URL; configure together with the anon/publishable key                           |
| `SUPABASE_ANON_KEY` | Supabase public anon/publishable key; anonymous sign-ins must be enabled                         |

No secrets use a `NEXT_PUBLIC_` variable. Never commit `.env` or `.data`.

## Validation

```sh
npm test                 # Vitest: engine, API, authorization, replay/concurrency, persistence
npm run typecheck        # Backend, packages, tests, frontend
npm run build            # Type checks and production Next.js build
# With npm run dev in another terminal and Google Chrome installed:
npm run test:browser     # Two-guest desktop/mobile flow and authenticated Socket.IO behavior
```

Playwright uses installed Google Chrome (`channel: 'chrome'`). If unavailable, install Chrome or change `playwright.config.ts` to use Playwright's Chromium and run `npx playwright install chromium`. Screenshots/traces are written under the ignored `test-results` directory. The full browser flow takes roughly 90 seconds because it uses real server deadlines. Vitest uses isolated PostgreSQL-compatible PGlite databases and a controlled server clock; it does not contact Supabase or a network PostgreSQL service.

## Remaining MVP work and limitations

- Reaction Time is playable locally with five attempts, random waits, false-start penalties, persistent records and independent live play. See its [guide](docs/games/reaction-time.md). Mixed Battle combines all five playable games in live 1v1 and Party rooms with equally weighted placement points, synchronized transitions and shared rematches; see the [multiplayer polish guide](apps/ios/MULTIPLAYER_POLISH.md). Sequence Memory remains future work.
- Registered-account sign-up, guest-to-account linking, recovery, and cross-device profile access remain incomplete.
- Hosted availability depends on deploying matching API changes and a rebuilt app. Native beta distribution still requires signing, App Store Connect/TestFlight steps, and physical-phone validation; local test results are not proof of a successful upload.
- Async rematches create a new claimable challenge rather than automatically enrolling the previous opponent. Live rematches create a shared fresh lobby. Expired unfinished challenges do not send notification emails.
- Renderable cube geometry or displayed patterns can be recorded by modified clients. Server authority protects attempts and scoring, but does not make these games cheat-proof.
- The web cube renderer uses WebGL with an SVG fallback; native cubes use Core Animation. Accessibility support exists, but Counting Boxes does not yet have an equivalent nonvisual game mode.
- Run one Fastify instance initially. Scaling across instances requires shared rate limiting, presence/scheduling coordination and a Socket.IO adapter; database locks alone do not distribute all live-room infrastructure.
- Preserve existing `.env`, databases and recovery backups. New behavior must not overwrite historical versioned game rules.

Implementation references: [Next.js App Router](https://nextjs.org/docs/app), [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous), [Drizzle migrations](https://orm.drizzle.team/docs/migrations), [React Three Fiber](https://r3f.docs.pmnd.rs/getting-started/introduction).

Current game documentation: [mini-game index](docs/minigames/README.md), [Counting Boxes](docs/minigames/COUNTING_BOXES.md), [Reaction Time](docs/games/reaction-time.md), and [separately maintained Visual Memory guide](apps/ios/VISUAL_MEMORY.md). Historical v2 details remain in [Counting Boxes v2](apps/ios/COUNTING_BOXES_V2.md).
