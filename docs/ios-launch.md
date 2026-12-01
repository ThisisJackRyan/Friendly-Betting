# iOS launch: push readiness and first TestFlight build

For Jack. Checked against `main` at `5870837` on Nov 30 2026. Bundle ID `com.friendlybetting.app`, Firebase project `friendly-betting-fb47e`.
Never paste the `.p8` file, its contents, or any secret into chat, a PR, Vercel, or the repo.
**Before you start:** a paid Apple Developer Program membership, and the Free Apps / Program License Agreement accepted in App Store Connect > **Business**. Without both, **New App** and the Xcode upload fail.

## A. Push readiness checklist

### How push is sent (from the code)

- The app gets its token with `@capacitor-firebase/messaging` (FCM). `AppDelegate.swift` already forwards the APNs device token to the plugin, and `Info.plist` already has `UIBackgroundModes: remote-notification` and `FirebaseMessagingAutoInitEnabled = NO`.
- The server sends with the Firebase Admin SDK (`getMessaging()` in `src/server/firebaseAdmin.js`, sends in `src/server/pushSend.js`). FCM then delivers to Apple.
- So the APNs key goes **only into Firebase**. The code reads no APNs, Key ID, or Team ID env var.
- Env var names the push code reads (names only):
  - `NEXT_PUBLIC_PUSH_ENABLED`: the flag. Only `1` turns it on. **Keep it off (unset) until you decide.** It is build time: changing it needs a Vercel redeploy and a new native build.
  - `FIREBASE_SERVICE_ACCOUNT`: Vercel server env, the Admin SDK credential (JSON or base64 JSON). Push routes return 503 or skip without it.
  - `CRON_SECRET`: for the closing soon reminder. Set later as a Vercel Production env **and** a GitHub repo secret with the same value. Leave unset for now.
  - `PUSH_CRON_URL`: optional GitHub repo variable, only if the cron route is not `https://www.friendly-bets.com/api/cron/push-closing`.

### What to create in the Apple Developer portal (developer.apple.com/account)

1. **Team ID**: Account > Membership details > Team ID (10 characters). Not secret.
2. **App ID**: Certificates, Identifiers & Profiles > Identifiers > + > App IDs > App. Description `Friendly Bets`, Bundle ID **Explicit** `com.friendlybetting.app`. Under Capabilities tick **Push Notifications** and **Associated Domains**. Continue > Register. (If Xcode automatic signing already created it, open it and make sure both are ticked.)
3. **APNs Auth Key (.p8)**: Certificates, Identifiers & Profiles > Keys > +. Key Name `Friendly Bets APNs`. Tick **Apple Push Notifications service (APNs)** > Configure: Environment **Sandbox & Production**, Key Restriction **Team Scoped (All Topics)** > Save > Continue > Register. **Download** the `AuthKey_XXXXXXXXXX.p8` (one download only; keep it in a password manager or safe folder, never in the repo). Note the **Key ID** (10 characters).

### Where each value goes

| Value | Goes to |
| --- | --- |
| `.p8` file + Key ID + Team ID | Firebase console > `friendly-betting-fb47e` > gear > Project settings > **Cloud Messaging** tab > **Apple app configuration** > the iOS app `com.friendlybetting.app` > **APNs Authentication Key** > Upload. Firebase has separate Development and Production slots; with a Sandbox & Production key, upload the same file to both. This also lets iOS phone sign in skip the reCAPTCHA fallback. |
| Team ID | Also used in the Universal Links file (`apple-app-site-association`). Done: both copies use appID `NY5NC6HV2T.com.friendlybetting.app`. |
| Key ID / Team ID / `.p8` | **Not** Vercel. No code reads them. |
| `FIREBASE_SERVICE_ACCOUNT` | Vercel (already used by other server routes; confirm it is set for Production when push turns on). |
| `CRON_SECRET` | Vercel Production env + GitHub repo secret, same value, later. |
| `NEXT_PUBLIC_PUSH_ENABLED` | Stays off. Turn on in a Preview first, then Production, only when you decide. |

Also in Firebase: confirm Project settings > Cloud Messaging shows **Firebase Cloud Messaging API (V1): Enabled**.

### Xcode step (yours, stays out of PRs)

On the App target > **Signing & Capabilities** > **+ Capability** > **Push Notifications**. Then make sure **Background Modes** is listed with **Remote notifications** ticked (Info.plist already declares it; adding the capability just shows the checkbox). This writes `aps-environment` into `App.entitlements`. Keep that change local; entitlements stay out of PRs.

### Still on the push list, later

- Move `ci/push-closing.yml` to `.github/workflows/push-closing.yml` when `CRON_SECRET` is added (see `ci/README.md`).
- Test push on a TestFlight build in a Preview first. Development builds from Xcode use the sandbox; TestFlight uses production.

