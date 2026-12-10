# Brain Battle: UI guide for new games

## Current navigation — December 3, 2026

Home has **Play with Friends**, a small **Join with Code** action, and **Practice Solo**. Match History lives in Profile. Return to Room appears only for a validated active membership. Games lists games first,
then the same two supported actions (Mixed Battle is live only). Carry an existing
mode or game choice forward; never ask for it twice. Async creation/setup is no
longer exposed. Historical records and backend async support remain intact. Startup restores live
rooms rather than automatically entering an old async run.

Friends opens Create/Join directly. Creation immediately reserves a six-character
code for an eight-person room. The host opens Choose a Game using the same Games cards; selection updates the shared lobby and resets readiness. Two
players can start, and more may join before Start without recreating the room.
The updated client creates `experienceVersion: 12` Friends rooms with configurable
progression and Ghost Mode for four standalone elimination games. Mixed Battle
retains its seven stages. Existing rooms retain their saved rules, capacity, and
lineup. Earlier clients receive an update message in rooms that require a newer
capability. [Ghost Mode](../../docs/GHOST_MODE.md)

### Start the backend and run the app

```sh
cd "/Users/erictang/Human Benchmark"
npm run dev -w @brain/api
```

Reuse an existing API on port 4000 rather than starting another against the same
PGlite directory. Preserve `.env`, session secrets, guest credentials and player
data. Normal startup loads the existing environment; isolated fixtures do not.

Open `apps/ios/BrainBattle.xcodeproj`, choose BrainBattle / Debug and an iPhone
Simulator, then Run. Debug defaults to `http://localhost:4000`; change an old test
override in Profile → Edit Profile → Development servers, and inspect scheme
`-debug.apiOrigin` arguments if necessary. A web server is optional for native play.
On physical phones use the Mac's LAN address, as described in [README](README.md).

| Entry | Flow |
| --- | --- |
| Home → Play with Friends | Create/Join → lobby game selection → Ready → host Start |
| Home → Join with Code | Six-character entry/Paste → existing lobby; no game/mode selection |
| Home → Practice Solo | Choose game → Play |
| Games | Choose game → Friends/Solo → Play (Friends retains the chosen game) |
| Profile → Match History | Saved history/results and personal bests |
| Return to Room | Restore the saved room, phase and original deadlines |

New live rooms use common round barriers. Counting Boxes/Number Memory use
elimination; Visual Memory uses synchronized levels and independent hearts;
Reaction Time schedules shared future green transitions; Odd One Out supports five, ten, fifteen, or twenty standalone rounds and keeps five in Mixed. Quick Math uses a shared three-second start and 30-second deadline, with independent turns. Object Memory uses shared study windows and independent recognition turns. Mixed Battle uses equal placement points for seven v9 stages, six v8 stages, and five in earlier rooms. A host can rematch in the same room and change games; prior results are
archived transactionally. Commands carry a match number to reject old-game retries.
Standalone Counting Boxes v8 waits for survivor Ready after its full instructional reveal, then a shared 3s countdown; Solo uses Next Level. Mixed stays automatic. Visual Memory v10 keeps final tile feedback during one synchronized 4s countdown, with silent pattern fades and local sound effects. Number Memory v6 gets a bounded delivery allowance. v7 also releases Counting Boxes geometry and shared Reaction Time cues at the server boundary. Odd One Out retains its existing per-round pacing. Final results persist. Copy contains only the code; Share Invite uses a short native message.
See [multiplayer rules and verification](MULTIPLAYER_POLISH.md).

## Reuse the existing design system

All paths below are relative to `apps/ios/BrainBattle/`.

| Component | Source | Use |
| --- | --- | --- |
| `BattleTheme` | `Design/Theme.swift` | Social Rivalry and Game Night palettes, typography, artwork styling, card and navigation tokens. |
| `BattleButtonStyle` | `Design/Theme.swift` | Primary action; `secondary: true` for outlined secondary actions. Includes disabled/pressed states. |
| `ErrorNotice`, `PlayerAvatar` | `Design/Theme.swift` | Wrapping errors and consistent custom player avatars. |
| `GameArtwork`, `GameSelectionRow` | `Views/GameSelectionView.swift` | Recognizable artwork and consistent selectable game cards. |
| `RoomCodeCard` | `Design/ResultsComponents.swift` | Six-character code display and functional copy action. |
| `ResultHero`, `ResultScoreCard`, `LiveResultComparison` | `Design/ResultsComponents.swift` | Outcome, scores and comparisons. Reuse comparisons only when their metric fits the new game; extend them for different metrics. |
| `BattleActivityRow` | `Views/BattleHistoryView.swift` | Consistent history and resume navigation. |
| `BrainBattleTabBar` | `Design/SocialComponents.swift` | Existing Home, Games, Friends and Profile navigation. |

Read `@Environment(\.battleTheme)` inside SwiftUI views. Use `paper` for the screen, `surface` for neutral cards, `ink` for primary text and `muted` for supporting text. Use `BattleButtonStyle` for primary actions and `battleCard` for themed cards. Use `gameColor` and `gameInk` together on game cards.

