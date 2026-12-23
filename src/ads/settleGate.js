import { canShowInterstitial, showInterstitial } from './adService';

// The interstitial on the creator's tap on Pick the winner, before the winner
// picker opens. Maybe an interstitial, then the thank-you if one was shown,
// then the picker. Ads never block the settle: any skip, failure or throw goes
// straight to the picker. The save, Undo and reveal never wait on an ad.
export const SETTLE_PLACEMENT = 'settle';

// Synchronous: false means no ad will be tried (flag off, Pro, capped, too
// soon, busy), so the picker can open inside the tap exactly as before ads.
export function canTrySettleAd() {
  if (typeof window !== 'undefined' && window.__qaAd) return true;
  try {
    return canShowInterstitial(SETTLE_PLACEMENT);
  } catch {
    return false;
  }
}

// open() opens the winner picker. It runs synchronously when no ad can be
// tried. showThanks({ proceed, cancel }) puts up the thank-you; it calls
// proceed() to open the picker or cancel() when the screen went away.
// Resolves true once open() ran, false if cancelled. Never rejects.
export function runSettleAd({ open, showThanks }) {
  const proceedNow = () => {
    open();
    return true;
  };
  if (!canTrySettleAd()) return Promise.resolve(proceedNow());
  return (async () => {
    let outcome = null;
    try {
      if (window.__qaAd) await new Promise((r) => { setTimeout(r, window.__qaAd); });
      outcome = await showInterstitial({ placement: SETTLE_PLACEMENT });
    } catch {
      outcome = null;
    }
    if (!outcome || outcome.shown !== true) return proceedNow();
    return new Promise((resolve) => {
      let settled = false;
      const proceed = () => {
        if (settled) return;
        settled = true;
        open();
        resolve(true);
      };
      const cancel = () => {
        if (settled) return;
        settled = true;
        resolve(false);
      };
      try {
        showThanks({ proceed, cancel });
      } catch {
        proceed();
      }
    });
  })();
}
