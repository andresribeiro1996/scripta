# Security Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix every finding in the 2026-11-30 security review except its accepted risks.

**Architecture:** Seven phases. Each phase is its own branch cut from `main` and its own PR. Phases 1–6 touch mostly separate files and can run in parallel sessions. Phase 7 (zod 4) runs only after phases 1–4 are merged, because it rewrites the backend schemas they edit. Every fix lands in the module that owns the code. Backend changes stay additive for installed clients.

**Tech Stack:** Fastify 5 + TypeScript + `node:sqlite` (`DatabaseSync`) + zod 3 (zod 4 in phase 7), React/Vite PWA on Cloudflare Pages, Expo 58 with expo-updates and EAS.

**Spec:** `docs/security-review-2026-11-30.md`. Finding ids (H1, M2, L8 …) refer to it. Its "Decisions" section is binding.

## Global Constraints

- Repo rules are in `AGENTS.md`, `backend/AGENTS.md`, `frontend/AGENTS.md` and `mobile/AGENTS.md`: minimum code, no code comments, reuse `@scripta/shared`, catch only the expected error.
- Installed apps can't be updated from here. A route or field an installed build still uses is never removed. A new request field is optional, and the old request still succeeds.
- `backend/package.json` `"test"` lists test files explicitly. Prefer adding cases to a test file already on the list. A new `*.test.ts` must be appended to that list, which conflicts across phases, so on rebase keep both sides.
- A new Railway variable goes into `.railway/railway.ts` as `NAME: preserve()`.
- A new `*_DB_PATH` is not allowed. New tables go in an existing module DB, using its `schema.sql` (`CREATE TABLE IF NOT EXISTS`) or its `connection.ts` `hasColumn`-guarded `ALTER TABLE`.
- Verify each phase with `node scripts/gate.mjs` before committing. A branch that touches auth, tokens, OAuth, share links or visibility (phases 2, 4, 6 and 7) runs the `security-review` skill before merge.
- Production changes (Railway env, EAS secrets and builds, Cloudflare) go through `deploy-ops`, and only after the user says yes for that step.
- New user-facing backend messages go in both `backend/src/i18n/messages/en.ts` and `backend/src/i18n/messages/pt-PT.ts`. The phases that add messages will conflict there on rebase; keep both sides.
- Frontend tests live in `frontend/scripts/test-*.mts`, which is what the frontend `test` script runs.

## Deploy order

Each step needs the user's yes and goes through `deploy-ops`.

1. Ship the mobile JS from phases 2 and 4 as an OTA before phase 6 reaches `production`. Phase 6 changes the fingerprint, and installed vc22 builds get no OTAs after that.
2. Before phase 6 merges:
   - Create the file-type EAS secret with the OTA private key.
   - Add `https://atmyshelf.com/oauth-redirect` to `MOBILE_OAUTH_REDIRECT_ALLOWLIST`.
3. After phase 6 merges:
   - Do the native Android build and send it to Play review.
   - From then on, every OTA must be signed, including manual ones from the Mac.
   - Remove `scripta://oauth-redirect` from the allowlist once testers run the new build. That is what closes L4.
4. Phase 5 goes live as soon as Cloudflare Pages deploys `main`, separate from the batched Railway deploy. Its Pages preview check is its only gate.
5. Phase 2's H2 change: before deploy, the user runs a production read counting password accounts with `email_verified_at IS NULL`. Those accounts lose their password and other sessions on their first Google sign-in.

## Review Focus

1. **An installed older app or an open old web tab calls a changed endpoint.** A quiz play with no `startId`, a ballot with `placements: []`, an arena cover or library cover that's `http:`, or a link-session request with no `redirectTarget` must still succeed with the documented fallback. It must not 400. Tests: phase 4 tasks 2 and 3, phase 2 task 2.
2. **A legitimate Google user whose account was linked before this change signs in again** and must not lose their password or sessions. Only the moment of linking an unverified account clears them. Test: phase 2 task 1, "already-linked account keeps password".
3. **The CSP blocks something real.** That would be the sql.js wasm, the service worker, reader card SVG inline styles, covers from arbitrary https hosts, the Google sign-in return, or images from `images.atmyshelf.com`. Test: phase 5 task 1's browser check list.
4. **A guest-only arena duel with zero signed-in votes** must still settle on anonymous votes. Test: phase 4 task 1, "guest-only duel settles on anonymous votes".
5. **A large first import of several thousand new books** must not hit the catalog quota. Test: phase 3 task 1, "a 5,000-book import creates every row".

---

## Phase 1 — Uploads, dependencies, config (branch `security-uploads-deps`)

### Task 1.1: Upload format allowlist and sharp bump (H1)

