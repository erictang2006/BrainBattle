import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Support and Contact | Brain Battle' };

export default function SupportPage() {
  const configuredEmail = process.env.BRAIN_SUPPORT_EMAIL?.trim();
  const email = configuredEmail && /^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(configuredEmail)
    ? configuredEmail : null;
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
        <li>In the iPhone app, select <strong>Play with Friends</strong>, then <strong>Create Room</strong>. In the room, the host chooses a game.</li>
        <li>Share the room code privately with your friends. On their iPhones, they can select <strong>Join with Code</strong> and enter it.</li>
        <li>Everyone marks themselves ready. The host starts the game.</li>
      </ol>
      <p>In the browser, you can create a Counting Boxes challenge and share its invitation link.</p>

      <h2>Report or block a player</h2>
      <p>Open the other player’s safety actions in a room or its results, or open Player safety in a web challenge. Choose a report reason and submit it. Blocking leaves shared active games and prevents future sessions together. You can unblock a player in Settings or the web guest profile.</p>

      <h2>Fix a connection problem</h2>
      <p>Check your internet connection, try Wi‑Fi or mobile data, and use the retry action when shown. Ask the host to confirm the room is still open and that the code is correct. If the problem continues, note any error message for support.</p>

      <h2>Permanently delete your guest account</h2>
      <p>On iPhone, open your profile from Home, then in Settings choose <strong>Delete Account</strong> and confirm. On the website, open your profile and choose <strong>Delete Account</strong>. If deletion is interrupted, reopen Brain Battle on the same device or browser and check the deletion status.</p>
      <p>If you lost access, try the original device or browser. If you still cannot access your account, use the support contact above when available. We may need to verify ownership before acting. A display name or room code alone cannot establish account ownership. Start Fresh, when offered, can permanently remove access to your previous guest history. Retry temporary network or service failures with the original device or browser.</p>
    </>
  );
}
