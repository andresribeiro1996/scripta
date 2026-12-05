# Native Google Sign-In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mobile Google sign-in uses Android's Credential Manager sheet and a backend-verified ID token instead of a Custom Tab and an App Link redirect.

**Architecture:** The backend gets two routes: one issues a single-use nonce plus the web client ID, the other verifies a Google ID token and runs the existing Google login. A local Expo module wraps `androidx.credentials`. The mobile redirect-flow code is deleted. The backend's redirect flow stays for installed builds.

**Tech Stack:** TypeScript, Fastify, google-auth-library, `node:test` via `tsx --test`; Expo SDK 58 local module (Kotlin, `expo-modules-core`), `androidx.credentials`, `googleid`.

**Spec:** `docs/superpowers/specs/2026-12-05-native-google-sign-in-design.md`

**Base:** `main` at `13c2db5`. Line numbers are as of that commit.

## Global Constraints

- No comments in code. Drop imports that become unused.
- Every new backend `*.test.ts` goes into the explicit `test` list in `backend/package.json`.
- Catch only the failures named in the spec. Everything else propagates.
- Don't touch the redirect flow on the backend or the web: `/auth/google`, `/auth/google/callback`, `/auth/google/exchange`, `googleStartRequest.ts`, `mobileRedirectAllowlist.ts`, `OAuthRedirectPage.tsx`. Installed builds still use them.
- This container has no Android SDK, so the Kotlin is not compiled until a dev build. Keep it to the APIs named in the spec.
- Verify each task with `node scripts/gate.mjs docs/superpowers/plans/2026-12-05-native-google-sign-in.md <N>` before committing.

## Review Focus

- **The nonce is taken from the verified token and consumed exactly once.** A token whose nonce was never issued, has expired, or was already used gets a 401. A `verify` failure that is a `GaxiosError` is rethrown, not reported as 401.
- **`verifyIdToken` gets `audience: env.GOOGLE_CLIENT_ID`.** Without an audience, any Google-signed token for any app would pass.
- **`email_verified` must be exactly `true`**, the same rule as the callback (`plugin.ts:225`).
- **The callback's behaviour is unchanged** after its completion code moves into the shared function: same status codes, same `markEmailVerified` condition, same redirect.
- **Cancel stays silent on the login screen.** `ERR_CANCELLED` maps to `GoogleSignInCancelledError`, which `login.tsx:98` already ignores.

---

### Task 1: Backend ID-token sign-in