**Files:**
- Create: `backend/src/storage/uploadFormats.ts`
- Modify: `backend/src/modules/gallery/service.ts`
- Modify: `backend/src/modules/auth/service.ts`
- Modify: `backend/src/modules/books/domain/images.ts`
- Modify: `backend/src/modules/tierlists/shareVideo.ts`
- Modify: `backend/package.json`
- Modify: `package-lock.json`
- Test: `backend/src/modules/gallery/service.test.ts`

- Modify: `backend/src/app.ts`

**Interfaces:**
- Produces `isAcceptedUploadFormat(format: string | undefined): boolean`. It is true only for `jpeg`, `png`, `webp`, `gif` and `heif` (sharp reports AVIF as `heif`).
- Produces `blockUnsafeImageLoaders(): void`. It calls `sharp.block({ operation: ["VipsForeignLoadSvg", "VipsForeignLoadPdf"] })` once. `app.ts` calls it at startup, before any route is registered, because `metadata()` already hands the file to librsvg before the allowlist runs.

- [ ] **Step 1: Write the failing tests.** In the gallery service tests, add two cases. `rejects an SVG upload` uploads a buffer of `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>` and expects `InvalidImageError`. `accepts a PNG upload` stays green. In the auth avatar tests, if a test file covers avatar upload, add the same SVG case expecting `InvalidAvatarError`.
- [ ] **Step 2:** Run `npm test --workspace backend`. Expected: the SVG cases FAIL.
- [ ] **Step 3: Implement.**
  - Add `blockUnsafeImageLoaders` and call it from `app.ts`.
  - Add `isAcceptedUploadFormat` and call it next to each existing `metadata.format` truthiness check: gallery `service.ts:83`, auth avatar `service.ts:287`, books `images.ts` `decodedSize`, and the tierlists share-image decode.
  - In gallery and avatar, add `limitInputPixels: MAX_INPUT_DIMENSION * MAX_INPUT_DIMENSION` (avatar: `MAX_AVATAR_INPUT_DIMENSION`) to their `sharp(buffer)` calls.
  - Bump `sharp` to `^0.35.5` in `backend/package.json`, then run `npm install`.
- [ ] **Step 4:** Run `npm test --workspace backend` and `npm run typecheck --workspace backend`. Expected: PASS.
- [ ] **Step 5:** Commit `Reject non-raster uploads and bump sharp past the librsvg advisory`.

### Task 1.2: Dev and build advisories, CI permissions, Railway IaC drift (L12, hardening)

**Files:**
- Modify: `package-lock.json`
- Modify: `.github/workflows/ci.yml`
- Modify: `.github/workflows/cover-trial.yml`
- Modify: `.railway/railway.ts`

- [ ] **Step 1:** Run `npm audit fix` from the repo root, without `--force`. Then run `npm audit --json` and confirm no high or critical advisory remains except `zod`, which is phase 7. List any that need `--force` in the PR body instead of forcing them.
- [ ] **Step 2:** Add a top-level `permissions: { contents: read }` to `ci.yml` and `cover-trial.yml`.
- [ ] **Step 3:** Add `METRICS_TOKEN: preserve()` and `R2_REPORTS_BUCKET: preserve()` to `.railway/railway.ts` env, in alphabetical order.
- [ ] **Step 4:** Run `node scripts/gate.mjs`. Expected: PASS across every package the lockfile change touches.
- [ ] **Step 5:** Commit `Apply non-breaking audit fixes, read-only CI token, preserve missing Railway vars`.

---

## Phase 2 — Auth and socials (branch `security-auth`)

### Task 2.1: Google link clears an unverified account's password (H2) and the auth hardening items

**Files:**
- Modify: `backend/src/modules/auth/domain/ports.ts`
- Modify: `backend/src/modules/auth/adapters/sqlite/sqliteAuthRepository.ts`
- Modify: `backend/src/modules/auth/service.ts`
- Modify: `backend/src/modules/auth/plugin.ts`
- Modify: `backend/src/config/env.ts`
- Test: `backend/src/modules/auth/accountSecurity.test.ts`

**Interfaces:**
- Produces: `AuthRepository.clearPasswordHash(userId: string): void`.

- [ ] **Step 1: Write the failing tests.**
  - `google link to an unverified password account clears the password and revokes old sessions`:
    1. Sign up `v@example.com` with a password and hold its refresh token R.
    2. Call `loginWithGoogle({googleId:"g1", email:"v@example.com"})`.
    3. Expect password login to fail with `InvalidCredentialsError`, refreshing R to fail, and the returned access token to verify.
  - `already-linked account keeps password`: when the account already has `google_id = "g1"`, `loginWithGoogle` leaves password login working.
  - `verified password account keeps password on first Google link`: an account with `email_verified_at` set keeps its password.
  - `logout-everywhere invalidates live access tokens`: after `logoutEverywhere`, an access token issued before it fails verification.
  - `refresh replay invalidates live access tokens`: the same check on the theft-detection path.
