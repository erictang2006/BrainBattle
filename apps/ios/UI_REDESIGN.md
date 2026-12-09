# Native UI refresh

The reference board guides the lavender and peach palette, focused Home actions, game rows, room-code panel, and results. The app remains native SwiftUI. Light/dark colors, Dynamic Type layouts, reduced-motion-aware result animation, accessible controls, native navigation, and native sharing are used throughout.

## Current navigation — November 24, 2026

- Home: Play with Friends, a small Join with Code action, Practice Solo, and Return to Room only for validated active membership.
- Friends: Create/Join directly; new rooms support 2–8 without a mode selector. Only the host opens Choose a Game using the same cards as Games, then everyone readies before Start.
- Copy Code copies six characters; Share Invite uses a short native message. Existing codes and old shared messages remain compatible.
- Games chooses the game before its supported Solo/Friends actions. Home choices carry through without repeated questions. Mixed Battle is live only; Sequence Memory remains Coming Soon.
- Profile → Match History retains saved results and personal bests. Recent Battles is removed from Home; underlying async data/APIs remain intact, while new async creation is hidden.
- Ordinary new-game levels advance automatically through adaptive shared reviews. Finals persist, and same-code rematches archive prior results. Guests keep finals until Return to Room.

See [current multiplayer rules, compatibility and verification](MULTIPLAYER_POLISH.md).
Existing result sharing keeps private invitation tokens out of ordinary share text.

## Preserved behavior

The networking/authentication protocols, Keychain storage, guest identity, persistent preferences, invitation validation, server clocks, game renderers, scoring, deadlines, socket handling and rematch commands remain in place. No API service, database migration, production configuration or credentials were changed for the redesign. Existing working-tree game/backend changes remain intact. The project generator now preserves configured bundle identifiers, signing and version settings, plus the shared scheme, when adding source files.

## Existing API limits

- Asynchronous challenges support Counting Boxes only. Visual Memory, Number Memory and Reaction Time support Solo, live 1v1 and Party.
- Friend lists are not implemented. Friends exposes working challenge and live-room actions and explains the limitation.
- Counting Boxes supplies the existing recent eight-match list. The other three games supply their own history and personal best endpoints. There is no API listing past live Counting Boxes rooms; the last room is still available from Play with a Group, and an active room restores on relaunch.
- Live Counting Boxes exposes final standings and the current round, not a full historical round breakdown. Async results retain their complete round breakdown.
- No new lifetime Counting Boxes personal-best statistic is invented; Solo results show the player's actual performance and retained history. Existing memory and reaction personal bests remain supported.
- Hosted Supabase/Render and physical-device multiplayer require checks in the configured environment; local verification uses isolated in-memory APIs.

## Run in Xcode Simulator

1. Open `BrainBattle.xcodeproj` and choose the **BrainBattle** scheme and an iPhone Simulator.
2. For your normal local backend, run `npm run dev` from the repository root and use Debug's default `http://localhost:4000`. This uses your configured development data.
3. For isolated verification without opening development player data, run `node_modules/.bin/tsx scripts/redesign-fixture.ts` from the repository root. It starts in-memory APIs on 4000, 4016, 4017, 4018 and 4020. Those ports must be free. Use a dedicated Simulator and set the scheme's Run arguments to `-debug.apiOrigin http://127.0.0.1:4020 -debug.webOrigin http://127.0.0.1:4020`. The test server's data exists only for that process; use the same running process for a test session.
4. Build and Run. Create a guest name, try the focused Home actions, then inspect Friends, Profile and Battle History. Use two Simulators to play together. To join a room, use Play with a Group and enter the host's code.
5. To test against your existing hosted API, use the existing Release configuration, or set its HTTPS origin in Debug development settings. No Render deployment is required for the UI refresh itself. Any pre-existing unpublished backend game work has separate deployment requirements.

Do not reset an existing Simulator or delete its Keychain to accommodate an in-memory fixture. Use a dedicated Simulator instead. Keep ad-hoc Simulator signing enabled for Keychain access.

## Validation

Backend compatibility: `npm test`; TypeScript: `npm run typecheck`.

Native unit/integration: `BrainBattleTests`, using the isolated fixture above for the integration ports. UI regressions: `RedesignUITests`, `VisualMemoryUITests`, `NumberMemoryUITests`, `ReactionTimeUITests`, plus Counting Boxes challenge, acceptance/results and hide/undo tests. Tests use public API responses, real gameplay controls and original deadlines.

Example command (replace destination with your dedicated Simulator's UUID):

```sh
xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
  -destination 'platform=iOS Simulator,id=<SIMULATOR_UUID>' \
  -derivedDataPath apps/ios/build/Redesign \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES \
  -only-testing:BrainBattleTests \
  -only-testing:BrainBattleUITests/RedesignUITests \
  -parallel-testing-enabled NO test
```

Build products, screenshot attachments and test results are kept in ignored `apps/ios/build`. Nothing is pushed, deployed or uploaded to TestFlight.

### Verified locally — November 16, 2026

- Backend compatibility: **83 tests passed**; TypeScript typecheck passed.
- Native unit and integration suite: **56 tests passed**, including native guest authentication, invitation validation, scoring projections, deadlines, recovery, and live game integrations.
- Focused redesign flow suite: **3 tests passed** for mode selection, challenges, room create/join/copy, sharing, recovery, and scoped ten-round configuration.
- Compact iPhone SE navigation/accessibility checks passed in both light and dark appearance.
- Targeted UI checks passed for async acceptance/completion/history, challenge sharing/rematch, battle hide/undo/relaunch, live 1v1 completion/rematch, eight-player Party completion/rematch, and all three memory/reaction game suites. Existing tests were updated to follow the new routes and the final View results action after the authorized answer reveal.
- After correcting results scroll position, both complete async challenge tests and four live/solo completion and replay tests passed again. The outcome heading is explicitly checked for visibility.
- Debug Simulator and unsigned Release device builds passed. Project regeneration was checked to preserve the project and shared scheme byte for byte.
- Hosted Render/Supabase, signed physical-device installation, and TestFlight upload were not exercised.

Passing result bundles and screenshots are in `apps/ios/build/Redesign-*`. Temporary in-memory test servers were stopped after verification; start your normal development API before running the app yourself.
