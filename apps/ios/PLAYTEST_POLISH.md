# Gameplay polish

Home and the game catalog keep their existing theme colors and artwork. Active play uses quieter surfaces in both Social Rivalry and Game Night. Number Memory keeps the number and centered numeric input as the focus, with compact player rows and the existing safety controls. Quick Math uses a muted gold progress accent and retains its 30-second duration and wrong-answer penalty. Reaction Time keeps its original cue colors and timing. Odd One Out retains its puzzle colors. Mixed Battle uses the treatment of the active game.

## Game Colors

Game Colors appears separately from Appearance in Edit Profile. Selections are stored independently on the device, including across relaunches and theme changes. Reset restores Ocean and Terracotta. A run keeps the palettes it first used so a return from Home, connection recovery, or theme change cannot recolor an in-progress puzzle. A new run uses the current selections. No preferences are sent to the API.

| Visual Memory | Board | Inactive | Study | Edge |
| --- | --- | --- | --- | --- |
| Ocean (default) | E2EAF4 | BDCDE2 | 426FA9 | 9DAFC9 |
| Clean Purple | E7E1F1 | CDC3E1 | 70529C | B1A1CE |
| Forest | DCE5DA | B2C5B1 | 386B50 | 8EA88F |
| Charcoal & Lime | 343632 | 696F64 | D4F779 | 6A7063 |
| Classic Monochrome | E5E5E5 | 929292 | 303030 | 919191 |
| Original Purple | C5B0E0 | 9680B5 | FFF0C7 | 765A99 |

| Counting Boxes | Board | Top | Left | Right | Edge |
| --- | --- | --- | --- | --- | --- |
| Terracotta (default) | F3E5D9 | E8AC8C | C77D5C | A96146 | 8B5945 |
| Ocean | E2EAF4 | 91B8DD | 5E8FBE | 426C9C | 385C84 |
| Forest | E2EADF | A0C5A5 | 739F7A | 4D7758 | 3E6149 |
| Golden Sand | F2EBDD | E8CC8D | C4A15D | A28245 | 7B6032 |
| Slate | E5E7E9 | A4ADB8 | 778390 | 525E6C | 444F5C |
| Original Purple | E5D9F2 | B899F8 | 8D75BE | 8275AF | 57407A |

Visual Memory keeps the settled board in place while its eligible peers finish. The board retains accepted selections and finishes local feedback. Correct and wrong tiles use a check and an X in addition to semantic color. The heading reflects the player's outcome and the waiting list distinguishes finished, offline, and eliminated players. A new turn replaces the previous board. Final results emphasize highest level reached, then remaining hearts and total mistakes. Highest level completed and ranking retain their existing meaning.

Counting Boxes keeps one cube reveal, paired correct and submitted counts, and layer inspection. The animated counter clears when the paired counts appear. The existing survivor Ready action remains pinned, with a compact ready count and timeout. The renderer uses the same chosen palette for the puzzle, reveal, and layer diagrams. Geometry, animation scheduling, and transitions retain their existing rules.

The selected Visual Memory swatches give a measured study-to-inactive luminance contrast of 3.06:1 to 4.28:1. This is a color check. It does not measure player performance.

## Versioned rules

