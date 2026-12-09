import type { Metadata } from 'next';
import { SupportContent } from '../../../legal/support';

export const metadata: Metadata = { title: 'Support and Contact | Brain Battle' };

export default function SupportPage() {
  return <SupportContent supportEmail={process.env.BRAIN_SUPPORT_EMAIL} />;
}
