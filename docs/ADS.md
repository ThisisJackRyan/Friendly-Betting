# Ads

Two placements are wired: `invite`, before the invite share on the tally (see
[Invite interstitial](#invite-interstitial)), and `settle`, on the creator's tap on Pick the
winner, before the winner picker opens (see [Settle interstitial](#settle-interstitial)).

On the web and Android, ads are off unless `NEXT_PUBLIC_ADS_ENABLED=1`. The iOS app shows
Google test interstitials by default: `npm run mobile:sync` builds with `NEXT_PUBLIC_IOS_ADS=1`
(see [Flags](#flags)). With ads off for a platform every flow there behaves exactly as it did
before ads. In the app the ad is loaded ahead of time (see [Preload](#preload)), so the tap
usually only has to present it.

## Release TODOs

None of these block merging the infrastructure. All of them block shipping ads.

- **TODO: decide on `NEXT_PUBLIC_IOS_ADS`.** It defaults on in the app build so TestFlight builds
  show test interstitials. Before an App Store release with real IDs, decide whether iOS ads stay
  on by default or go back to opt in (`NEXT_PUBLIC_IOS_ADS=0` for that build, or change the default
  in `mobile/vite.config.mjs` and `mobile/viteConfig.test.js`).
- **Done on iOS (Dec 21): real IDs.** `src/ads/config.js` has the Friendly Bets AdMob app
  (`ca-app-pub-9541225944350988~3637034542`) and its one interstitial unit
  (`ca-app-pub-9541225944350988/3605244956`), and `Info.plist` has the same app ID. Both
  placements share that unit. iOS banner and rewarded aren't used and stay Google's sample IDs.
  **Still TODO on Android:** create the Android app and interstitial unit, then swap them into
  `AD_IDS.android` and `AndroidManifest.xml`. `src/ads/config.test.js` checks the IDs and that the
  native files match config. Tests written for test-ID behavior put the sample IDs back with
  `src/ads/testing/sampleAdIds.js`.
  On a real device, add it in AdMob as a test device (Settings > Test devices) so tapping your
  own ads never counts as real clicks.

  Swapping real IDs into `AD_IDS` restores Pro no-ads automatically (`usingTestIds()` turns
  false). There is no separate flag. A store build that still has Google's test IDs in `AD_IDS`
  would show native ads to paying Pro members. A store build needs real IDs in `AD_IDS`, or ads off with
  `NEXT_PUBLIC_IOS_ADS=0`.
- **Done: ATT copy (UX).** `NSUserTrackingUsageDescription` in `Info.plist` is final and
  UX-approved: "This lets us show you ads that are more relevant to you." Apple shows it in the
  system tracking prompt, and `src/ads/config.test.js` asserts the exact sentence. The prompt
  order is wired: UMP first, then ATT only if the status is still `notDetermined` (see
  [Consent and ATT](#consent-and-att)). There is no pre-prompt screen.
- **Done: SKAdNetwork.** `SKAdNetworkItems` in `Info.plist` matches Google's list (50 IDs: Google
  plus its published third-party buyers), fetched 2026-11-16 from
  <https://developers.google.com/admob/ios/3p-skadnetworks> (page "Last updated: January 30, 2026"),
  which <https://developers.google.com/admob/ios/privacy/strategies> links to. That refresh added
  `97r2b46745`, `c3frkrj4fj`, `f38h382jlk`, `kbmxgpxpgc`, `klf5c3l5u5`, `wg4vff78zm` and dropped
  `pwa73g5rt2` (no longer on Google's list). No mediation partners are configured, so nothing else
  is listed. Re-check the page before each release; `src/ads/config.test.js` checks the count and
  the format, so update it with the list.
- **TODO: app-ads.txt.** The route is live; it needs Jack's publisher ID and the store listings.
  See [app-ads.txt](#app-adstxt) for the steps.
- **Done in code: consent (UMP).** `initAds()` asks UMP before anything else and only initializes
  AdMob and requests ads when `canRequestAds` is true (see [Consent and ATT](#consent-and-att)).
  The messages themselves are configured in AdMob, below.
- **Pro is wired.** `src/ads/pro.js` `isPro()` reads a cache that `src/phone/useEntitlement.js`
  fills from the signed-in user's `entitlements/{uid}` doc. With real IDs, a Pro member (legacy
  founder plans included) gets reason `pro` and never sees an ad. While every ID in `AD_IDS` is
  one of Google's test IDs (`usingTestIds()` in `src/ads/config.js`), Pro is ignored for native
  ads only, so a Pro or founder tester still sees test ads in the app. The test-ID exception is
  native only: the web house ad does not use `AD_IDS` and always respects Pro, so a web build with
  `NEXT_PUBLIC_ADS_ENABLED=1` never shows the house ad to a Pro member, even while `AD_IDS` are
  test IDs. Badges, entitlements and other Pro
  features are unchanged. Swapping real IDs into `AD_IDS` restores Pro no-ads automatically; there
  is no separate flag. Billing itself is still a TODO: see [docs/PRO.md](PRO.md).

### What Jack must do himself

None of this can be done from the repo.

1. **AdMob apps and units.** Create the iOS and Android apps and one interstitial unit each in
   AdMob, then swap the test IDs in `src/ads/config.js`, `Info.plist` and `AndroidManifest.xml`
   and update `src/ads/config.test.js` in the same change (see real IDs above). This also
   restores Pro no-ads automatically: until then Pro members see test ads.
2. **Consent messages in AdMob** (Privacy & messaging): create and publish the GDPR message
   (EEA, UK, Switzerland) and, if wanted, the US state regulations message for both apps.
   Optionally an IDFA explainer message for iOS: with it published, UMP shows the explainer and
   the ATT prompt itself, and the app's own ATT call sees the status already answered and stays
   quiet. **Until these messages exist and are published, the consent form may not appear**
   (`isConsentFormAvailable` is false); `canRequestAds` then follows Google's default for the
   user's region.
3. **App Store privacy labels** (App Store Connect > App Privacy): declare tracking, identifiers
   (device ID / IDFA), advertising data and the other data the Google Mobile Ads SDK collects
   (Google lists it for the SDK), and answer "Yes" to tracking if ATT can be granted.
4. **Google Play**: the Data safety form (advertising ID, the ads SDK's data) and the "Contains
   ads" declaration in the Play Console (App content).
5. **app-ads.txt** (see [app-ads.txt](#app-adstxt)): set the publisher ID and store listings.

## app-ads.txt

`GET /app-ads.txt` is served by `app/app-ads.txt/route.js` (body built in
`src/server/appAdsTxt.js`): status 200, `Content-Type: text/plain; charset=utf-8`, no auth, no
redirect, never the SPA or `not-found`. It reads the env on every request.

**Until a publisher ID is set** the body is:

```
# Friendly Bets has no authorized ad sellers yet.
placeholder.example.com, placeholder, DIRECT, placeholder
```

That is valid and authorizes nobody. The second line is the reserved placeholder record from the
IAB ads.txt v1.1 spec (section 3.2.1), which app-ads.txt follows: a file with no sellers should
carry it so crawlers can tell it from an error page (a comment-only or empty file is the
deprecated form). It is not a seller and has no publisher ID.

**Once a publisher ID is set** the body is exactly one line:

```
google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0
```

`f08c47fec0942fa0` is Google's certification authority ID, the same for every AdMob account.

The ID is read from these env vars, first valid one wins:

1. `ADMOB_PUBLISHER_ID` (server only; preferred)
2. `NEXT_PUBLIC_ADMOB_PUBLISHER_ID`

A value counts only if it is `pub-` plus 16 digits (surrounding spaces are trimmed, and the
`ca-app-pub-...` form the AdMob console shows is accepted). Anything else (empty, a typo, an app ID
with `~`, an ad unit ID with `/`, Google's test publisher `pub-3940256099942544`) is ignored, and
if neither var holds a valid ID the placeholder body is served. The route never invents an ID.

### Steps for Jack

1. In AdMob, open **Apps > View all apps > app-ads.txt > How to set up app-ads.txt** (or
   **Settings > Account information**) and copy the **Publisher ID** (`pub-` plus 16 digits).
   Only the `pub-...` part goes in the env var, not the whole snippet.
2. In Vercel, **Settings > Environment Variables**, add `ADMOB_PUBLISHER_ID` = that ID for
   **Production**. Redeploy production (env changes only apply to a new deployment).
3. Set the developer website to `https://www.friendly-bets.com` (the same host that serves
   `/app-ads.txt`) in both listings:
   - App Store Connect: the **Marketing URL** field of the app's App Store listing.
   - Play Console: **Store settings > Store listing contact details > Website**.
4. Verify after the deploy:

   ```sh
   curl -sI https://www.friendly-bets.com/app-ads.txt   # 200, content-type: text/plain; charset=utf-8
   curl -s  https://www.friendly-bets.com/app-ads.txt   # the google.com line (or the placeholder before step 2)
   curl -sIL https://friendly-bets.com/app-ads.txt      # apex: a redirect to www, then the same 200
   ```

   AdMob can take a day or more to crawl it (**Apps > View all apps > app-ads.txt** tab).

### The apex redirect

Crawlers drop the `www.` from the developer website (the spec excludes `www.` and `m.`), so they
request `https://friendly-bets.com/app-ads.txt`. The apex already redirects to
`www.friendly-bets.com` at the Vercel domain layer, path preserved (docs/DEVELOPMENT.md, Deploy on
Vercel), and both the spec and Google allow a redirect within the same root domain, including to
`www.`. So the apex request lands on this route.
There is deliberately no Next redirect for this path; do not add one. If the apex redirect is ever
changed, keep it path-preserving and on `friendly-bets.com`.

## Consent and ATT

Native only (`initAds()` returns at once on the web, with the flag off, and for Pro with real IDs, so none of
this runs there: no consent request, no form, no ATT, no SDK). Once per launch, in this order:

1. `AdMob.requestConsentInfo()` (Google UMP), every launch.
2. If `isConsentFormAvailable` and `status === 'REQUIRED'`: `AdMob.showConsentForm()`, and its
   result replaces the consent info.
3. If `canRequestAds` is false: stop. No ATT, no `initialize`, no ad request this launch;
   `showInterstitial` resolves reason `consent`.
4. iOS only: `trackingAuthorizationStatus()`, and `requestTrackingAuthorization()` only if it is
   still `notDetermined` (UMP's IDFA message may already have asked). Authorized, denied or
   restricted are never asked again.
5. `AdMob.initialize()`, then ads load as before.

**Time limits.** No init step may wait forever, because `initAds()` is memoized: a plugin call that
never answers would leave every later preload and show of the launch waiting on it (seen on an
iPhone as `show: timeout (init)` with no consent, ATT or initialize line).

The cause of that iPhone log was not a plugin call: `loadAdMob()` returned the AdMob plugin from an
async function. A Capacitor plugin is a Proxy that answers every property, `then` included, so the
promise treated it as a thenable and never settled, before any init step started. `loadAdMob()` now
resolves `{ AdMob }`. Never return a Capacitor plugin itself from an async function or a `.then`.

The time limits stay as a guard for a plugin call that never answers:

- The consent request (`requestConsentInfo`) gets `consentTimeoutMs` (6 s). A timeout counts as a
  consent error and uses the test-IDs fallback below. It never uses a prior yes: the late answer
  could say consent is now required, so with real IDs a timeout means no ads until the next try.
- ATT (the status check and the request) gets `attTimeoutMs` (10 s). With no answer, init goes on
  (`init: ATT no answer after ...`). The limit also runs while a real prompt is up; an answer after
  it (`init: ATT late answer ...`) applies from the next ad request on.
- `initialize()` gets `initializeTimeoutMs` (6 s). A timeout counts as a failed initialize.
- The consent form is not limited: once shown, it waits for the person.

`canRequestAds` is the only decision. When it is true the ad request is a normal one: the SDK
reads the stored consent (the TCF / US privacy strings UMP wrote) and serves personalized or
non-personalized ads by itself. Each successful UMP answer is stored in localStorage
(`fb.ads.consent.v1`: `canRequestAds` and a timestamp, nothing else).

If `requestConsentInfo` or `showConsentForm` throws, `initAds()` looks for a fallback:

- **Test IDs.** UMP is known to reject Google's sample app ID with "Publisher misconfiguration"
  (code 3) when there is no AdMob account; not yet confirmed on our device. The interstitial unit is a test unit, so init
  goes on (ATT, then `initialize`) and resolves `{ ok, canRequestAds: true, consent: 'error', npa: true }`.
- **Prior yes.** With real IDs, a stored `canRequestAds: true` from an earlier launch is honored the
  same way.
- **None.** Otherwise no ad is requested and the next `initAds()` (the next ad attempt) asks again.

With a fallback, `prepareInterstitial` gets `npa: true` (non-personalized). A failed ATT check is ignored
(non-personalized ads). A failed `initialize` after consent is not fatal: the ad is still tried,
and init retries next time. A `canRequestAds: false` answer is kept for the rest of the launch,
so the form is not put in front of every ad; the next launch asks again.

There is no in-app privacy options entry point (`showPrivacyOptionsForm`) yet. If the published
GDPR message needs one, it needs a settings row (and UX copy).

## Files

| File | What it does |
| --- | --- |
| `src/ads/config.js` | Test IDs, the env flag, frequency caps and timeouts. The only place to tune ads. |
| `src/ads/adService.js` | `showInterstitial`, `preloadInterstitial`, `initAds`, `__resetAdsForTests`. Picks a backend and keeps the one warm native ad. |
| `src/ads/caps.js` | Frequency caps (session, day, minimum interval). |
| `src/ads/HouseAd.jsx` | The web stand-in: a neutral full-screen overlay. |
| `src/ads/inviteGate.js` | `runInviteShare`: the ad, the thank-you, then the share, for every tally invite. |
| `src/ads/useInviteShare.jsx` | The React hook the tally uses; renders the thank-you. |
| `src/ads/settleGate.js` | `runSettleAd`: after a saved settle, the ad, the thank-you, then the reveal. |
| `src/ads/useSettleAd.jsx` | The React hook the tally's settle uses; renders the thank-you. |
| `src/ads/AdThanks.jsx` | The thank-you overlay after an ad was shown. |
| `src/ads/pro.js` | `isPro()`, synchronous, from the entitlement cache (`setProEntitlement`). See [docs/PRO.md](PRO.md). |

## Plugin

`@capacitor-community/admob` 8.2.1, the latest 8.x. Its only runtime peer dependency is
`@capacitor/core ^8.0.0`, which matches our Capacitor 8.5.2. It ships a `Package.swift`, so
`cap sync` adds it to `ios/App/CapApp-SPM/Package.swift` (no CocoaPods). It pulls in
Google Mobile Ads SDK 13.11.0 and UMP 3.1.x on iOS, and `play-services-ads` 25.4.x and UMP 4.0.0
on Android.

The plugin is loaded with `import()` on first use, only on a native platform, so the web build
never loads it.

## API

```js
import { showInterstitial, initAds } from '../ads/adService';

const { shown, skipped, reason } = await showInterstitial({ placement: 'settle' });
```

`canShowInterstitial(placement)` is the synchronous half: it runs the checks `showInterstitial`
makes before it starts (flag for this platform, Pro, busy, caps, interval) and returns `false` when the call would
skip right away. `true` does not promise an ad (the load can still time out or fail). Use it to
decide inside a click handler without an `await`. It never throws.

`showInterstitial({ placement })` resolves `{ shown, skipped, reason }` once the ad has been
closed, or as soon as it is skipped. It never rejects and never throws.

| reason | meaning |
| --- | --- |
| `shown` | An ad was on screen and has closed. Counted against the caps. |
| `disabled` | Ads are off for this platform: `adsEnabled(os)` in `src/ads/config.js` (see [Flags](#flags)). |
| `pro` | `isPro()` is true and the IDs are real. On native, never while `usingTestIds()` is true. On the web, always for Pro. |
| `busy` | Another interstitial is already in progress. |
| `capped` | This placement hit its per-session or per-day limit. |
| `interval` | Any interstitial was shown less than `minIntervalMs` ago. |
| `timeout` | The ad was not on screen within `timeoutMs` (3 s). |
| `consent` | Native only: UMP did not allow ad requests (`canRequestAds` false), or the consent request failed with no fallback (see [Consent and ATT](#consent-and-att)). No ad is requested. Not counted. |
| `not-loaded` | AdMob could not load an ad (no fill, network). |
| `error` | Anything else: plugin missing, show failed, house ad could not mount. |

Callers should continue their flow on any result. Only `shown` means the person saw an ad.

`initAds()` runs UMP consent, then (iOS, only if consent allows ads) the tracking prompt if the
status is still `notDetermined`, then `AdMob.initialize()` only if consent allows ads (see
[Consent and ATT](#consent-and-att)). It resolves `{ ok, canRequestAds }` (plus `consent: 'error', npa: true`
on a consent fallback) and never rejects. The promise is memoized; a failed consent request with
no fallback, or a failed init, resolves `ok: false` and is retried on the next call. It does nothing on the web, with the flag off, or for Pro
with real IDs (`{ ok: false, canRequestAds: false }`). The native app calls `startAdsWhenProKnown()`
(`src/ads/startAds.js`) at boot (`mobile/main.jsx`). With real IDs it waits until the entitlement has loaded
(or auth says nobody is signed in), at most 5 s, so a Pro member's cold start never inits the
SDK or sees the consent form or the ATT prompt. With test IDs Pro is ignored for native ads, so it does
not wait. Either way it then calls `startAdsOnAppActive()`, which runs `initAds()` once the
app is active, so the consent form, the ATT prompt and SDK startup stay out of the first ad's 3 s budget.
`showInterstitial` still calls `initAds()` as a backstop.

## Invite interstitial

Every invite share on the tally (`src/phone/TallyScreen.jsx`) goes through one flow,
`useInviteShare` / `runInviteShare` (`src/ads/inviteGate.js`): the Text the crew button and the
one-time share sheet right after Create. The result texts (`ResultActions`) do not.

1. `canShowInterstitial('invite')`. If false (flag off, Pro, capped, too soon, busy), the share
   runs at once, synchronously, inside the same click.
2. Otherwise `await showInterstitial({ placement: 'invite' })`. Any skip (`timeout`, `error`,
   `not-loaded`, ...) or a throw goes straight to the share, with no thank-you.
3. Only when `shown` is true: the thank-you overlay (`AdThanks`), "Thanks for watching. That keeps
   Friendly free." It is fixed position on `document.body` (no layout shift), respects the
   safe-area insets, continues on a tap anywhere, and its button (at least 44 pt) reuses the
   "Text the crew" label, so there is no new copy besides that line.
4. Then the same share as before: `formatInvite` text, and `shareMessage` (share sheet, then
   `sms:`, the clipboard, then the manual copy) for the button, or `openShareSheet` (the sheet
   only, never a fallback) for the share after Create. With no share sheet at all, the share
   after Create does nothing, as before, and no ad is tried.

If the tally unmounts while the ad or thank-you is up, nothing is shared, including after a
skip or timeout that lands once the tally is gone.

Caps: `placements.invite` is 1 per session, 3 per day, plus the global 60 second interval.

### The web user-gesture problem

`navigator.share` (iOS Safari especially) needs transient user activation, and waiting on an
ad spends the tap that started the share. So:

- **Skipped up front** (the default, flag off): `canShowInterstitial` is synchronous, so
  `shareMessage` reaches `navigator.share` inside the original click. Nothing changes.
- **Native app** (Capacitor Share): no gesture rule. `src/phone/share.js` uses `Share.share`
  from `@capacitor/share` whenever `isNativeApp()`, never `navigator.share`, so the share after an
  awaited ad still opens. The thank-you continues by itself after 1.5 s (or on a tap) and the
  share opens.
- **Web, ad shown** (with or without `navigator.share`): the thank-you stays up until it is
  tapped (no auto-continue), and the share runs synchronously inside that tap's click handler,
  so the sheet, `sms:` or the clipboard write (which desktop Firefox and Safari refuse without
  a gesture) has a fresh gesture.
- **Ad tried but skipped on the web** (timeout, no fill, error): the share runs after the await.
  The browser may refuse `navigator.share` by then; `shareMessage` then falls back to `sms:`,
  the clipboard or the manual copy like any refused sheet, and `openShareSheet` (after Create)
  shows nothing, the button stays.

## Settle interstitial

The settle ad runs on the creator's tap on **Pick the winner** (`startSettling` in
`src/phone/useCreatorTools.jsx`), before the winner picker opens. On the bet page that is the
row in the Manage bet sheet while picks are open (the row sends the sheet away and calls
`startSettling` in the same click, so the tap still counts as the user gesture; the scrim stays up
until the picker slides in), or the green
button once picks stop. That is the natural transition
into settling, and it keeps the ad out of the way of Settle & notify, the reveal and the 30s Undo
(docs/UNDO-CALL-OFF.md), which behave exactly as they did before ads. It used to run after the
save, but a fresh settle always has Undo and skipped it, so in practice it never showed.

`useCreatorTools` (the tally and the bet page) uses `useSettleAd` / `runSettleAd`
(`src/ads/settleGate.js`):

1. `canShowInterstitial('settle')` at the tap, a read of the caps that counts nothing. If false
   (ads off for this platform, Pro, capped, too soon, busy), the picker opens synchronously, inside
   the tap, exactly as before ads.
2. Otherwise `await showInterstitial({ placement: 'settle' })`. Pick the winner and the other open
   bet actions (Text the crew, Wanna vote?, Manage bet and its rows, Stop voting, close time, Call off) are inert until it
   ends, and a second tap is ignored. Any skip (`timeout` after 3 s, `error`, `not-loaded`, ...)
   or a throw opens the picker, with no thank-you.
3. Only when `shown` is true: the same `AdThanks` overlay and line. No share follows, so there
   is no gesture rule: it continues by itself after 1.5 s, or on a tap, on every platform.
   It has no button text (there is no existing neutral label to reuse, and no new copy): a
   transparent control covers the whole layer, named by the thank-you line, so it takes focus
   and Enter or Space as well as a tap anywhere.
4. Then the picker opens. After a thank-you, focus goes to the first winner choice, unless the
   person has put it somewhere else.

The ad never blocks the settle and never opens the picker over something else: if the tally
unmounts during the ad or the thank-you, nothing more happens (the thank-you's timer is
cleared), and if the bet stops being settleable meanwhile (settled or called off in another tab),
the picker does not open. Only the creator ever reaches it (`canSettleBet`); bettors on the
vote and bet pages never call the ad service (`src/phone/VoteScreen.creator.test.jsx`).

Settle & notify (`confirmSettle`) has no ad at all: the save, the result texts request, the reveal
and the Undo countdown run as they did before ads. Share the result (`ResultActions`) is untouched:
the ad flow never calls it, and on the web it still opens only from the person's own tap.

Caps: `placements.settle` is 1 per session, 3 per day, counted apart from `invite`. The global
60 second interval still applies across both, so an invite ad less than a minute ago skips the
settle ad, and so does the global `maxPerDay` of 4 ads a day across all placements.

Tests: `src/ads/settleGate.test.js` (the gate on the real ad service), and
`src/phone/TallyScreen.settleAd.test.jsx` (the picker with no ad, after a shown ad, after skips,
timeouts and throws, double taps, unmount, and Settle & notify never calling the ad service).

## Preload

Native only. `preloadInterstitial(placement)` loads the interstitial ahead of the tap, so
`showInterstitial` only has to present it.

**One shared slot.** Both placements use the same interstitial ad unit, and the plugin keeps one
prepared ad per ad unit (a second `prepareInterstitial` for the same unit replaces the first, and
`showInterstitial` with no `adId` shows the last one prepared). So there is one warm ad at a time,
for whichever placement shows next, tracked in `adService.js` as a load in flight or a loaded ad
with its `loadedAt`.

**When it preloads.** Creators only:

- Create (`src/phone/CreateForm.jsx`), once on mount, for `invite`: the share sheet after Create
  may open with the invite ad.
- The creator's own bet page (`useCreatorTools`: the bet page and the tally), once per bet code,
  only when `canSettleBet` is true and the bet is not settled or called off (open, or picks
  closed). Right after Create (or Run it back, which arrives the same way) it asks for `invite`
  while that placement may still show, otherwise `settle`. Usually Create's ad is still loaded
  or loading, so this does nothing.

Bettors, the vote page for anyone but the creator, the web, Pro (with real IDs) and a platform with the flag
off never preload.

**When it does nothing.** It returns at once, with no plugin import, on the web or an unknown
platform, when `canShowInterstitial(placement)` is false (flag off, Pro, busy, capped, too soon
after the last ad), or when the slot already holds a fresh ad or a load in flight. Without
consent nothing is requested.

**Before init.** A preload never starts `initAds()` (so it never brings up the consent form or
starts the SDK by itself). On a cold launch app start waits up to 5 s for the entitlement before
it inits, and a failed initialize or a consent error with no fallback resets init, so Create's
mount preload can arrive with no init running. It is then queued: one slot, latest placement
wins. When the next `initAds()` (from app start or any caller) resolves with `canRequestAds`, the
queued preload runs once, if `canShowInterstitial(placement)` still allows it and the slot is
empty. A show clears the queue. It never records a show, never counts against
a cap and never sets `busy`. It never throws or rejects, and a failure is silent.

**The show.** `showInterstitial` takes the slot: a load in flight is awaited inside
`inFlightTimeoutMs` (see [Timeouts](#timeouts)); a loaded ad goes straight to `showInterstitial`; an empty slot loads on demand, as
before preload. After any show attempt the slot is empty (the plugin drops the ad once it is
dismissed or fails to present), so the next preload loads a new one. A load that finishes after
a show timed out stays in the slot for the next show.

**Staleness.** AdMob ads expire after about an hour, so a loaded ad older than
`preloadMaxAgeMs` (50 min) is dropped and loaded again by the next preload or show.

**Limits.** One ad at a time, so a preload for one placement serves the other too. The first
show after a cold start with no preload (or after a failed one) still loads on demand, within
5 s on native (see [Timeouts](#timeouts)). A placement that is capped or inside the interval is not preloaded. A failed load is not
retried until the next preload or show.

## Backends

1. **Disabled**: ads off for this platform, or Pro with real IDs. Resolves immediately, touches nothing.
2. **Native** (`Capacitor.isNativePlatform()`): `initAds()` (consent, ATT, init), then, only if
   `canRequestAds`, the preloaded ad or else `prepareInterstitial` with the platform's
   interstitial unit (see [Preload](#preload)), listeners for
   dismissed and failed-to-show, then `showInterstitial`. Resolves `shown` when the ad is
   dismissed. No consent is `consent`, with no ad request. If `initialize` fails after consent, it
   still tries to load the ad (fail open); a load failure is then `not-loaded`.
3. **Web**: mounts `HouseAd` on its own React root at the end of `<body>`. Fixed position, so the
   page under it does not shift. Respects safe-area insets, a 44 pt close button, Escape closes.
   While it is up the app root (`#root`, `#__next` or `.app-frame`) is `inert`; on close focus
   returns to where it was. Resolves `shown` when closed.

### Timeouts

- `timeoutMs` (3000) covers everything up to the ad being on screen: plugin import, consent
  (and its form, when `showInterstitial` is the first to run it), ATT, init, load and present.
  With a preloaded ad that is only the present. Native uses it only when a warm ad is already
  loaded at tap time; web always uses it.
- `inFlightTimeoutMs` (5000) replaces it on native whenever no warm ad is loaded at tap time: a
  preload still loading, or no preload at all, including a tap before init has started. That
  covers the first ad of a launch, and 5 s was the product timeout before preload.
- A consent form left open past it skips that ad as `timeout`; the answer still applies to the
  next one. Past it the call resolves `timeout`, and a load that finishes later is
  not shown (it stays preloaded for the next show). A timeout never blocks the share or the
  picker: both run on any skip.
- Once a native ad is on screen there is no 3 s limit (people watch ads longer than that).
  `dismissTimeoutMs` (2 min) is a safety net in case the dismiss event never arrives.
- The house ad closes itself after `houseAdAutoCloseMs` (10 s) and resolves `shown`, so a flow
  never waits on a web overlay forever.

Known edge: if the timeout fires while the native `showInterstitial` call is already in flight,
the ad can still appear after the caller moved on. It is not counted.

## Frequency caps

Set in `AD_LIMITS` in `src/ads/config.js`:

- `placements.<name>.maxPerSession` / `maxPerDay`. Unknown placements use `placements.default`
  (2 per session, 4 per day). Each placement is counted on its own.
- `maxPerDay` (4) caps the sum of all placements' shows for the day, on top of the above.
- `minIntervalMs` (60 s) applies across all placements.
- `sessionGapMs` (30 min): the native app process lives for days, so a resume after at least
  this long in the background starts a new session. A new calendar day does too.

Only successful shows count. Per-day counts and the last show time live in localStorage under
`fb.ads.caps.v1` (the local calendar day; a new day starts at zero). Session counts and a copy
of the last show time live in memory, so the caps still hold for the session when storage is
unavailable or throws.

## Flags

`adsEnabled(os)` in `src/ads/config.js` decides per platform. The ad service passes the running
platform (`'ios'`, `'android'` or `'web'`; anything else counts as `'web'`).

| Platform | On when |
| --- | --- |
| web | `NEXT_PUBLIC_ADS_ENABLED=1` |
| android | `NEXT_PUBLIC_ADS_ENABLED=1` |
| ios | `NEXT_PUBLIC_ADS_ENABLED=1` or `NEXT_PUBLIC_IOS_ADS=1` |

- `NEXT_PUBLIC_ADS_ENABLED=1` turns ads on everywhere. Same wiring as `NEXT_PUBLIC_RESULT_TEXTS`:
  Next inlines it for the web, and `mobile/vite.config.mjs` defines it for the app from the shell
  or repo-root `.env*` files (the shell wins). Unset by default.
- `NEXT_PUBLIC_IOS_ADS` exists because `dist-mobile` is one bundle that `cap sync` copies into
  both the iOS and Android projects, so a build flag alone cannot turn on iOS only; the platform
  check happens at run time. `mobile/vite.config.mjs` defines it as `"1"` when the env leaves it
  unset or sets it to exactly `1`, and as `""` for any other value (`0`, empty, `false`, ...). So a
  plain `npm run mobile:sync` turns on iOS test ads, and `NEXT_PUBLIC_IOS_ADS=0 npm run mobile:sync`
  turns them off. The Next web build never defines it, so it is always off on the web, and Android
  ignores it.
- A store build with Google's test IDs still in `AD_IDS` would show ads to paying Pro members,
  because Pro is ignored for native ads while every ID is a test ID. Build it with real IDs in `AD_IDS`,
  or with `NEXT_PUBLIC_IOS_ADS=0`.
- On the web with only `NEXT_PUBLIC_IOS_ADS`, the skip is synchronous (`disabled`), so the plugin
  and the house ad are never imported and Text the crew still shares inside the click.

## Test IDs

From Google's sample ad units (they always serve test ads, safe to click). The iOS app now
ships real IDs; these are still the Android IDs and what the tests use:

| | iOS | Android |
| --- | --- | --- |
| App ID | `ca-app-pub-3940256099942544~1458002511` | `ca-app-pub-3940256099942544~3347511713` |
| Interstitial | `ca-app-pub-3940256099942544/4411468910` | `ca-app-pub-3940256099942544/1033173712` |
| Banner | `ca-app-pub-3940256099942544/2934735716` | `ca-app-pub-3940256099942544/6300978111` |
| Rewarded | `ca-app-pub-3940256099942544/1712485313` | `ca-app-pub-3940256099942544/5224354917` |

`prepareInterstitial` is never passed `isTesting`: on iOS the plugin then swaps in its hard coded
test unit, Google's Android interstitial, which may not load on iOS. The configured test unit is
passed as is, and `showInterstitial` gets the same `adId`.

## Debug logs

In the native app (never on the web) `src/ads/adLog.js` writes `[ads] ...` lines to the console
(Xcode, or Safari Web Inspector on the device): app start, consent status or consent error and
fallback, ATT before and after, initialize, each preload and load, each gate decision, the show
result and dismiss, and the invite gate. Filter the console on `[ads]`. No personal data is logged.

- `start: pro known` or `start: pro wait timed out`: whether app start heard the entitlement.
- `start: platform ios, enabled true, pro true (plan founder)`: the plan string only, for Pro.
- `start: platform ios, enabled true, pro true (plan founder) ignored: test ids`: Pro, but ads
  still run because `AD_IDS` are Google's test IDs. The gate adds the same note:
  `gate invite: show-attempt, pro true (plan founder) ignored: test ids`.
- `start: test ids, not waiting for pro`: app start did not wait for the entitlement. Once it is
  known and Pro, `start: pro true (plan founder) ignored: test ids` follows.
- `preload invite: queued until init`, then `preload invite: running queued` when it fires.
- `show: timeout (init|load|present) after 5000ms`: the stage the show was waiting on, and the
  wait it used.

Capacitor only forwards JS console lines to the Xcode console in Debug builds (`loggingBehavior`
defaults to `debug`), so run a Debug build from Xcode on the device to see them. A TestFlight
(Release) build does not print them. The plugin's own native lines ("Interstitial ad failed to
load with error ...") still show in a Release build via Console.app.

## How to test

- Unit tests: `npx jest src/ads` (mocked plugin, fake timers).
- Unit tests for the invite and settle flows: `npx jest src/ads src/phone/TallyScreen`.
- E2E: `CI=1 npm run test:mobile` covers the invite with ads off, with ads on (house ad, then the
  thank-you, then the share from its tap) and skipped, and the settle with ads off, with ads on
  (house ad on Pick the winner, thank-you, picker, then a settle with no ad and the full 30s Undo),
  a no-Undo settle with no ad after Settle & notify, and skipped (capped). The e2e swaps in
  `src/ads/config.js` with ads on in the browser; the dev server itself is the web, where ads stay off.
- Screenshots: `npm run screenshots -- house-ad.png thank-you.png --copy-to=<dir>`, and for the
  settle ad `settle-house-ad.png settle-thank-you.png settle-picker-after-ad.png`.
- Web: `NEXT_PUBLIC_ADS_ENABLED=1 npm run dev`, open a tally you made, tap Text the crew. Expect
  the house ad overlay (closes on the button, Escape, or after 10 s), then the thank-you; tap it
  to share.
- iOS app: `npm run mobile:sync` (iOS test ads are on by default), open Xcode, run on a device or
  simulator (or ship it to TestFlight), and tap Text the crew on a bet you made, or Pick the winner.
  Android needs `NEXT_PUBLIC_ADS_ENABLED=1 npm run mobile:sync` and Android Studio. Expect the consent form if a GDPR
  message is published and the device is in (or debug-set to) the EEA/UK, then the ATT prompt on
  first run (iOS), then a Google "Test Ad" interstitial. Reset ATT with Settings > Privacy >
  Tracking, or by deleting the app; reset consent by deleting the app. The plugin's
  `resetConsentInfo()` and debug geography (`requestConsentInfo({ debugGeography, testDeviceIdentifiers })`)
  are for local testing only and are not wired.
- A second ad needs at least 60 s after the first (`minIntervalMs`), and each placement shows
  once per session. Clear caps between tries: `localStorage.removeItem('fb.ads.caps.v1')` and reload.

## Native build notes

- iOS: Xcode resolves the new SPM dependencies (Google Mobile Ads, UMP) on the next open or
  build (File > Packages > Resolve Package Versions if it does not). No `pod install`.
- Android: the plugin applies its own Kotlin Gradle plugin. The first Gradle sync downloads
  `play-services-ads`.
- `Info.plist` carries `GADApplicationIdentifier`, `NSUserTrackingUsageDescription`
  (UX's final ATT sentence, see Release TODOs) and `SKAdNetworkItems`. UMP needs no extra plist or manifest
  keys. The Android manifest carries the AdMob application ID `meta-data`.
  The Google Mobile Ads SDK crashes at launch if the app ID is missing, so keep these in sync
  with config.
