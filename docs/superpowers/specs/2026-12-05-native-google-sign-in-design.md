# Native Google sign-in on Android — design

## Why

Mobile Google sign-in opens a Chrome Custom Tab (`mobile/src/features/auth/googleSignIn.ts:27`). The backend callback 302s the tab to the App Link `https://atmyshelf.com/oauth-redirect?code=…&state=…` (`backend/src/modules/auth/plugin.ts:247-258`). Chrome keeps that server redirect in the tab instead of handing it to the app, so every sign-in ends on the web fallback page (`frontend/src/pages/OAuthRedirectPage.tsx`) with a "Return to the app" button. The hand-off check on a local build in the 2026-11-30 security plan (Task 6.2) was never done.

The user wants "the most native feel possible without compromising security".

## Goals

- Tapping "Continue with Google" on the login screen opens Android's own Credential Manager "Sign in with Google" sheet over the app. Picking an account signs the user in. No browser tab, no redirect, no fallback page.
- At least today's security: the backend accepts only a Google-signed ID token issued for our client ID, unexpired, with a verified email, carrying a nonce this backend issued in the last 10 minutes and has not seen before.
- Account linking is unchanged: the same `authService.loginWithGoogle` and `markEmailVerified` as the web callback.
- No mobile redirect target is needed for Google sign-in any more. That is what fully closes L4, once the old builds are gone.

## Non-goals

- iOS. The app ships on Android only; the module declares `android` only.
- Automatic sign-in on app open, or the one-tap bottom sheet (`GetGoogleIdOption`). Sign-in starts only from the button.
- A browser fallback for phones without Google Play services. Email and password sign-in still works there.
- `clearCredentialState` on sign-out. It only matters for auto-select, which we don't use.
- Removing the redirect flow from the backend or the web site. Installed builds still use it (`backend/AGENTS.md`: a route an installed build uses is never removed).

## Constraints

- The new native module changes the fingerprint, so this cannot ship over the air. It needs a Play release. Expo Go can't run it; testing needs a development or release build.
- Credential Manager needs an **Android** OAuth client in the same Google Cloud project as the web client `GOOGLE_CLIENT_ID`. It needs package `com.atmyshelf.app` and the SHA-1 of each signing key that installs the app: the Play app-signing key, the EAS upload keystore, and the debug key for local `expo run:android`. Only the user can create it.
- The backend deploys before the Android release (`mobile/AGENTS.md`).
- The nonce store is in-memory, like `googleOAuthFlow.ts:51` and `authorizationCode.ts:41`. The backend runs as one instance, and a restart only costs an in-flight sign-in a retry.

## Approaches

1. **`@react-native-google-signin` Universal Sign In.** This is the paid tier. Its free tier wraps the deprecated legacy Android Sign-In SDK. Rejected: it's a licence and a third-party package in the auth path for one Kotlin call.
2. **A small community package** (`react-native-nitro-google-signin`, `expo-google-credential-auth`). Rejected: an unaudited dependency in the auth path, for code we can write in about 40 lines.
3. **A local Expo module wrapping `androidx.credentials`. Chosen.** It is one Kotlin file, Android-only, and has no runtime dependency beyond Google's own libraries.
4. **Chrome Auth Tab.** It is still a browser surface, and expo-web-browser 58 support is unverified. Rejected because it is less native than 3.

## Decided

### Backend (`backend/src/modules/auth/`)

- **`googleSignInNonce.ts`**, an in-memory single-use store modelled on `googleOAuthFlow.ts`:
  - `createGoogleSignInNonce()` returns `randomBytes(32).toString("base64url")` and stores it with a 10-minute expiry. It sweeps expired entries on each create.
  - `consumeGoogleSignInNonce(nonce)` returns `true` once for a live nonce and deletes it. An unknown, expired or reused nonce returns `false`.
- **`googleIdToken.ts`**, `googleProfileFromIdToken(idToken, verify, consumeNonce)`:
  - `verify` is `(idToken) => Promise<TokenPayload | undefined>`. In production it calls `new OAuth2Client().verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID })` and returns `getPayload()`. google-auth-library checks the signature against Google's certs, `aud`, `iss` and `exp`.
  - It throws `GoogleIdTokenInvalidError` when:
    - `verify` throws anything except a `GaxiosError`. A `GaxiosError` is a cert fetch failure; rethrow it so it surfaces as 5xx, not as a bad token. Import it as `gaxios.GaxiosError` from `google-auth-library` (`export * as gaxios` in its `index.d.ts`), never from `gaxios` directly: a nested copy of another version would fail the `instanceof` and turn a cert outage into a 401.
    - The payload is missing.
    - `payload.nonce` is missing, or `consumeNonce(payload.nonce)` is `false`.
  - It throws `GoogleNoEmailError` when `payload.email` is missing or `payload.email_verified !== true`.
  - Otherwise it returns `{ googleId: payload.sub, email: payload.email }`.
  - The nonce is read from the verified token, not from the request body, so the client can't pair a token with a different nonce.
  - The nonce stops replay; it does not bind a token to a device, since anyone can fetch one. That is enough because only an app in our Google Cloud project can get a token whose `aud` is our client ID.
