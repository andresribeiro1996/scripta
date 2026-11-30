# Verify to Share Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An account with an unverified email can't newly expose its data. Web and mobile answer the refusal with one "Verify your email to share" dialog that sends the verification email in place.

**Architecture:** The auth module exports `isEmailVerified(userId)`, which reads the user row; app.ts injects it into the library, murals, community and socials modules. Each gated route passes the boolean into its service, and the service refuses only at the point where it would mint a new token or widen exposure, by throwing `EmailUnverifiedError`. The global `handleError` turns that into a 403 `{ error, code: "email_unverified" }`. On the clients, `ApiError` carries `code`; a provider exposes `useVerifyEmailPrompt()`; and every gated entry point calls it first in its catch.

**Tech Stack:** Fastify + node:sqlite (backend), React/Vite (frontend), Expo/React Native (mobile), `@scripta/shared`.

**Spec:** `docs/superpowers/specs/2026-11-30-verify-to-share-design.md`

## Global Constraints

- Refusal: HTTP 403, body `{ error: <localized text>, code: "email_unverified" }`. The code string lives once, as `EMAIL_UNVERIFIED` in `packages/shared/src/auth.ts`.
- Backend copy key `auth.emailUnverified`: en `"Verify your email before sharing."`, pt-PT `"Verifique o seu email antes de partilhar."`
- Client copy, in both clients' `shell` namespace:
  - `shell.verifyToShareTitle`: en `"Verify your email to share"`, pt-PT `"Verifique o seu email para partilhar"`
  - `shell.verifyToShareBody`: en `"Share links, a published shelf and connected accounts need a verified email. We'll send a link to {email}."`, pt-PT `"Ligações de partilha, uma estante publicada e contas ligadas exigem um email verificado. Enviamos uma ligação para {email}."`
  - `shell.verifyEmailBadge`: en `"Verify email"`, pt-PT `"Verificar email"`
  - Reuse the existing `shell.sendVerificationEmail` and `shell.emailDeliveryUnavailable`. Both clients already have both keys; add neither.
- Backfill cutoff: `created_at < '2026-09-16T00:00:00Z'`. It is a data write, so Google sign-in no longer takes over a backfilled account. Accepted: production has two real accounts, both the owner's.
- `EmailUnverifiedError` lives in `backend/src/emailUnverified.ts`, which imports only `i18n/index.ts`. Services import it from there, never from `auth/index.js`, which loads `config/env.ts` and exits the process in tests without env.
- Never gated: unshare, unpublish, social disconnect, posting through an existing connection, turning a feed setting off, and returning an existing share token.
- Verified state is read from the user row per request, never from a JWT claim.
- No comments in code. Run `typecheck` and `lint` in every package touched.
- A new backend test file must be added by hand to the explicit `test` list in `backend/package.json`.

## Review Focus

- **An unverified user who already has a library, mural or card link reopens the share sheet.** The existing link comes back with 200. Pinned in Task 4 and Task 5.
- **An unverified user with no feed-settings row saves the defaults unchanged, or toggles `readerGlyph` between `undefined` and `false`.** Allowed, because nothing turned on. Pinned in Task 5.
- **A user verifies in the browser, then retries in an app session that is already open.** The same access token now succeeds, with no re-login. Pinned in Task 6.
- **A refused optimistic toggle (reader glyph, feed settings).** The UI snaps back to the saved value and the verify dialog opens, with no generic error toast. Covered in Task 7 and Task 8 steps.
- **On mobile, the refusal comes from inside a bottom sheet or dialog** (`ContentShareSheet`, `FeedSettingsDialog`). The verify dialog must be visible on top, not hidden under the sheet. Device pass in Task 8.

---

### Task 1: Backfill verified state for Google and pre-cutoff accounts

**Files:**
- Modify: `backend/src/modules/auth/adapters/sqlite/connection.ts`
- Test: `backend/src/modules/auth/adapters/sqlite/sqliteAuthRepository.test.ts`
- Modify: `backend/src/modules/auth/README.md`

**Interfaces:**
- Produces: `applyAuthMigrations(db)` (existing) now also backfills `email_verified_at`.

