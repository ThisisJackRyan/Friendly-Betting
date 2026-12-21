import { startAdsOnAppActive } from './adService';
import { adLog } from './adLog';
import { AD_IDS } from './config';
import { isProEntitlement } from '../phone/entitlement';
import { __resetProForTests, noteProKnown, setProEntitlement } from './pro';
import { PRO_KNOWN_WAIT_MS, startAdsWhenProKnown } from './startAds';
import { restoreAdIds, useSampleAdIds } from './testing/sampleAdIds';

// Written for Google's sample IDs (test-ID behavior); the shipped iOS IDs are real.
useSampleAdIds();
afterAll(restoreAdIds);

jest.mock('./adLog', () => ({ adLog: jest.fn() }));
jest.mock('./adService', () => ({ startAdsOnAppActive: jest.fn(async () => {}) }));
jest.mock('../phone/entitlement', () => ({ isProEntitlement: jest.fn(() => false) }));

const flush = () => new Promise((resolve) => { jest.requireActual('timers').setImmediate(resolve); });
const testIosAd = AD_IDS.ios.interstitial;

beforeEach(() => {
  __resetProForTests();
  adLog.mockClear();
  startAdsOnAppActive.mockClear();
  isProEntitlement.mockReset().mockReturnValue(false);
});

afterEach(() => {
  jest.useRealTimers();
  AD_IDS.ios.interstitial = testIosAd;
});

describe('real IDs', () => {
  beforeEach(() => { AD_IDS.ios.interstitial = 'ca-app-pub-1111111111111111/2222222222'; });

  test('waits for the entitlement before starting ads, so a Pro cold start never inits the SDK', async () => {
    jest.useFakeTimers();
    const done = startAdsWhenProKnown();
    await Promise.resolve();
    jest.advanceTimersByTime(PRO_KNOWN_WAIT_MS - 1);
    await Promise.resolve();
    expect(startAdsOnAppActive).not.toHaveBeenCalled();
    noteProKnown();
    await done;
    expect(startAdsOnAppActive).toHaveBeenCalledTimes(1);
    expect(adLog).toHaveBeenCalledWith('start: pro known');
  });
});

describe('test IDs (Pro is ignored for native ads)', () => {
  test('starts ads right away, without waiting for the entitlement', async () => {
    await startAdsWhenProKnown();
    expect(startAdsOnAppActive).toHaveBeenCalledTimes(1);
    expect(adLog).toHaveBeenCalledWith('start: test ids, not waiting for pro');
    expect(adLog).not.toHaveBeenCalledWith('start: pro known');
  });

  test('logs the ignored Pro, plan only, once the entitlement is known', async () => {
    isProEntitlement.mockReturnValue(true);
    setProEntitlement({ plan: 'founder', founderNumber: 7, uid: 'u123' });
    await startAdsWhenProKnown();
    expect(startAdsOnAppActive).toHaveBeenCalledTimes(1);
    noteProKnown();
    await flush();
    expect(adLog).toHaveBeenCalledWith('start: pro true (plan founder) ignored: test ids');
    adLog.mock.calls.forEach(([line]) => expect(line).not.toMatch(/u123|uid|founderNumber/));
  });

  test('no ignored line for a non-Pro account', async () => {
    await startAdsWhenProKnown();
    noteProKnown();
    await flush();
    adLog.mock.calls.forEach(([line]) => expect(line).not.toContain('ignored'));
  });
});
