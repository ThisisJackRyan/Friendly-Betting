import { __resetAdsForTests, initAds, showInterstitial } from './adService';

// Its own file: here AdMob behaves like a real Capacitor plugin, a Proxy that
// answers every property with a plugin call, `then` included. A call to a
// method the native side does not have never calls its arguments back.
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
}));
jest.mock('@capacitor-community/admob', () => {
  const listeners = {};
  const methods = {
    requestConsentInfo: async () => ({ status: 'NOT_REQUIRED', canRequestAds: true, isConsentFormAvailable: false }),
    trackingAuthorizationStatus: async () => ({ status: 'authorized' }),
    initialize: async () => undefined,
    prepareInterstitial: async () => undefined,
    showInterstitial: async () => {
      setTimeout(() => listeners.interstitialAdDismissed?.(), 0);
    },
    addListener: async (event, handler) => {
      listeners[event] = handler;
      return { remove: async () => {} };
    },
  };
  const AdMob = new Proxy({}, {
    get(_, prop) {
      if (prop === '$$typeof') return undefined;
      if (prop in methods) return methods[prop];
      return () => Promise.reject(new Error(`"AdMob.${String(prop)}()" is not implemented on ios`));
    },
  });
  return { AdMob };
});

const iosFlag = process.env.NEXT_PUBLIC_IOS_ADS;

beforeEach(() => {
  process.env.NEXT_PUBLIC_IOS_ADS = '1';
  __resetAdsForTests();
});

afterEach(() => {
  if (iosFlag === undefined) delete process.env.NEXT_PUBLIC_IOS_ADS;
  else process.env.NEXT_PUBLIC_IOS_ADS = iosFlag;
});

test('init finishes with a Capacitor-style plugin proxy', async () => {
  await expect(initAds()).resolves.toEqual({ ok: true, canRequestAds: true });
});

test('a test ad shows with a Capacitor-style plugin proxy', async () => {
  await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual({ shown: true, skipped: false, reason: 'shown' });
});