- [ ] **Step 2:** Run the backend tests. Expected: the new cases FAIL.
- [ ] **Step 3: Implement.**
  - In `loginWithGoogle`, when linking `byEmail` and `byEmail.email_verified_at` is falsy:
    1. Call `clearPasswordHash(byEmail.id)`.
    2. Call `revokeSessions(byEmail.id)`.
    3. Call `linkGoogleId`.
    4. Re-read the user with `findUserById` before `issueTokenPair`. `auth_version` changed, and a stale row would mint a dead token.

    Steps 1–3 run in one repository transaction, so a failure can't leave the account half-changed.
  - Replace `revokeAllRefreshTokensForUser` with `revokeSessions` in `logoutEverywhere` and on the replay path.
  - In `plugin.ts`, catch `OAuthAccountConflictError` in the Google callback and reply `409` with the localized `auth.oauthConflict` JSON, matching how the callback's existing 400 and 502 failures reply.
  - Make `JWT_REFRESH_SECRET` optional in `env.ts`. It stays in `railway.ts`.
  - Register `/auth/console` only when `NODE_ENV !== "production"`.
- [ ] **Step 4:** Run `npm test --workspace backend` and `npm run typecheck --workspace backend`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 2.2: Socials connect needs a confirm from the same user (M6)

**Files:**
- Modify: `backend/src/modules/socials/linkSessions.ts`
- Modify: `backend/src/modules/socials/plugin.ts`
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `packages/shared/src/socials/api.ts`
- Modify: `frontend/src/api/socials.ts`
- Modify: `frontend/src/components/SocialsSection.tsx`
- Modify: `mobile/src/features/socials/api.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/socials/routes.test.ts`
- Test: `backend/src/modules/socials/plugin.test.ts`

**Interfaces:**
- Produces, in `linkSessions.ts`:
  - `createPendingConnection(userId: string, provider: string, connection: PendingConnection): string`. It returns a fresh `randomUUID()`, never the linkId, with a 10-minute TTL.
  - `takePendingConnection(pendingId: string, provider: string): { userId: string; connection: PendingConnection } | null`. It is single use.
- Produces the route `POST /socials/:provider/confirm` with body `{ pendingId: string }`, behind `authGuard`:
  - 404 when the pending connection is unknown or expired.
  - 403 when its `userId` isn't `request.user.id`. The pending connection is discarded in this case too.
  - 200 `{ connected: true }` after `saveConnection`.
- Produces an optional `redirectTarget` on `POST /socials/:provider/link-session`. It must equal the socials module constant `MOBILE_SOCIALS_REDIRECT = "scripta://socials-redirect"`, or the request gets a 400.
  - Do not use the Google `MOBILE_OAUTH_REDIRECT_ALLOWLIST`. Any entry on that list becomes a valid Google `redirect_target`, so adding a custom scheme there would reopen L4.
  - A custom scheme is safe here: another app that catches the `pendingId` can't confirm it without the user's Bearer token.
- Old installed clients don't call confirm, so on them a socials connect never saves. This is latent while no provider is configured; note it in the PR body.

- [ ] **Step 1: Write the failing tests.**
  - `callback does not save a connection until confirmed`.
  - `confirm by a different user returns 403 and saves nothing`.
  - `confirm by the minting user saves the connection`.
  - `confirm twice returns 404`.
  - `link-session with a redirectTarget other than MOBILE_SOCIALS_REDIRECT returns 400`.
  - `link-session without redirectTarget still works`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The callback stores the exchanged token with `createPendingConnection` instead of `saveConnection`.
  - It then redirects to `redirectTarget` (if the link session has one) or the existing web URL, adding `social_status=pending&social_pending=<id>`.
  - The web settings page sees `social_status=pending`, calls confirm, then shows the existing connected or error result.
  - Mobile sends `redirectTarget: Linking.createURL("socials-redirect")` and opens the connect URL with `WebBrowser.openAuthSessionAsync`. It reads `social_pending` from the result URL and calls confirm.
