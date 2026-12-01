/**
 * @jest-environment node
 */
// iOS Universal Links: the apple-app-site-association file must stay valid
// JSON, served as application/json at both paths Apple checks, and claim
// only bet links (docs/ios-universal-links.md).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const WELL_KNOWN = path.join(ROOT, 'public/.well-known/apple-app-site-association');
const ROOT_FILE = path.join(ROOT, 'public/apple-app-site-association');
const nextConfig = require('../next.config.js');
const capacitor = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));

const read = (file) => fs.readFileSync(file);
const aasa = () => JSON.parse(read(WELL_KNOWN).toString('utf8'));
const detail = () => aasa().applinks.details[0];

describe('apple-app-site-association', () => {
  test('both copies exist and are byte-identical', () => {
    expect(fs.existsSync(WELL_KNOWN)).toBe(true);
    expect(fs.existsSync(ROOT_FILE)).toBe(true);
    expect(read(WELL_KNOWN).equals(read(ROOT_FILE))).toBe(true);
  });

  test('parses as JSON with one applinks detail and no webcredentials', () => {
    const data = aasa();
    expect(Array.isArray(data.applinks.details)).toBe(true);
    expect(data.applinks.details).toHaveLength(1);
    expect(data.webcredentials).toBeUndefined();
  });

  test('app IDs are <TeamID>.<capacitor appId>', () => {
    const suffix = `.${capacitor.appId}`;
    expect(capacitor.appId).toBe('com.friendlybetting.app');
    const { appIDs, appID } = detail();
    expect(appIDs).toHaveLength(1);
    for (const id of [...appIDs, appID]) {
      expect(id.endsWith(suffix)).toBe(true);
      expect(id.slice(0, -suffix.length)).toBe('NY5NC6HV2T');
      expect(id).toBe('NY5NC6HV2T.com.friendlybetting.app');
    }
    expect(appID).toBe(appIDs[0]);
    for (const file of [WELL_KNOWN, ROOT_FILE]) {
      expect(read(file).toString('utf8')).not.toContain('TEAMID_PLACEHOLDER');
    }
  });

  test('components exclude the preview image first, then claim /b/* and /t/*', () => {
    const { components } = detail();
    const excluded = components.filter((c) => c.exclude === true).map((c) => c['/']);
    const included = components.filter((c) => !c.exclude).map((c) => c['/']);
    expect(excluded).toContain('/b/*/opengraph-image');
    expect(included).toEqual(['/b/*', '/t/*']);
    const firstInclude = components.findIndex((c) => !c.exclude);
    const lastExclude = components.map((c) => c.exclude === true).lastIndexOf(true);
    expect(lastExclude).toBeLessThan(firstInclude);
  });

  test('legacy paths match the components', () => {
    const { paths } = detail();
    expect(paths).toContain('NOT /b/*/opengraph-image');
    expect(paths.filter((p) => !p.startsWith('NOT '))).toEqual(['/b/*', '/t/*']);
    expect(paths.findIndex((p) => !p.startsWith('NOT ')))
      .toBeGreaterThan(paths.map((p) => p.startsWith('NOT ')).lastIndexOf(true));
  });

  test('next.config.js serves both paths as application/json', async () => {
    const rules = await nextConfig.headers();
    for (const source of ['/.well-known/apple-app-site-association', '/apple-app-site-association']) {
      const rule = rules.find((r) => r.source === source);
      expect(rule).toBeDefined();
      const contentType = rule.headers.find((h) => h.key.toLowerCase() === 'content-type');
      expect(contentType.value).toBe('application/json');
    }
  });

  test('no redirect catches either path', async () => {
    const redirects = await nextConfig.redirects();
    for (const r of redirects) {
      expect(r.source).not.toMatch(/well-known|apple-app-site-association/);
      expect(r.source.startsWith('/Friendly-Betting') || r.source === '/t/:code').toBe(true);
    }
  });

  // /t/ links redirect to /b/ on the web (next.config.js), but the app still
  // claims /t/* above, so an old tally link opens the app, which routes it
  // to /b/ itself (mobile/App.jsx).
  test('/t/* is still claimed while the web redirects /t/:code to /b/:code', async () => {
    const redirects = await nextConfig.redirects();
    expect(redirects).toContainEqual({ source: '/t/:code', destination: '/b/:code', permanent: true });
    expect(detail().paths).toContain('/t/*');
  });
});
