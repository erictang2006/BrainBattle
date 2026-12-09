import type { Metadata } from 'next';
import { PrivacyPolicy } from '../../../legal/privacy';

export const metadata: Metadata = { title: 'Privacy Policy | Brain Battle' };

export default function PrivacyPage() {
  return <PrivacyPolicy effectiveDate={process.env.BRAIN_PRIVACY_EFFECTIVE_DATE} operator={process.env.BRAIN_PRIVACY_OPERATOR} />;
}
