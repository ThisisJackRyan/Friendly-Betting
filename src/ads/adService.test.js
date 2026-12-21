import { Capacitor } from '@capacitor/core';
import { AdMob } from '@capacitor-community/admob';
import { showHouseAd } from './HouseAd';
import { isPro, proPlanForLog } from './pro';
import { AD_IDS, AD_LIMITS, placementLimits } from './config';
import { App } from '@capacitor/app';
import { CONSENT_KEY, __resetAdsForTests, canShowInterstitial, initAds, interstitialSkipReason, preloadInterstitial, showInterstitial, startAdsOnAppActive } from './adService';
import { recordShow } from './caps';
import { restoreAdIds, useSampleAdIds } from './testing/sampleAdIds';

// Written for Google's sample IDs (test-ID behavior); the shipped iOS IDs are real.
useSampleAdIds();
afterAll(restoreAdIds);

jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: jest.fn(() => false), getPlatform: jest.fn(() => 'web') },
}));

jest.mock('@capacitor-community/admob', () => {
  const listeners = {};
  return {
    AdMob: {
      listeners,
      requestConsentInfo: jest.fn(),
      showConsentForm: jest.fn(),
      initialize: jest.fn(),
      trackingAuthorizationStatus: jest.fn(),
      requestTrackingAuthorization: jest.fn(),
      prepareInterstitial: jest.fn(),
      showInterstitial: jest.fn(),
      addListener: jest.fn(),
    },
  };
});

jest.mock('@capacitor/app', () => {
  const listeners = {};
  return {
    App: {
      listeners,
      addListener: jest.fn(async (eventName, handler) => {
        listeners[eventName] = handler;
        return { remove: jest.fn() };
      }),
      getState: jest.fn(async () => ({ isActive: true })),
    },
  };
});

jest.mock('./HouseAd', () => ({ showHouseAd: jest.fn() }));
jest.mock('./pro', () => ({ isPro: jest.fn(() => false), proPlanForLog: jest.fn(() => 'none') }));

const flag = process.env.NEXT_PUBLIC_ADS_ENABLED;
const iosFlag = process.env.NEXT_PUBLIC_IOS_ADS;
const shown = { shown: true, skipped: false, reason: 'shown' };
const skipped = (reason) => ({ shown: false, skipped: true, reason });
const ready = { ok: true, canRequestAds: true };
const noAds = { ok: false, canRequestAds: false };
// A UMP consent info result.
const consent = (status, canRequestAds, isConsentFormAvailable = false) => ({ status, canRequestAds, isConsentFormAvailable });
// The order the plugin was called in, by method name.
function adMobCalls() {
  return ['requestConsentInfo', 'showConsentForm', 'trackingAuthorizationStatus', 'requestTrackingAuthorization', 'initialize']
    .flatMap((name) => AdMob[name].mock.invocationCallOrder.map((order) => [order, name]))
    .sort((a, b) => a[0] - b[0])
    .map(([, name]) => name);
}
// Moves the clock Date.now() sees past the minimum interval.
let clock;
const nextSlot = () => { clock += AD_LIMITS.minIntervalMs; };
const flush = () => new Promise((resolve) => { jest.requireActual('timers').setImmediate(resolve); });

// Stands in for real (non Google sample) ad units; afterEach puts the test IDs back.
// Only the interstitial slots change; the app IDs stay Google test IDs, so this is a
// mix of real and test IDs, which usingTestIds() treats as real: Pro skips ads.
const testIds = { ios: AD_IDS.ios.interstitial, android: AD_IDS.android.interstitial };
const REAL_IOS_AD = 'ca-app-pub-1111111111111111/2222222222';
function withRealIds() {
  AD_IDS.ios.interstitial = REAL_IOS_AD;
  AD_IDS.android.interstitial = 'ca-app-pub-1111111111111111/3333333333';
}
// UMP with Google's sample app ID: "Publisher misconfiguration", every time.
const umpMisconfigured = () => AdMob.requestConsentInfo.mockRejectedValue(new Error('Request consent info failed'));

function onPlatform(os) {
  Capacitor.isNativePlatform.mockReturnValue(os !== 'web');
  Capacitor.getPlatform.mockReturnValue(os);
}

// A native ad that the person closes as soon as it is up.
function nativeAdCloses() {
  AdMob.showInterstitial.mockImplementation(async () => {
    setTimeout(() => AdMob.listeners.interstitialAdDismissed?.(), 0);
  });
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_ADS_ENABLED = '1';
  delete process.env.NEXT_PUBLIC_IOS_ADS;
  jest.useRealTimers();
  clock = new Date(2026, 9, 20, 9).getTime();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  __resetAdsForTests();
  localStorage.clear();
  onPlatform('web');
  isPro.mockReset().mockReturnValue(false);
  proPlanForLog.mockReset().mockReturnValue('none');
  showHouseAd.mockReset().mockResolvedValue(undefined);
  Object.keys(AdMob.listeners).forEach((key) => delete AdMob.listeners[key]);
  AdMob.requestConsentInfo.mockReset().mockResolvedValue(consent('NOT_REQUIRED', true));
  AdMob.showConsentForm.mockReset().mockResolvedValue(consent('OBTAINED', true));
  AdMob.initialize.mockReset().mockResolvedValue(undefined);
  AdMob.trackingAuthorizationStatus.mockReset().mockResolvedValue({ status: 'notDetermined' });
  AdMob.requestTrackingAuthorization.mockReset().mockResolvedValue(undefined);
  AdMob.prepareInterstitial.mockReset().mockResolvedValue({ adUnitId: 'x' });
  AdMob.showInterstitial.mockReset();
  AdMob.addListener.mockReset().mockImplementation(async (eventName, handler) => {
    AdMob.listeners[eventName] = handler;
    return { remove: jest.fn(async () => { delete AdMob.listeners[eventName]; }) };
  });
  nativeAdCloses();
  Object.keys(App.listeners).forEach((key) => delete App.listeners[key]);
  App.addListener.mockClear();
  App.getState.mockReset().mockResolvedValue({ isActive: true });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  AD_IDS.ios.interstitial = testIds.ios;
  AD_IDS.android.interstitial = testIds.android;
  if (flag === undefined) delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  else process.env.NEXT_PUBLIC_ADS_ENABLED = flag;
  if (iosFlag === undefined) delete process.env.NEXT_PUBLIC_IOS_ADS;
  else process.env.NEXT_PUBLIC_IOS_ADS = iosFlag;
});

