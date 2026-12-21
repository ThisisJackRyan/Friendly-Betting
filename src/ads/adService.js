import { Capacitor } from '@capacitor/core';
import { AD_IDS, AD_LIMITS, GOOGLE_TEST_PUBLISHER, adsEnabled, usingTestIds } from './config';
import { capReason, notePause, noteResume, recordShow, resetCaps } from './caps';
import { isPro, proPlanForLog } from './pro';
import { adLog, errText } from './adLog';
import { notePrivacyOptions, setConsentChangeHandler } from './privacyOptions';

// One entry point for interstitials, three backends:
//   native  AdMob through @capacitor-community/admob (iOS and Android app)
//   web     a house ad overlay (src/ads/HouseAd.jsx)
//   none    flag off for this platform (config.adsEnabled) or a Pro member
//           (on native, Pro is ignored while AD_IDS are Google's test IDs,
//           see proSkipsAds; the web house ad always respects Pro)
// showInterstitial never throws and never waits more than AD_LIMITS.timeoutMs
// (inFlightTimeoutMs on native unless a warm ad is loaded) for an ad to get on
// screen. Ads are a bonus: every failure skips the ad.

const TIMEOUT = Symbol('timeout');

let initPromise = null;
// The init attempt still running, or null once it has resolved.
let initRunning = null;
let busy = false;
let started = false;
// The one warm interstitial. Both placements use the same ad unit and the
// plugin keeps one prepared ad per unit, so one slot is all there is.
// { promise, loadedAt }: loadedAt is 0 while the load is in flight.
let warm = null;
// A preload asked for before any init had started: the placement name, run
// once the next init can request ads. One slot, latest wins.
let pendingPreload = null;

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

// The plan string only, for the start log.
function planForLog() {
  try {
    return proPlanForLog() || 'none';
  } catch {
    return 'none';
  }
}

// True when Pro is ignored for ads: native only, while every AD_IDS entry is
// a Google test ID. The web house ad does not use AD_IDS, so never on web.
function testIdsIgnorePro() {
  return usingTestIds() && platform() !== 'web';
}

// The one Pro rule for ads. Pro means no ads, except on native while AD_IDS
// are Google's test IDs, so a Pro tester still sees test ads. On web, Pro
// always skips. isPro() itself is never changed.
function proSkipsAds() {
  return proMember() && !testIdsIgnorePro();
}

// The log suffix when a Pro member gets native ads anyway because of test IDs, else ''.
function proIgnoredNote() {
  return proMember() && testIdsIgnorePro() ? `pro true (plan ${planForLog()}) ignored: test ids` : '';
}

// Loaded on first use so the web bundle never pulls in the plugin up front.
// Resolves { AdMob }, never the plugin itself: a Capacitor plugin is a Proxy
// that answers every property, `then` included, so an async function that
// returns it gets treated as a thenable and never settles on a device.
async function loadAdMob() {
  const { AdMob } = await import('@capacitor-community/admob');
  return { AdMob };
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
// Throws if the consent API throws; initAds then looks for a fallback.
// A consent request that never answers counts as a consent error, so init can
// never wait on it forever (the form, once shown, waits for the person).
async function gatherConsent(AdMob) {
  let info = await withTimeout(AdMob.requestConsentInfo(), AD_LIMITS.consentTimeoutMs);
  if (info === TIMEOUT) {
    const err = new Error(`consent request timed out after ${AD_LIMITS.consentTimeoutMs}ms`);
    err.consentTimeout = true;
    throw err;
  }
  adLog(`init: consent status ${info?.status}, form available ${Boolean(info?.isConsentFormAvailable)}, canRequestAds ${Boolean(info?.canRequestAds)}`);
  if (info?.isConsentFormAvailable && info?.status === 'REQUIRED') {
    info = await AdMob.showConsentForm();
    adLog(`init: consent form done, status ${info?.status}, canRequestAds ${Boolean(info?.canRequestAds)}`);
  }
  // Whether the app must offer Privacy choices (src/ads/privacyOptions.js).
  notePrivacyOptions(info?.privacyOptionsRequirementStatus);
  return Boolean(info?.canRequestAds);
}

// The last successful UMP answer: only a boolean and when it was given.
export const CONSENT_KEY = 'fb.ads.consent.v1';

function rememberConsent(canRequestAds) {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ canRequestAds, at: Date.now() }));
  } catch {
    // No storage: the next consent error just has no prior answer.
  }
}