- [ ] **Step 1: Write the failing test.** Add `test("applyAuthMigrations backfills verified state for Google and pre-cutoff accounts", ...)`. Start from `freshDb()` and insert four rows with explicit `created_at`:
  - `old`: password, `2026-09-15T23:59:59.000Z`
  - `new`: password, `2026-09-16T00:00:00.000Z`
  - `google`: `google_id` set, `2026-11-01T00:00:00.000Z`
  - `done`: `email_verified_at = '2026-10-01T00:00:00.000Z'`, `2026-09-01T00:00:00.000Z`

  Call `applyAuthMigrations(db)` again. Assert:
  - `old` and `google` have a non-null `email_verified_at`.
  - `new` stays `null`.
  - `done` still equals `'2026-10-01T00:00:00.000Z'`.
  - Running `applyAuthMigrations(db)` a third time changes nothing (compare the rows before and after).
- [ ] **Step 2: Run the test and see it fail.** `cd backend && npx tsx --test src/modules/auth/adapters/sqlite/sqliteAuthRepository.test.ts`. Expected: FAIL on `old`'s `email_verified_at`.
- [ ] **Step 3: Implement.** In `applyAuthMigrations`, after `db.exec(schema)` (the users table exists by then on a fresh DB), run `UPDATE users SET email_verified_at = ? WHERE email_verified_at IS NULL AND (google_id IS NOT NULL OR created_at < '2026-09-16T00:00:00Z')` with the current ISO time.
- [ ] **Step 4: Run the test and see it pass.** Same command. Expected: PASS, including the existing `applyAuthMigrations is idempotent` test.
- [ ] **Step 5: Update the auth README.** In its Migration paragraph, say Google accounts and accounts created before 2026-09-16 are marked verified at boot, and that sharing needs a verified email.
- [ ] **Step 6: Commit.** Message: "Mark Google and pre-verification accounts verified". The body says why: Google vouched for the address, and accounts from before 2026-09-16 never got a verification email.

### Task 2: Gate foundation (code, check, error, handler)

**Files:**
- Modify: `packages/shared/src/auth.ts`
- Test: `packages/shared/src/auth.test.ts`
- Modify: `backend/src/modules/auth/publicProfile.ts`
- Test: `backend/src/modules/auth/publicProfile.test.ts`
- Create: `backend/src/emailUnverified.ts`
- Modify: `backend/src/modules/auth/index.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/worksErrors.test.ts`

**Interfaces:**
- Produces, from `@scripta/shared`:
  - `export const EMAIL_UNVERIFIED = "email_unverified";`
  - `export function isEmailUnverified(error: unknown): boolean`. It is duck-typed: true when `error` is an object whose `code === EMAIL_UNVERIFIED`.
- Produces, from `backend/src/modules/auth/index.ts`:
  - `isEmailVerified(userId: string): boolean`. True when the row exists and `email_verified_at` is non-null.
- Produces, from `backend/src/emailUnverified.ts`: `class EmailUnverifiedError extends LocalizedError` (from `backend/src/i18n/index.ts`) with key `"auth.emailUnverified"`. `auth/index.ts` re-exports it; services import it from `emailUnverified.ts` directly.
- Produces: `handleError` answers `EmailUnverifiedError` with `reply.code(403).send({ error: t(localeOf(request), "auth.emailUnverified"), code: EMAIL_UNVERIFIED })`.

- [ ] **Step 1: Write the failing tests.**
  - `auth.test.ts`: `isEmailUnverified({ code: "email_unverified" })` is true. `isEmailUnverified(new Error("x"))`, `isEmailUnverified({ status: 403 })` and `isEmailUnverified(null)` are false.
  - `publicProfile.test.ts`: insert an unverified and a verified user. `isEmailVerified` returns false and true respectively, and false for an unknown id.
  - `worksErrors.test.ts` (it already has the env preamble and imports `app.js`): build `Fastify()`, `setErrorHandler(handleError)`, add a route that throws `new EmailUnverifiedError()`, and inject it with `accept-language: pt-PT`. Expect status 403 and body `{ error: "Verifique o seu email antes de partilhar.", code: "email_unverified" }`.
