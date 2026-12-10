# Brain Battle moderation runbook

Brain Battle is an invite-only game with custom display names and preset avatars. The production operator and monitored contact still need owner assignment. Complete the operational and device checks before describing the process as actively monitored. [Apple App Review Guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)

## Display names and reports

The API checks names before saving or creating a named guest. NFKC normalization preserves the displayed script. Filtering uses whole words and phrases, a project-authored lexicon, selected lookalikes, accents, and common number substitutions. It rejects invisible formatting and controls. Server projections replace older unacceptable names with “Player,” including in shared rooms, archives, match history and signed-in invitation previews. An operator can reset the underlying name and copied room rosters. These checks are deliberately limited to a small vocabulary and common disguises. Context, other scripts or languages, and novel spellings can elude them. Some valid names use invisible characters and need a different spelling under the current input rules. Review false positives with ordinary multilingual examples before adding terms.

In a room roster, completed results or a web challenge, choose the participant's safety actions. A report uses one of four predefined reasons and requires explicit submission. It can be sent only by a participant in the same actual room or match. Reporting about a name stores the historical name snapshot when available. Other reports store only the category, account references, time and the room or match reference. Reporters cannot read the queue, and the opponent receives no notification or reporter ID. Repeating the same report within the same interaction and category is idempotent. The rolling cap is 10 reports per reporter per 24 hours, with separate short API quotas. Reports never automatically restrict an account. If leaving a lobby will remove the interaction record, send the report before blocking.

## Blocking and restrictions

| Context | Behavior |
| --- | --- |
| Admission | A block in either direction prevents joining a room with the other guest, even when a mutual friend hosts. Unblocking removes only the caller's block. |
| Waiting lobby | The blocking player leaves a shared lobby. Ownership passes to a remaining guest when necessary. Either party may still join other rooms independently. |
| Running game | The blocking guest forfeits and leaves shared active games. The API denies a return to the active game, and the native blocking flow exits the screen. Remaining players keep their locked scores and deadlines. Mixed Battle carries the departure through subsequent stages. |
| Results and rematches | Completed results stay visible to their participants. A shared match with a blocked opponent cannot be used for a rematch. Guests can create a new room with eligible players. |
| Async invitations and challenges | Signed-in preview and claim check both sides. An anonymous legacy preview displays a generic host name. In active shared challenges, blocking revokes the invitation and settles unfinished rounds for the blocking guest while leaving the other guest's results and remaining play intact. |
| Operator restriction | A restriction halts game and profile access over HTTP and Socket.IO, and settles the restricted player's side of shared games. Requests and passive socket validation check the restriction. Restricted users keep a path to delete their current account or contact support. Reversal lets the same guest sign back in if their credential is valid. Previously forfeited games stay settled. |
| Deletion | Deleting either participant removes their report and block records. Operator actions for a deleted target are removed. If only the reporter is deleted, an action against a surviving target may remain with the report reference cleared. The deleted account stays revoked. New unrelated guest IDs are possible without cross-account tracking. |

The block error does not name the person whose decision makes the session unavailable. A guest may still infer a block when someone leaves a match. Existing shared screenshots and information copied by other players remain outside the service's control.

## Live lobby removal

The current host can select **Kick from Room** in another player's options and confirm with **Kick Player**. The command is available in multiplayer lobbies with a match number, including the lobby after a same-code replay. An active match and its completed results are closed to removals. Report Player and Block Player remain available through the same options sheet.

The server validates the actor, target, lobby, and match under the same room lock used for joining and gameplay. Removal frees a seat and stores the excluded guest in the existing room state. The exclusion survives restart, host transfer, and same-code replay. Completed match archives keep their original roster and remain readable by their participants. The excluded guest can still join other rooms under the ordinary rules.

Deploy the API before the updated native client when release is authorized. The client shows Kick only when the lobby advertises support. Updated native sockets opt in to the private removal event and show “The host removed you from the room.” The affected room’s shortcuts are cleared. Older sockets watching that room are disconnected and must revalidate membership on their next request. Join, watch, and room commands honor the stored exclusion for both clients. The existing room storage and experience versions support this change without a new migration.

Local integration coverage includes HTTP and Socket.IO authorization with separate guests, malformed and duplicate actions, reconnects, replay archives, host transfer, concurrent requests, and the previous client’s wire contract. The 265-case backend suite and three Chrome socket and safety scenarios passed. A macOS Swift smoke check covered the Home notice and shortcut cleanup. The native suite includes confirmation and cancellation in Social Rivalry and Game Night. Simulator execution is pending.

## Operator setup and commands

Use a named operator and a dedicated certificate-verified PostgreSQL role. Keep credentials in the operator's private environment. The CLI does not run migrations or require Supabase Auth admin credentials. Authorize DB access only from an approved operator environment. Verify the target is disposable staging before running these commands there. Production operations require explicit authorization.

Set `BRAIN_MODERATION_DATABASE_URL`, `BRAIN_MODERATION_OPERATOR` (an accountable operator label), and `BRAIN_MODERATION_DATABASE_CA_FILE` if the connection needs a custom CA. Database credentials authenticate the operator. Assign one login per operator. Keep separate read-only and action roles if feasible. All private tables have RLS, so a non-owner role needs both specific grants and policies scoped to its trusted operator role. Avoid table ownership, role inheritance into client users, BYPASSRLS and admin/service keys.

