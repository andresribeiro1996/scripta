# One user-data list, one admin rule, one socials verified gate

From the 2026-12-05 architecture review (candidates 1 and 2, plus two cheap wins). Line numbers are as of `7727e66b`.

## Problem

- **User data.** Two hand-edited lists in `backend/src/app.ts` decide what an account deletion erases and what an account-takeover recovery revokes:
  - `revokePublicShares` (`app.ts:86-88`) has 4 entries;
  - the `deleteUserData` option of `registerAuthModule` (`app.ts:183`) has 12.

  Nothing fails if a new module is left out of the erase list, and in that case its rows outlive the account. Socials' "revoke" is its full erase, `deleteSocialsUserData`. That is intentional (commit `9a6acb28`: an attacker's linked social account must not keep receiving posts), but the name hides the intent. The only test of either list is `verifyToShare.test.ts:86-96`, which checks socials.
- **Admin.** "The user id equals `env.ADMIN_USER_ID`" is written in four places:
  - `auth/admin.ts:3` (`isAdminUser`, used only by moderation);
  - `reports/routes.ts:33`;
  - `quizzes/plugin.ts:43`;
  - `books/booksService.ts:599`, through the `adminUserId` dep (`books/plugin.ts:213`).
- **Socials verified gate.** `socials/routes.ts` repeats `if (!isEmailVerified(request.user.id)) throw new EmailUnverifiedError()` in six handlers (`:103, :118, :140, :173, :215, :238`). Most of these handlers don't call a service method (link sessions, pending connections, media sessions), so the gate can't move into `SocialsService` the way library, murals and community do it.
- **Cheap wins.**
  - `reports/screenshotStore.ts` hand-copies the R2-vs-filesystem branch of `storage/createObjectStore.ts`.
  - `community/topShelfRecapService.ts:78-79` re-implements the public API's `nameable` (`community/service.ts:714-717`).

## Decision

No behaviour change anywhere.

### User data

- New `backend/src/userData.ts`:

  ```ts
  export interface UserDataOwner {
    erase(userId: string): void | Promise<void>;
    revokePublic?(userId: string): void;
  }
  ```

- Each module that holds per-user rows exports one `<module>UserData: UserDataOwner` from its `plugin.ts`, re-exported by its `index.ts`. This replaces `deleteXUserData`, and folds `revokeXShares` / `revokeCommunityPublicAccess` in as `revokePublic`. A revoke function stays exported on its own only where another module imports it: `revokeLibraryShares` stays, because `moderation/targets.ts:41` takes shares down with it.
- Socials: the erase function becomes the private `disconnectAll(userId)`, and the module exports `socialsUserData = { erase: disconnectAll, revokePublic: disconnectAll }`.
- `app.ts` exports `USER_DATA: Record<string, UserDataOwner>`, keyed by module folder name, in today's erase order: gallery, library, socials, supporters, murals, arena, tierlists, quizzes, community, reports, moderation, books. `deleteUserData` awaits every `erase` in that order. `revokePublicShares` calls every `revokePublic` in that order, which is library, socials, murals, community, the same as today.
- New `backend/src/userData.test.ts`:
  - `USER_DATA`'s keys equal the folders under `backend/src/modules`, minus `NO_USER_DATA = ["auth", "waitlist", "works"]`;
  - the modules with `revokePublic` are exactly `["library", "socials", "murals", "community"]`.

  A module added without an entry fails the test.
- The lazy per-module repository singletons (`erasingX ??= …`) stay. They open each module's database outside a request, which erasure needs.

This keeps the list in `app.ts`, the composition root. Moving `app.ts` closures elsewhere was rejected on 2026-11-16, and this doesn't do that.

### Admin

- `reports/routes.ts` `forbidUnlessAdmin` calls `isAdminUser`. Its 403 message is unchanged.
- `quizzes/plugin.ts` passes `isAdminUser` to `buildDailyChapterRoutes`.
- Books: the `BooksServiceDeps.adminUserId: string` dep becomes `isAdmin: (userId: string) => boolean`, and `books/plugin.ts` passes `isAdminUser`. `BooksService.isAdmin` keeps its signature, so `books/routes.ts` doesn't change.
- Afterwards, `env.ADMIN_USER_ID` is read only in `config/env.ts` and `auth/admin.ts`.

### Socials verified gate

`buildSocialsRoutes` defines one `requireVerified` preHandler (it throws `EmailUnverifiedError` when the email is unverified). The six routes use `preHandler: [authGuard, requireVerified]`, and the inline throws go. `POST /socials/:provider/post` stays ungated, as today: posting needs a connection, and making one is gated.

### Cheap wins

- `storage/createObjectStore.ts` exports `objectStoreFor(bucket: string, publicUrl: string, fsDir: string, fsPublicUrl: string): ObjectStore`. It returns R2 when `bucket` is non-empty and the filesystem otherwise.
  - `createObjectStore()` stays the memoized images store, built through `objectStoreFor`.
  - `createScreenshotStore()` returns `objectStoreFor(env.R2_REPORTS_BUCKET, "", join(dirname(env.REPORTS_DB_PATH), "report-screenshots"), "")`.
- `community/service.ts` exports `nameableUsers(repo: CommunityRepository, userIds: string[]): Set<string>`. Both `createCommunityPublicApi().nameable` and `topShelfRecapService.ts` call it.

## Not in scope

- The per-module erasure singletons, and whether `community/plugin.ts`'s admin repositories should be built in the composition root.
- Moving the library, murals or community verified-email checks out of their services. They gate service operations, where they belong.
- `auth/publicProfile.ts`'s cached statements beside `AuthRepository`. It is the hot read path; revisit with a perf measure.
- The literal caption limits in `socials/routes.ts`. The clients lane (`2026-12-05-shared-social-posting-and-reports-api`) moves them to `@scripta/shared`.
