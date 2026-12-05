# User Data and Access Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `USER_DATA` list drives account erasure and takeover revocation, and a test fails when a module is missing from it. The admin rule lives only in `isAdminUser`. Socials checks verified email in one preHandler. Two cheap wins land with it. No behaviour change.

**Architecture:** Each module exports a `UserDataOwner` object. `app.ts` (the composition root) holds the one list. The other changes swap copies for the existing single source.

**Tech Stack:** TypeScript, Fastify, `node:sqlite`, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-user-data-and-access-rules-design.md`

**Base:** `main`. This lane touches only `backend/`.
- The clients lane (`2026-12-05-shared-social-posting-and-reports-api`) also edits `backend/src/modules/socials/routes.ts`, but only the zod limits at `:54-67` and `:221`. Rebase on `main` before opening the PR.
- Line numbers are as of `7727e66b`.

## Global Constraints

- No behaviour change: the same status codes, messages, erase order and revoke order.
- No comments in code. Drop imports that become unused.
- Every new `*.test.ts` goes into the explicit `test` list in `backend/package.json`.
- A test that imports `app.js` sets its env first. Copy the preamble from `backend/src/verifyToShare.test.ts:7-24`; it already covers every path without a default.
- Verify each task with `node scripts/gate.mjs` before committing.

## Review Focus

- **Account deletion still erases every module in today's order, awaiting each one.** The async erasers are gallery, moderation and reports. Task 1's ordered key test pins the order.
- **Takeover recovery still revokes socials connections.** `verifyToShare.test.ts:86-96` stays green unchanged. Task 1 also pins which modules have `revokePublic`.
- **Moderation's takedown still revokes library shares**, through the `revokeLibraryShares` export it imports (`moderation/targets.ts:41`). Task 1 must not remove that export.
- **An unverified user who sends an invalid body to a gated socials route still gets 403 `EMAIL_UNVERIFIED`, not 400.** A preHandler runs after Fastify schema validation. None of the six routes declares a Fastify `schema` today; they all parse with zod in the handler. Keep it that way. Task 3.
- **The books admin review routes** (`books/routes.ts:238-297`) still 403 a non-admin, now through `isAdmin` deps built from `isAdminUser`. Task 2.

---

### Task 1: One user-data list

**Files:**
- Create: `backend/src/userData.ts`
- Create: `backend/src/userData.test.ts`
- Modify: `backend/package.json`
- Modify: `backend/src/app.ts`
- Modify: `backend/src/modules/arena/plugin.ts`
- Modify: `backend/src/modules/arena/index.ts`
- Modify: `backend/src/modules/books/plugin.ts`
- Modify: `backend/src/modules/books/index.ts`
- Modify: `backend/src/modules/community/plugin.ts`
- Modify: `backend/src/modules/community/index.ts`
- Modify: `backend/src/modules/gallery/plugin.ts`
- Modify: `backend/src/modules/gallery/index.ts`
- Modify: `backend/src/modules/library/plugin.ts`
- Modify: `backend/src/modules/library/index.ts`
- Modify: `backend/src/modules/moderation/plugin.ts`
- Modify: `backend/src/modules/moderation/index.ts`
- Test: `backend/src/modules/moderation/plugin.test.ts`
- Modify: `backend/src/modules/murals/plugin.ts`
- Modify: `backend/src/modules/murals/index.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `backend/src/modules/quizzes/index.ts`
- Modify: `backend/src/modules/reports/plugin.ts`
- Modify: `backend/src/modules/reports/index.ts`
- Test: `backend/src/modules/reports/plugin.test.ts`
- Modify: `backend/README.md`
- Modify: `backend/src/modules/socials/plugin.ts`
- Modify: `backend/src/modules/socials/index.ts`
- Modify: `backend/src/modules/supporters/plugin.ts`
- Modify: `backend/src/modules/supporters/index.ts`
- Modify: `backend/src/modules/tierlists/plugin.ts`
- Modify: `backend/src/modules/tierlists/index.ts`

