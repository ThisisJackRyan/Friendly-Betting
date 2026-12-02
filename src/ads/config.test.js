import { AD_IDS, AD_LIMITS, GOOGLE_TEST_PUBLISHER, adsEnabled, placementLimits } from './config';

test("every ad ID is one of Google's public test IDs", () => {
  const ids = Object.values(AD_IDS).flatMap((platform) => Object.values(platform));
  expect(ids.length).toBeGreaterThanOrEqual(8);
  ids.forEach((id) => expect(id.startsWith(`${GOOGLE_TEST_PUBLISHER}`)).toBe(true));
  expect(GOOGLE_TEST_PUBLISHER).toBe('ca-app-pub-3940256099942544');
  expect(AD_IDS.ios.appId).toBe('ca-app-pub-3940256099942544~1458002511');
  expect(AD_IDS.android.appId).toBe('ca-app-pub-3940256099942544~3347511713');
  expect(AD_IDS.ios.interstitial).toBe('ca-app-pub-3940256099942544/4411468910');
  expect(AD_IDS.android.interstitial).toBe('ca-app-pub-3940256099942544/1033173712');
});

test('the native app IDs match the test IDs in config', () => {
  const fs = jest.requireActual('fs');
  const path = jest.requireActual('path');
  const root = path.join(__dirname, '..', '..');
  const plist = fs.readFileSync(path.join(root, 'ios/App/App/Info.plist'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  expect(plist).toMatch(new RegExp(`<key>GADApplicationIdentifier</key>\\s*<string>${AD_IDS.ios.appId}</string>`));
  expect(manifest).toContain(`android:value="${AD_IDS.android.appId}"`);
});

test('Info.plist: the ATT string is the final UX copy, and the SKAdNetwork list is well formed', () => {
  const fs = jest.requireActual('fs');
  const path = jest.requireActual('path');
  const plist = fs.readFileSync(path.join(__dirname, '..', '..', 'ios/App/App/Info.plist'), 'utf8');
  const att = plist.match(/<key>NSUserTrackingUsageDescription<\/key>\s*<string>([^<]*)<\/string>/);
  expect(att).not.toBeNull();
  expect(att[1]).toBe('This lets us show you ads that are more relevant to you.');
  expect(plist).not.toContain('TODO_UX_ATT');
  const block = plist.match(/<key>SKAdNetworkItems<\/key>\s*<array>([\s\S]*?)<\/array>/)[1];
  const entries = [...block.matchAll(/<dict>\s*<key>SKAdNetworkIdentifier<\/key>\s*<string>([^<]*)<\/string>\s*<\/dict>/g)].map((m) => m[1]);
  // Google's list (docs/ADS.md): Google's own ID plus its published buyers.
  expect(entries.length).toBe(50);
  expect(entries[0]).toBe('cstr6suwn9.skadnetwork');
  expect(new Set(entries).size).toBe(entries.length);
  entries.forEach((id) => expect(id).toMatch(/^[a-z0-9]{10}\.skadnetwork$/));
  expect(block.match(/<dict>/g)).toHaveLength(entries.length);
});

describe('adsEnabled(os)', () => {
  const saved = {
    ads: process.env.NEXT_PUBLIC_ADS_ENABLED,
    ios: process.env.NEXT_PUBLIC_IOS_ADS,
  };
  const restore = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  const setFlags = ({ ads, ios }) => {
    restore('NEXT_PUBLIC_ADS_ENABLED', ads);
    restore('NEXT_PUBLIC_IOS_ADS', ios);
  };
  afterEach(() => setFlags(saved));

  const PLATFORMS = ['web', 'android', 'ios', undefined, 'windows'];

  test('everything off with neither flag', () => {
    setFlags({});
    PLATFORMS.forEach((os) => expect(adsEnabled(os)).toBe(false));
  });

  test('NEXT_PUBLIC_ADS_ENABLED=1 turns every platform on, and only exactly "1"', () => {
    setFlags({ ads: '1' });
    PLATFORMS.forEach((os) => expect(adsEnabled(os)).toBe(true));
    setFlags({ ads: 'true' });
    PLATFORMS.forEach((os) => expect(adsEnabled(os)).toBe(false));
  });

  test('NEXT_PUBLIC_IOS_ADS=1 turns on iOS only: web, Android and unknown stay off', () => {
    setFlags({ ios: '1' });
    expect(adsEnabled('ios')).toBe(true);
    expect(adsEnabled('web')).toBe(false);
    expect(adsEnabled('android')).toBe(false);
    expect(adsEnabled()).toBe(false);
    expect(adsEnabled('windows')).toBe(false);
  });

  test('NEXT_PUBLIC_IOS_ADS anything but "1" leaves iOS off', () => {
    ['', '0', 'true'].forEach((ios) => {
      setFlags({ ios });
      expect(adsEnabled('ios')).toBe(false);
    });
  });
});

test('limits: 60 seconds between interstitials, 3 second timeout, preload kept 50 minutes, a default placement', () => {
  expect(AD_LIMITS.minIntervalMs).toBe(60000);
  expect(AD_LIMITS.timeoutMs).toBe(3000);
  expect(AD_LIMITS.preloadMaxAgeMs).toBe(50 * 60 * 1000);
  expect(AD_LIMITS.maxPerDay).toBe(4);
  expect(AD_LIMITS.placements.invite.maxPerSession).toBe(1);
  expect(AD_LIMITS.placements.settle.maxPerSession).toBe(1);
  expect(placementLimits('anything')).toBe(AD_LIMITS.placements.default);
});