- [ ] **Step 2: Run them and see them fail.**
  - `npm run test --workspace @scripta/shared`. Expected: FAIL, `isEmailUnverified` not exported.
  - `cd backend && npx tsx --test src/modules/auth/publicProfile.test.ts src/worksErrors.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Add the shared constant and helper.
  - Add `isEmailVerified` to `publicProfile.ts` next to `userHasUsername`, using the same `statements()` cache.
  - Create `emailUnverified.ts` with the error class.
  - Export `isEmailVerified` from `auth/index.ts` and re-export the error.
  - Add the two i18n keys, with the Global Constraints copy.
  - Add the `handleError` branch before the generic 4xx path.
  - Run `npm run build --workspace @scripta/shared` so the backend sees the new export.
- [ ] **Step 4: Run them and see them pass.** Same commands. Expected: PASS.
- [ ] **Step 5: Commit.** Message: "Add the email-unverified refusal".

### Task 3: Dev seeders create verified accounts

Runs before any gate, so CI's fixture check never meets a 403.

**Files:**
- Modify: `scripts/dev-account.mjs`
- Modify: `backend/scripts/three-users.mjs`

**Interfaces:**
- Consumes: nothing from earlier tasks. The gates in Tasks 4–6 rely on this.

Placement:
- `dev-account.mjs`: call `authRepository.markEmailVerified(user.id)` after the signup-or-login block, before `authDb.close()`, so an existing dev account is fixed too.
- `three-users.mjs`: run `UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE username IN ('fixture_alice','fixture_bob','fixture_charlie')` on `join(directory, "auth.sqlite")`. Put it after signup and before the first `/library/share`, and also in the manifest-exists branch.
- `scripts/dev-community.mjs` creates no accounts and needs no change.

- [ ] **Step 1: Implement** the placement above.
- [ ] **Step 2: Seed and inspect.** `cd backend && npx tsx scripts/three-users.mjs --reset --seed-only`, then `sqlite3 data/three-users/auth.sqlite "SELECT username, email_verified_at FROM users"`. Expected: all three fixture users have a non-null `email_verified_at`. Then `npm run test:fixture --workspace backend`. Expected: exit 0.
- [ ] **Step 3: Run the script tests.** `npm run test:scripts`. Expected: PASS.
- [ ] **Step 4 (optional): Run `node scripts/dev-account.mjs`** only with a claimed dev slot, per `docs/dev-workflow.md`. Skip it if no slot is free.
- [ ] **Step 5: Commit.** Message: "Seed dev and fixture accounts as verified".

### Task 4: Gate library and mural share links

**Files:**
- Modify: `backend/src/modules/library/service.ts`
- Modify: `backend/src/modules/library/routes.ts`
- Modify: `backend/src/modules/library/plugin.ts`
- Test: `backend/src/modules/library/service.test.ts`
- Modify: `backend/src/modules/murals/service.ts`
- Modify: `backend/src/modules/murals/routes.ts`
- Modify: `backend/src/modules/murals/plugin.ts`
- Test: `backend/src/modules/murals/service.test.ts`
- Test: `backend/src/modules/library/routes.test.ts`
- Test: `backend/src/modules/library/import/parseImport.test.ts`
- Test: `backend/src/modules/library/publicViews.test.ts`
- Test: `backend/src/modules/murals/routes.test.ts`
- Test: `backend/src/modules/murals/home.test.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Consumes: `isEmailVerified` and `EmailUnverifiedError` from Task 2.
- Produces:
  - `LibraryService.share(userId: string, emailVerified: boolean): LibraryDocument`
  - `MuralsService.share(userId: string, id: string, emailVerified: boolean): WireMural | undefined`
  - `LibraryPluginOptions` and `MuralsPluginOptions` each gain a required `isEmailVerified: (userId: string) => boolean`. app.ts passes the auth export.
  - Route builders: `buildLibraryRoutes(service: LibraryService, isEmailVerified: (userId: string) => boolean)` and `buildMuralRoutes(service: MuralsService, isEmailVerified: (userId: string) => boolean, resolveWorks: typeof resolveEntryWorks = resolveEntryWorks)`. Each share route calls `service.share(..., isEmailVerified(request.user.id))`.

