# Custom photo avatars

In Edit Profile, a player can take a photo, use the iOS system photo picker, choose a preset, or remove a custom photo. The crop preview supports dragging, pinch-to-zoom and accessible sliders. The app sends only the cropped 256 × 256 JPEG. The preset remains the fallback and is the only avatar older clients display.

## Access and storage

- Configure a dedicated private Supabase Storage bucket named `avatars`. The backend is the only Storage client. App guests have no Storage object policies granting access to this bucket. The app never receives a Storage key, object path, original image, or signed URL.
- Object keys use server-generated UUIDs under `v1/`. The server checks the authenticated owner for writes and issues no overwrite requests. Image reads require the owner or a participant in the exact room or challenge, with block and restriction checks. Invitation previews do not grant photo access. Brain Battle has no separate friend directory.
- Pending images are accessible only to the reviewer. An approved image can remain visible while a replacement is reviewed. The API serializes approval and replacement, and removes the old reference before queuing the old object for deletion. Reports identify the exact image reviewed, so an older report cannot take down a replacement.
- The app displays an approved image only after an authorized response. The protected, backup-excluded cache uses the origin, viewer, owner, and access context as its key. Memory holds at most 64 entries and disk at most 96 entries of up to about 60 KiB each. Open views revalidate approximately once a minute and clear on account deletion, local blocking, or a local avatar change. Offline or failed revalidation uses the preset. A previously displayed image can remain visible until the next check completes, and screenshots or copies made elsewhere cannot be revoked.
- Upload requests allow a maximum of 64 KiB and only a single JPEG. The server validates the JPEG framing, decodes at a 65,536-pixel limit, requires 256 × 256 pixels, corrects orientation, and re-encodes without EXIF or embedded profiles. Photos can be smaller than the target 30–60 KiB. A process budget limits concurrent decodes to four, upload requests to five per guest and 30 per API instance per minute, and image reads to 100 per guest per minute. Requests reuse the one-hour allocation retry window. At most one image is approved and one is uploading or pending per profile. The global cap counts all managed objects, including cleanup records.
- A reservation precedes Storage upload. Incomplete or uncertain uploads become eligible for cleanup after two minutes. The worker processes at most eight due records every 15 seconds and retries failed deletes from a durable lease. Valid pending photos remain in the queue until reviewed or removed. Account deletion revokes access immediately and finishes only after its photos have been deleted using the Storage API. A database restore clears all restored photo approvals before opening traffic. Never restore old avatar binaries or object versions to the serving bucket. Reconcile any objects absent from a restored database while the photo feature is disabled.

## Provision on authorized staging

1. Apply additive migration [0012_photo_avatars.sql](../packages/db/migrations/0012_photo_avatars.sql) through the normal migration runner. Confirm journal entries 1–12. The migration adds nullable photo fields and the private object lifecycle table, and extends report evidence and moderation decisions. It preserves existing identities, preset selections, scores and room state.
2. With the existing server-only Supabase credential injected by the approved secret manager, run this from the repository root against the authorized project. Confirm the project target before execution. Keep the bucket private, allow only `image/jpeg`, and set the maximum object size to 65,536 bytes. Inspect any existing same-named bucket before reusing it.

   ```sh
   node --input-type=module <<'JS'
   import { createClient } from '@supabase/supabase-js';
   const url = new URL(process.env.SUPABASE_URL);
   if (url.protocol !== 'https:' || url.origin !== process.env.SUPABASE_URL ||
       !process.env.SUPABASE_AUTH_ADMIN_KEY) throw new Error('An approved HTTPS project and server credential are required.');
   const admin = createClient(url.origin, process.env.SUPABASE_AUTH_ADMIN_KEY,
     { auth: { persistSession: false, autoRefreshToken: false } });
   const result = await admin.storage.createBucket('avatars', {
     public: false, allowedMimeTypes: ['image/jpeg'], fileSizeLimit: 65536,
   });
   if (result.error) throw new Error('Bucket creation failed. Inspect the approved project and bucket settings.');
   JS
   ```

3. Apply this restrictive Storage object policy through the authorized SQL editor. It protects this bucket even when another permissive policy covers ordinary guest roles. Existing policies for unrelated buckets continue to apply. The server credential uses its existing policy bypass.

   ```sql
   CREATE POLICY brain_battle_avatars_server_only ON storage.objects
     AS RESTRICTIVE FOR ALL TO anon, authenticated
     USING (bucket_id <> 'avatars')
     WITH CHECK (bucket_id <> 'avatars');
   ```

