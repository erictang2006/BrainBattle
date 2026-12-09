import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Terms of Use | Brain Battle' };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of Use and Community Guidelines</h1>
      <p>Brain Battle is for casual, invite-only play. Share room and challenge invitations privately and respect the people you play with.</p>
      <h2>Fair play and acceptable use</h2>
      <ul>
        <li>Choose a respectful display name. Avoid slurs, sexual or hateful names, impersonation, and other people’s personal information.</li>
        <li>Do not harass, threaten, bully or discriminate against other players.</li>
        <li>Play fairly. Do not manipulate scores or timers, automate gameplay, exploit bugs, or attempt to access other accounts or private games.</li>
        <li>Do not spam invitations or join rooms to disrupt games. Keep invitations and credentials private.</li>
      </ul>
      <h2>Reporting and restrictions</h2>
      <p>Use <Link href="/support" prefetch={false}>Support and Contact</Link> to report conduct or a security concern. Describe what happened and when, without including credentials or invite codes.</p>
      <p>Brain Battle validates display-name length and characters, checks room membership and limits disruptive request volume. These technical checks do not filter objectionable names. In-app reporting, player blocking and automated content moderation are not currently offered. Access may be restricted in response to abuse.</p>
      <h2>Guest accounts</h2>
      <p>See the <Link href="/privacy" prefetch={false}>Privacy Policy</Link> for information about data and account deletion.</p>
    </>
  );
}