**Files:**
- Create: `backend/src/modules/auth/googleSignInNonce.ts`
- Create: `backend/src/modules/auth/googleSignInNonce.test.ts`
- Create: `backend/src/modules/auth/googleIdToken.ts`
- Create: `backend/src/modules/auth/googleIdToken.test.ts`
- Modify: `backend/src/modules/auth/plugin.ts`
- Test: `backend/src/modules/auth/plugin.test.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `backend/package.json`
- Modify: `backend/README.md`

- [ ] **Step 1: Write failing tests.**
  - `googleSignInNonce.test.ts`:
    - a fresh nonce consumes once, then not again;
    - an unknown nonce doesn't consume;
    - an expired nonce doesn't consume. Use `node:test`'s `mock.timers` with `Date`, or follow how `googleOAuthFlow.test.ts` tests expiry.
  - `googleIdToken.test.ts`, with a fake `verify` and a fake `consumeNonce`:
    - a valid payload with a live nonce returns `{ googleId: sub, email }`;
    - `verify` throwing a plain `Error` → `GoogleIdTokenInvalidError`;
    - `verify` throwing a `GaxiosError` → the same error rethrown;
    - an `undefined` payload → `GoogleIdTokenInvalidError`;
    - a missing nonce → `GoogleIdTokenInvalidError`;
    - `consumeNonce` returning `false` → `GoogleIdTokenInvalidError`;
    - `email_verified: false`, or no email → `GoogleNoEmailError`.
  - `plugin.test.ts`:
    - `POST /auth/google/native/nonce` → 200 with a non-empty `nonce` and `clientId === "dummy-client-id"`;
    - `POST /auth/google/native` with `{}` → 400;
    - `POST /auth/google/native` with `{ idToken: "not-a-jwt" }` → 401. Real `verifyIdToken` rejects a malformed token before any network call.
  - Add both new test files to `backend/package.json`'s `test` list. Run `npm test --workspace backend`. Expected: the new tests FAIL.
- [ ] **Step 2: Implement** as the spec's "Backend" section says.
  - Build one `OAuth2Client` when the plugin registers.
  - Move `plugin.ts:229-239` into a local `completeGoogleLogin(request, reply, profile)` that both routes call. It returns either the reply it sent (409) or `{ user, tokens }`.
  - Add `auth.googleTokenInvalid` in en ("Google sign-in could not be verified. Try again.") and pt-PT ("Não foi possível verificar o início de sessão Google. Tente novamente.").
  - Add both routes to the routes list in `backend/README.md`.
- [ ] **Step 3: Verify.** Run `npm run build --workspace @scripta/shared`, `npm run typecheck --workspace backend` and `npm test --workspace backend`. Expected: PASS.
- [ ] **Step 4: Commit.**

### Task 2: Local Credential Manager module

**Files:**
- Create: `mobile/modules/google-credential/`

- [ ] **Step 1:** Scaffold with `cd mobile && npx create-expo-module@latest --local` and name it `google-credential`, then:
  - delete the iOS folder, the web file and the example view;
  - set `expo-module.config.json` to `{ "platforms": ["android"], "android": { "modules": ["expo.modules.googlecredential.GoogleCredentialModule"] } }`;
  - in the module's `android/build.gradle`, add the three dependencies from the spec at their current stable versions.
- [ ] **Step 2:** Write `GoogleCredentialModule.kt` and `index.ts` as the spec's "Mobile" section says. Module name `GoogleCredential`. `index.ts` exports only `signIn`.
- [ ] **Step 3: Verify.** Run `npm run typecheck --workspace mobile` and `cd mobile && npx expo-doctor`. Expected: PASS. Report that the Kotlin is uncompiled here.
- [ ] **Step 4: Commit.**

### Task 3: Mobile sign-in on the native sheet

**Files:**
- Modify: `mobile/src/features/auth/googleSignIn.ts`
- Modify: `mobile/src/core/auth.tsx`
- Delete: `mobile/src/features/auth/googleSignInResult.ts`
- Delete: `mobile/src/features/auth/googleSignInResult.test.ts`
- Delete: `mobile/src/features/auth/pkce.ts`
- Modify: `mobile/src/features/auth/nativeIntent.ts`
- Test: `mobile/src/features/auth/nativeIntent.test.ts`
- Modify: `mobile/src/i18n/messages/en/shell.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/shell.ts`
- Test: `mobile/src/i18n/i18n.test.ts`
- Modify: `mobile/app.json`
- Modify: `mobile/README.md`

- [ ] **Step 1:** Rewrite `startGoogleSignIn()` to return `Promise<string>` (the ID token), as the spec says.
  - Get the nonce through the same `apiClient` that `auth.tsx` uses. If `googleSignIn.ts` can't import it without a cycle, have `signInWithGoogle` fetch the nonce and pass it in.
  - Keep `GoogleSignInCancelledError` exported from the same place, because `auth.tsx:53` re-exports it.
- [ ] **Step 2:** In `auth.tsx:134-143`, POST `/auth/google/native` with `{ idToken }`. Set the user and tokens as before.
- [ ] **Step 3:** Delete the dead code listed in the spec.
  - Remove `/oauth-redirect` from `APP_LINK_RETURNS` and its cases in `nativeIntent.test.ts`. Keep a `/socials-redirect` case so the test still covers the cold-start rule.
  - Remove the `authorizationCodeFromGoogleRedirect` import and assertions from `i18n.test.ts`. Rename the test to drop "and the sign-in redirect error".
  - Remove the `/oauth-redirect` data entry from `app.json`.
  - Leave `expo-web-browser` and `expo-crypto` alone; socials and dailyChapter still use them.
- [ ] **Step 4:** In `mobile/README.md`, rewrite the `/oauth-redirect` row (`:152`) and the App Link paragraph (`:197`). Google sign-in now uses the Credential Manager sheet and `POST /auth/google/native`, and needs a Google Cloud Android OAuth client for `com.atmyshelf.app` with the SHA-1 of the Play app-signing key, the EAS upload keystore and the debug key. Expo Go can't run it. The socials App Link text stays.
- [ ] **Step 5: Verify.** Run `npm run build --workspace @scripta/shared`, `npm run typecheck --workspace mobile`, `npm test --workspace mobile` and `cd mobile && npx expo-doctor`. Run `rg -n "oauth-redirect|pkce|googleSignInResult" mobile/src mobile/app.json`; expected: no hits. Expected: PASS.
- [ ] **Step 6: Commit.**

## After the tasks (each needs the user's yes)

1. The user creates the Android OAuth client in Google Cloud.
2. `deploy-ops` / the `ship` skill deploys the backend.
3. A development build is made. Then `device-checker` covers:
   - Google sign-in with an account that already exists, landing on the library with no browser tab;
   - swiping the sheet away, which leaves the login screen with no error;
   - sign-out, then sign-in again.
4. The Play release.