- [ ] **Step 1: Write the failing tests.** Same shape in both service test files:
  - `share` with `emailVerified: false` on a document or mural that has no token throws `EmailUnverifiedError` and leaves `share_token` null.
  - With `false` on one that already has a token, it returns that same token.
  - With `true`, it mints a token.
  - Update the existing `share` calls in the tests to pass `true`.
- [ ] **Step 2: Run them and see them fail.** `cd backend && npx tsx --test src/modules/library/service.test.ts src/modules/murals/service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In both services, throw after the existing-token early return and before minting. Thread `isEmailVerified` from app.ts through plugin options to the route builder. In the other test files listed, pass `true` to `share` and `() => true` to the route builders, so typecheck passes and existing tests keep their meaning.
- [ ] **Step 4: Run them and see them pass.** Same command, plus `cd backend && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: "Need a verified email for new library and mural links".

### Task 5: Gate community card share, publish, feed settings and shelf mural

**Files:**
- Modify: `backend/src/modules/community/service.ts`
- Modify: `backend/src/modules/community/domain/visibility.ts`
- Modify: `backend/src/modules/community/routes.ts`
- Modify: `backend/src/modules/community/plugin.ts`
- Test: `backend/src/modules/community/service.test.ts`
- Test: `backend/src/modules/community/cardShare.test.ts`
- Test: `backend/src/modules/community/routes.test.ts`
- Test: `backend/src/modules/community/backfill.test.ts`
- Test: `backend/src/modules/community/archive.test.ts`
- Test: `backend/src/modules/community/cardImage.test.ts`
- Test: `backend/src/modules/community/domain/visibility.test.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `turnsOnAny(before: FeedSettings, after: FeedSettings): boolean` in `visibility.ts`. It compares `publications`, `reading`, `votes`, `follows` and `readerGlyph`, treating `undefined` as `false`. Reuse `backfillTurnedOn`'s comparison if one already exists rather than duplicating it.
  - Service signatures:
    - `shareCard(userId: string, emailVerified: boolean): LiveCardShare`
    - `publishProfile(userId: string, input: PublishProfileInput, emailVerified: boolean): void`
    - `updateFeedSettings(userId: string, settings: FeedSettings, emailVerified: boolean): void`
    - `setShelfMural(userId: string, muralId: string, emailVerified: boolean): void`
  - The community plugin's own options type (`plugin.ts:28`, the `opts` intersection) gains `isEmailVerified: (userId: string) => boolean`, not `CommunityDeps`, so code that builds the service's deps is untouched. app.ts passes it.
  - `buildCommunityRoutes(service: CommunityService, isEmailVerified: (userId: string) => boolean)`. The public and discover builders don't change.

Refusal rules, applied only when `emailVerified` is false:
- `shareCard`: throw when `repo.getCardShareToken(userId)` is null. Otherwise return the existing token.
- `publishProfile`:
  - If `getProfileRow(userId)?.published !== 1`, throw.
  - If the profile is already published, throw when `input.muralId !== undefined && input.muralId !== existing.mural_id`, or when `input.shareReading === true && !settingsFor(userId).reading`.
  - Otherwise proceed.
- `updateFeedSettings`: throw when `turnsOnAny(settingsFor(userId), settings)`.
- `setShelfMural`: throw when the profile is published and `muralId !== existing.mural_id`. An unpublished profile may set its mural.
- Throw before any write. The unpublish route stays untouched.

- [ ] **Step 1: Write the failing tests.**
  - `domain/visibility.test.ts`:
    - `turnsOnAny(DEFAULT_FEED_SETTINGS, DEFAULT_FEED_SETTINGS)` is false.
    - `{...DEFAULT_FEED_SETTINGS, readerGlyph: undefined}` → `{..., readerGlyph: false}` is false.
    - `reading` false→true is true.
    - Turning `votes` off is false.
  - `service.test.ts`, unverified account:
    - Publishing an unpublished profile throws `EmailUnverifiedError`, and the profile row stays unpublished.
    - On a published profile:
      - `publishProfile(u, {}, false)` succeeds.
      - Same `muralId` succeeds; a different `muralId` throws.
      - `shareReading: true` with reading off throws; `shareReading: false` succeeds.
    - `updateFeedSettings` turning `reading` on throws, and the stored settings are unchanged.
    - Turning `votes` off succeeds.
    - `setShelfMural` to a different mural on a published profile throws; on an unpublished profile it succeeds.
  - Verified account: each of the above succeeds.
  - `cardShare.test.ts`: an unverified account without a token throws; with an existing token, it returns that token.
  - `routes.test.ts`: `PUT /community/profile/feed-settings` with a fake service that throws `EmailUnverifiedError`, on an app that uses `handleError`, returns 403 with `code: "email_unverified"`, not 500. Mirror how Task 2's test builds the handler.
- [ ] **Step 2: Run them and see them fail.** `cd backend && npx tsx --test src/modules/community/service.test.ts src/modules/community/cardShare.test.ts src/modules/community/routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the rules above. Each route passes `isEmailVerified(request.user.id)`. Thread `isEmailVerified` from app.ts. Existing callers: `backfill.test.ts` and `archive.test.ts` register `communityPlugin`, so add `isEmailVerified: () => true` to its options; `cardShare.test.ts`, `routes.test.ts` and `cardImage.test.ts` pass `() => true` to `buildCommunityRoutes` and `true` to the changed service calls.
- [ ] **Step 4: Run them and see them pass.** Same command, plus `cd backend && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: "Need a verified email to publish or widen a shelf".

### Task 6: Gate social connections, and an end-to-end wiring test

**Files:**
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `backend/src/modules/socials/plugin.ts`
- Test: `backend/src/modules/socials/routes.test.ts`
- Test: `backend/src/modules/socials/plugin.test.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/src/verifyToShare.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Consumes: Tasks 2, 4 and 5.
- Produces:
  - `socialsPlugin(app, opts: { isEmailVerified: (userId: string) => boolean })`
  - `buildSocialsRoutes(service: SocialsService, isEmailVerified: (userId: string) => boolean)`
  - `POST /socials/:provider/link-session` and `POST /socials/bluesky/connect` throw `EmailUnverifiedError` first, right after `authGuard`, before provider and config checks.

