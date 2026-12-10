import { minimumPlayerAge, moderationOperator, reportResponseTargetHours } from './policy-details';

export function TermsContent() {
  return (
    <>
      <h1>Terms of Use and Community Guidelines</h1>
      <p>Brain Battle is for casual, invite-only play. Share room and challenge invitations privately and respect the people you play with.</p>
      <h2>Who can play</h2>
      <p>Brain Battle is intended for players aged {minimumPlayerAge} and older. Availability is subject to applicable requirements in your country or region.</p>
      <h2>Fair play and acceptable use</h2>
      <ul>
        <li>Choose a respectful display name. Avoid slurs, sexual or hateful names, impersonation, and other people’s personal information.</li>
        <li>Use only photos you have permission to share. Do not upload explicit, exploitative, hateful, violent or harassing photos, impersonate someone, or share another person’s private information. Photo avatars require review before publication.</li>
        <li>Do not harass, threaten, bully or discriminate against other players.</li>
        <li>Play fairly. Do not manipulate scores or timers, automate gameplay, exploit bugs, or attempt to access other accounts or private games.</li>
        <li>Do not spam invitations or join rooms to disrupt games. Keep invitations and credentials private.</li>
      </ul>
      <h2>Reporting and restrictions</h2>
      <p>Use Report Player from a game or its results to report conduct. Use <a href="/support">Support and Contact</a> for additional help or a security concern. Describe what happened and when, without including credentials or invite codes.</p>
      <p>Brain Battle filters certain objectionable names and offers player blocking and private reports. Blocks apply to future games and can take you out of shared active play. {moderationOperator} reviews reports and may reset names, reject or remove photos, or restrict accounts after reviewing evidence. We aim to respond to player reports within {reportResponseTargetHours} hours. Report counts do not decide restrictions. Use the support contact to request a review of a restriction.</p>
      <h2>Guest accounts</h2>
      <p>See the <a href="/privacy">Privacy Policy</a> for information about data and account deletion.</p>
    </>
  );
}