// The app build's default: NEXT_PUBLIC_IOS_ADS=1, NEXT_PUBLIC_ADS_ENABLED unset.
describe('iOS only flag (NEXT_PUBLIC_IOS_ADS=1)', () => {
  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    process.env.NEXT_PUBLIC_IOS_ADS = '1';
  });

  test('iOS shows the test interstitial, after consent, ATT and init', async () => {
    onPlatform('ios');
    expect(canShowInterstitial('invite')).toBe(true);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'trackingAuthorizationStatus', 'requestTrackingAuthorization', 'trackingAuthorizationStatus', 'initialize']);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId: 'ca-app-pub-3940256099942544/4411468910' });
  });

  test('iOS app start inits the SDK', async () => {
    onPlatform('ios');
    await startAdsOnAppActive();
    await flush();
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
  });

  test('Android skips as disabled and never touches the plugin', async () => {
    onPlatform('android');
    expect(canShowInterstitial('invite')).toBe(false);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('disabled'));
    await expect(initAds()).resolves.toEqual(noAds);
    await startAdsOnAppActive();
    await flush();
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
    expect(App.addListener).not.toHaveBeenCalled();
  });

  test('the web skips as disabled: no house ad', async () => {
    expect(canShowInterstitial('invite')).toBe(false);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('disabled'));
    expect(showHouseAd).not.toHaveBeenCalled();
  });

  test('Pro with real IDs still skips on iOS', async () => {
    onPlatform('ios');
    withRealIds();
    isPro.mockReturnValue(true);
    expect(canShowInterstitial('invite')).toBe(false);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('pro'));
    await expect(initAds()).resolves.toEqual(noAds);
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test('Pro with a mix of real and test IDs (only ios.interstitial real) skips as pro', async () => {
    onPlatform('ios');
    AD_IDS.ios.interstitial = REAL_IOS_AD;
    isPro.mockReturnValue(true);
    expect(interstitialSkipReason('invite')).toBe('pro');
    expect(canShowInterstitial('invite')).toBe(false);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('pro'));
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test.each(['pro', 'founder'])('Pro (%s) with test IDs still gets the test ad on iOS', async (plan) => {
    onPlatform('ios');
    isPro.mockReturnValue(true);
    proPlanForLog.mockReturnValue(plan);
    expect(canShowInterstitial('invite')).toBe(true);
    expect(interstitialSkipReason('invite')).toBe('');
    await expect(initAds()).resolves.toEqual(ready);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
  });

  test('an iOS ad that never loads times out and the flow continues', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.prepareInterstitial.mockImplementation(() => new Promise(() => {}));
    let settled = null;
    showInterstitial({ placement: 'settle' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs);
    expect(settled).toEqual(skipped('timeout'));
  });

  test('an iOS ad that fails to load is skipped', async () => {
    onPlatform('ios');
    AdMob.prepareInterstitial.mockRejectedValue(new Error('no fill'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('not-loaded'));
  });
});

describe('gates', () => {
  test('flag off skips without touching any backend', async () => {
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('disabled'));
    process.env.NEXT_PUBLIC_ADS_ENABLED = '0';
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('disabled'));
    expect(showHouseAd).not.toHaveBeenCalled();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test.each(['ios', 'android'])('flag off on %s: no consent request, form, ATT, init or ad', async (os) => {
    onPlatform(os);
    process.env.NEXT_PUBLIC_ADS_ENABLED = 'true';
    await expect(initAds()).resolves.toEqual(noAds);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('disabled'));
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
  });

  test('with real IDs, Pro members never see an ad, on web or native', async () => {
    withRealIds();
    isPro.mockReturnValue(true);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('pro'));
    onPlatform('ios');
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('pro'));
    await expect(initAds()).resolves.toEqual(noAds);
    expect(showHouseAd).not.toHaveBeenCalled();
    expect(AdMob.requestConsentInfo).not.toHaveBeenCalled();
    expect(AdMob.showConsentForm).not.toHaveBeenCalled();
    expect(AdMob.trackingAuthorizationStatus).not.toHaveBeenCalled();
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
    expect(AdMob.initialize).not.toHaveBeenCalled();
  });

  test('Pro on web skips the house ad even while AD_IDS are test IDs', async () => {
    isPro.mockReturnValue(true);
    expect(interstitialSkipReason('settle')).toBe('pro');
    expect(canShowInterstitial('settle')).toBe(false);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('pro'));
    expect(showHouseAd).not.toHaveBeenCalled();
  });

  test('with test IDs, Pro is ignored for ads on native only', async () => {
    isPro.mockReturnValue(true);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('pro'));
    expect(showHouseAd).not.toHaveBeenCalled();
    onPlatform('ios');
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    onPlatform('android');
    nextSlot();
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(2);
  });

  test('a throwing Pro check counts as not Pro', async () => {
    isPro.mockImplementation(() => { throw new Error('boom'); });
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
  });
});

