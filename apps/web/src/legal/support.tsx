import { defaultSupportEmail, moderationOperator, reportResponseTargetHours } from './policy-details';

export function validSupportEmail(value?: string): string | null {
  const email = value?.trim();
  return email && /^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ? email : null;
}

export function SupportContent({ supportEmail = defaultSupportEmail }: { supportEmail?: string }) {
  const email = validSupportEmail(supportEmail);
  return (
    <>
      <h1>Support and Contact</h1>
      <h2>Contact Brain Battle</h2>
      {email ? (
        <p>Email <a href={`mailto:${email}`}>{email}</a> for help, privacy requests, reports of inappropriate behavior, or security concerns.</p>
      ) : (
        <p>A support email address is awaiting publication. Email support is currently unavailable.</p>
      )}
      <p>Include a short description, your app version and the approximate time of the issue. Please leave out credentials, deletion references and private invitation codes.</p>

      <h2>Play with friends</h2>
      <ol>
        <li>In the iPhone app, tap <strong>Set up a room</strong> under <strong>Play with Friends</strong> (or tap <strong>Play with Friends</strong> in Game Night), then <strong>Create Room</strong>. In the room, the host chooses a game.</li>
        <li>Share the room code privately with your friends. On their iPhones, they can tap <strong>Join with Code</strong>, enter it and tap <strong>Join Room</strong>.</li>
        <li>Everyone marks themselves ready. The host starts the game.</li>
      </ol>
      <p>The current iPhone game catalog includes Counting Boxes, Visual Memory, Number Memory, Reaction Time, Odd One Out, Quick Math, and Object Memory. Mixed Battle combines all seven games in current rooms. Saved rooms use the lineup from the app version that created them.</p>
      <p>In the separate browser game, you can create a Counting Boxes challenge and share its invitation link.</p>

      <h2>Use or remove a photo avatar</h2>
      <p>Open your iPhone profile when photo avatars are available. You can take a photo or choose one through Apple’s photo picker, then crop and submit it for review. Your preset or previously approved photo stays visible during review. Choose <strong>Remove Custom Photo</strong> to return to your preset and cancel any pending review.</p>

      <h2>Report or block a player</h2>
      <p>Open the other player’s safety actions in a room or its results, or open Player safety in a web challenge. Choose a report reason and submit it. On iPhone, select <strong>Inappropriate avatar photo</strong> for a photo report. Blocking leaves shared active games and prevents future sessions together. You can unblock a player in Settings or the web guest profile.</p>

      <p>{moderationOperator} handles moderation reports. We aim to respond to player reports within {reportResponseTargetHours} hours.</p>

      <h2>Fix a connection problem</h2>
      <p>Check your internet connection, try Wi‑Fi or mobile data, and use the retry action when shown. Ask the host to confirm the room is still open and that the code is correct. If the problem continues, note any error message for support.</p>

      <h2>Permanently delete your guest account</h2>
      <p>On iPhone, open your profile from Home, then in Settings choose <strong>Delete Account</strong> and confirm. In the browser game, open your profile and choose <strong>Delete Account</strong>. If deletion is interrupted, reopen Brain Battle on the same device or browser and check the deletion status.</p>
      <p>If you lost access, try the original device or browser. If you still cannot access your account, use the support contact above when available. We may need to verify ownership before acting. A display name or room code alone cannot establish account ownership. Start Fresh, when offered, can permanently remove access to your previous guest history. Retry temporary network or service failures with the original device or browser.</p>
      <h2>Request privacy assistance</h2>
      <p>Use the support address above to request access, correction or deletion, or to ask about other privacy rights available in your region. See the <a href="/privacy">Privacy Policy</a> for details.</p>
    </>
  );
}
