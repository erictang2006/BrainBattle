# Visual Memory

Current local behavior: December 3, 2026. New Solo, Friends and Mixed runs use
experience version 5. Saved older rooms retain their stored clocks and rules.

## Pattern and selections

A purple grid appears before each pattern. All targets fade to cream together over
350 ms, remain fully visible for the original memorization duration, then fade back
over 250 ms. Recall unlocks afterward. The server persists `startsAt`,
`fullyVisibleAt`, `fadeOutAt` and `displayUntil`; the progress bar starts decreasing
only at `fullyVisibleAt`. Reconnection uses the current shared clock and never
replays a missed reveal. Backgrounding hides the pattern. Reduce Motion shows/hides
targets immediately while keeping the same recall boundary and full display time.

| Levels | Grid | Target tiles (server rules) |
| --- | --- | --- |
| 1–2 | 3×3 | Level + 2 |
| 3–5 | 4×4 | Level + 2 |
| 6–9 | 5×5 | Level + 2 |
| 10–14 | 6×6 | Level + 2 |
| 15–20 | 7×7 | Level + 2 |
| 21+ | 8×8 | Level + 2, capped at 48 |

Normal memorization is 1.5s, shortening beyond level 46 toward 600ms in unlimited
Solo. Pattern generation, scoring and tile counts remain unchanged. Target/found
counts are not exposed during play.

Selections start a two-face vertical flip immediately, approximately 0.36s total.
The result face appears only after validation; a late acknowledgement holds the
edge instead of revealing an unvalidated answer. Correct tiles stay mint with
**no checkmark, symbol or text**. Wrong tiles stay soft pink with an upright X.
Each wrong tile shakes horizontally for 0.26s, up to 6pt, three restrained cycles,
then returns exactly to its original position. Reduce Motion replaces movement
with a brief opacity change. The grid itself never shakes. Distinct tiles remain
responsive; selected/pending tiles cannot submit twice. Turn identifiers reset
animation state for the next pattern.

Every player begins with three hearts. Three distinct wrong selections spend one
heart; duplicate taps spend none. Finding all required tiles completes the pattern.
There is no manual Retry for One Heart action in new play. A heart loss starts a
fresh pattern at that level after the normal review. Zero hearts eliminates the
player or ends Solo. Shared recall still allows 30s; Solo has no answer deadline.

## Final selection and fixed review

The backend records completion immediately. New v5 turns retain a final-board
feedback window of 1.15s: full flip, optional shake, then approximately 0.5s to see
the settled result. This is **separate from five seconds of results review**.
`feedbackUntil` is persisted per player; shared `reveal.startsAt` waits for the last
active player's window, and `reveal.nextAt = startsAt + 5000` for every outcome.
Perfect completion, mistakes, heart loss and elimination all get the same review.

The native board keeps its identity through the accepted last tile, so the flip
is not replaced by results halfway through. Pending local taps receive a short
presentation hold for delayed acknowledgements without advancing server state.
Restored snapshots do not replay sounds or shakes. Earlier finishers wait normally;
all surviving players advance from the shared deadline. Spectators never block.
Final overall match results remain visible until an explicit action.

Shared results show avatars, names, completion, mistakes, hearts lost/remaining and
elimination. If everyone cleared, the next level begins after 1s preparation;
otherwise survivors retry the level together. Solo uses the same five-second
review after settled feedback, with shorter preparation. Solo stays unlimited;
standalone shared safety limits remain five minutes/level 30. Mixed keeps its
45s play window and completes any pending review before advancing. Later mini-games
restore eligibility; placement normalization is unchanged.

## Sound effects

`Design/SoundEffects.swift` is reusable by other games. Five original synthesized
PCM effects are prepared on a background serial queue before interaction: short flip/swish, correct pop, muted
wrong tone, descending heart-loss tone, and brief completion chime. Only local
actual taps play a flip; the validated result plays at the revealed face. Heart
loss/completion replace ordinary feedback rather than stacking loud effects.
Pattern fades are silent. Event keys deduplicate playback; rate limits and a small
voice budget restrain rapid taps. Hardware setup never blocks gameplay, and queued effects older than 250ms are dropped. Leaving, backgrounding or an interruption stops
playback; restored selections never replay it.

Profile → Edit Profile → **Sound Effects** defaults on and persists locally. Turning
it off stops current effects. The native ambient session is configured to respect
Silent mode and mix with other audio; see [Apple's ambient category](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/ambient).
Physical-device volume, silent-switch and music/podcast coexistence still require
listening checks; Simulator compilation cannot certify those hardware behaviors.

## Compatibility and verification

New clients create/join with capability 5. New rooms reject older clients with an
update message. Older saved rooms retain independent/v3 fixed/v4 adaptive timing,
old engines and legacy retry API compatibility. Current clients can resume them;
create a new run/room to use all new behavior. Profiles, avatars, credentials,
history and room codes remain preserved. No schema migration or dependency is
added. Render needs the matching API before distributing the rebuilt iOS app.
Nothing is automatically committed, pushed, deployed or uploaded.

Backend tests cover connected-room composition, fixed review clocks, immediate
completion, early/last completion, duplicates, heart loss and persisted recovery.
Current executed native results and physical-device limits are recorded in
[MULTIPLAYER_POLISH.md](MULTIPLAYER_POLISH.md). Tests use isolated in-memory APIs,
not the normal player database. Build artifacts remain under ignored
`apps/ios/build/Followup-*.xcresult`; logs are `/tmp/followup-*.log`.