describe('web fallback', () => {
  test('shows the house ad and resolves once it closes', async () => {
    let close;
    showHouseAd.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    let done = false;
    const pending = showInterstitial({ placement: 'settle' }).then((value) => { done = true; return value; });
    await flush();
    expect(showHouseAd).toHaveBeenCalledWith({ autoCloseMs: AD_LIMITS.houseAdAutoCloseMs });
    expect(done).toBe(false);
    close();
    await expect(pending).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test('the web never asks for consent or tracking, and initAds does nothing', async () => {
    await expect(initAds()).resolves.toEqual(noAds);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(showHouseAd).toHaveBeenCalledTimes(1);
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
  });

  test('a house ad that fails to mount is skipped, not thrown', async () => {
    showHouseAd.mockRejectedValue(new Error('no DOM'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('error'));
  });
});

describe('native AdMob', () => {
  test.each(['ios', 'android'])('%s loads the test unit, shows it, and resolves on dismiss', async (os) => {
    onPlatform(os);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    const adId = os === 'ios' ? 'ca-app-pub-3940256099942544/4411468910' : 'ca-app-pub-3940256099942544/1033173712';
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId });
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
    expect(AdMob.showInterstitial).toHaveBeenCalledWith({ adId });
    expect(showHouseAd).not.toHaveBeenCalled();
    // Listeners are removed once the ad is closed.
    expect(AdMob.listeners).toEqual({});
  });

  test('init and the iOS tracking prompt run once across many ads', async () => {
    onPlatform('ios');
    await initAds();
    await showInterstitial({ placement: 'a' });
    nextSlot();
    await showInterstitial({ placement: 'b' });
    await initAds();
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(1);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    // Before and after the prompt.
    expect(AdMob.trackingAuthorizationStatus).toHaveBeenCalledTimes(2);
    expect(AdMob.requestTrackingAuthorization).toHaveBeenCalledTimes(1);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test('the tracking prompt is skipped once answered, and never asked on Android', async () => {
    onPlatform('ios');
    AdMob.trackingAuthorizationStatus.mockResolvedValue({ status: 'denied' });
    await initAds();
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
    __resetAdsForTests();
    onPlatform('android');
    await initAds();
    expect(AdMob.trackingAuthorizationStatus).toHaveBeenCalledTimes(1);
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
  });

  test('init failure fails open: the ad is still tried, and init retries next time', async () => {
    onPlatform('android');
    AdMob.initialize.mockRejectedValueOnce(new Error('init failed'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    await expect(initAds()).resolves.toEqual(ready);
    expect(AdMob.initialize).toHaveBeenCalledTimes(2);
  });

  test('a failed ATT check does not fail init', async () => {
    onPlatform('ios');
    AdMob.trackingAuthorizationStatus.mockRejectedValue(new Error('nope'));
    await expect(initAds()).resolves.toEqual(ready);
  });

  test('an ad that fails to load is skipped as not-loaded', async () => {
    onPlatform('ios');
    AdMob.prepareInterstitial.mockRejectedValue(new Error('No fill'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('not-loaded'));
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
  });

  test('a plugin that throws on show is skipped as error and not counted', async () => {
    onPlatform('ios');
    AdMob.showInterstitial.mockRejectedValue(new Error("Ad wasn't ready"));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('error'));
    expect(AdMob.listeners).toEqual({});
    nativeAdCloses();
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
  });

  test('a synchronous throw from the plugin is still caught', async () => {
    onPlatform('android');
    AdMob.prepareInterstitial.mockImplementation(() => { throw new TypeError('bridge gone'); });
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('not-loaded'));
    AdMob.addListener.mockImplementation(() => { throw new Error('no listeners'); });
    AdMob.prepareInterstitial.mockResolvedValue({});
    AdMob.showInterstitial.mockResolvedValue(undefined);
    jest.useFakeTimers();
    const pending = showInterstitial({ placement: 'settle' });
    // No dismiss event can arrive, so the safety cap ends the wait.
    await jest.advanceTimersByTimeAsync(AD_LIMITS.dismissTimeoutMs);
    await expect(pending).resolves.toEqual(shown);
  });

  test('a failed-to-show event after presenting is skipped as error', async () => {
    onPlatform('android');
    AdMob.showInterstitial.mockImplementation(async () => {
      setTimeout(() => AdMob.listeners.interstitialAdFailedToShow?.({ code: 1 }), 0);
    });
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('error'));
  });
});

describe('consent (UMP) and ATT order', () => {
  test('iOS: consent info, then ATT if undetermined, then initialize', async () => {
    onPlatform('ios');
    await expect(initAds()).resolves.toEqual(ready);
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'trackingAuthorizationStatus', 'requestTrackingAuthorization', 'trackingAuthorizationStatus', 'initialize']);
    expect(AdMob.showConsentForm).not.toHaveBeenCalled();
  });

  test('Android: consent info, then initialize; never ATT', async () => {
    onPlatform('android');
    await expect(initAds()).resolves.toEqual(ready);
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'initialize']);
  });

  test.each(['ios', 'android'])('%s: a required consent shows the form before ATT and initialize', async (os) => {
    onPlatform(os);
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false, true));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    const ios = os === 'ios' ? ['trackingAuthorizationStatus', 'requestTrackingAuthorization', 'trackingAuthorizationStatus'] : [];
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'showConsentForm', ...ios, 'initialize']);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('init passes UMP’s privacy options status on, after the consent form', async () => {
    const { __resetPrivacyOptionsForTests, privacyOptionsRequired } = jest.requireActual('./privacyOptions');
    __resetPrivacyOptionsForTests();
    onPlatform('ios');
    AdMob.requestConsentInfo.mockResolvedValueOnce({ ...consent('OBTAINED', true), privacyOptionsRequirementStatus: 'REQUIRED' });
    await showInterstitial({ placement: 'settle' });
    expect(privacyOptionsRequired()).toBe(true);
    __resetPrivacyOptionsForTests();
  });

  test('withdrawing consent in Privacy choices stops ads for the rest of the launch', async () => {
    const { showPrivacyOptions, __resetPrivacyOptionsForTests } = jest.requireActual('./privacyOptions');
    __resetPrivacyOptionsForTests();
    onPlatform('ios');
    nativeAdCloses();
    try {
      await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
      AdMob.showPrivacyOptionsForm = jest.fn(async () => {});
      // Refreshed before the form, then read again after it: now withdrawn.
      AdMob.requestConsentInfo
        .mockResolvedValueOnce(consent('OBTAINED', true))
        .mockResolvedValueOnce(consent('OBTAINED', false));
      await showPrivacyOptions();
      nextSlot();
      AdMob.showInterstitial.mockClear();
      const after = await showInterstitial({ placement: 'invite' });
      expect(after.shown).toBe(false);
      expect(AdMob.showInterstitial).not.toHaveBeenCalled();
      // A yes in the form later turns ads back on this launch.
      AdMob.requestConsentInfo
        .mockResolvedValueOnce(consent('OBTAINED', false))
        .mockResolvedValueOnce(consent('OBTAINED', true));
      await showPrivacyOptions();
      nextSlot();
      await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    } finally {
      delete AdMob.showPrivacyOptionsForm;
      __resetPrivacyOptionsForTests();
    }
  });

  test('no form when consent is required but no form is available, or when it is not required', async () => {
    onPlatform('android');
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false, false));
    await expect(initAds()).resolves.toEqual(noAds);
    __resetAdsForTests();
    AdMob.requestConsentInfo.mockResolvedValue(consent('OBTAINED', true, true));
    await expect(initAds()).resolves.toEqual(ready);
    expect(AdMob.showConsentForm).not.toHaveBeenCalled();
  });

  test.each(['ios', 'android'])('%s: consent denied (canRequestAds false) means no ATT, no init and no ad', async (os) => {
    onPlatform(os);
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false, true));
    AdMob.showConsentForm.mockResolvedValue(consent('REQUIRED', false, true));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('consent'));
    expect(AdMob.showConsentForm).toHaveBeenCalledTimes(1);
    expect(AdMob.trackingAuthorizationStatus).not.toHaveBeenCalled();
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
    // Not counted: the next try is not capped or held back by the interval.
    expect(canShowInterstitial('settle')).toBe(true);
    // The answer holds for this launch: the form is not shown again before every ad.
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('consent'));
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(1);
    expect(AdMob.showConsentForm).toHaveBeenCalledTimes(1);
  });

  test('ATT already answered (by UMP or earlier) is not asked again', async () => {
    onPlatform('ios');
    for (const status of ['authorized', 'denied', 'restricted']) {
      __resetAdsForTests();
      AdMob.trackingAuthorizationStatus.mockResolvedValue({ status });
      await expect(initAds()).resolves.toEqual(ready);
    }
    expect(AdMob.trackingAuthorizationStatus).toHaveBeenCalledTimes(3);
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
    expect(AdMob.initialize).toHaveBeenCalledTimes(3);
  });

  test.each([
    ['requestConsentInfo', () => AdMob.requestConsentInfo.mockRejectedValueOnce(new Error('offline'))],
    ['showConsentForm', () => {
      AdMob.requestConsentInfo.mockResolvedValueOnce(consent('REQUIRED', false, true));
      AdMob.showConsentForm.mockRejectedValueOnce(new Error('form failed'));
    }],
  ])('real IDs, no prior consent: a throwing %s fails soft: no ad now, and the next call asks again', async (_name, arrange) => {
    onPlatform('ios');
    withRealIds();
    arrange();
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('consent'));
    expect(AdMob.initialize).not.toHaveBeenCalled();
    expect(AdMob.trackingAuthorizationStatus).not.toHaveBeenCalled();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(2);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
  });

  test('test IDs: a consent error still loads and shows the ad, non-personalized, after ATT', async () => {
    onPlatform('ios');
    umpMisconfigured();
    await expect(initAds()).resolves.toEqual({ ok: true, canRequestAds: true, consent: 'error', npa: true });
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'trackingAuthorizationStatus', 'requestTrackingAuthorization', 'trackingAuthorizationStatus', 'initialize']);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    const adId = 'ca-app-pub-3940256099942544/4411468910';
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId, npa: true });
    expect(AdMob.showInterstitial).toHaveBeenCalledWith({ adId });
    // The fallback holds for the launch: UMP is not asked before every ad.
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(1);
  });

  test('test IDs: a consent error preloads non-personalized too', async () => {
    onPlatform('ios');
    umpMisconfigured();
    await initAds();
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId: 'ca-app-pub-3940256099942544/4411468910', npa: true });
  });

  test('a successful UMP answer is stored, as a boolean and a time only', async () => {
    onPlatform('ios');
    await initAds();
    expect(JSON.parse(localStorage.getItem(CONSENT_KEY))).toEqual({ canRequestAds: true, at: clock });
    __resetAdsForTests();
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false));
    await initAds();
    expect(JSON.parse(localStorage.getItem(CONSENT_KEY))).toEqual({ canRequestAds: false, at: clock });
  });

  test('real IDs, no prior consent: a consent error skips as consent and retries later', async () => {
    onPlatform('ios');
    withRealIds();
    AdMob.requestConsentInfo.mockRejectedValueOnce(new Error('offline'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('consent'));
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    await expect(initAds()).resolves.toEqual(ready);
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(2);
  });

  test('real IDs, a stored prior no: a consent error still means no ads', async () => {
    onPlatform('ios');
    withRealIds();
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ canRequestAds: false, at: 1 }));
    umpMisconfigured();
    await expect(initAds()).resolves.toEqual(noAds);
    expect(AdMob.initialize).not.toHaveBeenCalled();
  });

  test('real IDs, a stored prior yes: a consent error proceeds non-personalized', async () => {
    onPlatform('ios');
    withRealIds();
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ canRequestAds: true, at: 1 }));
    umpMisconfigured();
    await expect(initAds()).resolves.toEqual({ ok: true, canRequestAds: true, consent: 'error', npa: true });
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId: REAL_IOS_AD, npa: true });
    expect(AdMob.showInterstitial).toHaveBeenCalledWith({ adId: REAL_IOS_AD });
  });

  test('real IDs, unreadable stored consent counts as none', async () => {
    onPlatform('android');
    withRealIds();
    localStorage.setItem(CONSENT_KEY, '{not json');
    umpMisconfigured();
    await expect(initAds()).resolves.toEqual(noAds);
  });

  test('a consent result with nothing in it counts as no consent', async () => {
    onPlatform('android');
    AdMob.requestConsentInfo.mockResolvedValue(undefined);
    await expect(initAds()).resolves.toEqual(noAds);
    expect(AdMob.initialize).not.toHaveBeenCalled();
  });

  test('a consent form left open past the timeout skips the ad as timeout', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false, true));
    let answer;
    AdMob.showConsentForm.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const pending = showInterstitial({ placement: 'settle' });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs);
    await expect(pending).resolves.toEqual(skipped('timeout'));
    answer(consent('OBTAINED', true));
    await jest.advanceTimersByTimeAsync(0);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });
});