- [ ] **Step 4:** Run `node scripts/gate.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 2.3: Rate-limit spoofing through Workers and a per-identifier login limit (M7)

**Files:**
- Modify: `backend/src/config/trustedProxies.ts`
- Modify: `backend/src/modules/auth/routes.ts`
- Test: `backend/src/modules/auth/accountSecurity.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - `X-Forwarded-For from a Workers address is not trusted`. Inject a request with `remoteAddress` in `2a06:98c0::/29` and `X-Forwarded-For: 203.0.113.9`, and expect `request.ip` not to be `203.0.113.9`. Use the `app.inject` options the existing app tests use.
  - `eleventh failed login for one account in 15 minutes returns 429 across IPs`. Ten failed logins, alternating the account's email and username and different XFF values, then the eleventh attempt returns 429 even with the right password.
  - `a successful login resets the failure count`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Remove `"2a06:98c0::/29"` from `TRUSTED_PROXIES`. Reading `CF-Connecting-IP` instead would also mean changing every module's rate-limit key. Without the Workers range, a Worker's forged `X-Forwarded-For` stops at the Worker's own address. Record this reasoning in the commit message.
  - Add a failed-login counter in the auth service: an in-memory map with a 15-minute window and a limit of 10. Key it by the resolved user id, or by the normalized identifier when no user matches, so an account's email and username share one budget. A successful login clears it.
  - The plugin-wide per-IP limit stays.
  - Lockout by an attacker who knows an identifier is accepted. The victim can still sign in with Google or reset the password.
- [ ] **Step 4:** Run the tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit.

---

## Phase 3 — Catalog abuse (branch `security-catalog`)

### Task 3.1: Per-user daily quotas for new catalog rows and external search (M1, L10)

**Files:**
- Create: `backend/src/modules/books/userQuota.ts`
- Modify: `backend/src/modules/books/domain/findOrCreate.ts`
- Modify: `backend/src/modules/books/booksService.ts`
- Modify: `backend/src/modules/books/works.ts`
- Modify: `backend/src/modules/books/routes.ts`
- Modify: `backend/src/modules/books/plugin.ts`
- Modify: `backend/src/modules/books/adapters/sqlite/books.sql`
- Modify: `backend/src/modules/library/service.ts`
- Modify: `backend/src/modules/library/works.ts`
- Modify: `backend/src/modules/library/worksSweep.ts`
- Modify: `backend/src/modules/quizzes/service.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/books/booksService.test.ts`

**Interfaces:**
- Produces `createUserDailyQuota(db: DatabaseSync, kind: "catalog-rows" | "external-search", limit: number, now?: () => Date): { take(userId: string): boolean }`. It is backed by the table `user_daily_quota(user_id TEXT, kind TEXT, day TEXT, used INTEGER, PRIMARY KEY(user_id, kind, day))` in the books DB.
- Limits: `catalog-rows` is 10,000 a day, and `external-search` is 500 a day.
- Produces an `ownerId?: string` parameter on `findOrCreateBook`, `resolveWorksWith`, `resolveWorks` and `enqueueCovers`.
  - With an owner, a new row is created only when `catalogQuota.take(ownerId)` succeeds. Otherwise the call returns `null` and creates nothing, and callers already map `null` to no cover / no work.
  - Without an owner, there is no limit. Only admin `uploadCover` and the seed scripts call without one.
- Consumes `rateLimitKey` from `backend/src/modules/auth/guard.ts`.

**The quota counts at creation, so every path that acts for a user must pass its owner.** First list every caller with `rg -n "findOrCreateBook|resolveWorks\(|resolveWorksWith|enqueueCovers" backend/src`. The known callers are:
- the cover and details routes
- the library save and the `source: "import"` path (`library/service.ts:435`)
- `library/worksSweep.ts`, which passes each library row's `user_id`, so a refused row is retried the next day and not created for free
- quiz `resolveTitleWorks` (`quizzes/service.ts:179`), which passes the quiz owner

- [ ] **Step 1: Write the failing tests.**
  - `the 10,001st new row for one user in a day is not created`.
  - `a 5,000-book import creates every row`: a library save of 5,000 distinct new books creates 5,000 rows.
  - `existing rows still resolve after the quota is spent`.
  - `quota resets the next UTC day`.
  - `the 501st external search for one user in a day returns 429`.
  - `the works sweep does not create rows for an owner over quota`.
  - `a library save with source import counts against the owner's quota`.
  - `quiz create counts title resolution against the owner's quota`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Thread `ownerId` through every caller listed above.
  - The `/books/search/external` handler returns 429 with a localized message when `take` fails.
  - Add `keyGenerator: rateLimitKey` to both books `fastifyRateLimit` registrations in `plugin.ts`.
- [ ] **Step 4:** Run the backend tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3.2: A title-only match does not persist an ISBN key (L9)

**Files:**
- Modify: `backend/src/modules/books/domain/findOrCreate.ts`
- Test: `backend/src/modules/books/booksService.test.ts`

- [ ] **Step 1: Write the failing test.** `a lookup with ISBN X matching an ISBN-less row by title does not attach isbn X`:
  1. Seed an ISBN-less row titled "T" by "A".
  2. Look up `{isbn:"9780000000001", title:"T", author:"A"}`. Expect the row returned.
  3. Look up `{isbn:"9780000000001", title:"Other", author:"B"}`. Expect a different row.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** In `findExisting`, skip `repo.addKey(identity.key, byTitle.id)` when `identity.isbn` is set. The alias-key branch is unchanged.
