import {
  EARLY_ACCESS_TYPES,
  PRO_COPY,
  proEarlyTypesEnabled,
  proPaywallEnabled,
  DEFAULT_PRIVACY_URL,
  DEFAULT_TERMS_URL,
  proPrivacyUrl,
  proTermsUrl,
} from './proConfig';

const FLAGS = ['NEXT_PUBLIC_PRO_PAYWALL', 'NEXT_PUBLIC_PRO_EARLY_TYPES'];
const saved = Object.fromEntries(FLAGS.map((flag) => [flag, process.env[flag]]));

afterEach(() => {
  FLAGS.forEach((flag) => {
    if (saved[flag] === undefined) delete process.env[flag];
    else process.env[flag] = saved[flag];
  });
});

test('the copy is built from the pricing, in the spec’s words', () => {
  expect(PRO_COPY.proPrice).toBe('$3/mo');
  expect(PRO_COPY.proNote).toBe('Billed monthly. Cancel anytime.');
  expect(PRO_COPY.finePrint).toBe('Pro renews at $3/mo until you cancel in Settings.');
});

test('no Pro copy has an em dash, a TODO or a straight apostrophe', () => {
  const strings = Object.values(PRO_COPY).flat();
  strings.forEach((text) => {
    expect(text).not.toMatch(/—|TODO|'/);
  });
});

test('Terms and Privacy URLs: each its own, the live pages when unset or blank', () => {
  const saved = [process.env.NEXT_PUBLIC_TERMS_URL, process.env.NEXT_PUBLIC_PRIVACY_URL];
  delete process.env.NEXT_PUBLIC_TERMS_URL;
  delete process.env.NEXT_PUBLIC_PRIVACY_URL;
  expect([proTermsUrl(), proPrivacyUrl()]).toEqual([
    'https://www.friendly-bets.com/terms',
    'https://www.friendly-bets.com/privacy',
  ]);
  expect([DEFAULT_TERMS_URL, DEFAULT_PRIVACY_URL]).toEqual([proTermsUrl(), proPrivacyUrl()]);
  process.env.NEXT_PUBLIC_TERMS_URL = ' https://example.com/terms ';
  process.env.NEXT_PUBLIC_PRIVACY_URL = '  ';
  expect([proTermsUrl(), proPrivacyUrl()]).toEqual(['https://example.com/terms', DEFAULT_PRIVACY_URL]);
  [process.env.NEXT_PUBLIC_TERMS_URL, process.env.NEXT_PUBLIC_PRIVACY_URL] = saved;
  if (saved[0] === undefined) delete process.env.NEXT_PUBLIC_TERMS_URL;
  if (saved[1] === undefined) delete process.env.NEXT_PUBLIC_PRIVACY_URL;
});

test('every flag is off by default and on only for "1"', () => {
  FLAGS.forEach((flag) => delete process.env[flag]);
  expect([proPaywallEnabled(), proEarlyTypesEnabled()]).toEqual([false, false]);
  FLAGS.forEach((flag) => { process.env[flag] = 'true'; });
  expect([proPaywallEnabled(), proEarlyTypesEnabled()]).toEqual([false, false]);
  FLAGS.forEach((flag) => { process.env[flag] = '1'; });
  expect([proPaywallEnabled(), proEarlyTypesEnabled()]).toEqual([true, true]);
});

test('no real early-access types ship yet', () => {
  expect(EARLY_ACCESS_TYPES).toEqual([]);
});
