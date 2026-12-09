# Brain Battle mini-game guides

These guides describe the local repository as inspected on **December 3, 2026**.
They are context for development and handoffs; local functionality does not imply
that the same code is deployed to Render or distributed through TestFlight.

| Game            | Repository status                                                | Guide                                                          |
| --------------- | ---------------------------------------------------------------- | -------------------------------------------------------------- |
| Counting Boxes  | Playable: Solo and unified Play with Friends; historical async retained | [Counting Boxes](COUNTING_BOXES.md)                            |
| Visual Memory   | Playable: Solo and Play with Friends                   | [Separately maintained guide](../../apps/ios/VISUAL_MEMORY.md) |
| Number Memory | Playable: Solo and Play with Friends | [Number Memory](NUMBER_MEMORY.md) |
| Reaction Time   | Playable: Solo and Play with Friends                          | [Reaction Time](REACTION_TIME.md)                              |
| Odd One Out | Playable: Solo and Play with Friends | [Odd One Out](ODD_ONE_OUT.md) |
| Quick Math | Playable locally: Solo, Friends, and v8 Mixed Battle | [Quick Math](QUICK_MATH.md) |
| Object Memory | Playable locally: Solo, Friends, and v9 Mixed Battle | [Object Memory](OBJECT_MEMORY.md) |
| Sequence Memory | Coming Soon; no playable implementation                          | [Sequence Memory](SEQUENCE_MEMORY.md)                          |

Visual Memory uses shared live levels, independent hearts and coordinated results.
Its existing guide remains the source for current rules.

For new native games, read the [UI and integration guide](../../apps/ios/NEW_GAME_UI_GUIDE.md) before implementation. It covers backend startup, mode flows, reusable components, source integration points, and verification.

## How to use these files

- Counting Boxes describes existing behavior, source files, server contracts,
  persistence, versioned rules, security boundaries and testing entry points.
- Number Memory describes its implemented timing, modes, scoring, privacy, and
  local testing, with a link to the detailed native implementation guide.
- Reaction Time links to its implemented five-attempt rules and local testing guide.
- Sequence Memory distinguishes the existing placeholder from proposed gameplay
  and unresolved decisions. Proposed rules are not implemented requirements.
- Update a game's guide when changing its rules, API, renderer or progression.
  Preserve published rules versions so saved matches remain reproducible.
- The repository's existing backend and web client are shared infrastructure.
  Native iOS play connects directly to the API and does not require a deployed
  website. Keep credentials and private puzzle generation on the server.

See also [project context](../../PROJECT_CONTEXT.md), the
[native setup guide](../../apps/ios/README.md), and
[TestFlight instructions](../../TESTFLIGHT.md). Older overview documents may
describe earlier milestones; follow the current source for exact behavior.

Native experience-v9 **Mixed Battle** adds Object Memory after Quick Math. Experience-v8 rooms keep six stages and v7 and earlier rooms keep five. See the [mixed format and scoring guide](../../apps/ios/MULTIPLAYER_POLISH.md) for stage lengths, equally weighted placement points, transitions, recovery and testing. Current experience-v7 rooms use connected Counting Boxes with standalone survivor Ready, a synchronized Visual Memory countdown and 5s Mixed introductions; saved older formats retain their rules.