- [ ] **Step 4:** Run the books tests. If an existing dedupe test now fails, stop and report it rather than changing that test.
- [ ] **Step 5:** Commit.

---

## Phase 4 — Games integrity and input bounds (branch `security-games`)

### Task 4.1: Signed-in votes decide results and Top Shelf (M2, L2, L3)

**Files:**
- Modify: `backend/src/modules/arena/adapters/sqlite/sqliteArenaRepository.ts`
- Modify: `backend/src/modules/arena/service.ts`
- Modify: `backend/src/modules/quizzes/adapters/sqlite/sqliteQuizzesRepository.ts`
- Modify: `backend/src/modules/quizzes/service.ts`
- Modify: `backend/src/modules/tierlists/adapters/sqlite/sqliteTierlistsRepository.ts`
- Modify: `backend/src/modules/tierlists/routes.ts`
- Modify: `backend/src/modules/community/topShelf.ts`
- Modify: `backend/src/modules/community/domain/games.ts`
- Modify: `backend/src/modules/community/topShelfRecapService.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/arena/service.test.ts`
- Test: `backend/src/modules/quizzes/service.test.ts`
- Test: `backend/src/modules/tierlists/service.test.ts`
- Test: `backend/src/modules/community/topShelf.test.ts`

**Interfaces:**
- Produces `ArenaRepository.countVotesBySide(duelId: string, signedInOnly?: boolean): { a: number; b: number }`.
- Produces a quizzes service dependency `nameable(userIds: string[]): Set<string>`. It is built from community `createVisibility(...).canNameAsParticipant` and wired wherever `createQuizzesService` is constructed (`quizzes/plugin.ts:34,54`).
- Produces `signedInVoters: number` and `signedInVotesSince: number` on each game's shelf facts (`community/domain/games.ts`), next to the existing `voters` and `votesSince`.
  - `rankTopShelf` compares the signed-in fields first and the existing all-vote fields second.
  - The existing `voters >= MIN` eligibility rule stays on all voters, so guest-only games can still appear. A game with any signed-in voter outranks a game stuffed with anonymous votes.

- [ ] **Step 1: Write the failing tests.**
  - Arena:
    - `signed-in votes decide a duel over more anonymous votes`: 2 signed-in votes for A and 10 anonymous for B, and A wins.
    - `guest-only duel settles on anonymous votes`.
    - `signed-in tie falls back to all votes`.
    - `full tie still goes to tiebreak`.
  - Top Shelf:
    - `arena, quiz and tierlist shelf facts count signed-in voters separately`. Quiz guest plays carry a `dailyGuestKey` prefix in `voter_user_id`, so count them as anonymous along with NULL.
    - `a game with 1 signed-in voter outranks a game with 50 anonymous voters`.
    - `a guest-only game above MIN voters is still eligible`.
  - Tier lists:
    - `empty ballot gets empty results`: `POST …/ballot {"placements":[]}` returns 200 with `results: { histogram: [], ballotCount: 0 }`. This keeps the `BallotResponse` type and old web code that reads `results.histogram`.
    - `empty ballots don't count toward ballotCount`.
  - Quizzes:
    - `a signed-in 1/10 ranks above an anonymous 10/10`. This is the binding M2 decision: signed-in plays rank first, then score, then duration.
    - `private reader is shown as "Reader" with no avatar on the public quiz leaderboard`.
  - Recap: `recap topPlayers skips a reader whose votes setting is off`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In `settleDuelInternal`: signed-in counts decide. If they're equal, all-vote counts decide. If those are equal too, use the existing tiebreak. `toDuelView` keeps showing all-vote counts.
  - Leaderboard: order by `(voter_user_id IS NULL), score DESC, duration_ms ASC, created_at ASC`.
  - Use `nameable` in `profilesFor`.
  - In the recap, use `canNameAsParticipant` instead of `published`.
- [ ] **Step 4:** Run the backend tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4.2: Server-timed quiz plays and a username guard (M3)