- [ ] **Step 1: Write the failing tests.**
  - `socials/routes.test.ts`: register `handleError` on the test app, as in Task 5's routes test, so the throw comes back as 403 and not 500. With `isEmailVerified = () => false`, both routes give the refusal; `DELETE`/disconnect and `POST /socials/:provider/post` are unaffected. With `() => true`, behaviour matches today.
  - `verifyToShare.test.ts`: copy the env preamble from `worksErrors.test.ts`, `buildApp()`, then sign up through `POST /auth/signup`. A new signup is after the cutoff, so it is unverified.
    - With its access token, `POST /community/card/share`, `PUT /community/profile/publish`, `POST /socials/bluesky/connect` and `POST /murals/:id/share` (on a mural created through the API) each return 403 with `code: "email_unverified"`.
    - `DELETE /community/profile/publish` does not return 403.
    - Then run `UPDATE users SET email_verified_at = ...` on the auth DB, and the same token succeeds on `POST /community/card/share` (200).
- [ ] **Step 2: Run them and see them fail.** `cd backend && npx tsx --test src/modules/socials/routes.test.ts src/verifyToShare.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Thread `isEmailVerified` into the socials plugin and routes, and pass it in app.ts (`app.register(registerSocialsModule, { isEmailVerified })`). Update `plugin.test.ts`'s registration to pass `{ isEmailVerified: () => true }`. Add `src/verifyToShare.test.ts` to `backend/package.json`'s `test` list.
- [ ] **Step 4: Run them and see them pass.** `node scripts/gate.mjs` from the worktree root. Expected: RESULT: PASS.
- [ ] **Step 5: Commit.** Message: "Need a verified email to connect a social account".

### Task 7: Web verify dialog and entry points

**Files:**
- Modify: `frontend/src/api/client.ts`
- Create: `frontend/scripts/test-api-error-code.mts`
- Create: `frontend/src/auth/VerifyEmailDialog.tsx`
- Modify: `frontend/src/AccountApp.tsx`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`
- Modify: `frontend/src/components/ShareModal.tsx`
- Modify: `frontend/src/components/OwnShelfView.tsx`
- Modify: `frontend/src/components/readerCard/ReaderGlyphSetting.tsx`
- Modify: `frontend/src/components/SocialsSection.tsx`

