import { startAdsOnAppActive } from './adService';
import { adLog } from './adLog';
import { PRO_KNOWN_WAIT_MS, startAdsWhenProKnown } from './startAds';

jest.mock('./adLog', () => ({ adLog: jest.fn() }));
jest.mock('./adService', () => ({ startAdsOnAppActive: jest.fn(async () => {}) }));
jest.mock('../phone/entitlement', () => ({ isProEntitlement: () => false }));

test('a slow or offline entitlement read starts ads anyway after the wait', async () => {
  jest.useFakeTimers();
  const done = startAdsWhenProKnown();
  jest.advanceTimersByTime(PRO_KNOWN_WAIT_MS);
  await done;
  expect(startAdsOnAppActive).toHaveBeenCalledTimes(1);
  expect(adLog).toHaveBeenCalledWith('start: pro wait timed out');
  jest.useRealTimers();
});
