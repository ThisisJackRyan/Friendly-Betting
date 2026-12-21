// The one place ad IDs and ad limits live. iOS uses the real Friendly Bets
// AdMob app and its one interstitial unit (both placements share it); the
// same app ID is in Info.plist. iOS banner and rewarded aren't used, so they
// stay Google's sample IDs. Android isn't released yet and keeps every
// sample ID (and the sample app ID in AndroidManifest.xml). See docs/ADS.md.
export const GOOGLE_TEST_PUBLISHER = 'ca-app-pub-3940256099942544';

// Jack's AdMob publisher. Not a secret: it ships in every app build.
export const ADMOB_PUBLISHER = 'ca-app-pub-9541225944350988';

export const AD_IDS = {
  ios: {
    appId: `${ADMOB_PUBLISHER}~3637034542`,
    interstitial: `${ADMOB_PUBLISHER}/3605244956`,
    banner: 'ca-app-pub-3940256099942544/2934735716',
    rewarded: 'ca-app-pub-3940256099942544/1712485313',
  },
  android: {
    appId: 'ca-app-pub-3940256099942544~3347511713',
    interstitial: 'ca-app-pub-3940256099942544/1033173712',
    banner: 'ca-app-pub-3940256099942544/6300978111',
    rewarded: 'ca-app-pub-3940256099942544/5224354917',
  },
};

// The IDs as shipped, before any test changes AD_IDS (src/ads/testing).
export const SHIPPED_AD_IDS = Object.freeze(JSON.parse(JSON.stringify(AD_IDS)));

// True only while every ID in AD_IDS (both platforms, every key) is one of
// Google's test IDs. While true, Pro is ignored for native ad gating so a Pro
// tester still sees test ads (never on web: the house ad always respects Pro). Swapping any real ID in makes this false and restores
// Pro no-ads, with no separate flag to forget.
const AD_ID_KEYS = ['appId', 'interstitial', 'banner', 'rewarded'];

export function usingTestIds() {
  try {
    return ['ios', 'android'].every((os) => AD_ID_KEYS.every((key) => {
      const id = AD_IDS[os]?.[key];
      // The separator too, so a longer publisher ID cannot match.
      return typeof id === 'string'
        && (id.startsWith(`${GOOGLE_TEST_PUBLISHER}~`) || id.startsWith(`${GOOGLE_TEST_PUBLISHER}/`));
    }));
  } catch {
    return false;
  }
}

// Whether ads may show on this platform ('ios', 'android' or 'web'; anything
// else counts as 'web'). NEXT_PUBLIC_ADS_ENABLED=1 turns them on everywhere.
// NEXT_PUBLIC_IOS_ADS=1 turns them on in the iOS app only: dist-mobile is one
// bundle for iOS and Android, so the platform has to decide at run time. The
// mobile vite build defines it as "1" unless the env sets it to anything other
// than "1" (mobile/vite.config.mjs); the Next build never defines it.
export function adsEnabled(os) {
  if (process.env.NEXT_PUBLIC_ADS_ENABLED === '1') return true;
  return os === 'ios' && process.env.NEXT_PUBLIC_IOS_ADS === '1';
}

export const AD_LIMITS = {
  // Any placement not listed here uses `default`.
  placements: {
    default: { maxPerSession: 2, maxPerDay: 4 },
    // Before the tally's invite share. Light: inviting the crew is the core flow.
    invite: { maxPerSession: 1, maxPerDay: 3 },
    // After Settle & notify, before the reveal. Counted apart from invite.
    settle: { maxPerSession: 1, maxPerDay: 3 },
  },
  // Across all placements: at most this many interstitials a day.
  maxPerDay: 4,
  // Across all placements: no interstitial within this long of the last one.
  minIntervalMs: 60 * 1000,
  // The native app lives for days: back from the background after this long,
  // or on a new day, starts a new ad session.
  sessionGapMs: 30 * 60 * 1000,
  // Longest wait for an ad to get on screen (init, load and present, or
  // just present when it was preloaded). Used on web, and on native when a
  // warm ad is already loaded at tap time.
  timeoutMs: 3000,
  // The native wait instead of timeoutMs when, at tap time, no warm ad is
  // loaded yet: a preload still loading, or none at all (even before init has
  // started). 5 s was the product timeout before preload.
  inFlightTimeoutMs: 5000,
  // Native init steps (src/ads/adService.js initAds). Each plugin call that
  // can go unanswered gets a limit, so init always finishes:
  // UMP's consent request (a timeout counts as a consent error),
  consentTimeoutMs: 6000,
  // the iOS tracking prompt (init goes on without an answer),
  attTimeoutMs: 10000,
  // and AdMob.initialize() (a timeout counts as a failed initialize).
  initializeTimeoutMs: 6000,
  // A preloaded native ad older than this is dropped and loaded again (AdMob
  // ads expire after about an hour).
  preloadMaxAgeMs: 50 * 60 * 1000,
  // Once a native ad is up, stop waiting for its dismiss event after this.
  dismissTimeoutMs: 2 * 60 * 1000,
  // The web house ad closes itself after this, so a flow never hangs on it.
  houseAdAutoCloseMs: 10000,
};

export function placementLimits(placement) {
  return AD_LIMITS.placements[placement] || AD_LIMITS.placements.default;
}
