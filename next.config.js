/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The link preview card reads these at request time (src/server/previewCard.js),
  // so the route's serverless bundle must carry them.
  outputFileTracingIncludes: {
    '/b/[code]/opengraph-image': [
      './node_modules/@fontsource/manrope/files/manrope-latin-800-normal.woff',
      './node_modules/@fontsource/manrope/files/manrope-latin-600-normal.woff',
      './app/icon.svg',
    ],
  },
  // iOS Universal Links: Apple fetches this extensionless file and needs it
  // served as JSON (docs/ios-universal-links.md).
  async headers() {
    const aasaHeaders = [
      { key: 'Content-Type', value: 'application/json' },
      { key: 'Cache-Control', value: 'public, max-age=3600' },
    ];
    return [
      { source: '/.well-known/apple-app-site-association', headers: aasaHeaders },
      { source: '/apple-app-site-association', headers: aasaHeaders },
    ];
  },
  async redirects() {
    return [
      // /b/{code} is the one bet link. Old tally links (result texts sent
      // before the switch, shared /t/ URLs) land there. Next passes the
      // request's query through to the destination, so /t/x?s=settled goes
      // to /b/x?s=settled. /t/* stays in the AASA files and the Android
      // manifest so the app still opens those links (mobile/deepLinks.js).
      {
        source: '/t/:code',
        destination: '/b/:code',
        permanent: true,
      },
      {
        source: '/Friendly-Betting',
        destination: '/',
        permanent: false,
      },
      {
        source: '/Friendly-Betting/:path*',
        destination: '/:path*',
        permanent: false,
      },
    ];
  },
};

module.exports = nextConfig;