- Review requires access to the queue fields of `player_reports` and no access to session credentials. Review output intentionally excludes reporter UUIDs. Keep output private.
- Decisions require SELECT on the report and UPDATE of its decision and evidence fields, INSERT on `moderation_actions`, and the privilege needed for the selected action. Reset needs read access to matching live room rows and UPDATE of profile name and room state. Restrictions and reversal need access to `guest_restrictions`. Settlement requires limited access to live room state and related match, round and attempt rows. Enrollment cleanup needs DELETE and SELECT of `guest_id` on `guest_enrollments` only. Grant no operator access to credential ciphertext. Use staging to confirm the exact database policies and grants.
- RLS policies intended for operators belong in the deployment's protected database administration workflow. Keep ordinary Supabase client roles denied.

From the repository root:

```sh
node --import tsx apps/api/src/moderation-cli.ts review
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_ID resolve reviewed --apply
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_ID dismiss insufficient-evidence --apply
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_ID reset-name policy-violation --apply
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_ID restrict policy-violation --apply
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_ID reverse appeal --apply
```

The review command lists up to 50 pending reports in creation order. Verify the associated context and evidence before choosing a decision. A reason is a predefined code, and the action is recorded with the authenticated database role, operator label, target and time. Resolving a report clears its raw name evidence. Issue reversal against an existing report of the restricted guest. Infra-level abuse requiring provider intervention has a separate escalation path.

## Review practice and retention

- Eric Tang is the designated operator. The public target is to respond to reports within 48 hours. Check the queue and monitor `etang.support@gmail.com` regularly enough to meet that target. Verify coverage and a backup contact before launch. For serious threats or repeated abuse, contact the designated owner and document the limited action needed. Escalate immediate danger through the applicable emergency process. Do not disclose the reporter to the subject.
- Review the evidence, avoid treating report count as proof, and document the selected category and decision. Reset an objectionable name or restrict only where justified. Route appeals through the verified support contact. Reverse a restriction if the review warrants it. A separate owner reviews disagreements or high-impact restrictions.
- Account deletion cascades to moderation data as described above. Set a retention policy for unresolved reports, resolved metadata and action logs before launch. Until approved, the system has no automatic moderation purge. Keep the deletion/export backup reconciliation procedure in effect. Agree how to handle records required by law before collecting or preserving any additional evidence.

## Hosted verification

Use disposable Supabase and Render staging plus at least two signed iPhones and an actual previously supported build. Verify current and legacy name projections; report privacy, duplication and rate checks; both directions of every block path; live phase and host behavior; operator role denial from a client token; restriction, reversal and deletion of the same synthetic guest. Confirm the actual assigned operator and a working public mailbox before submission.

## Local verification

The full backend suite passed 204 tests across 22 files. All eight Chrome scenarios passed. The final targeted backend rerun passed 32 moderation and deletion tests. A disposable PostgreSQL 17.12 run applied migrations 0001–0010, preserved a version-0004 profile and score, verified denies for both simulated Supabase client roles on all twelve private tables, serialized block and admission across two independent connections, and restored a logical backup. The production web build, TypeScript, Swift model/network typecheck, Swift syntax pass, manifest lint, redacted source scan and npm advisory check passed. Auth provider exchange tests used a mock. Hosted and signed-device checks remain open.

## Changed source

- API under `apps/api/src` · `app.ts`, `display-names.ts`, `errors.ts`, `guest-enrollment.ts`, `live-service.ts`, `moderation.ts`, `moderation-cli.ts`, and `service.ts`.
- Database and contracts · `packages/db/migrations/0010_guest_safety.sql`, `packages/db/src/index.ts`, `packages/db/src/schema.ts`, `packages/shared/src/index.ts`, and `packages/shared/src/live.ts`.
- iOS under `apps/ios/BrainBattle` · `App/BrainBattleApp.swift`, `Live/LiveModels.swift`, `Live/LiveRoomModel.swift`, `Live/LiveViews.swift`, `Models/APIModels.swift`, `Networking/APIClient.swift`, `Networking/KeychainSessionStore.swift`, `Resources/PrivacyInfo.xcprivacy`, `ViewModels/AppModel.swift`, and `Views/HomeView.swift`, `Views/ResultsView.swift`, and `Views/SettingsView.swift`.
- Web under `apps/web/src` · homepage, invite and match routes, public privacy/support/terms pages, `app/globals.css`, `components/player-safety.tsx`, and `lib/api.ts`.
- Verification and operations · `tests/guest-safety.test.ts`, `tests/browser/guest-safety.spec.ts`, `tests/persistence.test.ts`, `apps/ios/BrainBattleTests/NetworkingTests.swift`, the security CI workflow, the environment example, and the readiness, production, and privacy documents.

## Release hardening integration

Migration 0011 adds an indexed room deadline queue. Safety exit and deletion
continue to take the existing transaction fence and make an affected running
room eligible for prompt settlement. Socket broadcasts batch the restriction
check and suppress stale snapshots. The allocation retry record is private,
expires after one hour and is removed with its guest. On staging, race a block
or restriction against join and game switching. Confirm that a restored backup
does not revive a guest or their retry records. [Release security checks](SECURITY_RELEASE.md)
