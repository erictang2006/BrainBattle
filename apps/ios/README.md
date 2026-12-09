# Brain Battle for iOS

Native SwiftUI + Core Animation 3D client for the existing Fastify application. Minimum deployment target: **iOS 18**. No WebView, JavaScript runtime, third-party iOS package, or duplicated game engine is required.

Home has Play with Friends, a small Join with Code action, Practice Solo, and Return to Room for validated active memberships. Profile → Match History retains saved results. Games stays game-first; Home/Games/Friends/Profile navigation remains. New async creation is hidden; historical records and APIs are preserved. See [current multiplayer behavior and verification](MULTIPLAYER_POLISH.md).

New native standalone play uses [progressive Counting Boxes survival](../../docs/minigames/COUNTING_BOXES.md), [shared Number Memory elimination](../../docs/minigames/NUMBER_MEMORY.md) and [synchronized Reaction Time](../../docs/games/reaction-time.md). Games is game-first; Home remains mode-first. Experience-v5 Friends rooms support 2–8 players without a mode selector, host game selection using the Games cards, Counting Boxes survivor Ready, fixed Visual Memory reviews and same-code rematches. Older clients receive an update message when joining v5 rooms. Old matches retain saved rules. The following v2 description is historical: [Counting Boxes v2](COUNTING_BOXES_V2.md): sparse stationary 5×5 arrangements, 3–16 cubes, fast per-round timing, and shared Quick Count/Type Answer controls. Stored v1 matches retain their original timing and scores. The earlier [gameplay polish](GAMEPLAY_POLISH.md) remains documented as implementation history.

## Distribute to friends

Follow the [native-only TestFlight guide](../../TESTFLIGHT.md) and [readiness report](NATIVE_BETA_READINESS.md). Release connects directly to `https://brain-battle-api.onrender.com`; live room codes and async challenge codes work without a Next.js deployment. The web app remains optional and preserved.

## Reuse and architecture

The repository inspection found these components usable without rewriting them:

| Existing component        | Native integration                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `packages/games`          | All versioned deterministic generation, validation, and scoring stay on the server                                      |
| `apps/api/src/service.ts` | Five-round orchestration, independent player clocks, atomic invitation claims, finalization, rematches                  |
| `packages/db`             | Existing async tables and PostgreSQL/PGlite connections, plus an additive live-room migration |
| `packages/shared`         | Swift Codable models mirror public DTOs; native requests use the same Zod-validated endpoints                           |
| Supabase Auth             | Existing anonymous sign-in, user verification, and refresh are reused by a native bearer transport                      |
| Socket.IO                 | Authenticated native live rooms and existing web notifications; async native matches use foreground HTTP polling                 |
| `apps/web`                | Preserved. Native and web players can challenge each other using the same links and rules                               |

Odd One Out is playable from Solo Practice and live 1v1/Party rooms, with three-heart Solo progression, synchronized five-round battles, speed scoring, results, personal bests/history and rematches. See the [Odd One Out guide](../../docs/minigames/ODD_ONE_OUT.md) for rules and local tests. The updated API is required; no database migration is needed.

Reaction Time is playable from Games in Solo, live 1v1, and Party Mode. It includes five scored attempts, random 2–6 second waits, monotonic native timing, false-start penalties, average/fastest results, personal bests/history, and rematches. See the [Reaction Time guide](../../docs/games/reaction-time.md).

Number Memory is playable from Games in Solo, live 1v1, and Party Mode. It uses digits + 1 second to memorize, one-mistake elimination, private shared live sequences, completed-level rankings, personal bests/history, and rematches. See [NUMBER_MEMORY.md](NUMBER_MEMORY.md) for rules, local Simulator testing, and deployment requirements.

Visual Memory is playable from Games in Solo, live 1v1, and Party Mode. It has three hearts, coordinated multiplayer levels, shared patterns, distinct-tile mistakes, persistent results/personal bests, and native rematches. New play has no manual heart retry. See [VISUAL_MEMORY.md](VISUAL_MEMORY.md) for rules, verification, Simulator instructions, and API deployment requirements.

Native source organization:

```text
BrainBattle/
  App/                 App entry, navigation, build/environment configuration
  Models/              Public Codable DTOs, safe invitation parser, monotonic server clock
  Networking/          URLSession actor, Keychain credentials, redirect rejection
  ViewModels/          Guest/onboarding/navigation and per-match presentation state
  Games/CountingBoxes/ Core Animation 3D rendering from public coordinates only
  Views/               Native home, onboarding, invitation, match, results, settings
  Design/              Colors and reusable native controls
  Resources/           Icons, launch colors, Info.plist, required-reason privacy manifest
```

`MatchViewModel` holds drafts, selected panels, and server projections. It never calculates a score or a winner. The display clock uses a server timestamp plus monotonic device uptime, and hides geometry at the stored deadline even before the next poll. Backgrounding hides the active puzzle and stops polling; foregrounding fetches current authoritative state. The last open match ID is retained so terminating and reopening the app retrieves the same attempt and original deadlines. Puzzles and credentials are never stored in preferences.