describe('timeout', () => {
  test('an ad that never loads resolves as timeout after the configured wait', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.prepareInterstitial.mockImplementation(() => new Promise(() => {}));
    let settled = null;
    showInterstitial({ placement: 'settle' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs - 1);
    expect(settled).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toEqual(skipped('timeout'));
  });

  test('a hung init also times out, and a late load never shows the ad', async () => {
    onPlatform('android');
    jest.useFakeTimers();
    let finishInit;
    AdMob.initialize.mockImplementation(() => new Promise((resolve) => { finishInit = resolve; }));
    const pending = showInterstitial({ placement: 'settle' });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs);
    await expect(pending).resolves.toEqual(skipped('timeout'));
    finishInit();
    await jest.advanceTimersByTimeAsync(0);
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
  });
});

describe('init step limits', () => {
  const never = () => new Promise(() => {});

  test('a consent request that never answers counts as a consent error: test IDs go on non-personalized', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.requestConsentInfo.mockImplementation(never);
    let init = null;
    initAds().then((value) => { init = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.consentTimeoutMs - 1);
    expect(init).toBeNull();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(init).toEqual({ ...ready, consent: 'error', npa: true });
    expect(adMobCalls()).toEqual(['requestConsentInfo', 'trackingAuthorizationStatus', 'requestTrackingAuthorization', 'trackingAuthorizationStatus', 'initialize']);
  });

  test('real IDs, no prior consent: a consent request that never answers means no ads, and the next init asks again', async () => {
    onPlatform('ios');
    withRealIds();
    jest.useFakeTimers();
    AdMob.requestConsentInfo.mockImplementationOnce(never);
    const first = initAds();
    await jest.advanceTimersByTimeAsync(AD_LIMITS.consentTimeoutMs);
    await expect(first).resolves.toEqual(noAds);
    expect(AdMob.initialize).not.toHaveBeenCalled();
    await expect(initAds()).resolves.toEqual(ready);
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(2);
  });

  test('real IDs, a stored prior yes: a consent request that never answers still means no ads', async () => {
    onPlatform('ios');
    withRealIds();
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ canRequestAds: true, at: 1 }));
    jest.useFakeTimers();
    AdMob.requestConsentInfo.mockImplementationOnce(never);
    const first = initAds();
    await jest.advanceTimersByTimeAsync(AD_LIMITS.consentTimeoutMs);
    await expect(first).resolves.toEqual(noAds);
    expect(AdMob.initialize).not.toHaveBeenCalled();
  });

  test('a tracking request that never answers does not hold up initialize', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.requestTrackingAuthorization.mockImplementation(never);
    let init = null;
    initAds().then((value) => { init = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.attTimeoutMs - 1);
    expect(init).toBeNull();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(init).toEqual(ready);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
  });

  test('a tracking status check that never answers does not hold up initialize', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.trackingAuthorizationStatus.mockImplementation(never);
    const init = initAds();
    await jest.advanceTimersByTimeAsync(AD_LIMITS.attTimeoutMs);
    await expect(init).resolves.toEqual(ready);
    expect(AdMob.requestTrackingAuthorization).not.toHaveBeenCalled();
  });

  test('an initialize that never answers counts as a failed initialize, and the next init retries', async () => {
    onPlatform('android');
    jest.useFakeTimers();
    AdMob.initialize.mockImplementationOnce(never);
    const first = initAds();
    await jest.advanceTimersByTimeAsync(AD_LIMITS.initializeTimeoutMs);
    await expect(first).resolves.toEqual({ ok: false, canRequestAds: true });
    await expect(initAds()).resolves.toEqual(ready);
    expect(AdMob.initialize).toHaveBeenCalledTimes(2);
  });

  test('a tracking request left unanswered at app start no longer blocks the first ad', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.requestTrackingAuthorization.mockImplementation(never);
    await startAdsOnAppActive();
    preloadInterstitial('invite');
    await jest.advanceTimersByTimeAsync(AD_LIMITS.attTimeoutMs);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    const pending = showInterstitial({ placement: 'invite' });
    await jest.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });
});

