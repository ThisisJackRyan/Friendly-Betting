import { Capacitor } from '@capacitor/core';
import { AD_IDS, AD_LIMITS, GOOGLE_TEST_PUBLISHER, adsEnabled } from './config';
import { capReason, notePause, noteResume, recordShow, resetCaps } from './caps';
import { isPro } from './pro';

// One entry point for interstitials, three backends:
//   native  AdMob through @capacitor-community/admob (iOS and Android app)
//   web     a house ad overlay (src/ads/HouseAd.jsx)
//   none    flag off for this platform (config.adsEnabled) or a Pro member
// showInterstitial never throws and never waits more than AD_LIMITS.timeoutMs
// for an ad to get on screen. Ads are a bonus: every failure skips the ad.

const TIMEOUT = Symbol('timeout');

let initPromise = null;
let busy = false;
let started = false;

const result = (shown, reason) => ({ shown, skipped: !shown, reason });

function platform() {
  try {
    return Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web';
  } catch {
    return 'web';
  }
}

function proMember() {
  try {
    return Boolean(isPro());
  } catch {
    return false;
  }
}

// Loaded on first use so the web bundle never pulls in the plugin up front.
async function loadAdMob() {
  const { AdMob } = await import('@capacitor-community/admob');
  return AdMob;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Google UMP: refresh the consent info (every launch), show the form only when
// one is available and consent is required, then report Google's decision.
// Throws if the consent API throws; initAds treats that as no ads for now.
async function gatherConsent(AdMob) {
  let info = await AdMob.requestConsentInfo();
  if (info?.isConsentFormAvailable && info?.status === 'REQUIRED') {
    info = await AdMob.showConsentForm();
  }
  return Boolean(info?.canRequestAds);
}

// iOS App Tracking Transparency, after UMP. When IDFA messages are set up in
// AdMob, UMP has already shown the prompt, so only ask if it is still undecided.
async function askTracking(AdMob) {
  try {
    const { status } = await AdMob.trackingAuthorizationStatus();
    if (status === 'notDetermined') await AdMob.requestTrackingAuthorization();
  } catch {
    // No answer means non-personalized ads, which is fine.
  }
}

const NO_ADS = { ok: false, canRequestAds: false };

// Native start-up, once per launch, in this order:
//   1. UMP consent (requestConsentInfo, then showConsentForm if required)
//   2. iOS only: ATT, if UMP left it notDetermined
//   3. AdMob.initialize()
// Steps 2 and 3 run only when UMP says canRequestAds; otherwise no ads load
// this launch. Resolves { ok, canRequestAds } and never rejects: a consent API
// that throws, or a failed initialize, is retried on the next call.
export function initAds() {
  const os = platform();
  if (os === 'web' || !adsEnabled(os) || proMember()) return Promise.resolve(NO_ADS);
  if (!initPromise) {
    initPromise = (async () => {
      const AdMob = await loadAdMob();
      let canRequestAds;
      try {
        canRequestAds = await gatherConsent(AdMob);
      } catch {
        initPromise = null;
        return NO_ADS;
      }
      if (!canRequestAds) return NO_ADS;
      if (os === 'ios') await askTracking(AdMob);
      try {
        await AdMob.initialize();
      } catch {
        initPromise = null;
        return { ok: false, canRequestAds: true };
      }
      return { ok: true, canRequestAds: true };
    })().catch(() => {
      initPromise = null;
      return NO_ADS;
    });
  }
  return initPromise;
}

// Native app start: runs initAds() (the consent form and iOS tracking prompt) as soon as
// the app is active, not inside the first ad's timeoutMs. Also starts a new ad
// session after a long background gap. Once per launch; does nothing on the
// web or with the flag off, and never loads the SDK for Pro. Never rejects.
export async function startAdsOnAppActive() {
  const os = platform();
  if (started || os === 'web' || !adsEnabled(os)) return;
  started = true;
  try {
    const { App } = await import('@capacitor/app');
    // initAds() itself skips Pro, so the SDK never loads for a member.
    const whenActive = () => initAds();
    await App.addListener('pause', () => notePause());
    await App.addListener('resume', () => noteResume());
    await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) whenActive();
    });
    const { isActive } = await App.getState();
    if (isActive) whenActive();
  } catch {
    // showInterstitial still calls initAds() itself.
  }
}