function priorConsent() {
  try {
    return JSON.parse(localStorage.getItem(CONSENT_KEY))?.canRequestAds === true;
  } catch {
    return false;
  }
}

// When the consent API throws: Google's sample units still serve test ads
// (UMP rejects the sample app ID, so it can throw there), and real units
// fall back to a prior yes from UMP. Either way ads go non-personalized.
// A request that timed out may still be answered with a changed requirement,
// so a prior yes never stands in for it: real units then get no fallback.
// '' means no fallback: no ads.
function consentFallback(os, timedOut = false) {
  if (AD_IDS[os]?.interstitial?.startsWith(GOOGLE_TEST_PUBLISHER)) return 'test-ids';
  if (!timedOut && priorConsent()) return 'prior';
  return '';
}

// iOS App Tracking Transparency, after UMP. When IDFA messages are set up in
// AdMob, UMP has already shown the prompt, so only ask if it is still undecided.
// iOS can leave the request unanswered (no prompt while the app is not fully
// active), so init goes on after attTimeoutMs either way.
// The limit also runs while a real prompt is up; an answer after it applies
// from the next ad request on.
async function askTracking(AdMob) {
  let late = false;
  const asked = (async () => {
    const { status } = await AdMob.trackingAuthorizationStatus();
    adLog(`init: ATT before ${status}`);
    if (status === 'notDetermined') {
      await AdMob.requestTrackingAuthorization();
      const after = await AdMob.trackingAuthorizationStatus();
      adLog(`init: ATT ${late ? 'late answer' : 'after'} ${after?.status}`);
    }
  })();
  try {
    const outcome = await withTimeout(asked, AD_LIMITS.attTimeoutMs);
    if (outcome === TIMEOUT) {
      late = true;
      adLog(`init: ATT no answer after ${AD_LIMITS.attTimeoutMs}ms, going on`);
    }
  } catch (err) {
    // No answer means non-personalized ads, which is fine.
    adLog(`init: ATT error: ${errText(err)}`);
  }
}

const NO_ADS = { ok: false, canRequestAds: false };

// After the Privacy choices form: a withdrawn consent stops ads for the rest
// of this launch (no warm ad, no queued preload); the next launch asks UMP again.
// A yes there lets the next show or preload run init again if this launch had no ads.
let consentWithdrawn = false;
let lastInit = null;
setConsentChangeHandler((canRequestAds) => {
  rememberConsent(canRequestAds);
  adLog(`privacy options: canRequestAds ${canRequestAds}`);
  if (canRequestAds) {
    const hadAds = !consentWithdrawn && lastInit?.ok;
    consentWithdrawn = false;
    if (!hadAds && !initRunning) initPromise = null;
    return;
  }
  consentWithdrawn = true;
  warm = null;
  pendingPreload = null;
});

