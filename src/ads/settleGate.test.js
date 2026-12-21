import { Capacitor } from '@capacitor/core';
import { AdMob } from '@capacitor-community/admob';
import { showHouseAd } from './HouseAd';
import { isPro } from './pro';
import { AD_IDS, AD_LIMITS, placementLimits } from './config';
import { __resetAdsForTests, canShowInterstitial, showInterstitial } from './adService';
import { capReason, notePause, noteResume, recordShow } from './caps';
import { SETTLE_PLACEMENT, canTrySettleAd, runSettleAd } from './settleGate';
import { INVITE_PLACEMENT } from './inviteGate';
import { restoreAdIds, useSampleAdIds } from './testing/sampleAdIds';

// Written for Google's sample IDs (test-ID behavior); the shipped iOS IDs are real.
useSampleAdIds();
afterAll(restoreAdIds);

// The settle gate (Pick the winner, before the picker opens) on top of the
// real ad service, with the plugin and house ad mocked.
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: jest.fn(() => false), getPlatform: jest.fn(() => 'web') },
}));

jest.mock('@capacitor-community/admob', () => ({
  AdMob: {
    requestConsentInfo: jest.fn(async () => ({ status: 'NOT_REQUIRED', canRequestAds: true })),
    showConsentForm: jest.fn(),
    initialize: jest.fn(),
    trackingAuthorizationStatus: jest.fn(),
    requestTrackingAuthorization: jest.fn(),
    prepareInterstitial: jest.fn(),
    showInterstitial: jest.fn(),
    addListener: jest.fn(),
  },
}));

jest.mock('./HouseAd', () => ({ showHouseAd: jest.fn() }));
jest.mock('./pro', () => ({ isPro: jest.fn(() => false) }));

const flag = process.env.NEXT_PUBLIC_ADS_ENABLED;
const flush = () => new Promise((resolve) => { jest.requireActual('timers').setImmediate(resolve); });

function onPlatform(os) {
  Capacitor.isNativePlatform.mockReturnValue(os !== 'web');
  Capacitor.getPlatform.mockReturnValue(os);
}

function gate() {
  const open = jest.fn();
  const showThanks = jest.fn();
  const done = runSettleAd({ open, showThanks });
  return { open, showThanks, done };
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_ADS_ENABLED = '1';
  jest.useRealTimers();
  __resetAdsForTests();
  localStorage.clear();
  onPlatform('web');
  isPro.mockReset().mockReturnValue(false);
  showHouseAd.mockReset().mockResolvedValue(undefined);
  Object.values(AdMob).forEach((fn) => fn.mockReset());
  AdMob.requestConsentInfo.mockResolvedValue({ status: 'NOT_REQUIRED', canRequestAds: true });
  AdMob.initialize.mockResolvedValue(undefined);
  AdMob.trackingAuthorizationStatus.mockResolvedValue({ status: 'authorized' });
  AdMob.addListener.mockResolvedValue({ remove: jest.fn() });
});

// A non-Google publisher, so ads treat the config as real IDs.
const testIosAd = AD_IDS.ios.interstitial;
const withRealIds = () => { AD_IDS.ios.interstitial = 'ca-app-pub-1111111111111111/2222222222'; };

afterEach(() => {
  AD_IDS.ios.interstitial = testIosAd;
  jest.useRealTimers();
  if (flag === undefined) delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  else process.env.NEXT_PUBLIC_ADS_ENABLED = flag;
});

test('the settle placement has its own caps: 1 per session, 3 per day', () => {
  expect(SETTLE_PLACEMENT).toBe('settle');
  expect(placementLimits('settle')).toBe(AD_LIMITS.placements.settle);
  expect(AD_LIMITS.placements.settle).toEqual({ maxPerSession: 1, maxPerDay: 3 });
});

test('the settle cap is counted apart from the invite cap; the interval is shared', () => {
  const start = new Date(2026, 9, 20, 9).getTime();
  recordShow(INVITE_PLACEMENT, start);
  const later = start + AD_LIMITS.minIntervalMs;
  expect(capReason(INVITE_PLACEMENT, later)).toBe('capped');
  expect(capReason(SETTLE_PLACEMENT, later)).toBe('');
  // Within the global minimum interval of any ad, settle waits too.
  expect(capReason(SETTLE_PLACEMENT, start + 1)).toBe('interval');

  __resetAdsForTests();
  recordShow(SETTLE_PLACEMENT, start);
  expect(capReason(SETTLE_PLACEMENT, later)).toBe('capped');
  expect(capReason(INVITE_PLACEMENT, later)).toBe('');
});

