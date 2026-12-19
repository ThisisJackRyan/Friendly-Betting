import { notFound } from 'next/navigation';
import AppShell from '../../src/phone/AppShell';
import LegalPage from '../../src/legal/LegalPage';
import { LEGAL, legalReady } from '../../src/legal/legalConfig';
import { support } from '../../src/legal/support';

export const metadata = {
  title: 'Help · Friendly Bets',
};

// The Support URL for the App Store listing. A real 404 until the contact
// details in src/legal/legalConfig.js are filled in, like /privacy and /terms.
export default function SupportPage() {
  if (!legalReady()) notFound();
  return (
    <AppShell>
      <LegalPage doc={support(LEGAL)} />
    </AppShell>
  );
}