**Interfaces:**
- Produces:
  - `backend/src/userData.ts`: `export interface UserDataOwner { erase(userId: string): void | Promise<void>; revokePublic?(userId: string): void }`.
  - One owner per module, named `arenaUserData`, `booksUserData`, `communityUserData`, `galleryUserData`, `libraryUserData`, `moderationUserData`, `muralsUserData`, `quizzesUserData`, `reportsUserData`, `socialsUserData`, `supportersUserData` and `tierlistsUserData`.
  - `revokePublic` is set on library (today's `revokeLibraryShares`), murals (`revokeMuralsShares`), community (`revokeCommunityPublicAccess`) and socials (`disconnectAll`).
  - `app.ts`: `export const USER_DATA: Record<string, UserDataOwner>`, plus `revokePublicShares(userId: string): void` with its signature unchanged.

- [ ] **Step 1: Write `backend/src/userData.test.ts` and register it in `backend/package.json`**

  Use the env preamble (see Global Constraints), then `const { USER_DATA } = await import("./app.js")`. The tests:
  - `"every backend module with per-user rows is in USER_DATA, in erase order"`:
    - `assert.deepEqual(Object.keys(USER_DATA), ["gallery", "library", "socials", "supporters", "murals", "arena", "tierlists", "quizzes", "community", "reports", "moderation", "books"])`;
    - and the sorted keys deep-equal `readdirSync(new URL("./modules/", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).filter((name) => !NO_USER_DATA.includes(name)).sort()`, with `const NO_USER_DATA = ["auth", "waitlist", "works"]`.
  - `"takeover recovery revokes exactly library, socials, murals and community"`: `assert.deepEqual(Object.entries(USER_DATA).filter(([, owner]) => owner.revokePublic).map(([name]) => name), ["library", "socials", "murals", "community"])`.

- [ ] **Step 2: Run it and watch it fail**

  Run: `cd backend && npx tsx --test src/userData.test.ts`
  Expected: FAIL, because `USER_DATA` is not exported from `app.ts`.

- [ ] **Step 3: Add the owners**

  In each module's `plugin.ts`:
  - replace `export function deleteXUserData` with `export const xUserData: UserDataOwner = { erase: …, revokePublic?: … }`;
  - keep the existing lazy repository singletons as they are;
  - export the owner from the module's `index.ts`, and drop `deleteXUserData` from it.

  Two exceptions:
  - In socials, rename the function to a private `disconnectAll` and export `socialsUserData = { erase: disconnectAll, revokePublic: disconnectAll }`.
  - Keep `revokeLibraryShares` exported from `library/index.ts` for `moderation/targets.ts`. Drop `revokeMuralsShares` and `revokeCommunityPublicAccess` from their `index.ts` once `rg` shows no importer outside the module.

  `moderation/plugin.test.ts:17,174` and `reports/plugin.test.ts:21,275` switch to `moderationUserData.erase(...)` and `reportsUserData.erase(...)`. Their assertions don't change. Rename the tests at `:170` and `:271` to say `moderationUserData.erase` and `reportsUserData.erase`.

  `backend/README.md:865` names `deleteCommunityUserData`; change it to `communityUserData`.

  Keep every owner's functions lazy. `revokeMuralsShares` reads `erasingMurals` before its `let`, which is safe only because the read happens at call time.

- [ ] **Step 4: Build the list in `app.ts`**

  - `export const USER_DATA` holds the 12 owners, in the key order from Step 1.
  - `revokePublicShares` becomes `for (const owner of Object.values(USER_DATA)) owner.revokePublic?.(userId)`.
  - `deleteUserData` becomes `for (const owner of Object.values(USER_DATA)) await owner.erase(userId)`.
  - Remove the now-unused `deleteXUserData` and `revokeX` imports.

- [ ] **Step 5: Run the new test, `verifyToShare.test.ts`, and the gate**

  Run: `cd backend && npx tsx --test src/userData.test.ts src/verifyToShare.test.ts`, then `node scripts/gate.mjs`.
  Expected: PASS.

- [ ] **Step 6: Commit**

  `git commit -m "Drive account erasure and takeover revocation from one USER_DATA list"`. The body names the `9a6acb28` reason for socials' revoke.

### Task 2: One admin rule

**Files:**
- Modify: `backend/src/modules/reports/routes.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `backend/src/modules/books/booksService.ts`
- Modify: `backend/src/modules/books/plugin.ts`
- Test: `backend/src/modules/books/booksService.test.ts`
- Test: `backend/src/modules/books/routes.test.ts`

**Interfaces:**
- Consumes: `isAdminUser(userId: string): boolean` from `backend/src/modules/auth/index.ts`.
- Produces: `BooksServiceDeps.isAdmin: (userId: string) => boolean`, which replaces `adminUserId: string` (`booksService.ts:70`). `BooksService.isAdmin` (`:92`) keeps its signature and returns `deps.isAdmin(userId)`.

- [ ] **Step 1: Switch the books tests to the new dep**

  `booksService.test.ts:88, :1134, :3758` and `routes.test.ts:45` pass `isAdmin: (userId) => userId === "<same id>"`. Where the id was `""`, pass `isAdmin: () => false`; that includes the harness default at `:88`. Rename `booksService.test.ts:1131` "nobody is admin when ADMIN_USER_ID is blank" to "isAdmin defers to the injected rule". The blank-id guard is covered by `auth/moderationHelpers.test.ts:31`.
- [ ] **Step 2: Run `cd backend && npx tsx --test src/modules/books/booksService.test.ts src/modules/books/routes.test.ts`.** Expected: FAIL at runtime, not typecheck, because `tsx` strips types. `deps.adminUserId` is undefined, so `booksService.test.ts:1135` (`isAdmin("u1")` true) and `routes.test.ts:135` (`{ isAdmin: true }`) fail.
- [ ] **Step 3: Change the dep and the callers**

  - `booksService.ts` uses the new dep, and `books/plugin.ts:213` passes `isAdmin: isAdminUser`.
  - `reports/routes.ts:33` becomes `if (!isAdminUser(request.user.id))`, with the message unchanged.
  - `quizzes/plugin.ts:43` passes `isAdminUser`.
  - Drop the `env` imports that become unused.
- [ ] **Step 4: Check the rule has one home**

  Run: `rg -n "ADMIN_USER_ID" backend/src --glob '!*.test.ts'`
  Expected: only `config/env.ts` and `modules/auth/admin.ts`.
- [ ] **Step 5: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Read the admin rule from isAdminUser everywhere"`.

### Task 3: One socials verified gate

**Files:**
- Modify: `backend/src/modules/socials/routes.ts`
- Test: `backend/src/modules/socials/routes.test.ts`

**Interfaces:**
- Produces: inside `buildSocialsRoutes`, `async function requireVerified(request: FastifyRequest)`. It throws `EmailUnverifiedError` when `!isEmailVerified(request.user.id)`.

- [ ] **Step 1: Check the existing unverified tests**

  `routes.test.ts` already has unverified-user tests for link-session, confirm and bluesky (`:114-127`), media (`:249`) and post-media (`:367-376`). Add the missing one for `tiktok/post-media`: an unverified user gets 403 with `code: "EMAIL_UNVERIFIED"`, and nothing is posted.
- [ ] **Step 2: Run `cd backend && npx tsx --test src/modules/socials/routes.test.ts`.** Expected: PASS. These pin today's behaviour before the refactor.
- [ ] **Step 3: Move the gate into one preHandler**

  Each of the six routes uses `preHandler: [authGuard, requireVerified]`, and its inline throw is deleted.
- [ ] **Step 4: Check there is one throw left**

  Run: `rg -c "new EmailUnverifiedError" backend/src/modules/socials/routes.ts`
  Expected: `1`.
- [ ] **Step 5: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Gate socials routes on verified email in one preHandler"`.

### Task 4: Cheap wins: object store branch and nameable

**Files:**
- Modify: `backend/src/storage/createObjectStore.ts`
- Modify: `backend/src/modules/reports/screenshotStore.ts`
- Modify: `backend/src/modules/community/service.ts`
- Modify: `backend/src/modules/community/topShelfRecapService.ts`
- Test: `backend/src/modules/community/service.test.ts`

**Interfaces:**
- Produces:
  - `objectStoreFor(bucket: string, publicUrl: string, fsDir: string, fsPublicUrl: string): ObjectStore`, in `storage/createObjectStore.ts`. It returns `createR2ObjectStore({ endpoint: env.R2_ENDPOINT, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, bucket, publicUrl })` when `bucket !== ""`, and `createFsObjectStore(fsDir, fsPublicUrl)` otherwise.
  - `nameableUsers(repo: CommunityRepository, userIds: string[]): Set<string>`, in `community/service.ts`.

- [ ] **Step 1: Write a failing `nameableUsers` test**

  In `community/service.test.ts`, add `"nameableUsers keeps only published users who allow votes"`, using the existing visibility fixtures. The rule is `canNameAsParticipant` (`community/domain/visibility.ts:22`) with a null viewer:
  - published with votes on → kept;
  - published with votes off → dropped;
  - unpublished → dropped;
  - unknown id → dropped.
- [ ] **Step 2: Run `cd backend && npx tsx --test src/modules/community/service.test.ts`.** Expected: FAIL, because the function is not exported yet.
- [ ] **Step 3: Add and use `nameableUsers`**

  `createCommunityPublicApi().nameable` and `topShelfRecapService.ts:78-79` both call it. Drop that file's now-unused `canNameAsParticipant` and `createVisibility` import (`:5`).
- [ ] **Step 4: Add and use `objectStoreFor`**

  - `createObjectStore()` becomes `shared ??= objectStoreFor(env.R2_IMAGES_BUCKET, env.R2_IMAGES_PUBLIC_URL, env.FILES_STORAGE_PATH, env.PUBLIC_API_URL)`.
  - `createScreenshotStore()` returns `objectStoreFor(env.R2_REPORTS_BUCKET, "", join(dirname(env.REPORTS_DB_PATH), "report-screenshots"), "")`.
- [ ] **Step 5: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Share the object store branch and the nameable rule"`.
