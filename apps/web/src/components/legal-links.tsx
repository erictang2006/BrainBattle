import Link from 'next/link';

export function LegalLinks({ label = 'Privacy and support' }: { label?: string }) {
  return (
    <nav className="legal-links" aria-label={label}>
      <Link href="/privacy" prefetch={false}>Privacy Policy</Link>
      <Link href="/terms" prefetch={false}>Terms of Use</Link>
      <Link href="/support" prefetch={false}>Support and Contact</Link>
    </nav>
  );
}
