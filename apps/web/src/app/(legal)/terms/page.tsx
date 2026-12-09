import type { Metadata } from 'next';
import { TermsContent } from '../../../legal/terms';

export const metadata: Metadata = { title: 'Terms of Use | Brain Battle' };

export default function TermsPage() {
  return <TermsContent />;
}