**Interfaces:**
- Consumes: `isEmailUnverified` and `AccountSecurity` from `@scripta/shared`, and the 403 body from Task 2.
- Produces:
  - `ApiError` gains `readonly code?: string`, read from `body.code` when it is a string.
  - `VerifyEmailDialog.tsx` exports `VerifyEmailProvider` and `useVerifyEmailPrompt(): (error: unknown) => boolean`. The hook returns true and opens the dialog when `isEmailUnverified(error)`; otherwise it returns false.
  - It also exports `useOpenVerifyEmail(): () => void`, which opens the dialog with no error. Task 9's badge uses it.
  - Outside a `VerifyEmailProvider` the hooks don't throw: `useVerifyEmailPrompt` returns `() => false` and `useOpenVerifyEmail` a no-op. Public pages and `frontend/scripts/test-reader-card-editor.mts`, which renders `ReaderGlyphSetting` bare, keep working.

Dialog contents:
- Built on `Sheet`, with `shell.verifyToShareTitle` as the title.
- Body: `shell.verifyToShareBody`, with `{email}` from `GET /auth/account` (query key `["account-security"]`).
- A `BUTTON_PRIMARY` `shell.sendVerificationEmail` that posts `/auth/verification-email`.
- On success it shows the response's `message`. On failure it shows the `ApiError` message, so the 1-minute cooldown text appears as-is.
- When `emailEnabled` is false, it shows `shell.emailDeliveryUnavailable` instead of the button.

Mount `VerifyEmailProvider` inside `ConfirmProvider` in `AccountApp.tsx:43`.

Entry points: each `catch` first does `if (promptVerify(err)) return;`, keeping its existing rollback before that line. The `run` helpers (`OwnShelfView.tsx:86`, `MyShelfScreen.tsx:112`) have a bare `catch {` and return `Promise<boolean>`: bind the error, and on a refusal skip `setError(...)`, still run the `AFTER_SHELF_PUBLISH_FAILED` invalidations, then `return false;`. Any other error keeps today's path:
- `ShareModal.handleShare`
- `OwnShelfView.run`. This covers publish, the shelf-mural switch and feed settings. Unpublish goes through `run` too, but is never refused.
- `ReaderGlyphSetting`. Restore the cache first.
- `SocialsSection`, both the OAuth start and Bluesky connect catches.

- [ ] **Step 1: Write the failing test.** In `test-api-error-code.mts`, stub `fetch` to return 403 `{ error: "x", code: "email_unverified" }`. `apiFetch` rejects with an `ApiError` whose `code === "email_unverified"` and `status === 403`, and `isEmailUnverified` of it is true. A body without `code` gives `code === undefined`.
- [ ] **Step 2: Run it and see it fail.** `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-api-error-code.mts`. Expected: FAIL.
- [ ] **Step 3: Implement** `ApiError.code`, the dialog and provider, the copy, and the four entry points.
- [ ] **Step 4: Verify.**
  - `cd frontend && npm run typecheck && npm run lint && npm test`. Expected: PASS.
  - Then do a browser-preview pass on an unverified, post-cutoff account against the local stack:
    - Library Share opens the dialog.
    - Publishing the shelf opens the dialog, with no generic "shelf action failed" text.
    - Turning reading on in feed settings opens the dialog, and the toggle snaps back.
  - Take a screenshot as proof.
- [ ] **Step 5: Commit.** Message: "Ask web users to verify when sharing is refused".

### Task 8: Mobile verify dialog and entry points

**Files:**
- Modify: `mobile/src/core/apiClient.ts`
- Test: `mobile/src/core/apiClient.test.ts`
- Create: `mobile/src/features/auth/VerifyEmailDialog.tsx`
- Modify: `mobile/src/app/_layout.tsx`
- Modify: `mobile/src/i18n/messages/en/shell.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/shell.ts`
- Modify: `mobile/src/features/sharing/ContentShareSheet.tsx`
- Modify: `mobile/src/features/community/MyShelfScreen.tsx`
- Modify: `mobile/src/features/community/FeedSettingsDialog.tsx`
- Modify: `mobile/src/features/readerCard/ReaderGlyphSetting.tsx`
- Modify: `mobile/src/features/socials/SocialsSection.tsx`
- Create: `mobile/src/features/auth/useAccountSecurity.ts`
- Modify: `mobile/src/app/account-security.tsx`
- Modify: `mobile/src/features/community/ProfileScreen.tsx`

