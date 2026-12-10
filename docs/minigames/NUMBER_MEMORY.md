# Number Memory

In experience 12 Friends matches, eliminated players can answer subsequent
shared numbers for ghost points. Only survivor performance changes the
number difficulty and review timing. [Ghost Mode](../GHOST_MODE.md)

## Native shared elimination — November 24, 2026

Current Play with Friends rooms use experience version 6 and retain the shared elimination mechanics introduced in version 4. Active players share one
level and the existing digits-plus-one-second display. Answers allow 30 seconds.
The server withholds even an early failed player's solution until every current
submission locks or expires. A shared reveal shows the correct string, every submitted string, and advance/elimination status: 2s when every active player succeeds, 6s when someone fails or times out, then 1s preparation. Older v2/v3 rooms retain their saved 4s reveal. Digits are compared
by position; matches are green, mismatches/extra digits are red and underlined,
and missing digits use marked underscores. Avatars and names identify each answer.

Final rankings remain visible until an explicit rematch/return, even if the host opens the next lobby. Correct players advance together after the reveal; incorrect, inactive and departed
players cannot answer future levels. Eliminated members stay to spectate shared
reveals and public progress. One survivor wins; simultaneous failures share their
level placement. A five-minute/30-level safety limit ties remaining eligible players
by completed level. Standalone UI emphasizes levels, omits the overall countdown,
and shows one compact progress list. Solo keeps its fast independent progression,
untimed answer entry and no overall match countdown. Existing saved rooms retain
their previous progression/scoring; early failure solutions in legacy rooms are
also withheld until that level closes. Mixed Battle keeps a 45-second bounded stage and resets
elimination for the following mini-game.


**Status:** implemented locally for native Solo, live 1v1, and 3–8-player Party
Mode. Hosted availability requires deploying the updated API and distributing an
updated iOS app.

## Gameplay

Remember the number shown in the center of the screen. A shrinking progress bar
tracks the memorization window. When time expires, the number disappears and the
numeric answer field opens. Edit or delete digits as needed, then press **Submit**.

Each correct answer briefly shows success and advances one level, adding exactly
one digit. The first incorrect answer ends the run: there are no lives or retries.
Results show the original number, the submitted answer with differences
highlighted, and the highest successfully completed level. Play Again starts a
fresh run at level 1.

## Memorization timing

**Display duration = number of digits + 1 second.**

| Level | Digits | Display duration |
| ----- | ------ | ---------------- |
| 1 | 1 | 2 seconds |
| 2 | 2 | 3 seconds |
| 3 | 3 | 4 seconds |
| 5 | 5 | 6 seconds |
| 10 | 10 | 11 seconds |
| 20 | 20 | 21 seconds |

The formula continues at higher levels. Numbers remain strings throughout the
system, preserving every digit beyond integer precision limits. Longer numbers
use smaller typography and multiple rows on compact iPhones. Recall centers the
entry field and shows a wrapped preview once more than 12 digits are entered.

In v6 the API anchors the window when it releases the display phase. It keeps
the number available for up to 1.25 seconds beyond the nominal window to allow
for delivery. The iOS app counts the original duration from the first authorized
delivery, capped at the server deadline, and saves only the timing for that turn.
Reconnect or relaunch keeps the same cutoff. Delays beyond the allowance can still
shorten display. The API accepts an answer after the nominal display duration and
keeps the existing match and stage caps. New numbers stay private until release.

## Modes and scoring

| Mode | Rules |
| ---- | ----- |
| Solo | Unlimited progression until a mistake; no answer countdown or match cap. Personal bests and recent game history are saved. |
| Live 1v1 | Both players see each number together; the next level waits until all remaining players answer, time out, or leave. Each answer has a 30-second window; the match has a five-minute limit. |
| Party Mode | Three to eight players use the same live rules. Finished players can view public progress or leave the screen and return through history. |

Each completed level awards **1,000 points**. The highest completed level wins;
equal levels share a rank and victory. There is no speed bonus or partial credit.
Explicitly leaving a running multiplayer room forfeits placement. Live inactivity
ends the player's run, and a match finishes early when everyone has finished.

## Reliability and privacy

- The server owns generation, deadlines, answer validation, progression, and scores.
- Duplicate and stale submissions cannot advance a level twice or change its result.
- During answering, players receive only their own number/feedback; opponents' answers remain private until the shared level closes.
- Backgrounding hides the number. Reconnecting restores the original deadlines
  without granting a new display or submission window.
- Existing profiles, room codes, readiness, leaderboards, and rematches are reused.
- State and history use the existing `live_rooms` storage; no migration is required.

## Local testing

1. From the repository root, run `npm run dev -w @brain/api`.
2. Open `apps/ios/BrainBattle.xcodeproj`, select **BrainBattle**, **Debug**, and an
   iPhone Simulator, then run the app.
3. Choose **Games → Number Memory → Solo/Friends** for Solo or live play. Multiplayer guests
   join the same room code, ready up, and wait for the host to start.

Run `npm test`, `npm run typecheck`, and `npm run build` for backend and web
validation. The native test fixture is `npx tsx scripts/number-memory-fixture.ts`
on port 4017. Native coverage includes deadline hiding, long strings, actual
Socket.IO duels and parties, background recovery, results, and rematches.

See the [detailed implementation and testing guide](../../apps/ios/NUMBER_MEMORY.md)
for source locations, API contracts, Simulator test commands, and recorded
validation results.
