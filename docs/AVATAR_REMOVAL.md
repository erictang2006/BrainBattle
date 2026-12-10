# Preset-only avatar change inventory

The app renders built-in character and icon selections from the existing preset identifier. Unknown stored identifiers display the fox preset. The guest can save another preset without changing their identity, room memberships, or history. On upgrade, iOS removes the retired image cache from its own Caches directory.

## Changed files

| Area | Files |
| --- | --- |
| Native editor and lifecycle | `apps/ios/BrainBattle/Views/SettingsView.swift`, `App/BrainBattleApp.swift`, `ViewModels/AppModel.swift`, and `Networking/APIClient.swift` under the native target |
| Native rendering | `Design/AvatarArtwork.swift`, `Design/Theme.swift`, `Design/ResultsComponents.swift`, `Design/SocialComponents.swift`, `Live/LiveViews.swift`, `Views/HomeView.swift`, `Views/BattleHistoryView.swift`, `Views/MatchView.swift`, and `Views/ResultsView.swift` under the native target. The Number Memory, Object Memory, Odd One Out, Quick Math, Reaction Time, and Visual Memory view files use the same preset renderer. |
| Removed native implementation | `apps/ios/BrainBattle/Avatars/PhotoAvatarCache.swift`, `PhotoAvatarEditor.swift`, and `PhotoAvatarView.swift` |
| Native project and disclosures | `apps/ios/BrainBattle.xcodeproj/project.pbxproj`, `apps/ios/BrainBattle/Resources/Info.plist`, `Info-Debug.plist`, and `PrivacyInfo.xcprivacy` |
| Backend | `apps/api/src/app.ts`, `index.ts`, `service.ts`, `live-service.ts`, `account-deletion.ts`, `moderation.ts`, and `moderation-cli.ts`. Deleted `photo-avatars.ts` and `avatar-records.ts`. |
| Shared contract, database, and packages | `packages/shared/src/index.ts`, `packages/db/src/schema.ts`, `packages/db/src/index.ts`, and `packages/db/migrations/0015_retire_photo_avatars.sql`. Also `apps/api/package.json`, `package-lock.json`, and `.env.example`. |
| Tests and fixtures | `tests/avatars.test.ts`, `tests/persistence.test.ts`, `apps/ios/BrainBattleTests/NetworkingTests.swift`, `apps/ios/BrainBattleUITests/RedesignUITests.swift`, and `.github/workflows/security.yml`. Deleted `tests/photo-avatars.test.ts`, `scripts/photo-avatar-fixture.ts`, `apps/ios/BrainBattleTests/PhotoAvatarTests.swift`, and `apps/ios/BrainBattleUITests/PhotoAvatarUITests.swift`. |
| Legal and release documents | `apps/web/src/legal/privacy.tsx`, `support.tsx`, and `terms.tsx`. Updated the App Store privacy draft and readiness audit, asset inventory, iOS release checklist, moderation and production runbooks, security release checklist, and multiplayer performance report. Removed the obsolete `docs/PHOTO_AVATARS.md`. |

The removed API dependency is `sharp`. The lockfile still contains it as an optional dependency of the existing Next.js package. Removed environment variables are `BRAIN_AVATAR_PHOTOS_ENABLED` and `BRAIN_AVATAR_MAX_OBJECTS`. The existing Supabase admin credential still supports hard account deletion. Older clients can save preset profiles with their existing request. The legacy preset-selection flag is accepted and ignored. The upload and retrieval routes are gone.

## Database and deployment evidence

Git contains 0012. No persistent local database journal or configured database connection was available in this workspace. The browser connection could not open the hosted dashboard, so application of 0012 on hosted or other persistent environments remains unverified.

Migration 0012 is retained unchanged. The forward migration removes the retired photo schema when the managed inventory is empty and preserves ordinary presets, report rows, and moderation decisions. It never calls the Storage API. A local upgrade fixture verified preservation of the 0012 journal and historical reports, and refusal to erase a tracked object. The [production runbook](PRODUCTION_RUNBOOK.md#retired-avatar-storage) has the outstanding inventory and cleanup checks for existing environments.

## App Store and local checks

The candidate removes the camera permission and the Photos or Videos and cache file timestamp declarations. The [privacy draft](APP_STORE_PRIVACY_DISCLOSURES.md) still covers guest identifiers, names, saved preset choices, gameplay, and reports. The private multiplayer and display-name safeguards remain part of the release review. [Apple App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/) · [Apple age-rating definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/)

The final backend run passed all 263 tests across 28 files. TypeScript, the local production-mode site build, and all eight Chrome regressions also passed. A macOS Swift smoke check rendered preset avatars in both themes and checked the invalid-identifier fallback. The Simulator and signed iPhone checks still need to exercise both themes, saved presets after relaunch, and the absence of permission prompts. The removal work is local. Hosted database, Storage, TestFlight, and the published legal website were not changed.