**Interfaces:**
- Consumes: as in Task 7.
- Produces:
  - Mobile `ApiError` gains `readonly code?: string`, read from `response.body.code`. Widen the body type to include `code?: string`.
  - `VerifyEmailProvider`, `useVerifyEmailPrompt(): (error: unknown) => boolean` and `useOpenVerifyEmail(): () => void`, same contract as web, including the no-throw fallback outside the provider. The dialog is built on `Dialog` from `../../ui`, with the same contents as web, using `apiClient.request(..., { auth: true })`.

Mount the provider inside the `QueryClientProvider` in `AccountRoutes` (`_layout.tsx:41`), wrapping `RootStack`. The dialog fetches `["account-security"]`, so it must sit below the query client; `ToastProvider` is above it.

Entry points, each with `if (promptVerify(reason)) { ...; return; }` first:
- `ContentShareSheet.run`
- `MyShelfScreen.run`, as on web: skip `setError`, keep the invalidations, `return false;`
- `FeedSettingsDialog`'s save
- `ReaderGlyphSetting`. Restore the cache first.
- `SocialsSection`'s `enable` and `submitBluesky`

When the refusal comes from inside a sheet or dialog, close that parent before prompting, so the verify `Dialog` isn't stacked underneath:
- `ContentShareSheet` and `FeedSettingsDialog` call their `onClose`.
- `MyShelfScreen`: the publish confirm `Dialog` (`setConfirmingPublish(false)`, near `MyShelfScreen.tsx:340`) and the `MuralPicker` (`setSwitchingMural(false)`).
- `SocialsSection`: the Bluesky `Sheet` (`setBlueskyOpen(false)`, near `SocialsSection.tsx:90`).

- [ ] **Step 1: Write the failing test.** In `apiClient.test.ts`, a 403 response with `{ error: "x", code: "email_unverified" }` rejects with `ApiError` where `code === "email_unverified"`. Without `code`, it is `undefined`.
- [ ] **Step 2: Run it and see it fail.** `cd mobile && npx tsx --test src/core/apiClient.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `ApiError.code`, the dialog and provider, the copy, and the five entry points.
- [ ] **Step 4: Verify.**
  - `cd mobile && npm run typecheck && npm test`. Expected: PASS.
  - Then dispatch `device-checker` with an unverified, post-cutoff account. Screens to check:
    - Library Share sheet → Enable link
    - My shelf → Publish
    - Feed settings → turn reading on
    - Socials → Connect Bluesky

    Each must show the verify dialog on top, with nothing behind it still open.
- [ ] **Step 5: Commit.** Message: "Ask mobile users to verify when sharing is refused".

### Task 9: Web header badge

**Files:**
- Modify: `frontend/src/auth/VerifyEmailDialog.tsx`
- Modify: `frontend/src/layouts/DashboardLayout.tsx`
- Modify: `frontend/src/components/page/Page.tsx`
- Create: `frontend/scripts/test-verify-email-badge.mts`
- Create: `frontend/src/auth/useAccountSecurity.ts`
- Modify: `frontend/src/auth/AccountSecuritySection.tsx`
- Modify: `frontend/src/auth/DeleteAccountSection.tsx`
- Modify: `frontend/src/components/OwnShelfView.tsx`
- Modify: `frontend/src/components/ShareModal.tsx`
- Modify: `frontend/src/components/SocialsSection.tsx`
- Modify: `frontend/src/components/readerCard/ReaderGlyphSetting.tsx`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`

**Interfaces:**
- Consumes: `VerifyEmailProvider` from Task 7, and `AccountSecurity` from `@scripta/shared`.
- Produces:
  - From `VerifyEmailDialog.tsx`: `useVerifyEmailBadge(): { visible: boolean; open: () => void }`. It uses `useQuery({ queryKey: ["account-security"], queryFn: () => apiFetch("/auth/account"), refetchOnWindowFocus: true })` and is enabled only with a session.
  - Also from that file: `showVerifyBadge(account: AccountSecurity | undefined): boolean`, which is `account?.emailVerified === false`.
  - From the same file: `VerifyEmailBadge`, a compact pill button labelled `shell.verifyEmailBadge` that calls `open`. `open` is Task 7's `useOpenVerifyEmail()`.

