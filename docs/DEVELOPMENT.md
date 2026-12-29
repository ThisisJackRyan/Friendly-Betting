# Developing Friendly

Everything technical about Friendly Betting lives here. The [README](../README.md) is the product page.

Friends-only wagers. Create a bet, text a short vote link (`/b/[code]`), watch the live tally, then close and settle. Three bet types: Money Line, Over-Under, and Prop.

Responsive clubhouse design: bottom navigation on phones, a sidebar and header from 768px, and focused creation, verification, and voting screens. My bets includes status filters, search, and summaries based on your saved bets. The home-page example is illustrative; it is never saved to Firebase.

Bets are stored in the existing Firebase project (`friendly-betting-fb47e`) and read and written from the browser through `src/phone/api.js`. Names and a fallback id stay in `localStorage` on this device. The only server code is a few Next.js API routes (see [API routes](#api-routes)) that use the Firebase Admin SDK for private result-text numbers, creator deletes and, with the Pro paywall on, bet creates. The app works without them configured.

## Run locally

Requires Node.js 22.12 or newer (`engines` in `package.json`; Vercel reads it) for the shared web and Capacitor 8 toolchain. `.nvmrc` pins Node 22 for local `nvm use`.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Core loop: Create → the bet page `/b/[code]` (share sheet opens once, Text the crew) → friends open the same `/b/[code]` link → vote → the live tally with names on that page → the creator picks the winner there.

`/b/[code]` is the one bet link. Voters pick, then see the live tally with names. The creator gets the tally's tools on the same page (`src/phone/useCreatorTools.jsx`, shared with the legacy `/Bet/:collection/:id` tally): Text the crew, Pick the winner, Stop voting, Call off, the close time and Undo. On `/b/` (`manage: true`) the page keeps Text the crew and a `Manage bet` button; Pick the winner (while picks are open), the close time, Stop voting, Reopen voting and Call off sit in the Manage bet sheet. The menu and every step (the close time, Stop voting, Call off, Who won) share one bottom sheet, `src/phone/BottomSheet.jsx`: every change of step moves the same way, the sheet slides out and comes back in with the next step while the scrim stays up. Its height eases only when content changes within a step. Settle & notify is the one step that ends in a new page: the sheet grows over the page (`become`), the page changes behind it, and the result card glides from the sheet to its place on the winner page. The Account sheet (with its Log out? step) and every confirm (`ConfirmDialog.jsx`: Delete bet, Delete account, Hide bets) use the same component: a sheet up to 767px, a centered dialog from 768px. Once picks stop, Pick the winner is the green button over Manage bet. A settled bet keeps the same two-button layout for everyone (`src/phone/ResultActions.jsx`): Share the result, and `More`, a menu in the same bottom sheet with Share as image, the creator's Run it back, and Start a bet after a loss. With only one of those, it is the outlined button itself. The creator's Undo sits last while its 30s run. Old `/t/[code]` links permanently redirect to `/b/[code]` with their query kept (`next.config.js`; `mobile/App.jsx` in the app).

### Scripts and checks

```bash
npm test                 # Jest unit/component tests (mocked Firebase)
npm run test:rules       # Firestore rules tests against the local emulator
npm run test:mobile      # Playwright phone/Android smoke checks on the app preview
npm run build            # next build
npm run mobile:build     # Vite build of the native app bundle
npm run screenshots      # regenerate docs/screenshots (see below)
```

`npm run test:rules` runs `firebase emulators:exec --only firestore` with the demo project `demo-friendly-betting`, then Jest with `jest.rules.config.js` over `rules/*.test.js`. It needs the Firebase CLI and Java on `PATH`. It never touches the real project. `npm test` skips `rules/` and `mobile/e2e/`, and only picks up `*.test.js(x)` files, so the scripts in `scripts/` are never run by Jest (`scripts/backfill-votes.test.js` tests the backfill's plan without running it).

## Web + iOS + Android

Prod: https://www.friendly-bets.com (the apex `friendly-bets.com` redirects to `www`). The website stays on Next.js. The iOS and Android apps bundle the **same React screens, CSS, Firebase data layer and settlement logic** using Vite + Capacitor 8; there is no second UI to keep in sync and no production `server.url` wrapper. App assets and fonts ship in the binary. Bets, auth and live results still require a connection. The native apps are not published to the App Store or Google Play yet.

`src/phone` owns product behavior. `src/platform` exposes the small navigation/native boundary. Next uses its own router; Vite resolves the navigation adapters to React Router in `mobile/`. `mobile/App.jsx` mirrors the web routes. Add a new screen to both route tables while keeping its implementation in `src/phone`.

| Web feature | App implementation |
| --- | --- |
| Home, clubhouse styling, mobile create transitions | Same Landing, AppShell and CSS |
| Money Line, Over-Under, Prop, optional stakes/deadline | Same CreateForm and validation |
| Creator phone OTP, My Bets filters/search, logout | Same auth slides and identity; native SMS verifier |
| Creator delete from My Bets | Same DeleteBetDialog; calls the prod `DELETE /api/bets/:code` |
| Anonymous one-tap picks and live tally | Same VoteScreen, TallyScreen and Firestore API |
| Creator-only settlement, winning names/stake, result preview | Same transactional settlement and ResultCard |
| Winner ping, softer loser ping, Results inbox/read receipts | Same header ResultsMenu and device storage |
| Optional result-text number (behind `NEXT_PUBLIC_RESULT_TEXTS`) | Same ResultTextCard; calls the prod API |
| Text invitations and share final results | Native share sheet; links always point to prod |
| `/b/:code` (old `/t/:code` links redirect there), legacy `/Bet/:collection/:id` | Same screens, with native deep-link handlers |

```bash
npm run mobile:dev       # app UI preview on http://127.0.0.1:5173
npm run mobile:build     # bundled assets in dist-mobile
npm run mobile:sync      # build and sync both native projects
npm run mobile:ios       # sync and open Xcode
npm run mobile:android   # sync and open Android Studio
npm run mobile:assets    # regenerate launch icons/screens from app/icon.svg
npx playwright install chromium
npm run test:mobile      # iPhone/Android viewport smoke checks; blocks Firebase requests
```

The native app has no API of its own: `apiUrl` in `src/phone/resultTexts.js` points API calls at `https://www.friendly-bets.com` when running in Capacitor, which is why those routes allow the app's WebView origins (see [CORS](#cors)).

Native project IDs are `com.friendlybetting.app`. Device signing and Firebase native registration are required before release:

1. Register that bundle/package ID for iOS and Android in the existing `friendly-betting-fb47e` Firebase project. Download `GoogleService-Info.plist` to `ios/App/App/` and add it to the App target in Xcode. Download `google-services.json` to `android/app/`. Both are ignored by Git. The web Firebase config is not a substitute for native app registration.
2. For iOS phone auth, add the Firebase **Encoded App ID** URL scheme from the Firebase console, alongside `friendlybetting`, in the App target's URL Types. Enable Push Notifications and Background Modes → Remote notifications, and upload the APNs key in Firebase. The SceneDelegate forwards reCAPTCHA redirects to Firebase. See [Firebase iOS phone setup](https://firebase.google.com/docs/auth/ios/phone-auth).
3. For Android phone auth, register SHA-1 and SHA-256 fingerprints for each debug/release signing certificate in Firebase. Install Android Studio's SDK required by `android/variables.gradle`. See [Firebase Android phone setup](https://firebase.google.com/docs/auth/android/phone-auth).
4. Choose your Apple team in Xcode and Android release keystore. Keep signing credentials outside Git. Sync after dependencies or assets change. Swift Package Manager uses the authentication plugin's Lite trait to exclude optional social sign-in SDKs.
5. To open **prod HTTPS links directly in the installed app**, publish `/.well-known/apple-app-site-association` with your actual Apple team ID + `com.friendlybetting.app`, and `/.well-known/assetlinks.json` with your actual Android release SHA-256 fingerprint. Associate `/b/*`, `/t/*`, `/Bet/*`, and `/Friendly-Betting/*`. The native declarations and URL handlers are included; domain verification needs those real account values (neither file exists in `public/` yet). Until then, HTTPS invitations work on the web, and `friendlybetting://b/CODE` exercises native routing. Unrelated hosts/paths are rejected.

Apple portal, App Store Connect and first TestFlight steps: [docs/ios-launch.md](ios-launch.md).

Firebase JS remains the session authority on both platforms, with IndexedDB persistence in the app. Native phone verification returns an SMS verification ID to the existing JS credential-linking flow; bettors do not see a sign-in gate. Browser and app installations have separate anonymous identities and inbox storage; moving a participant between them does not migrate their picks. Keep a participant in their original client for result continuity.

Native release check: create each bet type on a device, verify a configured test phone, invite a browser participant, cast picks from both clients, settle as the creator, check winner/loser results, reopen the app, share the result and confirm the URL uses prod. Also test OTP resend/expiry, Android back, cold/warm deep links, notches, keyboard, rotation and lost connection. Browser smoke tests cannot verify native phone auth, Messages, OS link association or signing.

The paywall is off unless `NEXT_PUBLIC_PRO_PAYWALL=1` (web only). Pro is $3/month: no ads, the Pro badge, Run it back, head-to-head stats and early access. There is one plan (Pro); the Founder tier was dropped. Creating bets is never capped: free creators make unlimited bets, with ads. Bettors always free. One non-voter nudge remains later work. (The README has the same Pro line.)

### Current close/settle and SMS map

`CreateForm` → `api.saveBet` → replaces Create with `/b/:code` (`VoteScreen` with `useCreatorTools`) → `inviteCopy.formatInvite` → `share.openShareSheet` once on arrival (only when a share sheet exists), then `share.shareMessage` from Text the crew → Messages/native share/clipboard → `/b/:code` → `api.castVote` → live Firestore subscriptions.

`VoteScreen` (`useCreatorTools`) → creator phone gate → choose side + `ResultCard` preview → `api.settleBet` transaction → saved settlement snapshot → `ResultsMenu` for remembered participant IDs → `ResultActions` → `settlement.formatResultMessage` → the same share adapter.

The default notification delivery channel is the in-app inbox, while open or on return. Background push is not built. Tapping **Settle & notify** does not imply an SMS on its own.

Optional result texts ("text me who won"), off by default: with `NEXT_PUBLIC_RESULT_TEXTS=1`, `VoteScreen` shows `ResultTextCard` after a recorded pick → `resultTexts.saveResultText` → `POST /api/bets/:code/result-texts` (Admin SDK, private storage). After settling, `requestResultTexts` → `POST /api/bets/:code/result-texts/send` → `deliverResultTexts` → `sendResultSms` in `src/server/sms.js`. That function is still a `TODO(notify)` that throws `sms-not-configured`, so **no SMS is actually sent yet**; saved numbers are deleted at settle and counted as failed. Leave the flag off until an SMS provider and `FIREBASE_SERVICE_ACCOUNT` are configured. Full details: [docs/result-texts.md](result-texts.md).

Push notifications are infra only, off by default (`NEXT_PUBLIC_PUSH_ENABLED`): a token route, native token plumbing and a server send helper, with no UI, no permission prompt and no sends wired to bet events yet. Setup steps that stay outside the repo (APNs key, Xcode capabilities, Firebase config files) are in [docs/PUSH.md](PUSH.md).

## Settlement and results

Creators pick the winning side, review the result, then tap **Settle & notify**. The close and result snapshot are saved in one Firestore transaction, including all winning participants, the stake, and recipient IDs. Repeating the same close keeps the original result; a different winner or a late edit is rejected by the app and by this repo's `firestore.rules` (see [Firestore rules](#firestore-rules) for deployment). Only the creator can close or settle (`calledOff` can only be set by settling).

Participants get **in-app** results: “You called it.” for winners, “This one’s settled.” for everyone else. A Results button appears in the header after a successful pick, with an unread count when the creator settles. Reopening Friendly in the same browser also picks up results settled while away. Read receipts survive reloads and sync between tabs. No participant phone number or extra sign-in is required. Automatic SMS (see result texts above) and background push are not live. Browser storage and the participant identity must still be available; clearing them or using another device loses inbox continuity. Returning to an old bet link registers an existing participant for future results.

The bet link shows the final result, winning names, winning side, and stake. **Share the result** opens the native share sheet, Messages, clipboard, or a copyable text fallback. Money is not collected or paid out. Stakes are displayed as entered; `$5` is not multiplied into a pot, and multiple winners are not assigned invented payout amounts. Only an explicit stake such as `$20 pot` is described as a pot. Noncash and blank stakes work too (blank means bragging rights). **Share as image** (settled bets with a result) shares the winner card PNG: in the app it is written to the cache folder with `@capacitor/filesystem` and handed to `@capacitor/share` as a `file://` URI (Android serves it through the existing FileProvider `cache-path`; the Android web view has no `navigator.share`), falling back to the result text through the share sheet. On the web it uses `navigator.share({ files })` where `canShare` allows, otherwise downloads the PNG, and only shares the result text when neither works.

Creators can delete their own bet from My bets. See [API routes](#api-routes) for how that works with and without Admin credentials.

Voice: short, playful, a little competitive. “Make your call.” “Text the crew.” “Bragging rights, secured.” Keep the losing side welcome; no automatic roasts.

### Crew check before release

1. Create a bet with an explicit `$20 pot`, invite a few friends, and have at least two choose the winning side. Keep one participant on a different page in Friendly; close another participant’s browser.
2. As the creator, preview the winner and settle. Check the winning names and stake, the “n new” count on Results, the winner line, and the softer message for a losing pick. The participant who was away should see their unread result on reopening the same browser.
3. Open Results, tap the result, then reload and open Results again. The result should still be there without a new unread count. Open the invite link and share the final result back to the group chat.
4. Repeat with pizza, an empty stake, nobody on the winning side, and an expired pick deadline. Expiry alone must not announce a winner. Try a second close and a late pick; neither should change the final result.
5. As the creator, delete a bet from My bets and confirm its links show the bet is gone. As a non-creator, confirm there is no delete.

Automated checks: `npm test`, `npm run test:rules`, `npm run build`, and `npm run mobile:build` (plus `npm run test:mobile` for the app preview). The Jest tests use mocked Firebase transactions/subscriptions, and the rules tests run against the emulator with this repo's `firestore.rules`, so the crew check still needs to confirm the **deployed** Firebase rules permit the settlement field, participant reads and creator deletes.

Next, after this loop works with real friends: one nudge for non-voters, “run it back,” then the Pro badge when the paywall arrives. Automatic loser roasts, public leaderboards, and ad placement stay on hold.

## Firestore rules

`firestore.rules` is the source of truth for what the repo expects: creator-only edits, close/settle and delete; per-voter vote docs (`bets/{code}/votes/{uid}`) that only their voter writes, plus an append-only legacy `votes` array for older builds (docs/VOTE-SECURITY.md, NOT DEPLOYED); and a deny-all for `privateResultTexts`, `privatePushTokens` and `privatePushSends` (Admin SDK only). Tests live in `rules/*.rules.test.js` and run with `npm run test:rules`.

The file is **not auto-deployed**. Nothing in this repo or on Vercel deploys it. Prod rules live in the Firebase console. Before anyone runs `firebase deploy --only firestore:rules`, review it line by line against the rules live in the console for `friendly-betting-fb47e` and merge anything the live rules allow that is missing here. Any catch-all `match /{document=**}` allow rule in the console would expose private result-text numbers and must not exist.

## API routes

All of them run on the Node runtime with the Firebase Admin SDK (`src/server/firebaseAdmin.js`). Without `FIREBASE_SERVICE_ACCOUNT` they answer `503 { error: 'not-configured' }`.

| Route | Who | What |
| --- | --- | --- |
| `POST /api/bets/[code]/result-texts` | Voter (Firebase ID token, the anonymous user) | Saves one US number per voter per bet in `privateResultTexts/{code}`. Side comes from the recorded vote. |
| `POST /api/bets/[code]/result-texts/send` | Anyone; acts only on settled bets | Claims each saved number once (deleted in a transaction) and calls `sendResultSms`. |
| `DELETE /api/bets/[code]` | Creator (ID token with the creator uid and phone) | `src/server/deleteBet.js`: deletes the bet, its result-text numbers and the `privateResultTexts/{code}` doc in one transaction. |
| `POST /api/bets` | Creator (ID token with the creator uid and phone); 404 unless `NEXT_PUBLIC_PRO_PAYWALL=1` | `src/server/createBet.js`: creates a bet with the server-side Pro checks (rematch and early types need Pro; creating is not capped). See [docs/PRO.md](PRO.md#server-side-pro-checks). |
| `DELETE /api/account` | Phone-verified member who signed in within the last 10 minutes | `src/server/deleteAccount.js`: deletes the account. See [Delete account](#delete-account). |

If the delete route returns 503 `not-configured`, the app falls back to deleting `bets/{code}` and its vote docs directly from the client, in one batch, which `firestore.rules` allows for the creator only. No numbers can exist in that case, since saving them needs the same credentials. Legacy detail docs (`MoneyLineBets`/`OverUnderBets`/`PropBets`) are left in place.

The create route has no fallback: with the paywall on, the app creates bets only through it, and a 503 is an error (a client create would skip the Pro checks). With the paywall off the app never calls it and writes bets from the client as before.

### Delete account

The person icon at the top right of My bets opens the Account sheet; its quiet **Delete account** row, shown to phone-verified members only, pushes the Delete account page (`/account/delete`, members only; anyone else is sent to My bets). The page's red **Delete account** button opens the confirm. After a confirm, the app calls `DELETE /api/account` (`app/api/account/route.js`, `maxDuration` 60) with a freshly minted ID token.

**Who.** The token is verified with the revocation check (`verifyIdToken(token, true)`). Missing, invalid or revoked: `401 unauthorized`. Anonymous or no phone number: `403 forbidden`. A sign-in (`auth_time`) older than 10 minutes: `401 requires-recent-login`, and nothing is written. The dialog then offers **Sign in again**, which signs out into the usual phone sign-in on My bets, which sends them back to the Delete account page, which reopens the confirm (`fb.deleteAccountResume` in sessionStorage, good for 10 minutes and only for the same uid; the same phone number signs back in to the same uid). If the app finds the Auth user already gone when it refreshes the token (`auth/user-not-found`), an earlier attempt deleted the account and its response was lost, so it treats that as success.

**Order** (every step is idempotent; missing docs and an Auth user that is already gone are success):

1. Tombstone `accountDeletions/{uid}` = `{ at }`, written once and kept. Rules deny it to every client.
2. Every query, before anything irreversible: the bets they created (`bets.createdByID`), their vote docs (collection-group query on `votes.voterId`) and their result-text numbers (collection-group query on `numbers.voterId`, only docs at `privateResultTexts/{code}/numbers/{id}`). A missing index fails here with `503 not-configured`; see Index below.
3. Stripe, only when `entitlements/{uid}` has `stripeCustomerId` / `stripeSubscriptionId` and `STRIPE_SECRET_KEY` is set (`src/server/deleteAccountStripe.js`, plain REST): cancel the open subscription now (not at period end), cancel any other open subscription the customer has, then delete the customer. Any Stripe failure stops here with `503 billing-unavailable`: bets, entitlement and Auth are untouched and a retry is safe. Billing goes first so a member is never charged after deletion. Apple and Google billing are never touched (the dialog tells those members to cancel in the store).
4. Bets they created: each through `deleteBet` (bet, vote docs, every result-text number), plus the `closing:{code}` / `pickcount:{code}` push receipts.
5. Their picks on other bets: every bet found through a vote doc or a number doc. Open bets: the vote doc and any legacy `votes[]` entry are removed. Settled or called-off bets: the pick stays, the name is cleared on the vote doc, the legacy entry and `settlement.winners`. Their uid stays on those finished bets as an opaque id.
6. Numbers: every `privateResultTexts/{code}/numbers/{id}` doc the numbers query found that still carries their uid is deleted, on any bet, open or finished. All of their numbers go.
7. Push: `privatePushTokens/{uid}` and its devices, `privatePushDevices/{id}` that still name them, and `privatePushSends/pick:{code}:{uid}` for every bet seen.
8. `stripeNoticeDismissals/{uid}`, `stripeCustomers/{cus}` and `entitlements/{uid}`.
9. Auth last: `deleteUser`, then `revokeRefreshTokens` best effort (deleting the user already invalidates its refresh tokens, so any revoke error is ignored). A `deleteUser` failure is a 500 with nothing revoked, so the member can retry with the same ID token without signing in again.

The client then clears its local keys (display name, local id, results inbox, result-text choices, ad caps, fresh-bet notes, and the push Preferences keys on native builds), signs out and goes home. Logs carry error codes only, never a uid, phone number, token, name or Stripe id.

Cleared names render as "a friend" (two or more as "N friends", capitalized at the start of a sentence).

**What remains after a delete.**

- The name on a legacy embedded pick (`bets/{code}.votes[]` with no vote doc) when they have no number doc on that bet: nothing links the account to that bet, so it is not found. With a number doc, the bet is found and scrubbed like any other.
- Their uid, as an opaque id, on finished bets (settled or called off), with the pick and side. The name is cleared.
- Picks made under a different anonymous uid (another device, or before or after a sign-out) that were never linked to the phone account. They are not found and stay.

**Scale.** Each bet and vote is processed one after another inside the 60 second `maxDuration`, so a member with a very large history can time out partway. Every step is idempotent, so a retry finishes it, but after 10 minutes the retry needs a fresh sign-in.

**Stripe outage (support path).** A persistent Stripe failure blocks deletion with `503 billing-unavailable` before anything is deleted. If it persists, support (Jack) cancels the subscription and deletes the customer in the Stripe dashboard; the retry then passes, since the Stripe client treats a 404 or an already canceled subscription as done.

**Indexes (Jack deploys).** The vote and number queries need the collection-group indexes in `firestore.indexes.json` (`votes.voterId` and `numbers.voterId`, wired in `firebase.json`). Deploy them once with `firebase deploy --only firestore:indexes` before the route goes live. All index-dependent queries run right after the tombstone, before Stripe or any delete, so without the indexes the route answers `503 not-configured` with only the tombstone written (the log says `account delete stopped: missing-index`), and a retry works once the indexes are deployed and built.

**Follow-up for #89 (`feature/stripe-web-pro`).** `applySubscriptionEvent` and Checkout must call `isAccountDeleted(db, uid)` from `src/server/deleteAccount.js` and, when it is true, record the event as handled without writing `entitlements/{uid}` or `stripeCustomers/{cus}`. Land that guard before Stripe is enabled in production.

### Privacy Policy and Terms

`/privacy` and `/terms` render `src/legal/privacyPolicy.js` and `src/legal/terms.js`. Both are a real 404 until every detail in `src/legal/legalConfig.js` is filled in (effective date, contact email, mailing address, governing state). Keep the Privacy Policy in step with what the app collects: a new provider (analytics, an SMS service) or a new kind of data means an edit here, a new effective date and new App Store privacy labels.

### CORS

`src/server/http.js` echoes an exact allowed origin only, with no credentials (the ID token is a header, not a cookie). The allowlist:

- `capacitor://localhost` (iOS app WebView)
- `https://localhost` (Android app WebView)
- `https://www.friendly-bets.com` (production site)

Preflight never touches auth or the database.

### Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` | Vercel, server only | Service-account JSON (or base64 of it) for the API routes. Optional; without it the routes return 503 and the app uses its client fallbacks. |
| `NEXT_PUBLIC_RESULT_TEXTS` | Vercel and native builds | `1` shows the optional result-text field and fires the send call after settling. Leave unset until an SMS provider is wired into `src/server/sms.js` and the service account is set. |
| `NEXT_PUBLIC_ADS_ENABLED` | Vercel and native builds | `1` turns ads on everywhere: the invite and settle interstitials (house ad on web, AdMob test ads in the app). Unset by default. See [docs/ADS.md](ADS.md#flags). |
| `NEXT_PUBLIC_IOS_ADS` | Native builds only | `1` turns AdMob test ads on in the iOS app only (Android and the web ignore it). `mobile/vite.config.mjs` sets it to `1` unless the env sets it to anything other than `1`, so `npm run mobile:sync` turns iOS test ads on and `NEXT_PUBLIC_IOS_ADS=0` turns them off. The Next build never defines it. See [docs/ADS.md](ADS.md#flags). |
| `NEXT_PUBLIC_PUSH_ENABLED` | Vercel and native builds | `1` turns on the push token route (`/api/push/tokens`), the native token plumbing and the server send helper. Off (unset) by default: the route is a 404 and nothing sends. No UI or bet event uses it yet. See [docs/PUSH.md](PUSH.md). |
| `NEXT_PUBLIC_PRO_PAYWALL` | Vercel only | `1` turns on the paywall at `/pro` and the Go Pro link on My bets, and sends new bets through `POST /api/bets` (needs `FIREBASE_SERVICE_ACCOUNT`). Always off in native builds until store In-App Purchase is wired (`mobile/vite.config.mjs` ignores it). See [docs/PRO.md](PRO.md). |
| `NEXT_PUBLIC_PRO_EARLY_TYPES` | Vercel and native builds | `1` shows early-access bet types (none yet) to Pro members. |
| `NEXT_PUBLIC_PRIVACY_URL`, `NEXT_PUBLIC_TERMS_URL` | Vercel and native builds | Override the Privacy and Terms links on the Account sheet and the Pro sheet. Unset or blank, they open `https://www.friendly-bets.com/privacy` and `https://www.friendly-bets.com/terms`. |
| `ADMOB_PUBLISHER_ID` | Vercel, server only | The AdMob publisher ID (`pub-` plus 16 digits) for `/app-ads.txt`. Unset or invalid serves the no-sellers placeholder. Wins over `NEXT_PUBLIC_ADMOB_PUBLISHER_ID` (also accepted). See [docs/ADS.md](ADS.md#app-adstxt). |

`NEXT_PUBLIC_RESULT_TEXTS`, `NEXT_PUBLIC_ADS_ENABLED`, `NEXT_PUBLIC_PUSH_ENABLED` and the `NEXT_PUBLIC_PRO_*` flags (except `NEXT_PUBLIC_PRO_PAYWALL`, which the app always leaves off) are read by both builds: Next inlines it for the web, and `mobile/vite.config.mjs` defines it for the app from the shell environment or the repo-root `.env*` files (the shell wins). Set it before `npm run mobile:build`/`mobile:sync` if the app should show the field. `NEXT_PUBLIC_IOS_ADS` is app only and on unless the env turns it off (see the table).

## Screenshots

The README images live in `docs/readme/`: the wordmark and four app screens, exported by hand, each for light and dark pages, with a phone-width version of the screens. App captures for checking screens live in `docs/screenshots/`. Regenerate those with:

```bash
npx playwright install chromium   # once
npm run screenshots               # or: node scripts/screenshots.mjs vote.png
```

`scripts/screenshots.mjs` reuses a Vite app preview already on `http://127.0.0.1:5173` or starts `npm run mobile:dev` and stops it afterwards. It opens each screen in Playwright's Chromium at 393×852, 2x scale, touch, reduced motion. Like `mobile/e2e/app.spec.js`, it aborts every Google/Firebase request and serves fixture versions of `src/phone/identity.js`, `src/phone/api.js` and `src/phone/routes.js` (vote links on the production origin) through `page.route`, so no app code changes, nothing signs in and no real bets are created. The settled shot builds its result with the app's own `buildSettlement`. Images are palette-compressed with `sharp`. The script fails if a page throws.

Shots: `create-bet.png` (stake slide), `text-the-crew.png` (the bet page right after Create, with Text the crew emphasized), `vote.png` (one-tap pick), `live-tally.png` (the creator's bet page with the live tally, with who picked each side) and `settled.png` (winner's settled result and final tally). `many-voters.png` (a side with more than five names) `settled-tally.png` (the settled final tally) `results-open.png` (the header Results inbox), `tally-after-create.png` (the bet page behind the share sheet that opens after Create) and `tally-after-create-dismissed.png` (the same page once that sheet is dismissed) are only written with `--copy-to=<dir>`, which also copies every shot to that directory. Older design-review captures are in `docs/design-refresh/`.

## Deploy on Vercel

GitHub Pages and Create React App are no longer used. Production is a Next.js App Router app on Vercel.

1. In the [Vercel dashboard](https://vercel.com/new), import this GitHub repository (`ThisisJackRyan/Friendly-Betting`).
2. Framework preset: **Next.js**. Production branch: **`main`**. Leave the build command as `next build` (or `npm run build`). Node version comes from `engines` (`>=22.12.0`). No environment variables are required for the core app; add the optional ones above only when turning on result texts or server deletes.
3. Deploy.
4. Production domain: `www.friendly-bets.com`, with the apex `friendly-bets.com` redirecting to `www`. DNS points at Vercel.
5. In Firebase Authentication → Settings → Authorized domains, make sure `www.friendly-bets.com` (and `friendly-bets.com`) are listed, plus the `*.vercel.app` host (`friendly-betting-teal.vercel.app`) for previews. Auth fails on a host that is not authorized. `localhost` is already allowed for local dev.
6. Creator sign-in is Firebase Phone OTP only. In Authentication → Sign-in method, turn **Phone** on and leave **Anonymous** on. Add test numbers with fixed codes for the crew (those work without sending SMS). Real texts need the Blaze plan. Bettors never sign in.

An agent cannot connect the Vercel account or set the production domain. Those steps stay in the dashboard.

Old GitHub Pages links under `/Friendly-Betting/...` redirect to the same path at the site root (`next.config.js`), so a previously texted `/Friendly-Betting/b/[code]` URL still opens the vote screen.
