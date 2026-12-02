import { canShowInterstitial, initAds, preloadInterstitial, showInterstitial, startAdsOnAppActive } from './adService';

// Its own file, so the plugin and HouseAd factories run only if something
// imports them. On the web with only the iOS flag, nothing may.
const mockLoaded = [];
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
}));
jest.mock('@capacitor-community/admob', () => {
  mockLoaded.push('admob');
  return { AdMob: {} };
});
jest.mock('@capacitor/app', () => {
  mockLoaded.push('app');
  return { App: {} };
});
jest.mock('./HouseAd', () => {
  mockLoaded.push('house');
  return { showHouseAd: jest.fn() };
});

const saved = { ads: process.env.NEXT_PUBLIC_ADS_ENABLED, ios: process.env.NEXT_PUBLIC_IOS_ADS };

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  process.env.NEXT_PUBLIC_IOS_ADS = '1';
});

afterEach(() => {
  if (saved.ads === undefined) delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  else process.env.NEXT_PUBLIC_ADS_ENABLED = saved.ads;
  if (saved.ios === undefined) delete process.env.NEXT_PUBLIC_IOS_ADS;
  else process.env.NEXT_PUBLIC_IOS_ADS = saved.ios;
});

test('web with only NEXT_PUBLIC_IOS_ADS skips synchronously and never imports the plugin', async () => {
  expect(canShowInterstitial('invite')).toBe(false);
  await expect(showInterstitial({ placement: 'invite' })).resolves.toEqual({ shown: false, skipped: true, reason: 'disabled' });
  await expect(initAds()).resolves.toEqual({ ok: false, canRequestAds: false });
  await startAdsOnAppActive();
  await expect(preloadInterstitial('invite')).resolves.toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockLoaded).toEqual([]);
});

test('web with NEXT_PUBLIC_ADS_ENABLED=1: preload still imports nothing', async () => {
  process.env.NEXT_PUBLIC_ADS_ENABLED = '1';
  await expect(preloadInterstitial('invite')).resolves.toBeUndefined();
  await expect(preloadInterstitial('settle')).resolves.toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockLoaded).toEqual([]);
});