describe('frequency caps', () => {
  test('per placement session cap, counting only successful shows', async () => {
    const { maxPerSession } = placementLimits('settle');
    showHouseAd.mockRejectedValueOnce(new Error('failed'));
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('error'));
    for (let i = 0; i < maxPerSession; i += 1) {
      nextSlot();
      await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    }
    nextSlot();
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(skipped('capped'));
    // Another placement has its own count.
    await expect(showInterstitial({ placement: 'other' })).resolves.toEqual(shown);
  });

  test('per placement daily cap persists in localStorage and resets the next day', () => {
    const { maxPerDay } = placementLimits('settle');
    const day = new Date(2026, 9, 20, 9).getTime();
    jest.isolateModules(() => {
      const caps = require('./caps');
      for (let i = 0; i < maxPerDay; i += 1) {
        caps.recordShow('settle', day + i * AD_LIMITS.minIntervalMs);
      }
    });
    expect(JSON.parse(localStorage.getItem('fb.ads.caps.v1')).counts).toEqual({ settle: maxPerDay });
    jest.isolateModules(() => {
      // A fresh module is a fresh session: only the stored day count remains.
      const later = require('./caps');
      expect(later.capReason('settle', day + 10 * AD_LIMITS.minIntervalMs)).toBe('capped');
      // Another placement is only held back once the day's total hits the global cap.
      expect(later.capReason('other', day + 10 * AD_LIMITS.minIntervalMs))
        .toBe(maxPerDay >= AD_LIMITS.maxPerDay ? 'capped' : '');
      expect(later.capReason('settle', new Date(2026, 9, 21, 9).getTime())).toBe('');
    });
  });

  test('a global daily cap across all placements, on top of each placement cap', () => {
    const day = new Date(2026, 9, 20, 9).getTime();
    expect(AD_LIMITS.maxPerDay).toBe(4);
    jest.isolateModules(() => {
      const caps = require('./caps');
      ['a', 'b', 'c'].forEach((placement, i) => caps.recordShow(placement, day + i * AD_LIMITS.minIntervalMs));
    });
    jest.isolateModules(() => {
      const caps = require('./caps');
      const at = day + 10 * AD_LIMITS.minIntervalMs;
      expect(caps.capReason('d', at)).toBe('');
      caps.recordShow('d', at);
      // Each of e and f is far under its own cap, but the day's total is 4.
      expect(caps.capReason('e', at + AD_LIMITS.minIntervalMs)).toBe('capped');
      expect(caps.capReason('f', at + AD_LIMITS.minIntervalMs)).toBe('capped');
      expect(caps.capReason('e', new Date(2026, 9, 21, 9).getTime())).toBe('');
    });
  });

  test('a resume after 30 min in the background starts a new session; a short one does not', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => null);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    const start = new Date(2026, 9, 20, 9).getTime();
    jest.isolateModules(() => {
      const caps = require('./caps');
      const { maxPerSession } = placementLimits('settle');
      let at = start;
      for (let i = 0; i < maxPerSession; i += 1) {
        caps.recordShow('settle', at);
        at += AD_LIMITS.minIntervalMs;
      }
      expect(caps.capReason('settle', at)).toBe('capped');
      caps.notePause(at);
      caps.noteResume(at + AD_LIMITS.sessionGapMs - 1);
      expect(caps.capReason('settle', at + AD_LIMITS.sessionGapMs)).toBe('capped');
      caps.notePause(at);
      caps.noteResume(at + AD_LIMITS.sessionGapMs);
      expect(caps.capReason('settle', at + AD_LIMITS.sessionGapMs)).toBe('');
      // A resume with no pause seen is not a gap.
      caps.recordShow('settle', at + AD_LIMITS.sessionGapMs);
      caps.recordShow('settle', at + AD_LIMITS.sessionGapMs + AD_LIMITS.minIntervalMs);
      caps.noteResume(at + 2 * AD_LIMITS.sessionGapMs);
      expect(caps.capReason('settle', at + 2 * AD_LIMITS.sessionGapMs)).toBe('capped');
    });
  });

  test('a new calendar day starts a new session, with no pause at all', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => null);
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    jest.isolateModules(() => {
      const caps = require('./caps');
      const late = new Date(2026, 9, 20, 23, 50).getTime();
      for (let i = 0; i < placementLimits('settle').maxPerSession; i += 1) {
        caps.recordShow('settle', late + i * 1000);
      }
      expect(caps.capReason('settle', late + AD_LIMITS.minIntervalMs)).toBe('capped');
      const nextDay = new Date(2026, 9, 21, 0, 10).getTime();
      expect(caps.capReason('settle', nextDay)).toBe('');
    });
  });

  test('a global minimum interval between interstitials', async () => {
    await expect(showInterstitial({ placement: 'a' })).resolves.toEqual(shown);
    clock += AD_LIMITS.minIntervalMs - 1;
    await expect(showInterstitial({ placement: 'b' })).resolves.toEqual(skipped('interval'));
    clock += 1;
    await expect(showInterstitial({ placement: 'b' })).resolves.toEqual(shown);
  });

  test('broken or missing storage never throws, and caps still hold for the session', async () => {
    // An unlisted placement, so the default caps apply.
    localStorage.setItem('fb.ads.caps.v1', '{not json');
    await expect(showInterstitial({ placement: 'storage-check' })).resolves.toEqual(shown);
    __resetAdsForTests();
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(showInterstitial({ placement: 'storage-check' })).resolves.toEqual(shown);
    await expect(showInterstitial({ placement: 'storage-check' })).resolves.toEqual(skipped('interval'));
    for (let i = 1; i < placementLimits('storage-check').maxPerSession; i += 1) {
      nextSlot();
      await expect(showInterstitial({ placement: 'storage-check' })).resolves.toEqual(shown);
    }
    nextSlot();
    await expect(showInterstitial({ placement: 'storage-check' })).resolves.toEqual(skipped('capped'));
    expect(() => __resetAdsForTests()).not.toThrow();
  });

  test('one interstitial at a time', async () => {
    let close;
    showHouseAd.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    const first = showInterstitial({ placement: 'a' });
    await flush();
    await expect(showInterstitial({ placement: 'b' })).resolves.toEqual(skipped('busy'));
    close();
    await expect(first).resolves.toEqual(shown);
  });
});

test('never throws, even when called with nothing or when a cap check blows up', async () => {
  await expect(showInterstitial()).resolves.toEqual(shown);
  nextSlot();
  await expect(showInterstitial(undefined)).resolves.toEqual(shown);
  nextSlot();
  // Same default placement, now at its session cap.
  await expect(showInterstitial(null)).resolves.toEqual(skipped('capped'));
});

