import { notFound } from 'next/navigation';
import AppShell from '../../src/phone/AppShell';
import LegalPage from '../../src/legal/LegalPage';
import { LEGAL, legalReady } from '../../src/legal/legalConfig';
import { privacyPolicy } from '../../src/legal/privacyPolicy';

export const metadata = {
  title: 'Privacy Policy · Friendly Bets',
};

// A real 404 until every detail in src/legal/legalConfig.js is filled in.
export default function PrivacyPage() {
  if (!legalReady()) notFound();
  return (
    <AppShell>
      <LegalPage doc={privacyPolicy(LEGAL)} effectiveDate={LEGAL.effectiveDate} />
    </AppShell>
  );
}
