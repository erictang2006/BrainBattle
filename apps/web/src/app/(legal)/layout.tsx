import type { ReactNode } from 'react';
import Link from 'next/link';
import { LegalLinks } from '../../components/legal-links';

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className="legal-page">
      <header className="legal-header">
        <Link href="/" prefetch={false} className="brand">Brain<span className="brand-second"> Battle</span></Link>
        <LegalLinks />
      </header>
      <main className="legal-document">{children}</main>
    </div>
  );
}
