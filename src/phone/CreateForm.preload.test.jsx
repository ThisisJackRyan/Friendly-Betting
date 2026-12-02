import { render } from '@testing-library/react';
import CreateForm from './CreateForm';
import { navigation } from 'next/navigation';
import { Capacitor } from '@capacitor/core';

// Create on the real ad service: on the web, and on iOS with the flag off,
// mounting it never loads the ad plugin.
const mockLoaded = [];
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: jest.fn(() => false), getPlatform: jest.fn(() => 'web') },
}));
jest.mock('@capacitor-community/admob', () => {
  mockLoaded.push('admob');
  return { AdMob: {} };
});
jest.mock('../ads/HouseAd', () => {
  mockLoaded.push('house');
  return { showHouseAd: jest.fn() };
});
jest.mock('next/navigation');
jest.mock('next/link');
jest.mock('./api', () => ({ saveBet: jest.fn() }));
jest.mock('./identity', () => ({
  useIdentity: () => ({ uid: 'user-1', phoneNumber: '+15551234567', providerData: [{ providerId: 'phone' }] }),
  creatorName: () => 'Sam',
  rememberName: () => {},
  savedName: () => '',
}));

const saved = { ads: process.env.NEXT_PUBLIC_ADS_ENABLED, ios: process.env.NEXT_PUBLIC_IOS_ADS };

afterEach(() => {
  if (saved.ads === undefined) delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  else process.env.NEXT_PUBLIC_ADS_ENABLED = saved.ads;
  if (saved.ios === undefined) delete process.env.NEXT_PUBLIC_IOS_ADS;
  else process.env.NEXT_PUBLIC_IOS_ADS = saved.ios;
});

test.each([
  ['the web, with both flags on', 'web', { ads: '1', ios: '1' }],
  ['iOS with the flag off', 'ios', {}],
  ['Android with only the iOS flag', 'android', { ios: '1' }],
])('Create on %s preloads nothing', async (_name, os, flags) => {
  Capacitor.isNativePlatform.mockReturnValue(os !== 'web');
  Capacitor.getPlatform.mockReturnValue(os);
  delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  delete process.env.NEXT_PUBLIC_IOS_ADS;
  if (flags.ads) process.env.NEXT_PUBLIC_ADS_ENABLED = flags.ads;
  if (flags.ios) process.env.NEXT_PUBLIC_IOS_ADS = flags.ios;
  navigation.pathname = '/new';
  navigation.params = {};
  render(<CreateForm />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockLoaded).toEqual([]);
});