Placement:
- Pass the badge into `TopBar`'s `end` slot, before `AccountMenu` (`DashboardLayout.tsx:59`).
- Below `lg` there is no app header (`TopBar` is `desktopOnly`; narrow screens have only the bottom nav and the More drawer). There, render the badge in `Page.tsx`'s `<header>`, as the first row, right-aligned, with `lg:hidden`, so it sits at the top of every titled page. Outside the provider (public pages) it renders nothing.
- Never render while the query is loading or errored.
- After a successful send in the dialog, don't hide the badge. It clears on the next refetch once the link has been clicked.

- [ ] **Step 1: Write the failing test.** In `test-verify-email-badge.mts`, check what `showVerifyBadge` returns:
  - `undefined` → false
  - `{ emailVerified: true, ... }` → false
  - `{ emailVerified: false, ... }` → true
- [ ] **Step 2: Run it and see it fail.** `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-verify-email-badge.mts`. Expected: FAIL.
- [ ] **Step 3: Implement** the hook, the helper, the pill and both placements.
- [ ] **Step 4: Verify.**
  - `cd frontend && npm run typecheck && npm run lint && npm test`. Expected: PASS.
  - Browser preview at 1280px and 360px on an unverified account:
    - The pill shows, and tapping it opens the dialog.
    - Mark the account verified in the dev DB, refocus the tab, and the pill disappears.
  - Screenshot both widths.
- [ ] **Step 5: Commit.** Message: "Show a verify-email badge in the web header".

### Task 10: Mobile Home header badge

**Files:**
- Modify: `mobile/src/features/auth/VerifyEmailDialog.tsx`
- Modify: `mobile/src/features/home/HomeScreen.tsx`
- Create: `mobile/src/features/auth/verifyBadge.ts`
- Create: `mobile/src/features/auth/verifyBadge.test.ts`

**Interfaces:**
- Consumes: Task 8's provider, and `AccountSecurity`.
- Produces:
  - `showVerifyBadge(account: AccountSecurity | undefined): boolean` in a pure module, `mobile/src/features/auth/verifyBadge.ts`. Create it alongside the test.
  - `useVerifyEmailBadge(): { visible: boolean; open: () => void }` in `VerifyEmailDialog.tsx`. It uses `useQuery(["account-security"], ...)` through `apiClient.request<AccountSecurity>("/auth/account", { auth: true })` and refetches when `AppState` turns `active`. Follow the existing listener pattern in `mobile/src/core/auth.tsx:116`, or React Query's `focusManager` if the app already wires it.
  - `VerifyEmailBadge`: a compact pill reading `shell.verifyEmailBadge`. `open` is Task 8's `useOpenVerifyEmail()`.

Placement: first child of the Home `HeaderActions`, before the bell (`HomeScreen.tsx:60`). It renders only when `visible`. It must fit beside the bell and bookmark icons at 360dp.

- [ ] **Step 1: Write the failing test.** `verifyBadge.test.ts` makes the same three assertions as Task 9 Step 1.
- [ ] **Step 2: Run it and see it fail.** `cd mobile && npx tsx --test src/features/auth/verifyBadge.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `verifyBadge.ts`, the hook, the pill and the placement.
- [ ] **Step 4: Verify.**
  - `cd mobile && npm run typecheck && npm test`. Expected: PASS.
  - Fold into Task 8's `device-checker` pass, on a 360dp emulator and an unverified account:
    - The Home header shows the pill beside the bell and bookmark, with no clipping. The pill appears only after the query resolves, inside the native-stack `headerRight`, so check the header re-measures and the title isn't squeezed or cut.
    - Tapping it opens the dialog.
    - Mark the account verified in the dev DB, background the app and return to it; the pill is gone.
- [ ] **Step 5: Commit.** Message: "Show a verify-email badge on the mobile Home header".