**Files:**
- Modify: `backend/src/modules/quizzes/adapters/sqlite/schema.sql`
- Modify: `backend/src/modules/quizzes/adapters/sqlite/sqliteQuizzesRepository.ts`
- Modify: `backend/src/modules/quizzes/service.ts`
- Modify: `backend/src/modules/quizzes/routes.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `packages/shared/src/quizzes/api.ts`
- Modify: `packages/shared/src/quizzes/types.ts`
- Modify: `frontend/src/pages/PlayQuizPage.tsx`
- Modify: `mobile/src/features/quizzes/QuizPlayScreen.tsx`
- Test: `backend/src/modules/quizzes/service.test.ts`

**Interfaces:**
- Produces the route `POST /quizzes/voting/:code/start`. It returns `{ startId: string }` and stores `quiz_play_starts(id TEXT PRIMARY KEY, quiz_id TEXT, started_at TEXT)`. It shares the quizzes public rate limit.
- `playSchema` gains an optional `startId: z.string().uuid()`.
- Server duration is `min(now - started_at, MAX_PLAY_DURATION_MS)`, and the start row is consumed. With no `startId`, or an unknown, used or foreign one, `duration_ms = MAX_PLAY_DURATION_MS`.
- Each `/start` insert deletes start rows older than `MAX_PLAY_DURATION_MS`, so the table stays bounded.
- Accepted: a script can call start and then play immediately. Server timing only stops forged durations.
- Produces a quizzes service dependency `usernameTaken(name: string): boolean`, from the auth public API.

- [ ] **Step 1: Write the failing tests.**
  - `play duration comes from the start row, not the client`: start, then play with `durationMs: 0`, and the stored duration is ≥ the elapsed fake-clock time.
  - `play without startId still succeeds and ranks as slowest`.
  - `a startId works once`.
  - `anonymous playerName equal to an existing username, case-insensitive, is stored as null`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement** the route, table and service changes. Both clients call start when the play board loads and send `startId` with the play.
- [ ] **Step 4:** Run `node scripts/gate.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4.3: Cover URLs are https, mural covers are the owner's, inputs are bounded (L8, hardening)

**Files:**
- Create: `backend/src/httpsUrl.ts`
- Modify: `backend/src/modules/library/service.ts`
- Modify: `backend/src/modules/library/adapters/sqlite/connection.ts`
- Modify: `backend/src/modules/quizzes/routes.ts`
- Modify: `backend/src/modules/arena/routes.ts`
- Modify: `backend/src/modules/murals/routes.ts`
- Modify: `backend/src/modules/murals/service.ts`
- Modify: `backend/src/modules/tierlists/routes.ts`
- Test: `backend/src/modules/murals/service.test.ts`
- Test: `backend/src/modules/arena/service.test.ts`

**Interfaces:**
- Produces `isHttpsUrl(value: unknown): value is string`: a string of at most 2048 characters whose `new URL(value).protocol` is `https:`.
- Produces `httpsUrlSchema`: zod for the same rule.

- [ ] **Step 1: Write the failing tests.**
  - `library save drops a non-https _coverUrl to null`. The save still returns 200 (Review Focus 1).
  - `arena slot cover javascript: URL is stored as null`.
  - `quiz coverUrl data: URL is stored as null`.
  - `mural setCover with another user's gallery imageId returns 404`.
  - `mural setCover with an http url returns 400`.
  - `arena create with 129 slots returns 400`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Library: apply `isHttpsUrl` (else `null`) to the cover at `service.ts:81`, the stored `cover_url` at `:133` and the feed event `coverUrl` at `:191`.
  - Existing rows: in library `connection.ts`, at startup, run `UPDATE library_books SET cover_url = NULL WHERE cover_url IS NOT NULL AND cover_url NOT LIKE 'https://%'`. It's idempotent and cheap. Don't bump `LIBRARY_ROWS_VERSION`, which rebuilds every account.
  - Quizzes `coverUrl` and the arena slot `cover`: map a non-https value to `null` with a zod `.transform`. Don't reject it, so old clients still succeed.
  - Murals `setCover`:
    - Check the `imageId` belongs to the caller through the gallery module's public API, and store the gallery's own URL for it. The client's `url` is ignored when an `imageId` is given.
    - A `url` with no `imageId` must pass `httpsUrlSchema`, or the request gets a 400.
  - Bounds:

    | Field | Max |
    |---|---|
    | arena `slots` | 128 |
    | arena `pool` | 500 |
    | arena `title` / `author` | 500 |
    | arena `slotIndex` | 127 |
    | tierlist `tiers` | 20 |
    | tierlist `workIds` per tier | 500 |
    | tierlist tier `id`, `workId`, `tierId` | 100 |
    | tierlist `name` | 200 |
    | mural `blocks` | 200 |
    | mural `name` | 200 |

    Before applying them, confirm against `@scripta/shared` and the client limits that no client creates more than these. Raise a cap to the client's limit rather than break a client.
- [ ] **Step 4:** Run the backend tests and typecheck. Expected: PASS.
- [ ] **Step 5:** Commit.

---

## Phase 5 — Web hardening (branch `security-web`)

### Task 5.1: Security headers and the inline theme script moved out (M4)

**Files:**
- Create: `frontend/public/_headers`
- Create: `frontend/public/theme-init.js`
- Modify: `frontend/index.html`