4. Confirm effective denial with both the unauthenticated role and a genuinely signed-in guest. Test direct object listing, download, put, overwrite, delete, and signed URL creation using a disposable object. Separately confirm authenticated API delivery between two members, denial to an unrelated guest, and conditional-read denial after a block. Storage object mutations, including cleanup, use the Storage API. [Private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals) · [Storage access control](https://supabase.com/docs/guides/storage/security/access-control) · [Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)

The API uses existing `SUPABASE_URL` and `SUPABASE_AUTH_ADMIN_KEY`. New settings are `BRAIN_AVATAR_PHOTOS_ENABLED=true` and the optional `BRAIN_AVATAR_MAX_OBJECTS` (default 2,000). The feature defaults off. Keep Storage credentials available while disabled if previously uploaded objects require deletion. Render receives these settings only on an authorized deployment. Client configuration and experience version need no changes.

## Moderation operations

Assign a primary and backup reviewer and confirm coverage for the existing **48-hour response target**. Review the pending queue daily, inspect each private preview, and record the decision before any image is visible to other players. Reject sexual imagery, exploitation, violence, hate, harassment, impersonation, private identifying information, and content the uploader has no right to share. Use the existing abuse escalation and restrictions. Clear the work copy after the decision. Technical decoding is separate from content review.

Use the existing private operator CLI and dedicated, certificate-verified operator database connection. Queue and decision records identify the photo and the accountable operator. Preview and approval require private Storage access from an authorized server or operations host. Do not distribute the Storage secret to ordinary clients or persist copies in screenshots, chat, email, or shared folders. Use a secure review workstation and owner-approved temporary storage. The CLI refuses to overwrite a preview file and creates it with mode 0600.

```sh
node --import tsx apps/api/src/moderation-cli.ts avatar-queue
node --import tsx apps/api/src/moderation-cli.ts avatar-preview PHOTO_UUID /private/approved-temp/photo.jpg
node --import tsx apps/api/src/moderation-cli.ts avatar-decide PHOTO_UUID approve --apply
node --import tsx apps/api/src/moderation-cli.ts avatar-decide PHOTO_UUID reject --apply
node --import tsx apps/api/src/moderation-cli.ts review
node --import tsx apps/api/src/moderation-cli.ts decide REPORT_UUID remove-avatar policy-violation --apply
```

Review and update the operator's existing restricted grants for the new state columns and `photo_avatars`. Approval needs SELECT on photo records, UPDATE on their state and retry timestamp, SELECT/UPDATE of the related profile photo fields, SELECT on the guest deletion fence and restrictions, and INSERT on `moderation_actions`. The API runtime also needs SELECT, INSERT, UPDATE and DELETE on the new table and its existing retry table grants. Test role access in staging. Neither role requires giving the Data API guest access.

Manual review avoids usage-based classifier fees and permits context and appeal handling. It requires scheduled staffing and reviewer training, and judgment can vary. A future image moderation API could triage obvious categories and reduce manual volume, with false positives, misses, per-image charges, and a new data processor assessment. A local classifier could avoid sending images to a new processor but introduces model tracking, deployment resources, and accuracy evaluation. Neither alternative is configured. No biometric identification or advertising processing is performed. [App Review Guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)

## Storage, recovery and release sequence

At 45 KiB per image, 1,000 approved images consume about 44 MiB. A pending image for each of those users adds about 44 MiB. The default cap is about 117 MiB at 60 KiB each, excluding provider overhead. Twenty authorized first-time or changed-image deliveries for each of 1,000 photos are about 879 MiB of image data per month at 45 KiB each, plus protocol overhead. Bodyless revalidations usually avoid a Storage download. Storage and API egress each need independent usage monitoring. These are planning estimates, without hosted pricing or usage claims.

After an interrupted restore, keep photo writes disabled, drain in-flight writes, and compare the private `v1/` object inventory with the managed IDs in `public.photo_avatars`. If an object is absent from the restored database and the disabled service cannot have created it, delete it through the private Storage API. Do not use SQL to delete Storage metadata. Let the durable worker remove objects with retired database rows and confirm queue age, errors and object counts before enabling the feature. Restoring an old approved image as a new photo requires another upload and review.

Deploy in this order, with separate authorization for any hosted work.

1. Back up the approved database target and apply migration 0012 to staging.
2. Provision and verify the private bucket, runtime and reviewer access, cleanup, account deletion, and restore handling on staging. Assign the review roster and verify the published support contact.
3. Deploy the matching API with photos disabled. Confirm earlier signed clients still connect and retain their preset avatar. Enable staging photos and verify that upload, review, reporting, blocking and deletion work across separate signed-in guests.
4. Validate the signed native build on real iPhones. Exercise camera denial, camera capture, iCloud and canceled selection, portrait and landscape orientation, crop controls, offline behavior, replacement and removal, both themes, and photo propagation through lobby, play, history and results. Include older clients and a full deletion/relaunch.
5. Approve and publish the updated privacy, support and terms copy and confirm the App Store privacy and age-rating answers for the actual release. Only after separate production approval, migrate and provision production, deploy the API, distribute the signed build, and enable photo uploads when moderation coverage is active. Roll back the feature with the enable flag while keeping photo deletion and cleanup running.

For App Store Connect, disclose **User Content → Photos or Videos**, linked to the guest and used for **App Functionality**, with no tracking. Review the User-Generated Content age-rating response as present when the feature is enabled, and confirm the current Social Media question against the actual app. Avatar display is limited to participants and provides no social feed, public discovery, comments or resharing. Verify Apple’s generated rating and record the approved responses. [App Privacy details](https://developer.apple.com/app-store/app-privacy-details/) · [Age ratings definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/)

## Local iOS fixture

Run `node --import tsx scripts/photo-avatar-fixture.ts` from the repository root and use API origin `http://127.0.0.1:4028` on a dedicated Debug Simulator. The fixture uses disposable PGlite and in-memory Storage. Submit a test photo from the app, then use the fixture terminal's `queue`, `approve UUID`, and `reject UUID` commands to inspect status transitions. Use real rights-cleared fixture images and do not point the script at production. Run the native `PhotoAvatarTests`, relevant `NetworkingTests`, and `PhotoAvatarUITests` from the BrainBattle scheme. Hardware camera and permission behavior still require iPhones.

The app privacy manifest declares the Photos or Videos data type and the file timestamp reason for ordering the app's own cache files. Cache timestamps stay on the device. [Apple’s required-reason list](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons)

Local verification passed 244 Vitest tests, eight Chrome scenarios, TypeScript checking, Swift source parsing, and plist and Xcode project validation. The Storage tests used a disposable adapter. Hosted Storage policies, signed builds, device camera/crop behavior, and simultaneous native photo propagation still require staging and Xcode.
