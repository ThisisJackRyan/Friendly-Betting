import { startAdsOnAppActive } from './adService';
import { adLog } from './adLog';
import { AD_IDS } from './config';
import { PRO_KNOWN_WAIT_MS, startAdsWhenProKnown } from './startAds';
import { restoreAdIds, useSampleAdIds } from './testing/sampleAdIds';

// Written for Google's sample IDs (test-ID behavior); the shipped iOS IDs are real.
useSampleAdIds();
afterAll(restoreAdIds);

jest.mock('./adLog', () => ({ adLog: jest.fn() }));
jest.mock('./adService', () => ({ startAdsOnAppActive: jest.fn(async () => {}) }));
jest.mock('../phone/entitlement', () => ({ isProEntitlement: () => false }));

test('real IDs: a slow or offline entitlement read starts ads anyway after the wait', async () => {
  const testIosAd = AD_IDS.ios.interstitial;
  AD_IDS.ios.interstitial = 'ca-app-pub-1111111111111111/2222222222';
  jest.useFakeTimers();
  try {
    const done = startAdsWhenProKnown();
    jest.advanceTimersByTime(PRO_KNOWN_WAIT_MS);
    await done;
    expect(startAdsOnAppActive).toHaveBeenCalledTimes(1);
    expect(adLog).toHaveBeenCalledWith('start: pro wait timed out');
  } finally {
    jest.useRealTimers();
    AD_IDS.ios.interstitial = testIosAd;
  }
});