describe('canShowInterstitial, the synchronous precheck', () => {
  test('agrees with showInterstitial on every skip it can see up front', async () => {
    expect(canShowInterstitial('invite')).toBe(true);
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    expect(canShowInterstitial('invite')).toBe(false);
    process.env.NEXT_PUBLIC_ADS_ENABLED = '1';

    isPro.mockReturnValue(true);
    // Web always skips Pro; native ignores Pro only with test IDs.
    expect(canShowInterstitial('invite')).toBe(false);
    onPlatform('ios');
    expect(canShowInterstitial('invite')).toBe(true);
    withRealIds();
    expect(canShowInterstitial('invite')).toBe(false);
    AD_IDS.ios.interstitial = testIds.ios;
    AD_IDS.android.interstitial = testIds.android;
    onPlatform('web');
    isPro.mockReturnValue(false);

    let close;
    showHouseAd.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    const first = showInterstitial({ placement: 'invite' });
    await flush();
    // Busy while an ad is up.
    expect(canShowInterstitial('other')).toBe(false);
    close();
    await expect(first).resolves.toEqual(shown);
    // Too soon after the last ad, then the invite's own session cap.
    expect(canShowInterstitial('other')).toBe(false);
    nextSlot();
    expect(canShowInterstitial('other')).toBe(true);
    expect(canShowInterstitial('invite')).toBe(placementLimits('invite').maxPerSession > 1);
  });

  test('returns a boolean synchronously and never throws', () => {
    isPro.mockImplementation(() => { throw new Error('boom'); });
    expect(canShowInterstitial()).toBe(true);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(typeof canShowInterstitial('invite')).toBe('boolean');
  });

  test('interstitialSkipReason names the skip, is empty when allowed, and is error on a throw', () => {
    expect(interstitialSkipReason('invite')).toBe('');
    isPro.mockReturnValue(true);
    expect(interstitialSkipReason('invite')).toBe('pro');
    onPlatform('ios');
    expect(interstitialSkipReason('invite')).toBe('');
    withRealIds();
    expect(interstitialSkipReason('invite')).toBe('pro');
    onPlatform('web');
    isPro.mockReturnValue(false);
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    expect(interstitialSkipReason('invite')).toBe('disabled');
    process.env.NEXT_PUBLIC_ADS_ENABLED = '1';
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(['', 'error']).toContain(interstitialSkipReason('invite'));
    expect(interstitialSkipReason('invite') === '').toBe(canShowInterstitial('invite'));
  });
});

describe('startAdsOnAppActive, at native app start', () => {
  test('inits once the app is active, so the first ad is not waiting on the tracking prompt', async () => {
    onPlatform('ios');
    let answer;
    AdMob.requestTrackingAuthorization.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await startAdsOnAppActive();
    await flush();
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(1);
    expect(AdMob.requestTrackingAuthorization).toHaveBeenCalledTimes(1);
    // ATT comes before initialize, so the SDK starts once it is answered.
    expect(AdMob.initialize).not.toHaveBeenCalled();
    answer();
    await flush();
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    await flush();
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    // Once per launch.
    await startAdsOnAppActive();
    expect(App.getState).toHaveBeenCalledTimes(1);
  });

  test('not active yet: waits for the app to become active', async () => {
    onPlatform('ios');
    App.getState.mockResolvedValue({ isActive: false });
    await startAdsOnAppActive();
    await flush();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    App.listeners.appStateChange({ isActive: false });
    await flush();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    App.listeners.appStateChange({ isActive: true });
    await flush();
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
  });

  test('pause and resume reach the session caps', async () => {
    onPlatform('android');
    await startAdsOnAppActive();
    const { maxPerSession } = placementLimits('settle');
    for (let i = 0; i < maxPerSession; i += 1) {
      nextSlot();
      await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    }
    localStorage.clear();
    nextSlot();
    expect(canShowInterstitial('settle')).toBe(false);
    App.listeners.pause();
    clock += AD_LIMITS.sessionGapMs;
    App.listeners.resume();
    expect(canShowInterstitial('settle')).toBe(true);
  });

  test.each([
    ['web', () => onPlatform('web')],
    ['flag off', () => { onPlatform('ios'); delete process.env.NEXT_PUBLIC_ADS_ENABLED; }],
    ['Pro, real IDs', () => { onPlatform('ios'); withRealIds(); isPro.mockReturnValue(true); }],
  ])('%s: never loads the ad SDK', async (_case, arrange) => {
    arrange();
    await startAdsOnAppActive();
    await flush();
    App.listeners.appStateChange?.({ isActive: true });
    await flush();
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
  });

  test('Pro with test IDs: inits at app start like anyone else', async () => {
    onPlatform('ios');
    isPro.mockReturnValue(true);
    await startAdsOnAppActive();
    await flush();
    expect(AdMob.requestConsentInfo).toHaveBeenCalledTimes(1);
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
  });

  test('never rejects when the App plugin fails', async () => {
    onPlatform('ios');
    App.getState.mockRejectedValue(new Error('no plugin'));
    await expect(startAdsOnAppActive()).resolves.toBeUndefined();
  });
});