async function listen(AdMob, eventName, handler) {
  try {
    return await AdMob.addListener(eventName, handler);
  } catch {
    return null;
  }
}

async function showNative(os, placement, state) {
  const adId = AD_IDS[os]?.interstitial;
  if (!adId) return result(false, 'error');
  const AdMob = await loadAdMob();
  // Usually already done at app start (startAdsOnAppActive); this is the
  // backstop. No consent (or no consent answer yet) means no ad request at all.
  // A failed initialize is not fatal: try the ad anyway, and skip it if that fails.
  const init = await initAds();
  if (state.cancelled) return result(false, 'timeout');
  if (!init?.canRequestAds) return result(false, 'consent');
  try {
    await AdMob.prepareInterstitial({ adId, isTesting: adId.startsWith(GOOGLE_TEST_PUBLISHER) });
  } catch {
    return result(false, 'not-loaded');
  }
  if (state.cancelled) return result(false, 'timeout');

  let settle;
  const closed = new Promise((resolve) => { settle = resolve; });
  const handles = await Promise.all([
    listen(AdMob, 'interstitialAdDismissed', () => settle('shown')),
    listen(AdMob, 'interstitialAdFailedToShow', () => settle('error')),
  ]);
  const cleanup = () => handles.forEach((handle) => {
    try {
      const removed = handle?.remove();
      if (removed && typeof removed.catch === 'function') removed.catch(() => {});
    } catch {
      // Already gone.
    }
  });
  try {
    await AdMob.showInterstitial();
  } catch {
    cleanup();
    return result(false, 'error');
  }
  // On screen. Wait for the person to close it, within reason.
  return {
    onScreen: true,
    closed: withTimeout(closed, AD_LIMITS.dismissTimeoutMs)
      .then((outcome) => result(outcome !== 'error', outcome === 'error' ? 'error' : 'shown'))
      .finally(cleanup),
  };
}

async function showWeb(state) {
  const { showHouseAd } = await import('./HouseAd');
  if (state.cancelled) return result(false, 'timeout');
  return {
    onScreen: true,
    closed: showHouseAd({ autoCloseMs: AD_LIMITS.houseAdAutoCloseMs })
      .then(() => result(true, 'shown'), () => result(false, 'error')),
  };
}

async function present(placement) {
  const os = platform();
  const state = { cancelled: false };
  const attempt = os === 'web' ? showWeb(state) : showNative(os, placement, state);
  const first = await withTimeout(attempt.catch(() => result(false, 'error')), AD_LIMITS.timeoutMs);
  if (first === TIMEOUT) {
    state.cancelled = true;
    return result(false, 'timeout');
  }
  if (!first.onScreen) return first;
  return first.closed.catch(() => result(false, 'error'));
}

// The checks showInterstitial makes before it starts, in the same order.
// '' when an ad may be tried now. Synchronous, so a caller can decide inside
// a click handler and keep the browser's user activation.
function skipReason(placement) {
  if (!adsEnabled(platform())) return 'disabled';
  // The Pro hook: pro.js isPro() gates every ad, on every platform.
  if (proMember()) return 'pro';
  if (busy) return 'busy';
  return capReason(placement);
}

// Synchronous precheck: false means showInterstitial would skip right away
// (disabled, pro, busy, capped, interval). True does not promise an ad: the
// load can still time out or fail. Never throws.
export function canShowInterstitial(placement) {
  try {
    return !skipReason(String(placement || 'default'));
  } catch {
    return false;
  }
}

// Shows one interstitial for `placement` if the flag, Pro status and caps
// allow it. Resolves { shown, skipped, reason } once the ad is closed or skipped.
export async function showInterstitial(options) {
  try {
    const placement = String(options?.placement || 'default');
    const skip = skipReason(placement);
    if (skip) return result(false, skip);
    busy = true;
    try {
      const outcome = await present(placement);
      if (outcome.shown) recordShow(placement);
      return outcome;
    } finally {
      busy = false;
    }
  } catch {
    return result(false, 'error');
  }
}

// Tests only: forget init, the in-flight guard and every cap.
export function __resetAdsForTests() {
  initPromise = null;
  busy = false;
  started = false;
  resetCaps();
}