// Native start-up, once per launch, in this order:
//   1. UMP consent (requestConsentInfo, then showConsentForm if required)
//   2. iOS only: ATT, if UMP left it notDetermined
//   3. AdMob.initialize()
// Steps 2 and 3 run only when UMP says canRequestAds; otherwise no ads load
// this launch. Steps 1 (the request, not the form), 2 and 3 each have a time
// limit (AD_LIMITS), so a plugin call that never answers cannot leave init,
// and with it every later preload and show, waiting for the rest of the launch.
// Resolves { ok, canRequestAds } and never rejects. A consent API that throws uses consentFallback: with one, init goes on and the result
// carries consent 'error' and npa true; without one, no ads and the next call
// retries. A failed initialize is also retried on the next call.
// Once an attempt can request ads, a queued preload (see preloadInterstitial) runs.
export function initAds() {
  const os = platform();
  if (os === 'web' || !adsEnabled(os) || proSkipsAds() || consentWithdrawn) return Promise.resolve(NO_ADS);
  if (!initPromise) {
    const attempt = (async () => {
      const { AdMob } = await loadAdMob();
      let canRequestAds;
      let fallback = '';
      try {
        canRequestAds = await gatherConsent(AdMob);
        rememberConsent(canRequestAds);
      } catch (err) {
        fallback = consentFallback(os, Boolean(err?.consentTimeout));
        adLog(`init: consent error: ${errText(err)}; fallback ${fallback || 'none'}`);
        if (!fallback) {
          initPromise = null;
          return NO_ADS;
        }
        canRequestAds = true;
      }
      if (!canRequestAds) return NO_ADS;
      const extra = fallback ? { consent: 'error', npa: true } : {};
      if (os === 'ios') await askTracking(AdMob);
      try {
        const done = await withTimeout(AdMob.initialize(), AD_LIMITS.initializeTimeoutMs);
        if (done === TIMEOUT) throw new Error(`initialize timed out after ${AD_LIMITS.initializeTimeoutMs}ms`);
        adLog('init: initialize ok');
      } catch (err) {
        adLog(`init: initialize error: ${errText(err)}`);
        initPromise = null;
        return { ok: false, canRequestAds: true, ...extra };
      }
      return { ok: true, canRequestAds: true, ...extra };
    })().catch((err) => {
      adLog(`init: error: ${errText(err)}`);
      initPromise = null;
      return NO_ADS;
    }).then((result) => {
      if (initRunning === attempt) initRunning = null;
      // Withdrawn in Privacy choices while this attempt ran: no ads.
      const init = consentWithdrawn ? NO_ADS : result;
      lastInit = init;
      runQueuedPreload(init);
      return init;
    });
    initPromise = attempt;
    initRunning = attempt;
  }
  return initPromise;
}

