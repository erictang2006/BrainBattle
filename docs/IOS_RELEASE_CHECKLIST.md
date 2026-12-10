# Brain Battle iOS release checklist

Use the [final release checklist](FINAL_RELEASE_CHECKLIST.md) to record ownership, verification evidence and approvals for the public launch.

Checked on December 9, 2026. The machine available for this pass had Swift Command Line Tools without full Xcode, the iOS SDK or Simulator. The signed archive, installed builds, hosted configuration and App Store Connect checks below are open.

## Toolchain and candidate

- [ ] Install a stable Xcode allowed by Apple on a compatible Mac. As of this check, current uploads require Xcode 26 or later and the iOS 26 SDK or later. For submissions from April 2027, use the iOS 27 SDK or later. Xcode 27.2 includes the iOS 27.2 SDK and requires macOS Tahoe 26.6 or later. The iOS 26.4 SDK warning precedes the April change. Recheck requirements on upload day.
- [ ] Keep the minimum deployment target at iOS 18.0. Apple’s iOS 27 SDK upload requirement is separate from the deployment target. Apple’s deployment target floor is currently iOS 13 and moves to iOS 15 under the announced April 2027 rules.
- [ ] Record the repository revision, actual backend revision and migrations through 0011, Web/API/legal origins, build SDK, app version, build number, and the oldest TestFlight build still supported. Source uses `com.erictang.brainbattle`, display name Brain Battle, version 0.1.0, build 2, iPhone device family, automatic signing and Release optimization. Verify the configured team and compare the build number against App Store Connect. Allocate a new build number only with owner authorization.
- [ ] Confirm the public HTTPS API and WSS and the approved public HTTPS origin for `/privacy`, `/support`, and `/terms`. Release sets `BRAIN_LEGAL_ORIGIN` to `https://brain-battle-support.onrender.com`. All three paths returned HTTP 200 over verified HTTPS. Confirm the pages work without login or gameplay API access, and test the actual support email and intended locales.

