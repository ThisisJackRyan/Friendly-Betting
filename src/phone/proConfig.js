// Pro pricing, flags and copy (docs/PRO.md). Nothing here loads Firebase.

export const PRO_MONTHLY_USD = 3;

// Early-access bet types for Pro members. Empty: no real new types yet. Each
// entry is { id, label, hint, example? } and shows in the type picker only
// with NEXT_PUBLIC_PRO_EARLY_TYPES=1 for a Pro member.
export const EARLY_ACCESS_TYPES = [];

// All off unless the build sets them to 1. The mobile vite build defines the
// same variables (mobile/vite.config.mjs).
export function proPaywallEnabled() {
  return process.env.NEXT_PUBLIC_PRO_PAYWALL === '1';
}

export function proEarlyTypesEnabled() {
  return process.env.NEXT_PUBLIC_PRO_EARLY_TYPES === '1';
}

// The live Terms and Privacy pages (app/terms, app/privacy). The Account
// sheet and the Pro sheet link to them unless the build sets its own URL.
export const DEFAULT_TERMS_URL = 'https://www.friendly-bets.com/terms';
export const DEFAULT_PRIVACY_URL = 'https://www.friendly-bets.com/privacy';

// The live Help page (app/support): contact, reports and account deletion.
export const DEFAULT_SUPPORT_URL = 'https://www.friendly-bets.com/support';

export function supportUrl() {
  return DEFAULT_SUPPORT_URL;
}

export function proTermsUrl() {
  return (process.env.NEXT_PUBLIC_TERMS_URL || '').trim() || DEFAULT_TERMS_URL;
}

export function proPrivacyUrl() {
  return (process.env.NEXT_PUBLIC_PRIVACY_URL || '').trim() || DEFAULT_PRIVACY_URL;
}

// The Pro sheet's benefit rows, in order. A locked feature opens the sheet
// with its row highlighted (PRO_ROW).
export const PRO_ROW = { noAds: 1, badge: 2, runItBack: 3, headToHead: 4, early: 5 };

// Every on-screen string for Pro (UX, Oct 20).
export const PRO_COPY = {
  title: 'Go Pro',
  // A no-break space keeps "ads." off a line of its own where text-wrap:
  // balance is not supported.
  headline: 'All the bets. None of the\u00A0ads.',
  line: 'Friends always play free.',
  benefits: [
    'No ads, ever',
    'A Pro badge on your bets',
    'Run it back in one tap',
    'Head-to-head stats with friends',
    'Early access to new stuff',
  ],
  proPrice: `$${PRO_MONTHLY_USD}/mo`,
  proNote: 'Billed monthly. Cancel anytime.',
  getPro: 'Get Pro',
  buying: 'Getting you set…',
  comingSoon: 'Coming soon',
  later: 'Maybe later',
  finePrint: `Pro renews at $${PRO_MONTHLY_USD}/mo until you cancel in Settings.`,
  restore: 'Restore purchase',
  restoring: 'Restoring…',
  restored: 'Restored. You’re Pro.',
  nothingToRestore: 'Nothing to restore on this account.',
  terms: 'Terms',
  privacy: 'Privacy',
  owned: 'You’re Pro. No more ads.',
  backToBets: 'Back to my bets',
  error: 'Couldn’t finish that. Try again.',
  link: 'Go Pro',
  pro: 'Pro',
};
