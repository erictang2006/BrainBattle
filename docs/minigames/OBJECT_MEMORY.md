# Object Memory

Object Memory is visual recognition for Practice Solo, two to eight players in Friends, and compatible Mixed Battle rooms. Memorize the exact objects, then choose **No** on the left or **Yes** on the right for one object at a time. Position in the original grid plays no part in the answer.

Each player starts with three lives. A correct answer adds one point. A wrong answer or a missed six-second answer window costs one life. The next object unlocks after 120 ms for a correct answer or 500 ms for an error. Lives carry across levels. Solo continues until the player runs out of lives. In Friends, players recognize objects independently after the shared study window. Early finishers wait for the remaining players, and spectators cannot delay the level. A shared summary and three-second countdown follow each completed nonfinal level.

Friends declares the sole survivor at the level barrier. Other placements compare highest level reached, correct answers in that level, total correct answers, then remaining lives. Exact ties share a competition place. Final numbers include correct and incorrect answers, lives, and accuracy. Zero answers displays 0% accuracy. Solo history shows the best level and most correct recognitions across completed runs. Friends uses the existing same-code replay and game switching.

## Difficulty and timing

Every match starts with a shared three-second countdown. This is the version 1 standalone schedule.

| Level | Objects | Recognition prompts | Study | Negative mix, different / obvious / structural / similar |
| --- | ---: | ---: | ---: | --- |
| 1 | 3 | 4 | 5 s | 100 / 0 / 0 / 0 |
| 2 | 4 | 5 | 5 s | 85 / 15 / 0 / 0 |
| 3 | 5 | 6 | 5 s | 70 / 25 / 5 / 0 |
| 4 | 6 | 7 | 5 s | 58 / 28 / 14 / 0 |
| 5 | 7 | 8 | 5 s | 45 / 28 / 22 / 5 |
| 6 | 8 | 8 | 5 s | 36 / 28 / 27 / 9 |
| 7 | 9 | 10 | 6 s | 26 / 28 / 30 / 16 |
| 8 | 10 | 10 | 6 s | 20 / 24 / 34 / 22 |
| 9 | 11 | 12 | 7 s | 14 / 22 / 36 / 28 |
| 10+ | 12 | 12 | 7 s | 10 / 20 / 36 / 34 |

Negative weights are percentages before a class runs out of unique objects. The generator redistributes the remaining weights across available classes when necessary. [The versioned rules and generator](../../packages/games/src/object-memory.ts) contain the configuration for future playtests.

### Mixed Battle

Object Memory follows Quick Math as the seventh stage in experience-v9 Mixed Battle. There are up to two levels with five and seven study objects respectively, three recognition prompts per level, and five seconds to study each. One pool of three lives spans both levels. The ordinary worst-case schedule is 55 seconds after the stage is created: two three-second countdowns, two five-second studies, and six 6.5-second recognition and feedback windows. A 60-second server cap bounds scheduling delays. The existing intro before the stage is separate. Mixed retains a surviving player's opportunity to score in level two even if the other runners are already out. The stage uses `100 × (roster size − rank)` placement points, like the earlier stages.

## Original artwork and identity

The 30 original shapes are robot, teddy bear, backpack, camera, guitar, skateboard, coffee mug, plant, headphones, umbrella, bicycle, ice cream, sneaker, sunglasses, bottle, book, alarm clock, rocket, suitcase, mushroom, fish, bird, hat, key, watch, lantern, bowling pin, teapot, controller, and hamburger.

Each category has four body colors and four tag designs for **480 canonical variants**. The tags are circle, triangle, square with ribbon, and star with ribbon. Group switches also change certain larger features on the robot, teddy bear, backpack, camera and plant. Study and recognition render the same normalized paths, outline, fixed palette, and card background. Recognition scales the whole card uniformly. Social Rivalry and Game Night customize the surrounding interface and catalog cards.

A canonical identity is category, color index, and detail index. The server uses a per-run private seed, HMAC-SHA256 and a versioned level counter to choose distinct study categories and variant details. A recognition answer is correct only when the complete identity was in that level's collection. Independent 50% Yes draws avoid predictable alternating sequences and fixed quotas. Seen objects are cycled through a shuffled collection, so a repeated exact object is possible only when that level draws more Yes prompts than its study count. Negative objects never match the collection and are used without replacement.

- **Different:** a category absent from the collection.
- **Obvious:** a studied category with different color and tag.
- **Structural:** the same category and color with a different tag group and ribbon state.
- **Similar:** the same category, color and ribbon state with a different visible tag shape.

