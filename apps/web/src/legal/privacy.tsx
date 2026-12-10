import { minimumPlayerAge, privacyOperator } from './policy-details';

export function validPolicyDate(value?: string): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(`${value}T`);
}

export function PrivacyPolicy({ effectiveDate, operator = privacyOperator, standalone = false }: {
  effectiveDate?: string;
  operator?: string;
  standalone?: boolean;
}) {
  const parsedDate = effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) ? new Date(effectiveDate) : null;
  const date = validPolicyDate(effectiveDate) && parsedDate
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(parsedDate) : null;
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="legal-date">{date ? <>Effective <time dateTime={effectiveDate}>{date}</time></> : 'Draft · effective date pending'}</p>

      <p>{operator} operates Brain Battle and is responsible for handling privacy requests. See <a href="/support">Support and Contact</a> to get in touch.</p>

      <h2>Information we use</h2>
      <ul>
        <li><strong>Guest profiles.</strong> Brain Battle assigns a guest identifier and saves your profile creation time, display name and preset avatar. Guest signup uses no email address or password. Choose a nickname you are comfortable sharing with other players.</li>
        <li><strong>Optional avatar photos.</strong> When available, you can use the iPhone camera or choose an image through Apple’s photo picker. We receive the small cropped photo after you submit it. Brain Battle removes embedded metadata, including location tags, and stores the cropped image privately for review and avatar display. The original full-resolution photo stays on your device or in your photo library.</li>
        <li><strong>Games and multiplayer.</strong> We store room and match participation, submissions, scores, reaction times, results and history. Reaction Time sends the elapsed interval between the in-game go cue and your tap. We use this information to run games, score rounds, reconnect players and show past results.</li>
        <li><strong>Sessions and device storage.</strong> Session credentials let the service recognize your guest account. The iPhone app uses Keychain and keeps settings, resume information and certain pending answers on the device. The browser game uses a session cookie and local storage for gameplay drafts and deletion retries.</li>
        <li><strong>Safety.</strong> We store block relationships, report categories and related game references. An inappropriate-name report may include the name shown in that game. A designated reviewer can record decisions or account restrictions. The service keeps the report private from the other player.</li>
        <li><strong>Network and operational information.</strong> The service processes connection information, including network addresses, to deliver requests and limit abuse. Hosting and authentication providers may retain network information and operational logs. The public policy and support pages work without a guest account.</li>
      </ul>

      <h2>What others can see</h2>
      <p>Players in your room or challenge can see your display name, participation, relevant game results and your preset or approved photo avatar, depending on their app version. Authorized reviewers can see submitted photos before approval, and can review a report associated with an approved photo. Pending photos remain private to the review workflow. Blocking removes access between the affected players. The app can keep a small protected cache of previously approved photos and confirms access again before reusing a cached image. Eligible signed-in guests with a legacy invitation can see the host’s display name in its preview. Share room codes and invitation links only with the people you want to invite.</p>

      <h2>Service providers</h2>
      <p>For the hosted game, Supabase provides anonymous authentication, the database and private photo storage, and Render hosts the game API. These services handle information for authentication, storage, network delivery and operations. {standalone && <>Render also hosts this public website. These pages add no cookies, analytics or account forms. </>} Brain Battle does not serve advertising or use tracking tools in the app or on these pages. Session storage and operational logs support gameplay, service delivery and security.</p>

      <h2>Retention and permanent deletion</h2>
      <p>A protected signup retry record can help recover an interrupted request for up to ten minutes. Room and match creation retry records expire after one hour. We keep guest profiles and associated game history until you delete your account so you can return to your saved games. The shared results and operational records described below may be retained separately. Room or invitation expiry limits access to play and may leave a saved game record. Operational logs and backup retention depend on the hosting configuration.</p>
      <p>Remove your avatar photo from Edit Profile at any time. Approved photos remain until you remove them, replace them with an approved image, delete your account, or moderation removes them. Submitted photos remain until the review decision or until you remove them. Rejected, replaced and removed files are queued for deletion from private storage. The service retries deletion if storage is temporarily unavailable.</p>
      <p>Use <strong>Delete Account</strong> in iPhone Settings or your web profile to permanently delete your guest account. After the service accepts deletion, it revokes gameplay access, removes personal data from game records, deletes your avatar photos, and retries removal of the photos or sign-in record if needed. Reopen the app or browser to check an interrupted request.</p>
      <p>Friends can keep their shared results. Those records replace your identity with a match-specific anonymous label and omit private answers and stable account identifiers. When deletion completes, the client clears the guest session and account-specific drafts and resume data. The server keeps limited deletion records to prevent old credentials or backups from restoring deleted data. Deletion also removes blocks and reports involving the guest and moderation actions about that guest. Actions involving a surviving target may remain with the deleted reporter’s report reference removed. Backups may contain older information until they expire. Operational records, such as logs and support correspondence, are handled separately from gameplay history. A restored database must have completed deletions reapplied before it serves players.</p>

      <h2>Privacy requests</h2>
      <p>To stop using the service and remove your guest account, use Delete Account. For access, correction, deletion, withdrawal of consent where applicable, or other rights available in your region, see <a href="/support">Support and Contact</a>. If you email us, we use your address and message to handle your request and may ask you to verify account ownership.</p>

      <h2>Children’s privacy</h2>
      <p>Brain Battle is intended for players aged {minimumPlayerAge} and older. Guest signup does not ask for a date of birth or verify age. A parent or guardian who believes a child under {minimumPlayerAge} has provided personal information can request a review or deletion through <a href="/support">Support and Contact</a>.</p>

      <h2>Policy updates</h2>
      <p>Changes to this policy will be posted on this page with an updated effective date.</p>
    </>
  );
}