// Native app start: runs initAds() (the consent form and iOS tracking prompt) as soon as
// the app is active, not inside the first ad's timeoutMs. Also starts a new ad
// session after a long background gap. Once per launch; does nothing on the
// web or with the flag off, and never loads the SDK for Pro (unless Pro is
// ignored for test IDs, see proSkipsAds). Never rejects.
export async function startAdsOnAppActive() {
  const os = platform();
  const enabled = adsEnabled(os);
  if (started || os === 'web' || !enabled) {
    adLog(`app start: skipped (${started ? 'already started' : os === 'web' ? 'web' : 'disabled'})`);
    return;
  }
  started = true;
  const pro = proMember();
  const ignored = pro && testIdsIgnorePro() ? ' ignored: test ids' : '';
  adLog(`start: platform ${os}, enabled ${enabled}, pro ${pro}${pro ? ` (plan ${planForLog()})${ignored}` : ''}`);
  try {
    const { App } = await import('@capacitor/app');
    // initAds() itself skips Pro (with real IDs), so the SDK never loads for a member.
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

// Starts one load into the warm slot. Never rejects: resolves true once an ad
// is loaded. A failed or refused load empties the slot, so the next preload or
// show tries again. Without consent nothing is requested.
// `init` is the initAds() result when the caller already has it.
// No isTesting: on iOS the plugin swaps in its own hard coded test unit,
// which is Google's Android one and may not load on iOS. The iOS unit is real
// (src/ads/config.js), so a developer's own phone must be an AdMob test device
// (AdMob > Settings > Test devices) to get test ads from it.
function loadWarm(os, init = null) {
  const adId = AD_IDS[os]?.interstitial;
  const entry = { loadedAt: 0, promise: null };
  warm = entry;
  entry.promise = (async () => {
    if (!adId) return false;
    const ready = init || (await initAds());
    if (!ready?.canRequestAds || consentWithdrawn) {
      adLog('preload: skipped (consent)');
      return false;
    }
    const { AdMob } = await loadAdMob();
    await AdMob.prepareInterstitial(ready.npa ? { adId, npa: true } : { adId });
    return true;
  })().then(
    (loaded) => {
      if (loaded) adLog('load: loaded');
      if (warm === entry) {
        if (loaded) entry.loadedAt = Date.now();
        else warm = null;
      }
      return loaded;
    },
    (err) => {
      adLog(`load: failed: ${errText(err)}`);
      if (warm === entry) warm = null;
      return false;
    },
  );
  return entry;
}

// A loaded ad past preloadMaxAgeMs is dropped (AdMob ads expire after about
// an hour). An in-flight load counts as fresh.
function warmEntry() {
  if (warm?.loadedAt && Date.now() - warm.loadedAt >= AD_LIMITS.preloadMaxAgeMs) warm = null;
  return warm;
}

// Loads the interstitial ahead of a likely show, so the show only has to
// present it. Native only, and only when a show for `placement` could happen
// now (flag, Pro, busy, caps, interval). Never starts initAds() itself, so a
// preload never brings up the consent form or the SDK on its own: before any
// init has started (or after one was reset) it is queued, and runs once the
// next init can request ads. Counts nothing, never sets busy, never throws,
// never rejects.
export function preloadInterstitial(placement) {
  try {
    const os = platform();
    if (os !== 'ios' && os !== 'android') return Promise.resolve();
    const name = String(placement || 'default');
    const skip = skipReason(name) || (warmEntry() ? 'already-warm' : '');
    if (!skip && !initPromise) {
      pendingPreload = name;
      adLog(`preload ${name}: queued until init`);
      return Promise.resolve();
    }
    if (skip) {
      adLog(`preload ${name}: skipped (${skip})`);
      return Promise.resolve();
    }
    adLog(`preload ${name}: started`);
    return loadWarm(os).promise.then(() => {});
  } catch {
    return Promise.resolve();
  }
}

// Runs the queued preload once, after an init that can request ads, if a
// show for it could still happen and the slot is empty. Passes the init
// result on, so the load never calls initAds() again. Never throws.
function runQueuedPreload(init) {
  try {
    const name = pendingPreload;
    if (!name || !init?.canRequestAds) return;
    pendingPreload = null;
    const os = platform();
    if (os !== 'ios' && os !== 'android') return;
    const skip = skipReason(name) || (warmEntry() ? 'already-warm' : '');
    if (skip) {
      adLog(`preload ${name}: queued skipped (${skip})`);
      return;
    }
    adLog(`preload ${name}: running queued`);
    loadWarm(os, init);
  } catch {
    // A preload is never worth a failure.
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
  if (!adId) {
    adLog('show: error: no ad unit');
    return result(false, 'error');
  }
  const { AdMob } = await loadAdMob();
  // Usually already done at app start (startAdsOnAppActive); this is the
  // backstop. No consent (or no consent answer yet) means no ad request at all.
  // A failed initialize is not fatal: try the ad anyway, and skip it if that fails.
  const init = await initAds();
  if (state.cancelled) return result(false, 'timeout');
  if (!init?.canRequestAds || consentWithdrawn) return result(false, 'consent');
  state.stage = 'load';
  // The preloaded ad if there is one (waiting for a load in flight, inside
  // the same timeout), else a load now. A load that lands after the
  // timeout stays in the slot for the next show.
  const entry = warmEntry() || loadWarm(os, init);
  const loaded = await entry.promise;
  if (state.cancelled) return result(false, 'timeout');
  if (!loaded || warm !== entry) return result(false, 'not-loaded');
  state.stage = 'present';
  // Shown or not, the plugin's prepared ad is spent.
  warm = null;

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
    await AdMob.showInterstitial({ adId });
  } catch (err) {
    adLog(`show: error: ${errText(err)}`);
    cleanup();
    return result(false, 'error');
  }
  adLog('show: shown');
  // On screen. Wait for the person to close it, within reason.
  return {
    onScreen: true,
    closed: withTimeout(closed, AD_LIMITS.dismissTimeoutMs)
      .then((outcome) => {
        adLog(`show: ${outcome === TIMEOUT ? 'dismiss timeout' : outcome === 'error' ? 'failed to show' : 'dismissed'}`);
        return result(outcome !== 'error', outcome === 'error' ? 'error' : 'shown');
      })
      .finally(cleanup),
  };
}

// The wait for this show, decided at tap time. Native: timeoutMs only when a
// warm ad is already loaded (just the present left), else inFlightTimeoutMs
// (a load still running, or none yet, even before init has started). Web:
// always timeoutMs.
function showTimeoutMs(os) {
  if (os === 'web') return AD_LIMITS.timeoutMs;
  return warmEntry()?.loadedAt ? AD_LIMITS.timeoutMs : AD_LIMITS.inFlightTimeoutMs;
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
  // stage: what the show is waiting on, for the timeout log.
  const state = { cancelled: false, stage: os === 'web' ? 'present' : 'init' };
  const ms = showTimeoutMs(os);
  const attempt = os === 'web' ? showWeb(state) : showNative(os, placement, state);
  const failed = (err) => {
    adLog(`show: error: ${errText(err)}`);
    return result(false, 'error');
  };
  const first = await withTimeout(attempt.catch(failed), ms);
  if (first === TIMEOUT) {
    state.cancelled = true;
    adLog(`show: timeout (${state.stage}) after ${ms}ms`);
    return result(false, 'timeout');
  }
  if (!first.onScreen) {
    // Errors are logged where they happen, with their message.
    if (first.reason !== 'error') adLog(`show: ${first.reason}`);
    return first;
  }
  return first.closed.catch(() => result(false, 'error'));
}

// The checks showInterstitial makes before it starts, in the same order.
// '' when an ad may be tried now. Synchronous, so a caller can decide inside
// a click handler and keep the browser's user activation.
function skipReason(placement) {
  if (!adsEnabled(platform())) return 'disabled';
  // The Pro hook: isPro() gates every ad, on every platform, except on native
  // while AD_IDS are Google's test IDs (proSkipsAds). Web always skips Pro.
  if (proSkipsAds()) return 'pro';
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

// Why canShowInterstitial is false, for logs: the skipReason string
// ('disabled', 'pro', 'busy' or a cap reason), '' when an ad may be tried,
// 'error' if a check throws. Synchronous, never throws.
export function interstitialSkipReason(placement) {
  try {
    return skipReason(String(placement || 'default'));
  } catch {
    return 'error';
  }
}

// Shows one interstitial for `placement` if the flag, Pro status and caps
// allow it. Resolves { shown, skipped, reason } once the ad is closed or skipped.
export async function showInterstitial(options) {
  try {
    const placement = String(options?.placement || 'default');
    const skip = skipReason(placement);
    const note = skip ? '' : proIgnoredNote();
    adLog(`gate ${placement}: ${skip ? `skip (${skip})` : 'show-attempt'}${note ? `, ${note}` : ''}`);
    if (skip) return result(false, skip);
    // A show replaces any queued preload.
    pendingPreload = null;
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

// Tests only: forget init, the in-flight guard, the warm ad and every cap.
export function __resetAdsForTests() {
  initPromise = null;
  consentWithdrawn = false;
  lastInit = null;
  initRunning = null;
  busy = false;
  started = false;
  warm = null;
  pendingPreload = null;
  resetCaps();
}