A local macOS contact sheet and linear-RGB protanopia, deuteranopia, and tritanopia simulations were rendered from the actual SwiftUI Canvas. The tag geometry remained distinguishable in the sampled 64-point cards. All 480 variants rendered pixel-identically in both themes at each of the tested sizes, 64 and 156 points. The 16 variants in each category also produced distinct pixels at study size. Labels describe visible features without exposing identifiers, answer keys, or whether a card appeared before. These simulations and labels do not establish equivalent difficulty for blind players or for people playing at time limits with assistive technology. [Machado, Oliveira and Fernandes color-vision simulation paper](https://pubmed.ncbi.nlm.nih.gov/19834201/)

## Authority, fairness, and recovery

- The server releases a player's study collection only during the fixed authorized study window. At recognition, only that recipient's current object or brief settled feedback is attached. The full future sequence, seed, peer answers, and expired collection stay out of the transmitted projection. A client can retain or record objects during legitimate study, so these controls do not prevent screenshots, recording, or modified clients.
- An answer must come from the authenticated room member, for the active match, level, index and answer window. The server settles a single answer inside the existing room row lock. An identical retry of the latest accepted selection is read-only when the match is still accepting that turn's retries. A conflicting or stale submission cannot change scores or lives.
- Study uses one server window for everyone. A Number Memory-style per-device allowance was considered. Extending one player's study would either move the shared recognition boundary or grant extra study after peers started. The chosen policy keeps the fixed deadline and releases the compact collection only when study starts. Transport, server scheduling, and rendering can reduce the visible portion. The app hides study art at the deadline using the monotonic synchronized server clock. It does not wait for the next packet to hide the grid.
- All artwork is local Canvas geometry. The first study state carries only compact identities. Answer acknowledgements and pure next-object releases use revisioned compact messages. The existing indexed scheduler handles study start/end, question deadlines, feedback expiry, and shared reviews. No frame tick makes a database request.
- Reconnecting restores the current authorized phase. Missed recognition questions expire on their recorded deadlines, so a disconnect does not replenish lives, renew time, or block peers indefinitely. Active state stores one seed, current deadlines, scores and small latest receipts in existing room JSONB. Finalization clears those receipts. Archives, guest restrictions, leaving, anonymization and deletion reuse room behavior. There are no new tables or migrations.

## Balancing simulation

Run `node --import tsx scripts/object-memory-balance.ts`. Each scenario uses 12,000 synthetic Solo runs per profile and 12,000 eight-player matches with two runners per profile. Assumed Yes accuracy starts at 96%, 86%, 68%, or 50% respectively. Negative accuracy varies by distractor class. The model adds interference as the study count increases, applies an assumed 2.7 percentage points per study second for the time sensitivity experiment, and uses independent 50% Yes/No guesses for the random profile. Read, decide and tap times are modeled between 160 ms and 2.2 s depending on profile, plus 90 ms round-trip network delay and the configured feedback interval. These are synthetic estimates, not human playtesting.

| Default Solo profile | Mean level | Mean duration | Eliminated by the end of level 2 |
| --- | ---: | ---: | ---: |
| High accuracy | 6.71 | 88.4 s | 0.3% |
| Casual | 4.47 | 62.4 s | 5.2% |
| Low memory accuracy | 2.98 | 45.0 s | 32.4% |
| Random Yes/No | 1.78 | 18.7 s | 91.2% |

| Sensitivity scenario | Casual mean level | Low-memory eliminated by level 2 | Random survives level 2 | Eight-player mean duration | Surviving runner mean barrier wait |
| --- | ---: | ---: | ---: | ---: | ---: |
| V1 default | 4.47 | 32.4% | 8.8% | 99.1 s | 2.48 s |
| Two lives | 3.54 | 62.4% | 2.0% | 76.5 s | 2.19 s |
| One second less study | 4.04 | 39.8% | 9.2% | 78.7 s | 2.50 s |
| Two seconds more study | 5.63 | 17.5% | 9.2% | 169.2 s | 2.39 s |
| Two fewer prompts per level | 5.40 | 7.6% | 49.8% | 102.9 s | 1.89 s |
| Two more prompts per level | 3.81 | 57.1% | 1.1% | 96.7 s | 3.01 s |
| Easy distractors only | 4.92 | 30.2% | 8.5% | 110.1 s | 2.49 s |

The default keeps early rounds approachable in the model while most random guessing ends by level two. Easier late distractors or extra study can extend a skilled room appreciably. Keep the three-life schedule and playtest the late-level tail with people.

## Local Socket.IO measurement

Run `node --import tsx scripts/object-memory-performance.ts`. Three simultaneous eight-player rooms used real localhost sockets and a disposable PGlite database. All clients completed level one accurately, then exhausted their lives on level two. The fixture introduced network delays in software and measured study arrival against the scheduled reveal.

| Added RTT | Answers accepted | Study arrival p50 / p95 | Answer ACK p50 / p95 | Full / compact events |
| --- | ---: | ---: | ---: | ---: |
| 0 ms | 56 | 7 / 12 ms | 19.9 / 46.2 ms | 148 / 616 |
| 90 ms | 56 | 53 / 56 ms | 112.2 / 119.8 ms | 148 / 616 |
| 220 ms | 56 | 121 / 138 ms | 239.6 / 250.6 ms | 148 / 592 |

All 168 answers settled with zero rejected or late. The 220 ms room retained about 4.86 seconds of the five-second window at p95 before native rendering. Across the three rooms, full messages averaged about 2,481 JSON bytes and compact messages about 1,532 bytes. The scheduler processed 78 due-room visits, with 26 ms peak lag and no failures. The benchmark used 1.68 CPU seconds and ended at 552 MiB RSS for the combined Node, clients and in-process database. This does not measure Render resources, hosted database pooling, or iPhone drawing performance.

## Compatibility and release verification

New native rooms use **experience v9**. The updated client can still use v8 Quick Math rooms and earlier supported rooms. V8 Mixed Battle keeps six stages, v7 and earlier keep five, and only v9 hosts can select Object Memory. Earlier clients receive the update message when trying to join a v9 room. Stage counts are derived from the saved experience version. Stage placements use the existing scoring system.

Local verification passed all 232 Vitest tests, including 11 Object Memory tests and the existing Quick Math tests, and all eight Chrome regressions. TypeScript type checking, Swift source parsing, Xcode project syntax validation, and a Swift 6 type check of shared native code and macOS-adapted SwiftUI views passed. The iOS Xcode build, XCTest suite, Simulator screenshots, and signed-device results still require an Xcode environment.

Deploy the compatible backend to staging before distributing the new client. Stage two and eight players with separate accounts, including one v8 prior signed build. Validate display and tap latency on iPhones across networks, recover a mid-study and mid-recognition run, exercise VoiceOver, Voice Control, Reduce Motion, sound/haptics and both themes, and verify the fixed controls on a small and a large iPhone. Verify that the original study grid never reappears during a resumed recognition phase. Validate drawing performance on the oldest supported hardware. No additional database migration is required.

## Files and local artwork tooling

- Protocol and gameplay: `packages/shared/src/{index,live,object-memory}.ts`, `packages/games/src/{index,object-memory}.ts`, `apps/api/src/{app,live-service,object-memory}.ts`.
- Native gameplay and assets: `apps/ios/BrainBattle/Games/ObjectMemory/{ObjectMemoryArtwork,ObjectMemoryModels,ObjectMemoryViews}.swift`, `Design/{SocialComponents,Theme}.swift`, and the generated Xcode project.
- Native routing and state: `App/BrainBattleApp.swift`, `Live/{LiveModels,LiveRoomModel,LiveSocket,LiveViews}.swift`, `Networking/APIClient.swift`, `ViewModels/AppModel.swift`, and `Views/{BattleHistoryView,GameSelectionView,HomeView}.swift` under `apps/ios/BrainBattle`.
- Verification: `tests/{object-memory,room-responsiveness}.test.ts`, `apps/ios/BrainBattleTests/LiveTests.swift`, `apps/ios/BrainBattleUITests/RedesignUITests.swift`, `scripts/{live-ui-fixture,multiplayer-fixture,object-memory-balance,object-memory-performance}.ts`, and `apps/ios/scripts/render-object-memory.swift`.
- Documentation: this spec and the mini-game index, the iOS README and UI guide, multiplayer notes, App Store listing and review notes, the release checklists and production runbook, and native game catalog copy in the support site.

To regenerate the original and simulated artwork sheets on macOS, compile the preview and run it from the repository root.

```sh
swiftc -O -o /tmp/render-object-memory apps/ios/scripts/render-object-memory.swift \
  apps/ios/BrainBattle/Games/ObjectMemory/{ObjectMemoryArtwork,ObjectMemoryModels}.swift
/tmp/render-object-memory
```

The PNGs are written under `apps/ios/build/object-memory`. They are local asset references, separate from Simulator screenshots.
