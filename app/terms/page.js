import { notFound } from 'next/navigation';
import AppShell from '../../src/phone/AppShell';
import LegalPage from '../../src/legal/LegalPage';
import { LEGAL, legalReady } from '../../src/legal/legalConfig';
import { termsOfService } from '../../src/legal/terms';

export const metadata = {
  title: 'Terms of Service · Friendly Bets',
};

// A real 404 until every detail in src/legal/legalConfig.js is filled in.
export default function TermsPage() {
  if (!legalReady()) notFound();
  return (
    <AppShell>
      <LegalPage doc={termsOfService(LEGAL)} effectiveDate={LEGAL.effectiveDate} />
    </AppShell>
  );
}