test('after a shown invite ad the settle ad can still show (past the interval), and vice versa', async () => {
  let clock = new Date(2026, 9, 20, 9).getTime();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    await expect(showInterstitial({ placement: INVITE_PLACEMENT })).resolves.toMatchObject({ shown: true });
    clock += AD_LIMITS.minIntervalMs;
    expect(canShowInterstitial(INVITE_PLACEMENT)).toBe(false);
    expect(canTrySettleAd()).toBe(true);
    const { open, showThanks, done } = gate();
    await flush();
    showThanks.mock.calls[0][0].proceed();
    await expect(done).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    clock += AD_LIMITS.minIntervalMs;
    expect(canTrySettleAd()).toBe(false);
  } finally {
    Date.now.mockRestore();
  }
});

const stored = () => JSON.parse(localStorage.getItem('fb.ads.caps.v1'));
const dayTotal = () => Object.values(stored().counts).reduce((sum, count) => sum + count, 0);

test('the global daily cap holds settle back even when settle itself is at 0', async () => {
  const start = new Date(2026, 9, 20, 9).getTime();
  const { maxPerDay } = placementLimits(INVITE_PLACEMENT);
  for (let i = 0; i < maxPerDay; i += 1) recordShow(INVITE_PLACEMENT, start + i * AD_LIMITS.minIntervalMs);
  recordShow('other', start + maxPerDay * AD_LIMITS.minIntervalMs);
  expect(stored().counts).toEqual({ invite: 3, other: 1 });
  expect(dayTotal()).toBe(AD_LIMITS.maxPerDay);
  const clock = start + 10 * AD_LIMITS.minIntervalMs;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    // Settle has no shows today and none this session, so only the global cap applies.
    expect(capReason(SETTLE_PLACEMENT, clock)).toBe('capped');
    expect(canTrySettleAd()).toBe(false);
    const { open, showThanks, done } = gate();
    expect(open).toHaveBeenCalledTimes(1);
    await expect(done).resolves.toBe(true);
    await flush();
    expect(showThanks).not.toHaveBeenCalled();
    expect(showHouseAd).not.toHaveBeenCalled();
    expect(stored().counts).toEqual({ invite: 3, other: 1 });
  } finally {
    Date.now.mockRestore();
  }
});

test('one under the global cap settle still shows past the interval, and then every placement is capped', async () => {
  const start = new Date(2026, 9, 20, 9).getTime();
  const { maxPerDay } = placementLimits(INVITE_PLACEMENT);
  for (let i = 0; i < maxPerDay; i += 1) recordShow(INVITE_PLACEMENT, start + i * AD_LIMITS.minIntervalMs);
  expect(dayTotal()).toBe(AD_LIMITS.maxPerDay - 1);
  let clock = start + maxPerDay * AD_LIMITS.minIntervalMs;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    expect(capReason(SETTLE_PLACEMENT, clock - 1)).toBe('interval');
    expect(canTrySettleAd()).toBe(true);
    const { open, showThanks, done } = gate();
    await flush();
    expect(showHouseAd).toHaveBeenCalledTimes(1);
    showThanks.mock.calls[0][0].proceed();
    await expect(done).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(stored().counts).toEqual({ invite: 3, settle: 1 });
    expect(dayTotal()).toBe(AD_LIMITS.maxPerDay);

    // A long background gap clears the session caps; the day's total still holds.
    notePause(clock);
    clock += AD_LIMITS.sessionGapMs;
    noteResume(clock);
    [INVITE_PLACEMENT, SETTLE_PLACEMENT, 'other', 'default'].forEach((placement) => {
      expect(capReason(placement, clock)).toBe('capped');
    });
    expect(canTrySettleAd()).toBe(false);
    const after = gate();
    expect(after.open).toHaveBeenCalledTimes(1);
    await expect(after.done).resolves.toBe(true);
    expect(showHouseAd).toHaveBeenCalledTimes(1);

    // A new day starts the count over.
    expect(capReason(SETTLE_PLACEMENT, new Date(2026, 9, 21, 9).getTime())).toBe('');
  } finally {
    Date.now.mockRestore();
  }
});

test('flag off: opens the picker synchronously, with no ad and no thank-you', async () => {
  delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  const { open, showThanks, done } = gate();
  expect(open).toHaveBeenCalledTimes(1);
  await expect(done).resolves.toBe(true);
  expect(showThanks).not.toHaveBeenCalled();
  expect(showHouseAd).not.toHaveBeenCalled();
});

test('Pro, real IDs: never touches the plugin, opens the picker synchronously', async () => {
  isPro.mockReturnValue(true);
  withRealIds();
  onPlatform('ios');
  expect(canTrySettleAd()).toBe(false);
  const { open, showThanks, done } = gate();
  expect(open).toHaveBeenCalledTimes(1);
  await done;
  await flush();
  expect(showThanks).not.toHaveBeenCalled();
  Object.values(AdMob).forEach((fn) => expect(fn).not.toHaveBeenCalled());
});