[Apple upcoming requirements](https://developer.apple.com/support/upcoming-requirements/) · [Apple submission requirements](https://developer.apple.com/app-store/submitting/) · [Xcode version and system requirements](https://developer.apple.com/xcode/system-requirements/)

## Local Xcode, archive and validation

1. Open `apps/ios/BrainBattle.xcodeproj` in full Xcode. In **Xcode → Settings → Locations**, select that Xcode’s Command Line Tools. In **Xcode → Settings → Accounts**, confirm access to the distribution team. Under **BrainBattle target → Signing & Capabilities**, verify the team and identifier with the owner.
2. Use **Product → Scheme → Edit Scheme**. Verify Run and Test use Debug, Archive uses Release, and the BrainBattle scheme includes the native unit and UI targets. Install an iPhone Simulator runtime under **Xcode → Settings → Components**. Run the API against a disposable store following the [native README](../apps/ios/README.md#run-in-simulator), then run **Product → Test** or:

   ```sh
   xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
     -configuration Debug -destination 'platform=iOS Simulator,id=SIMULATOR_UUID' test
   ```

3. Choose **Any iOS Device (arm64)** and use **Product → Archive**. The equivalent command uses the configured Release origin.

   ```sh
   xcodebuild -project apps/ios/BrainBattle.xcodeproj -scheme BrainBattle \
     -configuration Release -destination 'generic/platform=iOS' \
     -archivePath /tmp/BrainBattle.xcarchive archive
   python3 apps/ios/scripts/verify-release.py \
     --app /tmp/BrainBattle.xcarchive/Products/Applications/BrainBattle.app \
     --legal 'https://brain-battle-support.onrender.com'
   ```

4. Run the source verifier with no flags for a local project check. For the archive, inspect the verifier output and record the Release identity, SDK, deployment target, launch background, icon, privacy manifest, ATS settings, HTTPS origins and signing entitlements. Verify there is no Debug server UI, Simulator Keychain entitlement, `get-task-allow` or privileged credential. Review embedded frameworks, provisioning and Organizer’s App Privacy Report against the [disclosure worksheet](APP_STORE_PRIVACY_DISCLOSURES.md).
5. With the owner’s authorized App Store Connect account, use **Window → Organizer → Archives → Validate App** on the exact archive and review errors and warnings. Organizer validation contacts Apple. Review age-rating, content rights, privacy and export answers, support and policy URLs, review access and screenshots before any separate upload or submission authorization.

[Apple privacy report instructions](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests) · [Apple launch-screen guidance](https://developer.apple.com/documentation/technotes/tn3208-preparing-your-apps-launch-screen-to-meet-app-store-requirements)

## Signed-device matrix

Use disposable guests and a separately approved staging environment. Record the binary, iOS version, device, network, backend revision, outcome, and evidence for every row. Include a small iPhone running iOS 18, a current iPhone/OS, a second network/device for multiplayer, and iPad compatibility mode if available. Include iPhone Duo layout and screenshot checks if preparing an April 2027 or later submission. Build a separately identified staging configuration for destructive checks. For the exact distribution archive, verify the approved hosts and signing and follow the owner’s authorized smoke-test plan.

| Area | Current signed release candidate | Oldest supported signed TestFlight build |
| --- | --- | --- |
| Guest and launch | Clean launch; explicit new guest; offline and slow startup; interrupt creation; restore an existing profile after termination, screen lock, background, network changes and service recovery. Confirm an offline restore leads to Retry and keeps the same history/bests. | Test the actual installed build and original guest. Verify supported restore, saved history, and an in-place upgrade to the candidate without clearing Keychain or app data. Record actual legacy behavior. |
| Rooms and navigation | Exercise two devices on separate networks and an eight-player lobby. Cover manual code and supported invitation formats, Ready/Start/host-only controls, host transfer, invalid and closed codes, reconnection, screen lock, persistent same-code replay and game switching, direct Home after leaving, and final results. | Test supported legacy rooms and history. Record the update prompt when a client that lacks v7 support tries to join a v7 room. Confirm older saved games retain their rules and deadlines. Test mixed-version joins where the server advertises support. |
| All games and responsiveness | Run seven Solo and seven Friends games plus Mixed Battle. Verify instructions, Counting Boxes survivor Ready, immediate Visual Memory tile feedback and three-second review, Number Memory delivery allowance, Reaction Time elapsed intervals, Odd One Out deadlines, Quick Math’s timed sprint and cooldown recovery, Object Memory’s study boundaries and independent recognition turns, progress while other players finish, and uninterrupted ordinary submissions. Check result actions are visible above lengthy standings and back navigation is clear. | Use the games and rules actually supported by the older client. Check no duplicate scores from replays/retries and that saved outcomes and personal bests remain intact. |
| Safety and privacy | Open the legal pages from onboarding, Settings and connection recovery. Report, block and unblock using two guests. Test temporary restrictions, retry after a network error, and complete permanent deletion on staging. Confirm one authorized operator can handle review reports and support requests. | Verify supported flows and record differences. Do not infer new safety UI from compatible APIs. Handle older production-connected binaries only under separate authorization, and preserve existing player data. |
| Accessibility | Test every major screen at default, largest standard and accessibility text sizes, and in light/dark OS settings. Verify safe areas, screen scrolling, keyboard dismissal/avoidance (name, room code, cube or number entry), tap targets, reading order and action labels with VoiceOver, Voice Control names, Reduce Motion, sound/silent mode and contrast. Check names, avatars, lobby and prior results, progress, Ready, errors, deletion and report/block sheets. | Smoke-test primary navigation and document known limitations of the installed build. Base any App Store accessibility disclosure on the release candidate. |
| Release prompts and operational checks | On a clean install, play and open legal/support links. Confirm there are no unexpected LAN, tracking, mic, contacts, location or library prompts. Verify camera permission appears only after Take a Photo. Observe launch screen and TestFlight diagnostic reports. Verify TLS and WSS on approved endpoints, sanitized logs, App Store privacy report and public policy consistency. | Record the deployed API and what the installed build can access. Verify signed-client recovery behavior and rollback readiness for the supported cohort. |

Visual Memory and Odd One Out contain visual patterns, Counting Boxes depends on spatial art, and Reaction Time and other rounds have timing constraints. Verify text/status cues, assistive focus and interaction while preserving hidden information and scoring. Check the timed Number Memory input and Mixed Battle transitions under assistive settings. Claim an optional accessibility label only after its full criteria are demonstrated. [Apple accessibility label criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/overview-of-accessibility-nutrition-labels)

For photo-enabled builds, validate the permission prompt and manifest on the signed archive. Exercise upload, pending fallback, reporting, blocking, replacement, removal and deletion as described in the [photo avatar release checklist](PHOTO_AVATARS.md).
