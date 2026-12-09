# Player profiles and avatars

Implemented locally November 20, 2026. Eight original Canvas animal portraits
(fox, panda, cat, penguin, frog, bear, bunny, owl) and ten white-on-pastel icons
(star, bolt, planet, crown, moon, sun, flame, mountain, leaf, controller) render
individually at native resolution. The supplied composite is a style reference;
it is not shipped, cropped, or shown as the avatar. Icons use native SF Symbols
and a custom vector planet. No emoji, uploaded photos, account requirement or
external image dependency is introduced.

Profile → Edit Profile provides Characters/Icons tabs, a preview, selected ring
and checkmark, and Save Profile. Dismissing without saving preserves the existing
selection. The profile shows its selected avatar, name, server-counted games
played, supported personal bests and available recent activity. No wins/losses,
XP or global rank was added to the profile. Games played counts started async/
solo Counting Boxes attempts and started/completed live-room runs once each;
Mixed Battle counts as one match. History retains existing endpoint limits.

The backend persists `profiles.avatar_id` alongside the existing display name.
Additive migration **0005_avatars.sql** defaults existing rows to fox and changes
no identity, name, attempts or scores. PATCH /api/profile accepts only the curated
avatar IDs; old name-only clients preserve the selected avatar. Guest sessions,
Keychain storage, origins and signing identity are retained. Updates therefore
survive app restarts, phone restarts and normal app updates using the same origin
and installed guest identity; uninstall/account recovery limitations are unchanged.

Room mutations refresh participant names and avatars by player ID, including old
saved rooms, without changing finalized scores. Lobby/player lists, Counting Boxes,
all other live game standings, Mixed Battle results, async results and supported
recent Counting Boxes rows use the supplied avatar ID. Older server payloads
without avatar fields render a default fox. Per-game live history endpoints do not
supply opponent profiles; those history rows retain game artwork rather than
inventing a player's identity.

## Run locally

Start the single normal API with `npm run dev -w @brain/api`; startup applies the
additive migration. Never open a second API/migrator against its persistent PGlite
directory. Open BrainBattle.xcodeproj, run Debug on an iPhone Simulator, and use
Profile → Edit Profile. Save a character, restart, then save an icon. With independent
guests, join a six-character room and check both participants' avatars and results.
Keep the existing environment, database, session secret and guest installation.

Automated UI tests use `node --import tsx scripts/multiplayer-fixture.ts` instead:
an isolated API on 4024 and test peers on 4025, without .env or existing player data.
Run `RedesignUITests.testAvatarCollectionsSaveAndRelaunch` on a dedicated Simulator.
Backend `tests/avatars.test.ts` exercises every ID, defaults, name-only edits,
invalid selection, multiplayer projection, async result projection and actual
persistent database close/reopen. Migration regression tests also cover existing
v1 profiles and the journal through version five.

## Distribution

Render **must be redeployed** with the API and additive migration before shipping
the new picker. The existing migration runner applies version five on startup.
A new signed TestFlight build is needed for the artwork and UI. No new service,
secret, image host or dependency is required. No push, deployment or upload was
performed. Physical-device and hosted validation remain separate checks.

## Verified locally

- **106 backend tests passed**, including every avatar ID, backward-compatible
  name edits, original guest IDs, migration from existing schemas, room snapshots,
  async results and real database restart persistence.
- **Five native snapshot/protocol tests passed.** TypeScript API/shared/web checks passed.
- Avatar selection, saving Characters and Icons, changing selections and app
  terminate/relaunch passed on both dedicated large and compact iPhone Simulators.
  The compact runner initially reported Busy before running tests; a normal boot
  and retry succeeded without erasing apps or Keychain.
- A complete native five-round live duel passed, including lobby, final results
  and rematch. Its exported screenshot confirms the selected planet and the other
  player's default fox appear beside the correct names and scores.
- Debug Simulator build and final unsigned iPhone Release compile passed.
- Screenshots and result bundles are in ignored `apps/ios/build/Avatars-*`.
  Physical phones, a TestFlight update install, and hosted PostgreSQL/Supabase were
  not exercised; no production deployment or upload was performed.
