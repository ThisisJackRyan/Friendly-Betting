/**
 * @jest-environment node
 */
import { prepareDestination } from 'next/dist/shared/lib/router/utils/prepare-destination';

const nextConfig = require('../next.config');

// /b/{code} is the one bet link: old /t/{code} tally links redirect there for good.
describe('old tally links', () => {
  let redirects;
  beforeAll(async () => {
    redirects = await nextConfig.redirects();
  });

  test('/t/:code redirects permanently to /b/:code', () => {
    expect(redirects).toContainEqual({ source: '/t/:code', destination: '/b/:code', permanent: true });
  });

  test('the redirect keeps the query (?s=settled stays on the link)', () => {
    const rule = redirects.find((r) => r.source === '/t/:code');
    // The destination has no query of its own, so Next carries the request's over.
    expect(rule.destination).not.toContain('?');
    const { parsedDestination } = prepareDestination({
      appendParamsToQuery: false,
      destination: rule.destination,
      params: { code: 'abc123' },
      query: { s: 'settled' },
    });
    expect(parsedDestination.pathname).toBe('/b/abc123');
    expect(parsedDestination.query).toEqual({ s: 'settled' });
  });
});