describe('preloadInterstitial, the one warm ad', () => {
  const iosAd = { adId: 'ca-app-pub-3940256099942544/4411468910' };
  // App start has run initAds(), as startAdsOnAppActive does.
  async function iosStarted() {
    onPlatform('ios');
    await initAds();
  }
  function untouched() {
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
  }

  test('iOS loads the ad once; concurrent and later calls reuse it', async () => {
    await iosStarted();
    const first = preloadInterstitial('invite');
    const second = preloadInterstitial('settle');
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith(iosAd);
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
  });

  test('counts nothing and never sets busy', async () => {
    await iosStarted();
    await preloadInterstitial('invite');
    expect(canShowInterstitial('invite')).toBe(true);
    expect(canShowInterstitial('settle')).toBe(true);
    expect(localStorage.getItem('fb.ads.caps.v1')).toBeNull();
  });

  test('a show after a preload presents it without loading again', async () => {
    await iosStarted();
    await preloadInterstitial('invite');
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
  });

  test('a show during a preload waits for it inside the timeout', async () => {
    await iosStarted();
    jest.useFakeTimers();
    let loaded;
    AdMob.prepareInterstitial.mockImplementation(() => new Promise((resolve) => { loaded = resolve; }));
    preloadInterstitial('settle');
    let settled = null;
    showInterstitial({ placement: 'settle' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.timeoutMs - 1);
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
    loaded({ adUnitId: 'x' });
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('a preload still loading at the in-flight timeout skips; once it lands the next show uses it', async () => {
    await iosStarted();
    jest.useFakeTimers();
    let loaded;
    AdMob.prepareInterstitial.mockImplementation(() => new Promise((resolve) => { loaded = resolve; }));
    preloadInterstitial('settle');
    const pending = showInterstitial({ placement: 'settle' });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs);
    await expect(pending).resolves.toEqual(skipped('timeout'));
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
    loaded({ adUnitId: 'x' });
    await jest.advanceTimersByTimeAsync(0);
    expect(AdMob.showInterstitial).not.toHaveBeenCalled();
    const next = showInterstitial({ placement: 'settle' });
    await jest.advanceTimersByTimeAsync(0);
    await expect(next).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('a failed preload is silent, and the show loads on demand', async () => {
    await iosStarted();
    AdMob.prepareInterstitial.mockRejectedValueOnce(new Error('no fill'));
    await expect(preloadInterstitial('invite')).resolves.toBeUndefined();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test('a failed preload empties the slot without retrying on its own', async () => {
    await iosStarted();
    jest.useFakeTimers();
    AdMob.prepareInterstitial.mockRejectedValueOnce(new Error('no fill'));
    await preloadInterstitial('invite');
    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test('an ad loaded 50 minutes ago is stale: preload and show load again', async () => {
    await iosStarted();
    await preloadInterstitial('invite');
    clock += AD_LIMITS.preloadMaxAgeMs - 1;
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    clock += 1;
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
    clock += AD_LIMITS.preloadMaxAgeMs;
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(3);
  });

  test('a stale ad also reloads under fake timers', async () => {
    await iosStarted();
    jest.restoreAllMocks();
    jest.useFakeTimers({ now: new Date(2026, 9, 20, 9) });
    await preloadInterstitial('settle');
    jest.advanceTimersByTime(AD_LIMITS.preloadMaxAgeMs);
    await preloadInterstitial('settle');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test('a show spends the ad: the next preload loads a new one', async () => {
    await iosStarted();
    await preloadInterstitial('invite');
    await showInterstitial({ placement: 'invite' });
    nextSlot();
    await preloadInterstitial('settle');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
    await expect(showInterstitial({ placement: 'settle' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test('a show the plugin refuses empties the slot, and the next show loads again', async () => {
    await iosStarted();
    await preloadInterstitial('invite');
    AdMob.showInterstitial.mockRejectedValueOnce(new Error("Ad wasn't ready"));
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('error'));
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['the web', () => onPlatform('web')],
    ['an unknown platform', () => onPlatform('electron')],
  ])('%s: a no-op, even with the flag on', async (_case, arrange) => {
    arrange();
    await expect(preloadInterstitial('invite')).resolves.toBeUndefined();
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
    expect(showHouseAd).not.toHaveBeenCalled();
  });

  test.each(['ios', 'android'])('flag off on %s: a no-op', async (os) => {
    onPlatform(os);
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    await initAds();
    await preloadInterstitial('invite');
    Object.values(AdMob).forEach((fn) => {
      if (typeof fn === 'function') expect(fn).not.toHaveBeenCalled();
    });
  });

  test('Android with only the iOS flag: a no-op', async () => {
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    process.env.NEXT_PUBLIC_IOS_ADS = '1';
    onPlatform('android');
    await initAds();
    await preloadInterstitial('invite');
    untouched();
  });

  test('Android with the flag on preloads too', async () => {
    onPlatform('android');
    await initAds();
    await preloadInterstitial('settle');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith({ adId: 'ca-app-pub-3940256099942544/1033173712' });
  });

  test('Pro with real IDs: a no-op', async () => {
    await iosStarted();
    withRealIds();
    isPro.mockReturnValue(true);
    await preloadInterstitial('invite');
    untouched();
  });

  test('Pro with test IDs: loads like anyone else', async () => {
    await iosStarted();
    isPro.mockReturnValue(true);
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledWith(iosAd);
  });

  test('capped, or too soon after the last ad: a no-op', async () => {
    await iosStarted();
    recordShow('invite');
    await preloadInterstitial('invite');
    untouched();
    clock += AD_LIMITS.minIntervalMs - 1;
    await preloadInterstitial('settle');
    untouched();
    clock += 1;
    await preloadInterstitial('settle');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('while an ad is up: a no-op', async () => {
    await iosStarted();
    AdMob.showInterstitial.mockResolvedValue(undefined);
    const up = showInterstitial({ placement: 'invite' });
    await flush();
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
    await preloadInterstitial('settle');
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    AdMob.listeners.interstitialAdDismissed();
    await expect(up).resolves.toEqual(shown);
  });

  test('before app start has run initAds: queued, with no consent form or SDK start', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    expect(AdMob.requestConsentInfo).not.toHaveBeenCalled();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    untouched();
  });

  test('no consent: nothing is requested, and nothing is left in the slot', async () => {
    onPlatform('ios');
    AdMob.requestConsentInfo.mockResolvedValue(consent('REQUIRED', false));
    await initAds();
    await preloadInterstitial('invite');
    untouched();
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('consent'));
    untouched();
  });

  test('a preload waits for app start init in flight, then loads', async () => {
    onPlatform('ios');
    let answer;
    AdMob.requestTrackingAuthorization.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    initAds();
    const preload = preloadInterstitial('invite');
    await flush();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    answer();
    await preload;
    expect(AdMob.initialize).toHaveBeenCalledTimes(1);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('never throws or rejects, whatever blows up', async () => {
    await iosStarted();
    isPro.mockImplementation(() => { throw new Error('boom'); });
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    await expect(preloadInterstitial()).resolves.toBeUndefined();
    Capacitor.getPlatform.mockImplementation(() => { throw new Error('gone'); });
    expect(() => preloadInterstitial('invite')).not.toThrow();
  });
});

describe('queued preload, before init has started', () => {
  test('fires once after init resolves, and never again', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('fires after app start inits', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    await startAdsOnAppActive();
    await flush();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('never starts init on its own', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    await preloadInterstitial('invite');
    await jest.advanceTimersByTimeAsync(60 * 1000);
    expect(AdMob.requestConsentInfo).not.toHaveBeenCalled();
    expect(AdMob.initialize).not.toHaveBeenCalled();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test('is queued again after a failed initialize reset init, and runs on the retry', async () => {
    onPlatform('ios');
    AdMob.initialize.mockRejectedValueOnce(new Error('init failed'));
    AdMob.prepareInterstitial.mockRejectedValueOnce(new Error('no sdk'));
    await initAds();
    await flush();
    await preloadInterstitial('invite');
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    await initAds();
    await flush();
    expect(AdMob.initialize).toHaveBeenCalledTimes(2);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('not fired when Pro (real IDs) by the time init resolves', async () => {
    onPlatform('ios');
    withRealIds();
    let answer;
    AdMob.requestConsentInfo.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await preloadInterstitial('invite');
    const init = initAds();
    await flush();
    isPro.mockReturnValue(true);
    answer(consent('NOT_REQUIRED', true));
    await init;
    await flush();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test('not fired when capped by then; the latest placement wins', async () => {
    onPlatform('ios');
    await preloadInterstitial('settle');
    await preloadInterstitial('invite');
    recordShow('invite');
    clock += AD_LIMITS.minIntervalMs;
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });

  test('not fired without consent, and kept for a later init', async () => {
    onPlatform('ios');
    withRealIds();
    umpMisconfigured();
    await preloadInterstitial('invite');
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
    AdMob.requestConsentInfo.mockReset().mockResolvedValue(consent('NOT_REQUIRED', true));
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('a show clears it', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(shown);
    await flush();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('__resetAdsForTests clears it', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    __resetAdsForTests();
    await initAds();
    await flush();
    expect(AdMob.prepareInterstitial).not.toHaveBeenCalled();
  });
});

describe('show timeout: inFlightTimeoutMs unless a warm ad is loaded', () => {
  let lines;
  beforeEach(() => {
    lines = [];
    jest.spyOn(console, 'info').mockImplementation((line) => { lines.push(String(line)); });
  });

  test('the in-flight wait is longer than the plain one', () => {
    expect(AD_LIMITS.inFlightTimeoutMs).toBe(5000);
    expect(AD_LIMITS.timeoutMs).toBe(3000);
  });

  test('a show during an in-flight load waits up to inFlightTimeoutMs and shows when it lands at 4s', async () => {
    onPlatform('ios');
    await initAds();
    jest.useFakeTimers();
    let loaded;
    AdMob.prepareInterstitial.mockImplementation(() => new Promise((resolve) => { loaded = resolve; }));
    preloadInterstitial('invite');
    let settled = null;
    showInterstitial({ placement: 'invite' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(4000);
    expect(settled).toBeNull();
    loaded({ adUnitId: 'x' });
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(shown);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });

  test('a show while init is still running waits up to inFlightTimeoutMs', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    let answer;
    AdMob.requestTrackingAuthorization.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    initAds();
    await jest.advanceTimersByTimeAsync(0);
    let settled = null;
    showInterstitial({ placement: 'invite' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(4000);
    expect(settled).toBeNull();
    answer();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(shown);
  });

  test('an init that never finishes times out at inFlightTimeoutMs, logged as init', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    AdMob.requestConsentInfo.mockImplementation(() => new Promise(() => {}));
    initAds();
    let settled = null;
    showInterstitial({ placement: 'invite' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs - 1);
    expect(settled).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toEqual(skipped('timeout'));
    expect(lines).toContain(`[ads] show: timeout (init) after ${AD_LIMITS.inFlightTimeoutMs}ms`);
  });

  test('an in-flight load that never lands times out at inFlightTimeoutMs, logged as load', async () => {
    onPlatform('ios');
    await initAds();
    jest.useFakeTimers();
    AdMob.prepareInterstitial.mockImplementation(() => new Promise(() => {}));
    preloadInterstitial('invite');
    const pending = showInterstitial({ placement: 'invite' });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs);
    await expect(pending).resolves.toEqual(skipped('timeout'));
    expect(lines).toContain(`[ads] show: timeout (load) after ${AD_LIMITS.inFlightTimeoutMs}ms`);
  });

  test('init done, nothing in flight and no warm ad: times out at inFlightTimeoutMs, logged as load', async () => {
    onPlatform('ios');
    await initAds();
    jest.useFakeTimers();
    AdMob.prepareInterstitial.mockImplementation(() => new Promise(() => {}));
    let settled = null;
    showInterstitial({ placement: 'invite' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs - 1);
    expect(settled).toBeNull();
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toEqual(skipped('timeout'));
    expect(lines).toContain(`[ads] show: timeout (load) after ${AD_LIMITS.inFlightTimeoutMs}ms`);
  });

  test('a tap before init has started, with no warm ad, waits past 3s and shows a load that lands at 4s', async () => {
    onPlatform('ios');
    jest.useFakeTimers();
    let loaded;
    AdMob.prepareInterstitial.mockImplementation(() => new Promise((resolve) => { loaded = resolve; }));
    let settled = null;
    showInterstitial({ placement: 'invite' }).then((value) => { settled = value; });
    await jest.advanceTimersByTimeAsync(4000);
    expect(settled).toBeNull();
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
    loaded({ adUnitId: 'x' });
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toEqual(shown);
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
    expect(lines.join('\n')).not.toContain('show: timeout');
  });

  test('a warm loaded ad keeps timeoutMs; a hung present is logged as present', async () => {
    onPlatform('ios');
    await initAds();
    await preloadInterstitial('invite');
    // Keep the mocked clock, so the warm ad is not stale.
    jest.useFakeTimers({ now: clock });
    AdMob.showInterstitial.mockImplementation(() => new Promise(() => {}));
    const pending = showInterstitial({ placement: 'invite' });
    await jest.advanceTimersByTimeAsync(AD_LIMITS.timeoutMs);
    await expect(pending).resolves.toEqual(skipped('timeout'));
    expect(lines).toContain(`[ads] show: timeout (present) after ${AD_LIMITS.timeoutMs}ms`);
    expect(AdMob.prepareInterstitial).toHaveBeenCalledTimes(1);
  });
});

describe('debug logs', () => {
  let lines;
  beforeEach(() => {
    lines = [];
    jest.spyOn(console, 'info').mockImplementation((line) => { lines.push(String(line)); });
  });

  test('native: each step logs its decision, prefixed, with no personal data', async () => {
    onPlatform('ios');
    await startAdsOnAppActive();
    await flush();
    await preloadInterstitial('invite');
    await showInterstitial({ placement: 'invite' });
    await showInterstitial({ placement: 'invite' });
    __resetAdsForTests();
    umpMisconfigured();
    await initAds();
    AdMob.prepareInterstitial.mockRejectedValueOnce(new Error('no fill'));
    await showInterstitial({ placement: 'settle' });

    expect(lines.length).toBeGreaterThan(0);
    lines.forEach((line) => expect(line).toMatch(/^\[ads\] /));
    const text = lines.join('\n');
    expect(text).toContain('start: platform ios, enabled true, pro false');
    expect(text).not.toContain('ignored');
    expect(text).toContain('init: consent status NOT_REQUIRED, form available false, canRequestAds true');
    expect(text).toContain('init: ATT before notDetermined');
    expect(text).toContain('init: initialize ok');
    expect(text).toContain('preload invite: started');
    expect(text).toContain('load: loaded');
    expect(text).toContain('gate invite: show-attempt');
    expect(text).toContain('show: shown');
    expect(text).toContain('show: dismissed');
    expect(text).toContain('gate invite: skip (capped)');
    expect(text).toContain('init: consent error: Request consent info failed; fallback test-ids');
    expect(text).toContain('load: failed: no fill');
    expect(text).toContain('show: not-loaded');
    expect(text).not.toMatch(/uid|phone|token|email|name/i);
  });

  test('start logs the plan kind for Pro, and only the plan (real IDs)', async () => {
    onPlatform('ios');
    withRealIds();
    isPro.mockReturnValue(true);
    proPlanForLog.mockReturnValue('founder');
    await startAdsOnAppActive();
    expect(lines).toContain('[ads] start: platform ios, enabled true, pro true (plan founder)');
    expect(lines.join('\n')).not.toContain('ignored');
    expect(AdMob.requestConsentInfo).not.toHaveBeenCalled();
  });

  test('Pro with test IDs: start and gate say Pro was ignored, plan only', async () => {
    onPlatform('ios');
    isPro.mockReturnValue(true);
    proPlanForLog.mockReturnValue('founder');
    await startAdsOnAppActive();
    await flush();
    await showInterstitial({ placement: 'invite' });
    expect(lines).toContain('[ads] start: platform ios, enabled true, pro true (plan founder) ignored: test ids');
    expect(lines).toContain('[ads] gate invite: show-attempt, pro true (plan founder) ignored: test ids');
    expect(lines.join('\n')).not.toMatch(/uid|phone|token|email/i);
  });

  test('Pro with test IDs on the web skips as pro and logs nothing', async () => {
    isPro.mockReturnValue(true);
    proPlanForLog.mockReturnValue('founder');
    await startAdsOnAppActive();
    await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual(skipped('pro'));
    expect(showHouseAd).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  test('preload logs why it skipped', async () => {
    onPlatform('ios');
    await preloadInterstitial('invite');
    await initAds();
    await preloadInterstitial('invite');
    await preloadInterstitial('invite');
    const text = lines.join('\n');
    expect(text).toContain('preload invite: queued until init');
    expect(text).toContain('preload invite: running queued');
    expect(text).toContain('preload invite: skipped (already-warm)');
  });

  test('real IDs: a consent error with no fallback logs none and the skip', async () => {
    onPlatform('ios');
    withRealIds();
    umpMisconfigured();
    await showInterstitial({ placement: 'settle' });
    const text = lines.join('\n');
    expect(text).toContain('fallback none');
    expect(text).toContain('show: consent');
  });

  test('the web logs nothing', async () => {
    await startAdsOnAppActive();
    await showInterstitial({ placement: 'invite' });
    expect(lines).toEqual([]);
  });
});