- **Visual Memory.** Experience v10 uses one four-second transition in Solo, Friends, and Mixed, including the existing tile feedback window. Stored older runs continue with their persisted timing. Mixed retains its 45-second Visual Memory limit.
- **Odd One Out.** New standalone matches default to 10 rounds and support 5, 10, 15, and 20. A fixed-length Solo match keeps its previous difficulty after a wrong answer and stops at the chosen count. This replaces the early three-heart ending for new fixed matches. Saved Solo survival runs retain three hearts and their original personal-best records. Bests for fixed Solo runs are compared per round count. A same-game replay keeps the count, and switching back from another game starts at 10. In Friends, the host can change it in the lobby, which clears Ready on a changed value. Mixed stays at five rounds.
- **Object Memory.** Version 2 retains four colors and four detail combinations per category. The detail bits control two independent features of the object itself. For example, the bicycle varies its frame and basket, and the robot varies its antenna and eyes. Version 1 rooms retain the exact original appearance and generator. V2 study and recall use the same normalized drawing. The specification contains the rendering and comparison command. [Object Memory](../../docs/minigames/OBJECT_MEMORY.md)
- **Navigation.** Active Back opens a confirmation. Return Home keeps the same membership and deadlines. Explicit Leave opens a destructive confirmation and calls the existing authorized leave path. Timers continue while either confirmation is open. The app dismisses stale warnings when a match ends. Active screens also disable UIKit's interactive pop gestures. [UIKit gesture reference](https://developer.apple.com/documentation/uikit/uinavigationcontroller/interactivecontentpopgesturerecognizer/)

## Release and device checks

Deploy a v10-compatible API to staging before connecting the updated iOS client. New Friends rooms require v10, and the updated client can enter eligible saved rooms from earlier versions. Mixed retains seven stages in v9/v10, six in v8, and five in the earlier format. No database migration is needed.

Run the focused `RefinementUITests` with the disposable multiplayer fixture on 4024/4025. On small and large iPhones, verify both themes, Visual Memory animation completion and board position, palette visibility, Counting Boxes readiness and layer diagrams, Number Memory keyboard/layout, Odd One Out from both room roles, and Object Memory study readability. Exercise both confirmations, deadlines across navigation, and leading-edge and full-width pop gestures on supported OS versions. Verify VoiceOver, Dynamic Type, Reduce Motion, and recovery with a prior signed client. Compare screenshots at matching phases and content sizes.

## Local checks

The complete local suite passed 239 Vitest tests across 26 files and eight Chrome scenarios. TypeScript, Swift source parsing, Xcode project syntax, and macOS SwiftUI type checks passed. Full Xcode compilation, iOS XCTest execution, and Simulator screenshots and multiplayer were unavailable on this Command Line Tools installation. The contact sheet was rendered from the app's Canvas on macOS. All 480 version-2 variants had distinct 64-point luminance rasters. The closest same-color pair differed by at least 30 levels on 52 of 4,096 pixels. All 480 variants were pixel-identical across both themes at both tested sizes, and all 480 version-1 renders matched the previous source at 64 points.

## Changed-file inventory

- Room protocol and engine: `packages/shared/src/{live,object-memory,odd-one-out}.ts`, `packages/games/src/object-memory.ts`, and `apps/api/src/{app,live-service,object-memory,odd-one-out,visual-memory}.ts`.
- Native design and settings: `Design/{GameColors,ResultsComponents,SocialComponents}.swift`, `Views/SettingsView.swift`, and the Xcode project. Paths in this section are relative to `BrainBattle` unless they include a repository directory.
- Native gameplay: `Games/CountingBoxes/CubeSceneView.swift`, `Games/{VisualMemory,NumberMemory,QuickMath,ReactionTime,OddOneOut}/*Views.swift`, plus Odd One Out and Object Memory models and Object Memory Canvas artwork.
- Native routing and history: `App/BrainBattleApp.swift`, `Live/{LiveModels,LiveRoomModel,LiveViews}.swift`, `Networking/APIClient.swift`, `Views/{GameSelectionView,BattleHistoryView}.swift`, and `ViewModels/AppModel.swift`.
- Verification: `tests/{memory-pattern-fade,object-memory,odd-one-out}.test.ts`, `scripts/{live-ui-fixture,multiplayer-fixture}.ts`, `BrainBattleUITests/{LiveUITests,NativeBetaUITests,OddOneOutUITests,RedesignUITests,VisualMemoryUITests}.swift`, and `apps/ios/scripts/render-object-memory.swift`.
- Documentation: the native UI guide, Visual Memory guide, the Odd One Out and Object Memory specifications, and this report.