The cube surface uses native Core Animation `CATransformLayer` containers with six transformed faces per cube, depth ordering, a fixed orthographic camera transform, and stationary gameplay with a subtle v2 ground grid. Each view owns its layers independently; server refreshes reuse geometry. This avoids the RealityKit shadow/shader and drawable failures observed when running multiple iOS Simulators together. Public cube coordinates and server-owned deadlines remain unchanged.

## Quick Math

[Quick Math](../../docs/minigames/QUICK_MATH.md) is a 30-second arithmetic sprint in Solo and Friends. It also appears as the sixth stage of experience-v8 Mixed Battle. The backend must support v8 before installing the updated client against it. Earlier room versions retain their saved lineup.

## Object Memory

[Object Memory](../../docs/minigames/OBJECT_MEMORY.md) brings illustrated recognition to Solo and Friends. It is the seventh stage in experience-v9 Mixed Battle. Existing v8 and earlier rooms keep their own lineup.

## Run in Simulator

1. Start the existing application from the repository root:

   ```sh
   npm install
   npm run dev
   ```

   The API should listen on port 4000. A server started before these changes must reload the added `/api/native/session` endpoint.

2. Open `apps/ios/BrainBattle.xcodeproj` in Xcode. Select the **BrainBattle** shared scheme and an iPhone Simulator. Build and run.
3. Enter a guest name. Home carries your chosen mode into game selection; Games lets you choose the game first. New standalone Counting Boxes runs use progressive levels; async challenges and saved rooms retain their versioned rules. For shared elimination, synchronized reaction attempts and a two-Simulator checklist, see [multiplayer notes](MULTIPLAYER_POLISH.md).
4. On one app select Play with Friends → Create Room. In the lobby choose a game, then Copy Code (six characters only) or Share Invite (short native message).
5. Run a second Simulator without erasing either. Use Home → Join with Code, enter/paste the code, ready both players, then Start as host. Counting Boxes waits for survivor Ready (Solo Next Level); other games advance automatically; final results wait for an explicit action. Play Again keeps the same code, while guests retain their final screen until Return to Room. See [the full two-Simulator checklist](MULTIPLAYER_POLISH.md#local-two-simulator-check).

Debug builds default to API `http://localhost:4000` and web `http://localhost:3000`. Development server settings are available from the profile sheet and the connection-error screen. Each API origin has its own Keychain credential and navigation preferences.

This workspace's local data store was recovered during implementation; see [RECOVERY-NOTE.md](RECOVERY-NOTE.md) for the preserved original, recovered row counts, and completeness limitation. Its `.env` selects the separate restored directory. `PGLITE_DIRECTORY` is optional for other checkouts. A directory lock now prevents two API/migration processes from opening the same persistent local store.

The checked-in Xcode project needs no generator installation. After adding or removing source/resource files, regenerate it with:

```sh
python3 apps/ios/scripts/generate-project.py
```

The script generates a conventional project and shared scheme with app, unit-test, and UI-test targets. Icon assets are already checked in; `swift apps/ios/scripts/generate-icon.swift` can regenerate the original Brain Battle cube app icon on macOS.

## Run on an iPhone

1. Connect/unlock the iPhone, trust the Mac, and enable Developer Mode if Xcode requests it.
2. In the app target's **Signing & Capabilities**, select your Apple development team and choose an available bundle identifier. The checked-in identifier is a development default, not a registered App Store app.
3. On the Mac, set `HOST=0.0.0.0` in the existing root `.env` and restart Fastify. Allow local connections through the Mac firewall. Keep the phone and Mac on the same trusted Wi-Fi network.
4. In the Debug app's development settings, enter `http://<Mac-LAN-IP>:4000` as API origin. `localhost` on a physical iPhone refers to the phone.
5. Native room/challenge codes require only the API. If also testing the optional web app, set `WEB_ORIGIN` to its reachable origin, use that web origin in Debug settings for legacy links, and bind Next.js to `0.0.0.0` for other devices.
6. Allow the app's local-network permission when prompted. Build and run using the iPhone destination in Xcode.

The Debug plist includes the LAN usage description and local-network ATS allowance. The Release plist omits both and uses the platform ATS defaults. Release configuration accepts only HTTPS origins and has no editable development-server screen. For remote testing or TestFlight, use the hosted HTTPS API. A web deployment is optional; native codes do not depend on it.

## Native authentication contract

Native authentication uses `POST /api/native/session`:

- Initial request: no authorization. Response body is the existing `{ id, name }` profile; the `X-Brain-Session` response header contains a signed native credential. It does not set a web cookie.
- Store that header in Keychain using `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`. Subsequent API requests send `Authorization: Bearer <credential>`. The client treats the credential as opaque.
- The server verifies the signature, the native transport marker, and a 30-day expiry. Production still uses Supabase `getUser()` and the existing refresh flow. A refreshed credential is returned in `X-Brain-Session`, including on an error response after refresh, and persisted by the client.
- Repeating `/native/session` with an existing bearer restores the profile. Invalid or expired bearers return 401; they never silently create another guest. No browser cookies are consumed by the native onboarding endpoint.
- Web clients keep their existing signed HttpOnly cookies. Native credentials are not accepted as web cookies, and web cookie values are not accepted as native bearer credentials.
- Credentials are isolated per configured API origin. URLSession uses an ephemeral, cookie-free, uncached configuration and refuses redirects. Tokens are never logged, included in share URLs, or saved in UserDefaults.

All match, profile, round, invitation and rematch endpoints are otherwise unchanged. No private seed or explicit answer key is added to a native response. Rendering coordinates are necessarily inspectable by a determined client, as with the existing friendly-competition web game.

## Tests and builds

Run backend compatibility tests from the root:

```sh
npm test
npm run typecheck
```

Native tests require an available iPhone Simulator. Replace the destination with an installed device name or UUID:

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  -derivedDataPath apps/ios/DerivedData \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES test
```

**Keep Simulator signing enabled.** Simulator-only local entitlements are supplied for Keychain tests and app sessions; disabling all signing produces Keychain error `-34018`. These entitlements are conditional on the Simulator SDK and are not used for device builds. An Apple account/team is not needed for this local ad-hoc Simulator signature.

Unit tests cover public DTO decoding, invitation validation, monotonic deadlines, secure credential storage/rotation, error recovery, and submission ID reuse after an uncertain network response. UI tests use the actual local API and real deadlines, not a local answer key or fake scoring. They cover native play, invitation acceptance, final comparison, relaunch recovery, results, the native share sheet, and rematch. A pixel-level assertion verifies that the gameplay viewport contains rendered cube faces. Backend tests additionally exercise a full native/web match and reject expired, tampered, wrong-transport, and unauthorized bearer sessions.

An unsigned device compile can run without provisioning:

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath apps/ios/build/Device CODE_SIGNING_ALLOWED=NO build
```

Build artifacts, test results, and screenshots belong in the ignored `apps/ios/build` or `apps/ios/DerivedData` directories.

## Manual configuration before distribution

- Release is configured for `https://brain-battle-api.onrender.com`. Keep production PostgreSQL, Supabase and session secrets on the server. A Next.js deployment is not required for this native beta.
- Select your development team, register the bundle identifier, provision devices, create the App Store Connect application, and configure release signing. Physical-device execution requires these steps and has not been assumed from an unsigned compile.
- The native beta shares codes, so no website or universal links are required. For an optional future web deployment, legacy HTTPS invitations open that web app unless universal links are configured. The app already handles the incoming activity; add your real `applinks` domain entitlement and host a matching `apple-app-site-association` file with your team/bundle identifier. Do not ship a made-up domain or team ID. Paste-to-open and the custom scheme work without that association.
- Review product privacy disclosures for stored guest names, identifiers and gameplay data, provide privacy/support URLs, and complete App Store metadata, age rating, export compliance and screenshots. The included required-reason manifest declares app-local preferences and timer uptime; it is not a completed App Store privacy questionnaire.
- Supabase-backed native refresh and external PostgreSQL need verification against a configured deployment. The local integration tests use the existing persistent-development auth path and PGlite.

Later mini-games, push notifications, account recovery/linking and offline scored play remain future work. Async rematches create another claimable challenge; live rematches create a shared fresh lobby. Live room gameplay is documented below. A 30-day expired anonymous native credential currently requires a future account/session recovery flow rather than silently replacing the guest.

Apple references: [Core Animation 3D layers](https://developer.apple.com/documentation/quartzcore/catransformlayer), [Keychain accessibility](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly), [associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains), and [required-reason APIs](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype).


## Native live multiplayer

The [multiplayer polish guide](MULTIPLAYER_POLISH.md) documents Mixed Battle, simplified readiness, synchronized game transitions, equally weighted scoring, recovery and isolated two/eight-player tests. The new server format needs a Render update and the native screens need a new TestFlight build; neither was deployed automatically.

**Play Live** now offers 1v1 and 3–8-player Party Mode. Create a private five-round Counting Boxes room, share its code or native invitation, ready up, and let the host start. Results, tied rankings, reconnect recovery and shared rematches use the existing Fastify server. No new environment variables or external packages are required. The existing API owner applies the additive migration on its normal restart; never start a second process against its PGlite directory.

Architecture, scoring policies, test commands and current limits: [LIVE_MULTIPLAYER.md](LIVE_MULTIPLAYER.md).


## UI refresh

The app now uses three mode-first Home actions, shared game selection, simplified room setup, adaptive pastel styling, unified results and shared history. See [UI_REDESIGN.md](UI_REDESIGN.md) for supported flows, existing API limitations, isolated Simulator tests and validation notes.

For future mini-game development, start with [NEW_GAME_UI_GUIDE.md](NEW_GAME_UI_GUIDE.md): backend startup, UI conventions, shared components and the complete integration checklist.