Settings → Appearance stores the theme on the device. Game Colors independently sets Visual Memory and Counting Boxes palettes for new runs. [Gameplay polish](PLAYTEST_POLISH.md) Use the environment for game chrome, with shared stimulus colors and geometry for timed boards. `BattleTheme.puzzle` supplies the existing palette where a stimulus used theme colors. Keep the timing, rendering, player state, and multiplayer commands independent of Appearance.

Existing layouts generally use 20–24 points of screen padding, 12–24 points between groups, and 18–24 point corner radii. Prefer semantic rounded fonts and short labels. Keep explanatory copy to a useful sentence; detailed scoring rules belong in the game's guide. Use native SF Symbols or appropriate artwork without adding decorative clutter.

## Files to connect for a new game

These are integration points, not a generic plug-in interface. Some current paths switch explicitly on the game, so adding an enum case alone is insufficient.

1. **Specify real capabilities.** Add or update `docs/minigames/<GAME>.md` with supported modes, progression, timers, scoring, ties, interruptions and persistence. Implement necessary server/shared contracts before exposing playable controls. Preserve existing rules versions and matches.
2. **Add the native implementation.** Put game-specific models and views under `Games/<GameName>/`. Use the other games as structural examples, while preserving the new game's actual mechanics. Keep one clear title, relevant progress, a prominent play area and concise feedback.
3. **Register selection and routing.** Extend `BattleGame` and its title/artwork/hint in `Views/GameSelectionView.swift`; update `GameCatalog.select` for supported Solo and Live routes and its supported-mode filter. Add `AppRoute` cases in `ViewModels/AppModel.swift` and destinations in `App/BrainBattleApp.swift` when needed. Do not route every non-challenge game into Solo by accident.
4. **Connect the real API.** Add public DTOs and API methods in `Networking/APIClient.swift` and game-specific model files. Reuse guest authentication and Keychain credentials. Keep seeds, private answers and credentials out of UI preferences, share messages and logs.
5. **Connect live rooms when supported.** Extend `Live/LiveModels.swift` for the game's public snapshot, `LiveRoomModel.swift` for its commands/recovery, and `LiveViews.swift` for rendering, lobby summary, title and results transition. Update any game-specific result metric handling. Reuse create/join, codes, participants, Ready, Start Game and rematch. Implement the corresponding backend format; a new label does not create multiplayer support.
6. **Connect history and bests.** Extend `AppModel.refreshGameActivity()` in `Views/BattleHistoryView.swift` with actual endpoint data and the correct resume route. Add a personal-best/history entry in `BattleHistoryView` where supported. Preserve cached sections when a refresh fails. Do not invent names, outcomes or lifetime bests from incomplete history.
7. **Finish results.** Solo shows personal performance and supported best progress; 1v1 shows the outcome and player comparison; Party shows server rankings. Include replay/rematch and native result sharing. Open results at the top so the outcome is visible. Keep invitation tokens out of ordinary result-sharing text.
8. **Register source files.** Run `python3 apps/ios/scripts/generate-project.py` from the repository root after adding files. It preserves configured bundle identity, signing/version settings and the shared scheme. Review the diff before finishing.

Existing game contracts live in `packages/shared`, game logic in `packages/games`, and server integration in `apps/api/src`. Read the relevant game guide and current server source before extending these. Keep scoring and authoritative deadlines in the existing server architecture. Display timers using the monotonic server-clock pattern rather than restarting them on navigation or reconnect.

## Accessibility, recovery and verification

- Support Dynamic Type, dark/light appearance, readable contrast and at least 44-point interactive targets. Hide decorative images from VoiceOver while keeping buttons exposed as buttons with clear labels.
- On compact phones, use scrolling or vertical layouts instead of clipped text. Keep inputs and submit controls reachable above the keyboard. Respect Reduce Motion for decorative animations.
- Distinguish loading, empty history, disconnection and failed requests. Provide working retry paths. Preserve drafts, deadlines and completed attempts during backgrounding and reconnects.
- Back navigation should preserve resumable play. Explicit Leave/End actions should explain their actual consequences. Reuse server rematch behavior rather than resetting the old game locally.
- Verify selection from each supported mode, actual play/completion, server scoring, results, sharing, history, personal bests, resume, relaunch, rematch and unsupported-mode handling. For live games, verify two-player and Party behavior with independent guests.
- Run relevant backend/native tests, `npm run typecheck` when TypeScript changes, a Simulator build and a Release device compile where appropriate. Use isolated fixtures for automated writes; use dedicated Simulators without erasing existing guest identities. [UI_REDESIGN.md](UI_REDESIGN.md#validation) gives test commands and fixture details.

## Suggested request for a future coding session

> Add [GAME] to the native Brain Battle app. First read `apps/ios/NEW_GAME_UI_GUIDE.md`, `apps/ios/UI_REDESIGN.md`, and the relevant game specification in `docs/minigames`. Reuse the current catalog, navigation, design components, room flow, history and results. Implement only genuinely supported modes, preserve existing gameplay and player data, and verify the new flows locally. Document limitations. Do not push, deploy or upload to TestFlight automatically.
