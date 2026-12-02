import { startAdsOnAppActive } from './adService';
import { usingTestIds } from './config';
import { isPro, proPlanForLog, whenProKnown } from './pro';
import { adLog } from './adLog';

// How long app start waits for the entitlement before starting ads anyway.
export const PRO_KNOWN_WAIT_MS = 5000;

// Native app start (mobile/main.jsx). With real ad IDs: on a cold start
// isPro() is false until the entitlement listener hears back, so starting ads
// right away would init the SDK (and show the consent form and iOS tracking
// prompt) for a Pro member. Waits for it first; a slow or offline read falls
// back after PRO_KNOWN_WAIT_MS, and showInterstitial still checks Pro before
// every ad.
// While AD_IDS are Google's test IDs, Pro is ignored for native ads (see
// proSkipsAds in adService.js), so there is nothing to wait for: start now, and log the
// ignored Pro once the entitlement is known. Never rejects.
export async function startAdsWhenProKnown(waitMs = PRO_KNOWN_WAIT_MS) {
  if (usingTestIds()) {
    adLog('start: test ids, not waiting for pro');
    logIgnoredProWhenKnown(waitMs);
    return startAdsOnAppActive();
  }
  try {
    const known = await whenProKnown(waitMs);
    adLog(known ? 'start: pro known' : 'start: pro wait timed out');
  } catch {
    // Start anyway.
  }
  return startAdsOnAppActive();
}

// Plan string only. Never throws, never blocks start.
function logIgnoredProWhenKnown(waitMs) {
  try {
    whenProKnown(waitMs).then((known) => {
      if (known && isPro()) adLog(`start: pro true (plan ${proPlanForLog()}) ignored: test ids`);
    }).catch(() => {});
  } catch {
    // Logging is never worth a failure.
  }
}