## B. Step list: App Store Connect, push key, first TestFlight upload

Do these on your Mac with Xcode, signed in to your Apple account.

**1. Register the App ID and push key** (section A, steps 1 to 3). Upload the `.p8` to Firebase (table above).

**2. Create the app record** in App Store Connect (appstoreconnect.apple.com) > **Apps** > **+** > **New App**:
- Platforms: **iOS**
- Name: **Friendly Bets** (must be unique on the App Store; if taken, try a variant like `Friendly Bets: Bet with Friends`; the home screen name stays `Friendly Bets`)
- Primary Language: **English (U.S.)**
- Bundle ID: pick **com.friendlybetting.app** from the menu (it shows up after step 1)
- SKU: **friendlybets-ios** (any internal ID; never shown to users)
- User Access: **Full Access**
- Click **Create**.

**3. Get the code and config ready**
- `git pull` on `main` (includes the AppIcon alpha fix, #137, merged to main as `fc7207a`; App Store upload rejects icons with an alpha channel).
- Put your local `GoogleService-Info.plist` (Firebase console > Project settings > Your apps > iOS app) at `ios/App/App/GoogleService-Info.plist`. This assumes the iOS app `com.friendlybetting.app` is already registered in Firebase project `friendly-betting-fb47e` (Project settings > Your apps); if it is not listed, add it there first (Add app > iOS) and tell Captain. Make sure the plist is in the App target (Xcode file inspector > Target Membership > App). It is gitignored; never commit it.
- Use Node 22.12 or newer, then `npm ci`.
- Build and sync: `npm run mobile:ios` (runs `mobile:build`, `cap sync`, then opens Xcode). iOS only alternative: `npm run mobile:build && npx cap sync ios && npx cap open ios`.
- Keep `NEXT_PUBLIC_PUSH_ENABLED` unset in your shell and in any repo root `.env*` file for this build.

**4. In Xcode** (this project uses Swift Package Manager, no CocoaPods, so open **`ios/App/App.xcodeproj`**; there is no `App.xcworkspace`. `npx cap open ios` opens the right file.)
- Wait for packages to finish resolving. If Xcode shows package errors: **File > Packages > Reset Package Caches**, then **Resolve Package Versions**. If that changes the committed `Package.resolved`, don't commit it yourself; tell Captain.
- Select the **App** target > **Signing & Capabilities**: tick **Automatically manage signing**, Team = your team. Bundle Identifier must read `com.friendlybetting.app`.
- Add **Push Notifications** (section A, Xcode step). Associated Domains (`applinks:www.friendly-bets.com`) is already in the entitlements.
- **General** tab > Identity: Version **1.0**, Build **1** (already set). For every later upload, raise Build (2, 3, ...).
- Top toolbar destination: **Any iOS Device (arm64)**.
- **Product > Archive**. When it finishes, the Organizer opens.

**5. Upload**
- In the Organizer, select the archive > **Distribute App** > **TestFlight & App Store** > **Distribute** (older Xcode calls it **App Store Connect**). Don't pick **TestFlight Internal Only**: those builds can never go to external testers or the App Store. Keep the defaults (automatic signing, upload symbols). Optional first: **Validate App**. Wait for the upload to finish.
- If validation fails on `UIRequiredDeviceCapabilities` (it still lists `armv7`), tell Captain and we'll change it to `arm64` in a PR.

**6. TestFlight**
- App Store Connect > Apps > Friendly Bets > **TestFlight**. The build shows **Processing** for 5 to 30 minutes, then becomes available (`Info.plist` sets `ITSAppUsesNonExemptEncryption = NO`, so the export compliance question should no longer appear).
- If it still shows **Missing Compliance**, click **Manage** next to it. Encryption question: the app only uses standard HTTPS, so choose **None of the algorithms mentioned above** > **Save**.
- **Internal Testing** > **+** next to it > name a group (e.g. `Team`), tick **Enable automatic distribution** > **Create** > add testers (each must first be an App Store Connect user with a role, added in **Users and Access**, and must accept that invite email before TestFlight shows them the build) > if the build is not listed in the group, click **Add Builds**. Testers get an email and install via the TestFlight app.

### Known items before a public App Store release (not blocking TestFlight)

- `Info.plist` `GADApplicationIdentifier` is Google's sample test ID. Swap in the real AdMob app ID before ads go live.
- Phone sign in on iOS needs the APNs key in Firebase (step 1); test it on the TestFlight build.
- Universal Links: done. The `apple-app-site-association` files now use `NY5NC6HV2T.com.friendlybetting.app`.