test('Pro with test IDs on web: no house ad, opens the picker synchronously', async () => {
  // The test-ID exception is native only; the web house ad always respects Pro.
  isPro.mockReturnValue(true);
  expect(canTrySettleAd()).toBe(false);
  expect(canShowInterstitial('settle')).toBe(false);
  const { open, showThanks, done } = gate();
  expect(open).toHaveBeenCalledTimes(1);
  await done;
  await flush();
  expect(showHouseAd).not.toHaveBeenCalled();
  expect(showThanks).not.toHaveBeenCalled();
});

test('a shown ad leads to the thank-you, and the picker waits for it', async () => {
  const { open, showThanks, done } = gate();
  expect(open).not.toHaveBeenCalled();
  await flush();
  expect(showHouseAd).toHaveBeenCalledTimes(1);
  expect(showThanks).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  const { proceed } = showThanks.mock.calls[0][0];
  proceed();
  proceed();
  expect(open).toHaveBeenCalledTimes(1);
  await expect(done).resolves.toBe(true);
  // One settle ad a session.
  expect(canTrySettleAd()).toBe(false);
});

test('timeout fails open: an ad that never loads opens the picker after 5 s, with no thank-you', async () => {
  jest.useFakeTimers();
  onPlatform('ios');
  AdMob.prepareInterstitial.mockImplementation(() => new Promise(() => {}));
  const { open, showThanks, done } = gate();
  await jest.advanceTimersByTimeAsync(AD_LIMITS.inFlightTimeoutMs - 1);
  expect(open).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  await expect(done).resolves.toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
  expect(showThanks).not.toHaveBeenCalled();
});

test.each([
  ['not-loaded', () => { onPlatform('android'); AdMob.prepareInterstitial.mockRejectedValue(new Error('no fill')); }],
  ['error', () => { showHouseAd.mockRejectedValue(new Error('mount')); }],
])('a %s skip opens the picker directly, with no thank-you', async (_reason, arrange) => {
  arrange();
  const { open, showThanks, done } = gate();
  await expect(done).resolves.toBe(true);
  expect(open).toHaveBeenCalledTimes(1);
  expect(showThanks).not.toHaveBeenCalled();
});

test('a thank-you that throws still opens the picker; a cancelled one never does', async () => {
  const open = jest.fn();
  await expect(runSettleAd({ open, showThanks: () => { throw new Error('boom'); } })).resolves.toBe(true);
  expect(open).toHaveBeenCalledTimes(1);

  __resetAdsForTests();
  const later = jest.fn();
  await expect(runSettleAd({ open: later, showThanks: ({ cancel }) => cancel() })).resolves.toBe(false);
  expect(later).not.toHaveBeenCalled();
});

describe('the iOS only flag (NEXT_PUBLIC_IOS_ADS=1, NEXT_PUBLIC_ADS_ENABLED unset)', () => {
  const iosFlag = process.env.NEXT_PUBLIC_IOS_ADS;
  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_ADS_ENABLED;
    process.env.NEXT_PUBLIC_IOS_ADS = '1';
  });
  afterEach(() => {
    if (iosFlag === undefined) delete process.env.NEXT_PUBLIC_IOS_ADS;
    else process.env.NEXT_PUBLIC_IOS_ADS = iosFlag;
  });

  test('iOS: the AdMob test ad, then the thank-you, then the picker', async () => {
    onPlatform('ios');
    AdMob.prepareInterstitial.mockResolvedValue({});
    const handlers = {};
    AdMob.addListener.mockImplementation(async (name, handler) => {
      handlers[name] = handler;
      return { remove: jest.fn() };
    });
    AdMob.showInterstitial.mockImplementation(async () => {
      setTimeout(() => handlers.interstitialAdDismissed?.(), 0);
    });
    expect(canTrySettleAd()).toBe(true);
    const { open, showThanks, done } = gate();
    expect(open).not.toHaveBeenCalled();
    for (let i = 0; i < 200 && !showThanks.mock.calls.length; i += 1) await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(AdMob.showInterstitial).toHaveBeenCalledTimes(1);
    expect(showThanks).toHaveBeenCalledTimes(1);
    showThanks.mock.calls[0][0].proceed();
    await expect(done).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  test.each(['android', 'web'])('%s: opens the picker synchronously, no ad', async (os) => {
    onPlatform(os);
    expect(canTrySettleAd()).toBe(false);
    const { open, showThanks, done } = gate();
    expect(open).toHaveBeenCalledTimes(1);
    await done;
    expect(showThanks).not.toHaveBeenCalled();
    expect(showHouseAd).not.toHaveBeenCalled();
    Object.values(AdMob).forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });
});