- [ ] **Step 1:** Move the inline theme IIFE from `index.html` into `public/theme-init.js`, unchanged. Load it with a blocking `<script src="/theme-init.js"></script>` in the same place.
- [ ] **Step 2:** Write `_headers`:
  ```
  /*
    Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self' https://api.atmyshelf.com https://images.atmyshelf.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
    X-Frame-Options: DENY
    Referrer-Policy: strict-origin-when-cross-origin
    Permissions-Policy: camera=(self), microphone=(), geolocation=()
  /shared/*
    X-Robots-Tag: noindex
  ```
- [ ] **Step 3: Verify** with `npm run build --workspace frontend`, then confirm `frontend/dist/_headers` and `dist/theme-init.js` exist.
  - Ask `deploy-ops` for the Cloudflare Pages preview URL of the PR branch and the Pages build output dir. If the output dir isn't `frontend/dist`, stop and report.
  - On the preview, with the browser pane, check the console for no CSP violations on each page below:
    - landing
    - login with Google (return to `/oauth-success`)
    - dashboard library
    - a Kobo SQLite import preview (sql.js)
    - a mural with a gradient and a reader card
    - a shared library page with external covers
    - the Add Book barcode scanner (`AddBookModal.tsx`, camera)
    - settings
    - offline reload (service worker)
- [ ] **Step 4:** Run `npm run lint --workspace frontend` and `npm run typecheck --workspace frontend`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 5.2: Cross-tab logout and account caches (L6, L7)

**Files:**
- Modify: `frontend/src/auth/tokenStore.ts`
- Modify: `frontend/vite.config.ts`
- Modify: `frontend/README.md`
- Test: `frontend/scripts/test-auth-session.mts`

- [ ] **Step 1: Write the failing tests.**
  - `a storage event clearing kobo_session signs this tab out`: subscribers get `null`.
  - `a storage event with a new session replaces this tab's session`.
  - `module load with no stored session clears account caches`.
  - `setSession awaits cache deletion before notifying`.
- [ ] **Step 2:** Run `npm test --workspace frontend`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - A `window` `storage` listener on `kobo_session` re-reads the session and notifies subscribers.
  - On load, if there's no session, clear the account caches.
  - Await the `caches.delete` calls.
  - Narrow the `media-covers` pattern so it no longer matches `/covers/resolve`.
  - Fix `README.md:80` to say Google sign-in returns a single-use `?code=`.
- [ ] **Step 4:** Run frontend test, typecheck and lint. Expected: PASS.
- [ ] **Step 5:** Commit.

---

## Phase 6 — Mobile native release (branch `security-mobile`)

This phase needs one new Android build (the EAS free plan allows 15 builds a month). The code-signing certificate and the new intent filter both change the fingerprint, so OTAs stop reaching old builds until testers install the new one.

### Task 6.1: Signed OTA updates (M5)

**Files:**
- Create: `mobile/certs/certificate.pem`
- Modify: `mobile/app.json`
- Modify: `mobile/.eas/workflows/production-update.yml`
- Modify: `mobile/.gitignore`
- Modify: `mobile/README.md`

- [ ] **Step 1:** Using the expo MCP `search_documentation`, read the current Expo docs on expo-updates code signing and on EAS workflow `update` jobs with a private key. Record the exact key-generation command, the `app.json` keys (`codeSigningCertificate`, `codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" }`) and how a workflow passes the private key (a file-type EAS env variable).
- [ ] **Step 2:** Generate the key pair. The private key goes outside the repo, under `~/.config/scripta/ota-signing/`. The certificate goes in `mobile/certs/certificate.pem`.
  - `mobile/.gitignore` already ignores `*.pem`, so add the exception `!certs/certificate.pem`. Without it the certificate never gets committed and EAS Build has nothing to embed.
  - Run `git status` and confirm the certificate is staged and no private key is.
  - If the EAS workflow `update` job can't take a private key, replace it with a custom step that runs `eas update --private-key-path`.
- [ ] **Step 3:** Set the `app.json` keys. Pass the private key to the `update` job as the docs specify.
  - Creating the EAS secret is a `deploy-ops` step, done only after the user says yes. Write it in the PR body as a pre-merge step.
  - Add the key's location and rotation steps to `mobile/README.md`.
- [ ] **Step 4:** Run `npm run typecheck --workspace mobile` and `npm run expo-doctor --workspace mobile`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 6.2: Google sign-in on a verified App Link (L4)

**Files:**
- Modify: `mobile/app.json`
- Modify: `mobile/src/features/auth/googleSignIn.ts`
- Create: `frontend/src/pages/OAuthRedirectPage.tsx`
- Modify: `frontend/src/App.tsx`
- Test: `mobile/src/features/auth/googleSignInResult.test.ts`

