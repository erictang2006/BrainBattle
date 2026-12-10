# Visual Memory

In experience 12 Friends matches, eliminated players continue with the same
patterns as ghosts. Their tile feedback uses the existing private receipts.
Only survivors control level progression. [Ghost Mode](../../docs/GHOST_MODE.md)

Current local behavior as of December 9, 2026. New Solo, Friends and Mixed runs use
experience version 10. Saved older rooms retain their stored clocks and rules.

## Pattern and selections

The selected gameplay palette appears before each pattern. Ocean is the default. Targets fade in together over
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
The result face appears after validation. A pending tile shows a neutral outline
while the server reply is in transit. Correct tiles use a muted green fill and checkmark. Wrong tiles use a muted red fill and an upright X.
Each wrong tile shakes horizontally for 0.26s, up to 6pt, three restrained cycles,
then returns exactly to its original position. Reduce Motion replaces movement
with a brief opacity change. The grid itself never shakes. Distinct tiles remain
responsive. In v11 Friends rooms the client groups taps within 8–30 ms based on round-trip time and sends an ordered
prefix of the current turn's inputs. Earlier room versions use a 35 ms window. V11 uses
a private tile receipt during recall and sends full updates at shared transitions. Up to four batches can be in flight. If a
longer prefix arrives first, the shorter retry contributes no new tiles.
The server scores each distinct tile once, in order, and stops accepting inputs
when the turn is settled. Match, level and attempt identify the turn. V6 patterns
are released to the participant only during their display phase.

Every player begins with three hearts. Three distinct wrong selections spend one
heart; duplicate taps spend none. Finding all required tiles completes the pattern.
There is no manual Retry for One Heart action in new play. A heart loss starts a
fresh pattern at that level after the normal review. Zero hearts eliminates the
player or ends Solo. Shared recall still allows 30s; Solo has no answer deadline.

## Waiting and round transitions

Earlier finishers see player names and avatars, who is still playing, and the
completion count for that round. Disconnected players keep their original answer
deadline and are marked offline. Players eliminated in earlier rounds and
players who forfeited do not count toward the round barrier.

When all eligible players settle, one four-second countdown starts on the
server in Automatic mode for experience v10 and later. V11 Friends lobbies can select
Everyone Ready to keep the completed board visible for up to 60 seconds before the
synchronized three-second countdown. Versions 6–9 retain the three-second transition. The last tile's 1.15-second feedback window runs during the countdown.
The board stays mounted for the flip and shake, with a short local hold for a
late acknowledgment. Mistakes, heart loss and progression appear alongside the
countdown. At its deadline the next pattern starts its fade. If a heart was lost,
survivors retry the level together. A final turn keeps tile feedback before
opening separate match results. New Solo uses the same four-second pacing between
patterns. Earlier v5 rooms retain the separate fixed five-second review.

Solo stays unlimited. Standalone Friends play keeps its five-minute and level 30
limits. Mixed Battle keeps its bounded 45-second stage and resets eligibility
for following mini-games. Placement and scoring are unchanged.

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

New clients create/join with capability 10. New rooms reject older clients with an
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
