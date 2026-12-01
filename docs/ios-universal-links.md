# iOS Universal Links

Bet links on https://www.friendly-bets.com open the iOS app (bundle com.friendlybetting.app) when it is installed, and the website otherwise.

## What is served

The same apple-app-site-association file is served from two paths:

- https://www.friendly-bets.com/.well-known/apple-app-site-association
- https://www.friendly-bets.com/apple-app-site-association

The files live in public/.well-known/apple-app-site-association and public/apple-app-site-association and must stay byte-identical. The headers() entry in next.config.js serves both with Content-Type: application/json and Cache-Control: public, max-age=3600. They are served with HTTP 200 and no redirect. Only www serves them: the apex friendly-bets.com 308-redirects to www, and the app entitlement names www only.

Only these paths open the app, matching mobile/deepLinks.js:

- /b/{code}: the vote and invite page
- /t/{code}: the old tally link (result texts sent before /b/ became the one bet link). On the web it permanently redirects to /b/{code} with its query kept (next.config.js); in the app, mobile/App.jsx replaces it with /b/{code} the same way. Keep it here so those old links still open the app.

/b/{code}/opengraph-image is excluded so link previews keep loading the image from the web. Every other path stays on the web.

The file uses the modern applinks.details format (appIDs plus components) and also carries the legacy appID plus paths keys in the same entry for older iOS versions.

## Team ID

Done. The app ID is NY5NC6HV2T.com.friendlybetting.app (appIDs and appID) in both files.

src/appleAppSiteAssociation.test.js asserts that exact app ID, checks that neither file contains a leftover placeholder, checks the files match, and checks the suffix matches appId in capacitor.config.json. If either file changes, keep the two identical and deploy to Vercel.

## Already in place in the app

- ios/App/App/App.entitlements contains applinks:www.friendly-bets.com.
- ios/App/App/SceneDelegate.swift forwards scene(_:continue:) user activities to Capacitor through SceneDelegateProxy.
- mobile/NativeLifecycle.jsx listens for appUrlOpen and routes the URL through appPathFromUrl in mobile/deepLinks.js, which accepts /b/{code} and /t/{code} (the app then sends /t/ on to /b/).

## Verify

1. Check the headers on both paths. Each should return HTTP 200 with content-type: application/json and no location header:

   curl -I https://www.friendly-bets.com/.well-known/apple-app-site-association
   curl -I https://www.friendly-bets.com/apple-app-site-association

2. Check what Apple's CDN has cached. Devices fetch the file from this CDN, not from the site, so it can lag a deploy by up to a day or so:

   curl https://app-site-association.cdn-apple.com/a/v1/www.friendly-bets.com

3. On a device with a build signed by the real team, paste a bet link such as https://www.friendly-bets.com/b/{code} into Notes and tap it. It should open the app on that bet. Long-pressing the link should offer Open in Friendly Bets. A link to any other path should open Safari.