- [ ] **Step 1:** Add an `https://atmyshelf.com` `pathPrefix: "/oauth-redirect"` entry to the existing `autoVerify` intent filter. `assetlinks.json` already covers the package.
- [ ] **Step 2:** In `googleSignIn.ts`, use `https://atmyshelf.com/oauth-redirect` as both `redirect_target` and the `openAuthSessionAsync` return URL.
  - Check in the Expo docs whether Android Custom Tabs hand a server redirect to a verified App Link back to `openAuthSessionAsync`.
  - Add the web page `/oauth-redirect`. It shows a "Return to the app" button linking to its own URL, so a user tap opens the app when the tab didn't hand off. It never exchanges the code.
  - Check the Custom Tab hand-off on a local `npx expo run:android` build before any EAS build is spent.
  - iOS can't use an https callback before 17.4, and there is no AASA file. That's fine while the app is Android-only; note it in `mobile/README.md`.
- [ ] **Step 3:** Write a test that `authorizationCodeFromGoogleRedirect` accepts the https redirect URL with a matching `client_state` and rejects a mismatched one. Run `npm test --workspace mobile`.
- [ ] **Step 4:** Deploy steps for the PR body, each needing the user's yes:
  1. `deploy-ops` adds `https://atmyshelf.com/oauth-redirect` to `MOBILE_OAUTH_REDIRECT_ALLOWLIST` before merge.
  2. Removing `scripta://oauth-redirect` comes later, once testers run the new build. Only that closes L4.
- [ ] **Step 5:** Commit.

### Task 6.3: Release-build hygiene (L5, hardening)

**Files:**
- Modify: `mobile/src/core/auth.tsx`
- Modify: `mobile/src/core/config.ts`
- Modify: `mobile/app.json`
- Test: `mobile/src/core/config.test.ts`

- [ ] **Step 1: Write the failing test.** `API_URL with http: is rejected outside dev`, and accepted when `__DEV__` is true.
- [ ] **Step 2: Implement.**
  - Replace the static `devAccount` import with `__DEV__ ? require("../../../scripts/fixtures/account.json") : null`, so Metro drops it from release.
  - `config.ts` requires `https:` when not in dev. `config.ts` runs when the module loads and `__DEV__` is undefined under node tests, so test for dev with the `typeof __DEV__ === "undefined"` pattern from `mobile/src/i18n/flag.ts`, or move the check into a pure function the test calls.
  - Set `android.allowBackup: false`.
- [ ] **Step 3:** Run `npm run typecheck --workspace mobile` and `npm test --workspace mobile`. Expected: PASS.
- [ ] **Step 4:** Commit.
- [ ] **Step 5: Device pass.** After the PR is open, `device-checker` checks:
  - Google sign-in round trip on the App Link
  - sign-out
  - a socials connect screen opening (no provider is configured, so the error is expected)
  - one OTA-irrelevant smoke screen

  The native build itself is a `deploy-ops` EAS build after merge, done only when the user says yes.

---

## Phase 7 — zod 4 (branch `security-zod4`, after phases 1–4 merge)

### Task 7.1: Migrate the backend to zod 4 (L11)

**Files:**
- Modify: `backend/package.json`
- Modify: `package-lock.json`
- Modify: `backend/src/i18n/index.ts`
- Modify: `backend/src/modules/quizzes/dailyChapterRoutes.ts`

Plus whichever backend `src/**/*.ts` schema files the typecheck or tests flag. zod is only in the backend (18 non-test files).

- [ ] **Step 1:** Bump to the zod 4 release that fixes GHSA-mrhx-c7xc-m3w5 (at least 4.6.7), then run `npm install`.
- [ ] **Step 2:** Run `npm run typecheck --workspace backend` and fix each error. Known v4 behaviour changes to check:
  - `.uuid()` now enforces RFC variant bits. Test fixtures with hand-written ids may fail; change the fixtures, not the schema.
  - `.email()` is stricter.
  - `.default()` now short-circuits before `.transform()`.
  - `.strict()` and `.passthrough()` are deprecated in favour of `z.strictObject` and `z.looseObject`.
  - `ZodError.issues` keeps its shape, but `validationMessage` in `i18n/index.ts` must keep its current user-facing text.
- [ ] **Step 3:** Run `npm test --workspace backend`. Every existing validation-message assertion must pass unchanged.
- [ ] **Step 4:** Run `npm audit --json` and confirm no zod advisory remains.
- [ ] **Step 5:** Commit.

---

## After each phase

- Open the PR with `gh pr merge --merge --auto` (repo default).
- Before merge, run `branch-reviewer` with this plan and the spec, and `node scripts/codex-review.mjs branch docs/security-review-2026-11-30.md docs/superpowers/plans/2026-11-30-security-fixes.md` in the background.
- Run the `security-review` skill for phases 2, 4, 6 and 7.
- Deploys are batched by the user. List each phase's production steps in its PR body.