- **Routes** in `plugin.ts`, inside the existing `if (googleOAuthConfigured)` block:
  - `POST /auth/google/native/nonce` returns `200 { nonce, clientId: env.GOOGLE_CLIENT_ID }`. The app learns the web client ID from here, so mobile needs no new env var. Client IDs are public.
  - `POST /auth/google/native` takes the body `{ idToken: string }`, validated with zod like the exchange route (`routes.ts:54-58`):
    - Missing, empty or longer than 4096 characters → 400 `auth.googleTokenInvalid`. Real ID tokens are 1–2 KB.
    - `GoogleIdTokenInvalidError` → 401 `auth.googleTokenInvalid`.
    - `GoogleNoEmailError` → 400 `auth.googleNoEmail`.
    - Then the same completion as the callback: `loginWithGoogle`, `OAuthAccountConflictError` → 409, `markEmailVerified` when the emails match. The reply is `200 { user, ...tokens }`, the shape of `/auth/google/exchange` (`routes.ts:197`).
  - The completion code (`plugin.ts:229-239`) moves into one local function that both the callback and the native route call, so the linking rule lives in one place.
  - Both routes inherit the plugin's 20/min rate limit (`plugin.ts:117-120`).
- **i18n:** add `auth.googleTokenInvalid` to `backend/src/i18n/messages/en.ts` and `pt-PT.ts`.
- **No new env var.** The Android client ID never reaches the backend: the token's `aud` is the web client ID passed as `serverClientId`.

### Mobile

- **`mobile/modules/google-credential/`**, a local Expo module (`expo-module.config.json` with `platforms: ["android"]`), autolinked from `mobile/modules`:
  - Kotlin `AsyncFunction("signIn") Coroutine { serverClientId: String, nonce: String -> … }`:
    - `GetSignInWithGoogleOption.Builder(serverClientId).setNonce(nonce).build()`
    - `CredentialManager.create(activity).getCredential(activity, request)` on `appContext.currentActivity`
    - It returns `GoogleIdTokenCredential.createFrom(credential.data).idToken` when the credential is a `CustomCredential` of type `TYPE_GOOGLE_ID_TOKEN_CREDENTIAL`.
  - `GetCredentialCancellationException` → `CodedException` code `ERR_CANCELLED`. Any other credential type → `ERR_UNEXPECTED_CREDENTIAL`. Other exceptions propagate.
  - Gradle dependencies: `androidx.credentials:credentials`, `androidx.credentials:credentials-play-services-auth` and `com.google.android.libraries.identity.googleid:googleid`, at their current stable versions.
  - `index.ts` exports `signIn(serverClientId: string, nonce: string): Promise<string>` through `requireOptionalNativeModule("GoogleCredential")`. When that is `null` (Expo Go, the current dev client, web), `signIn` rejects with an error that maps to `shell.googleSignInFailed`. `requireNativeModule` would throw at import, and `_layout.tsx` imports `core/auth`, so the whole app would crash on launch.
- **`googleSignIn.ts`** is rewritten. `startGoogleSignIn()` returns the ID token:
  - It POSTs `/auth/google/native/nonce`.
  - It calls `signIn(clientId, nonce)`. A rejection with `code === "ERR_CANCELLED"` → `GoogleSignInCancelledError`. Any other rejection → `new Error(t("shell.googleSignInFailed"), { cause })`, so the login screen never shows raw native text.
  - That mapping is a pure function in `googleSignInError.ts`, next to `GoogleSignInCancelledError`, so node tests can cover it without loading the native module.
- **`auth.tsx` `signInWithGoogle`** POSTs `/auth/google/native` with `{ idToken }` instead of `/auth/google/exchange`. `login.tsx` is unchanged.
- **Dead mobile code goes in the same change:**
  - `googleSignInResult.ts` and its test
  - `pkce.ts` (only `googleSignIn.ts` uses it)
  - `shell.googleSignInMismatch` and `shell.googleSignInNoCode` in en and pt-PT, and their `i18n.test.ts` cases
  - `/oauth-redirect` in `nativeIntent.ts` and its test
  - the `/oauth-redirect` entry in `app.json`'s intent filter

  `/socials-redirect` stays.
- **README:** replace the App Link paragraph in `mobile/README.md` (`:152`, `:197`) with the native flow and the Google Cloud Android-client requirement. In `backend/README.md`, rewrite `:60` (it says mobile uses the PKCE/`redirect_target` flow) and add the two routes to the table at `:71-78`. Add the Android OAuth client to `docs/services.md:16`.

## Left to the builder

- Exact `androidx.credentials` and `googleid` versions, and whether `expo-modules-core`'s Coroutine `AsyncFunction` needs anything in the module's `build.gradle`.
- The module's `android/build.gradle`, using `expo-module-gradle-plugin` as Expo SDK 58's own modules do.

## Open after this

- **User, before the release:**
  1. Create the Android OAuth client in Google Cloud.
  2. Deploy the backend.
  3. Approve one EAS dev build for the device pass, then the Play release.
- **After merge**, the production-update workflow reports "native release needed": no JS fix reaches installed builds until the Play release ships.
- **Risk to check on device:** account linking assumes the ID token's `sub` equals the userinfo `id` stored as `google_id` today. They are documented as the same Google account ID. If they weren't, an existing user would get the 409 conflict rather than a wrong account. The device pass signs in with an account that already exists.
- **Later cleanup**, once testers run the new build: remove `/oauth-redirect` (web page, route, test script, `shell.returnToApp*` keys) and `redirect_target`/`client_state`/PKCE from the Google start, and empty `MOBILE_OAUTH_REDIRECT_ALLOWLIST`. That is a separate spec.
