# Content Reporting, Takedown and Blocking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone can report another user's page or comment. The admin reviews reports in a web Moderation tab and removes images or pages by hand. Signed-in users can block each other.

**Architecture:**
- A new `moderation` backend module owns the reports table, the submit route and the admin routes.
- It reaches every other module through one `ModerationTargets` port. That port is built in `moderation/targets.ts` from small admin helpers each module exports next to the existing `revoke…Shares` helpers.
- Blocking lives in the community module, as a `blocks` table, plus one hidden-user set applied at the existing choke points.
- Clients share types and an API factory from `@scripta/shared/moderation`.

**Tech Stack:** Fastify, `node:sqlite` (`DatabaseSync`), zod, `@fastify/rate-limit`, Resend email, React/Vite/Tailwind, Expo Router, `node --test` and `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-03-content-moderation-design.md`

**Delivery:** three PRs, each cut from main after the previous one merges:
- **PR A:** Tasks 1–8, backend.
- **PR B:** Tasks 9–13, shared package and web.
- **PR C:** Tasks 14–15, mobile, plus a device pass.

## Global Constraints

- **Nothing is ever removed automatically.** A report only stores a row and sends emails. Only the admin routes in Task 7 change content.
- **Reason values are exactly** `"sexual" | "harassment" | "illegal" | "other"`. The note is at most `1000` characters (`REPORT_NOTE_MAX`).
- **Target types are exactly** `"mural" | "profile" | "tierlist" | "quiz" | "tournament" | "card" | "library" | "comment"`.
- **Rate limit:** `POST /moderation/reports` allows `max: 10` per `"1 hour"`. The key is `user:<id>` when signed in and `ip:<ip>` otherwise.
- **One open report per reporter key per target.** A repeat returns 201 and stores nothing.
- **Admin is `env.ADMIN_USER_ID`,** non-empty and equal to the viewer's id.
- **Emails never block an action.**
  - Owner removal email, reporter receipt and reporter decision email are each awaited inside try/catch. A failure is logged with `log.error`.
  - When `emailEnabled` is false or the address is unknown, no email is sent and the action still succeeds.
  - The owner's notification result is stored as `owner_notified`.
- **Images are deleted, never hidden:** blob and row together, then their public URLs are purged from Cloudflare's cache. A failed or unconfigured purge never blocks the removal; the admin is warned instead.
- **Copy:** every user-facing string exists in both `en` and `pt-PT`, in backend `i18n/messages`, `frontend/src/i18n/messages/{en,pt-PT}` and `mobile/src/i18n/messages/{en,pt-PT}`. Admin-only web copy stays hard-coded English, as `AdminReportsPage` does.
- **New backend test files** must be appended to the `"test"` list in `backend/package.json`. A file missing from that list never runs.
- **Repo rules** (AGENTS.md):
  - Minimum code.
  - No comments in code.
  - No bare `catch`.
  - Run `typecheck` and `lint` in each package touched.
  - `node scripts/gate.mjs` before claiming a task done.

## Review Focus

1. **A report on a share link the owner has since revoked** gets 404, and no row is stored. Owned by Task 6.
2. **The same person reporting the same page twice,** signed in or anonymous, gets 201 both times and exactly one row. Owned by Task 6.
3. **Taking down content whose owner has no email,** or with email disabled, succeeds. The report becomes `actioned` with `owner_notified = 0`. Owned by Task 7.
4. **After an admin deletes a gallery image** used in a shared mural, the public payload carries `imageUrls[id] = null`, and `coverImageUrl` is `null` when it was the cover. The block renders the "image unavailable" tile on web and mobile. Owned by Tasks 2 and 13.
5. **A blocked user opening the blocker's profile URL directly** gets 404. Their comments are absent from the comment list, and follow, like and comment attempts get 404, never revealing the block. Owned by Task 8.

---

## PR A — Backend

### Task 1: Auth helpers — admin check, user contact, admin avatar removal

**Files:**
- Create: `backend/src/modules/auth/admin.ts`
- Modify: `backend/src/modules/auth/publicProfile.ts`
- Modify: `backend/src/modules/auth/plugin.ts`
- Modify: `backend/src/modules/auth/index.ts`
- Test: `backend/src/modules/auth/moderationHelpers.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Produces:
  - `isAdminUser(userId: string): boolean`
  - `getUserContact(userId: string): { email: string; locale: Locale; username: string | null } | undefined`. `locale` is `users.locale` resolved through the backend's `resolveLocale`, with `"en"` when unset.
  - `adminRemoveAvatar(userId: string): Promise<string[] | undefined>`.
    - It removes the avatar in the same order as `removeAvatar` (`auth/service.ts:350-360`): row set to null, then blob deleted.
    - It returns the URLs the removal made stale: the avatar store's public URL for the old key, and `${env.PUBLIC_API_URL}/auth/avatar/${oldAvatarId}/file`.
    - It returns `undefined` when there was no avatar.
- All three are exported from `auth/index.ts`.

- [ ] **Step 1: Write failing tests**
  - Use the auth env preamble from `reports/plugin.test.ts:10-19`.
  - Seed users through the auth repository.

```ts
test("isAdminUser matches only a non-empty ADMIN_USER_ID", () => {
  assert.equal(isAdminUser("admin"), true);
  assert.equal(isAdminUser("someone"), false);
});
test("getUserContact returns email, locale and username", () => {
  assert.deepEqual(getUserContact(ptUserId), { email: "pt@example.com", locale: "pt-PT", username: "leitora" });
  assert.equal(getUserContact("missing"), undefined);
});
test("adminRemoveAvatar clears avatar_id and deletes the blob", async () => {
  assert.equal((await adminRemoveAvatar(userWithAvatar))?.length, 2);
  assert.equal(resolvePublicReaderProfile(userWithAvatar)?.avatarUrl, null);
  assert.equal(await adminRemoveAvatar(userWithAvatar), undefined);
});
```

- [ ] **Step 2:** Run `cd backend && npx tsx --test src/modules/auth/moderationHelpers.test.ts`. Expected: FAIL, the exports are missing.
- [ ] **Step 3: Implement.**
  - `isAdminUser` replaces nothing yet. The existing three copies stay.
  - `getUserContact` adds a prepared statement next to the ones at `publicProfile.ts:31-43`.
  - `adminRemoveAvatar` builds its repo and avatar store lazily in `plugin.ts`, as `revokePublicShares` wiring does.
- [ ] **Step 4:** Run the test again. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Add admin, contact and avatar-removal helpers to auth`.

### Task 2: Gallery and murals helpers, and the payload that survives deleted images

**Files:**
- Modify: `backend/src/modules/gallery/plugin.ts`
- Modify: `backend/src/modules/gallery/domain/ports.ts`
- Modify: `backend/src/modules/gallery/adapters/sqlite/sqliteGalleryRepository.ts`
- Modify: `backend/src/modules/gallery/index.ts`
- Modify: `backend/src/modules/murals/plugin.ts`
- Modify: `backend/src/modules/murals/domain/ports.ts`
- Modify: `backend/src/modules/murals/adapters/sqlite/sqliteMuralsRepository.ts`
- Modify: `backend/src/modules/murals/domain/publicPayload.ts`
- Modify: `backend/src/modules/murals/index.ts`
- Test: `backend/src/modules/gallery/service.test.ts`
- Test: `backend/src/modules/murals/routes.test.ts`
- Test: `backend/src/modules/murals/adapters/sqlite/sqliteMuralsRepository.test.ts`

**Interfaces:**
- Produces, from `gallery/index.ts`:
  - `galleryImageOwner(id: string): string | undefined`
  - `existingGalleryImageIds(ids: readonly string[]): Set<string>`
  - `adminDeleteGalleryImage(id: string): Promise<string[] | undefined>`.
    - It deletes the blob, then the row.
    - It returns the URLs made stale: the image store's public URL for the key, and `${env.PUBLIC_API_URL}/gallery/${id}/file`.
    - It returns `undefined` when the id is unknown.
- Produces, from `murals/index.ts`:
  - `type MuralTarget = { id: string; ownerId: string; name: string; shareToken: string | null }`
  - `findMuralByShareToken(token: string): MuralTarget | undefined`
  - `findMural(id: string): MuralTarget | undefined`
  - `adminUnshareMural(id: string): void`. It sets `share_token` to null by id only.
  - `muralGalleryImageIds(id: string): string[]`. These are the `blockReferences(...).imageIds` plus `cover_image_id`, deduplicated.
  - `clearMuralCoverImage(imageId: string): void`. It runs `UPDATE murals SET cover_image_id = NULL WHERE cover_image_id = ?`.
- `publicPayload.ts` imports `existingGalleryImageIds` from `../../gallery/index.js` directly, as it already imports from auth and library.
  - This covers both callers of the payload: the shared-link route, and `getMuralsPublicApi` (`murals/publicApi.ts:31,35`). The second one feeds the profile mural, Discover previews and feed summaries in community.
  - No plugin option is added.

- [ ] **Step 1: Write failing tests.**
  - Gallery: `adminDeleteGalleryImage deletes another user's image and its blob`. Assert that `galleryImageOwner(id)` is `undefined` afterwards, the fake blob store saw `delete(id)`, and the result lists both URLs. A second call returns `undefined`.
  - Murals route test, `shared mural payload nulls images that no longer exist`. Share a mural with an image block and a cover that point at a gallery image, then delete that image with `adminDeleteGalleryImage`. Then:

```ts
const body = (await app.inject({ url: `/murals/shared/${token}` })).json();
assert.equal(body.imageUrls[imageId], null);
assert.equal(body.mural.coverImageUrl, null);
```

  - Murals repo: `findMuralByShareToken returns id, owner and name; undefined after adminUnshareMural`.
- [ ] **Step 2:** Run both test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `publicPayload.ts:11-13`: `muralCoverImageUrl` returns `null` when `cover_image_id` is set but not in the existing set.
  - `publicPayload.ts:58-59`: map ids not in the set to `null`.
  - Check existence once per payload with `existingGalleryImageIds(imageIds)`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Show removed gallery images as unavailable on shared murals`.

### Task 3: Community and library helpers — profile, comment, card, library

**Files:**
- Modify: `backend/src/modules/community/plugin.ts`
- Modify: `backend/src/modules/community/domain/ports.ts`
- Modify: `backend/src/modules/community/adapters/sqlite/sqliteEngagementRepository.ts`
- Modify: `backend/src/modules/community/index.ts`
- Modify: `backend/src/modules/library/plugin.ts`
- Modify: `backend/src/modules/library/index.ts`
- Test: `backend/src/modules/community/moderationHelpers.test.ts`
- Test: `backend/src/modules/library/routes.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Produces, from `community/index.ts`:
  - `profileMuralId(userId: string): string | null`. It is the published profile's `mural_id`, or null.
  - `profilePublished(userId: string): boolean`
  - `adminUnpublishProfile(userId: string): void`. Same effect as `unpublishProfile` (`community/service.ts:408-412`).
  - `findComment(id: string): { id: string; authorId: string; text: string } | undefined`
  - `adminDeleteComment(id: string): boolean`. It deletes by id only.
  - `findCardShareOwner(token: string): string | undefined`
  - `cardShared(ownerId: string): boolean`
  - `adminUnshareCard(ownerId: string): void`
- Produces, from `library/index.ts`:
  - `findLibraryShareOwner(token: string): string | undefined`
  - `libraryShared(ownerId: string): boolean`
  - Revocation reuses the existing `revokeLibraryShares(ownerId)`.
- Every helper opens its module's DB lazily, following `revokeCommunityPublicAccess` (`community/plugin.ts:79`).

- [ ] **Step 1: Write failing tests:**
  - `adminDeleteComment removes another user's comment`. `findComment` returns it before and `undefined` after.
  - `adminUnpublishProfile hides a published profile`. `profilePublished` goes true → false.
  - `findCardShareOwner resolves a token, adminUnshareCard revokes it`. `cardShared` goes true → false, and the token no longer resolves.
  - `findLibraryShareOwner resolves a token; revokeLibraryShares makes libraryShared false`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Add `deleteCommentById(id)` to `EngagementRepository`. Every other helper wraps an existing repo method named in its interface.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Add admin takedown helpers to community and library`.

### Task 4: Game helpers — tier list, quiz, tournament

**Files:**
- Modify: `backend/src/modules/tierlists/plugin.ts`
- Modify: `backend/src/modules/tierlists/domain/ports.ts`
- Modify: `backend/src/modules/tierlists/adapters/sqlite/sqliteTierlistsRepository.ts`
- Modify: `backend/src/modules/tierlists/index.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `backend/src/modules/quizzes/domain/ports.ts`
- Modify: `backend/src/modules/quizzes/adapters/sqlite/sqliteQuizzesRepository.ts`
- Modify: `backend/src/modules/quizzes/index.ts`
- Modify: `backend/src/modules/arena/plugin.ts`
- Modify: `backend/src/modules/arena/index.ts`
- Test: `backend/src/modules/tierlists/adapters/sqlite/sqliteTierlistsRepository.test.ts`
- Test: `backend/src/modules/quizzes/adapters/sqlite/sqliteQuizzesRepository.test.ts`
- Test: `backend/src/modules/arena/adapters/sqlite/sqliteArenaRepository.test.ts`
- Test: `backend/src/modules/tierlists/service.test.ts`
- Test: `backend/src/modules/quizzes/service.test.ts`

**Interfaces:**
- Produces, with `type GameTarget = { id: string; ownerId: string; name: string; code: string }`:
  - `findTierlistByVoteCode(code: string): GameTarget | undefined` and `findTierlist(id: string): GameTarget | undefined`.
    - `ownerId` is `owner_user_id`, so a promoted copy's owner is `"__app__"`.
    - `code` is `vote_code`.
  - `adminDeleteTierlist(id: string): boolean`. It deletes by id, promoted or not.
  - `findQuizByCode(code: string): GameTarget | undefined` and `findQuiz(id: string): GameTarget | undefined`.
  - `adminDeleteQuiz(id: string): boolean`
  - `findTournament(id: string): GameTarget | undefined`. It finds any status, and `code` is the id.
  - `adminDeleteTournament(id: string): boolean`. It uses the id-only `repo.deleteTournament(id)` (`arena/domain/ports.ts:36`) after `getTournament(id)`.

- [ ] **Step 1: Write failing repo tests,** one per module:
  - `deleteAny removes a promoted tier list and its placements, works and ballots`. Promote it, then `adminDeleteTierlist` returns true, `findTierlist` is `undefined`, and the placements, works and ballots rows for that id are gone.
  - `quiz deleteAny removes a quiz by id regardless of owner, with its works, answers and plays`.
  - `tournament admin delete cascades slots and duels`.
- [ ] **Step 2:** Run the three test files. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Add `deleteAny(id)` to the tier-list and quiz repositories. It runs the same child deletes inside the same transaction as the owner `delete`: placements, works and ballots (`sqliteTierlistsRepository.ts:260-273`), and works, answers and plays (`sqliteQuizzesRepository.ts:152-165`). It drops only the owner and `promoted_at IS NULL` guards.
  - Then add the lazily built exported helpers in each `plugin.ts`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Add admin takedown helpers to tier lists, quizzes and arena`.

### Task 5: Shared moderation types and the moderation module's storage

**Files:**
- Create: `packages/shared/src/moderation/types.ts`
- Create: `packages/shared/src/moderation/index.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/shared/package.json`
- Modify: `backend/src/config/env.ts`
- Create: `backend/src/modules/moderation/domain/ports.ts`
- Create: `backend/src/modules/moderation/adapters/sqlite/schema.sql`
- Create: `backend/src/modules/moderation/adapters/sqlite/connection.ts`
- Create: `backend/src/modules/moderation/adapters/sqlite/sqliteModerationRepository.ts`
- Test: `backend/src/modules/moderation/adapters/sqlite/sqliteModerationRepository.test.ts`
- Test: `backend/src/config/env.test.ts`
- Modify: `backend/litestream.yml`
- Modify: `backend/README.md`
- Modify: `docs/services.md`
- Modify: `backend/package.json`

**Interfaces:**
- Produces, in `@scripta/shared/moderation` (with a `./moderation` entry in the `exports` map, copied from `./supporters`):

```ts
export type ReportTargetType = "mural" | "profile" | "tierlist" | "quiz" | "tournament" | "card" | "library" | "comment";
export type ReportReason = "sexual" | "harassment" | "illegal" | "other";
export const REPORT_REASONS: readonly ReportReason[] = ["sexual", "harassment", "illegal", "other"];
export const REPORT_NOTE_MAX = 1000;
export interface ContentReportInput { targetType: ReportTargetType; targetKey: string; reason: ReportReason; note?: string; email?: string }
export interface ModerationImage { kind: "gallery" | "avatar"; id: string; url: string }
export interface ModerationReport {
  id: string; targetType: ReportTargetType; targetTitle: string; targetUrl: string | null;
  ownerUsername: string | null; reason: ReportReason; note: string | null; reporter: string;
  createdAt: string; targetExists: boolean; openReportsOnTarget: number;
}
export interface BlockedUser { username: string; avatarUrl: string | null }
```

- Produces, in `moderation/domain/ports.ts`:
  - The row type `ReportRow`, with these columns:
    - `id`, `target_type`, `target_key`, `target_id`, `owner_id`, `owner_username`, `target_title`
    - `reason`, `note`
    - `reporter_id`, `reporter_email`, `reporter_key_hash`, `reporter_locale`
    - `status` (`'open' | 'actioned' | 'dismissed'`), `action` (`'page_removed' | 'images_removed' | null`), `action_reason`, `removed_images` (JSON text)
    - `owner_notified` (`0 | 1 | null`)
    - `created_at`, `resolved_at`
  - `interface ModerationRepository`:
    - `insertIfNew(row): boolean`. False when an open row has the same `(reporter_key_hash, target_type, target_id)`; enforced by a partial unique index `WHERE status = 'open'`.
    - `listOpen(): ReportRow[]`, newest first.
    - `find(id): ReportRow | undefined`
    - `openForTarget(type, targetId): ReportRow[]`
    - `resolve(ids: string[], fields: { status; action; action_reason; removed_images; owner_notified; resolved_at }): void`
    - `forgetReporter(userId): void`. It sets `reporter_id = NULL` and leaves the owner snapshot untouched.
    - `resolve` also sets `reporter_key_hash = NULL`. The hash exists only to block duplicates while a report is open.
  - `interface ModerationTargets` (implemented in Task 6):

```ts
interface ResolvedTarget { type: ReportTargetType; id: string; ownerId: string; ownerUsername: string | null; title: string }
interface ModerationTargets {
  resolve(type: ReportTargetType, key: string): ResolvedTarget | undefined;
  exists(type: ReportTargetType, id: string): boolean;
  url(type: ReportTargetType, key: string): string | null;
  takeDownPage(target: ResolvedTarget): void;
  images(target: ResolvedTarget): ModerationImage[];
  removeImage(target: ResolvedTarget, image: ModerationImage): Promise<string[]>;
}
```

- `env.MODERATION_DB_PATH` mirrors `REPORTS_DB_PATH` (`env.ts:97`, `:202`). It defaults to `join(dirname(AUTH_DB_PATH), "moderation.sqlite")`.
- `openModerationDb()` mirrors `openReportsDb()` (`reports/adapters/sqlite/connection.ts:20`).
- **Backups:** `backend/litestream.yml` gets a `/data/moderation.sqlite` block copied from the `reports.sqlite` one (`litestream.yml:76-78`). Without it, the takedown records aren't backed up. `backend/README.md` and `docs/services.md` list the new database.

- [ ] **Step 1: Write failing repo tests:**
  - In `env.test.ts`: `MODERATION_DB_PATH defaults next to AUTH_DB_PATH`, mirroring the `REPORTS_DB_PATH` case at `env.test.ts:25`.
  - `insertIfNew rejects a second open report from the same key on the same target, accepts it after resolve`
  - `forgetReporter nulls reporter_id and keeps owner_username`
  - `listOpen excludes resolved rows, newest first`
- [ ] **Step 2:** Run the repo test. Expected: FAIL.
- [ ] **Step 3:** Implement `schema.sql`, the connection and the repository.
- [ ] **Step 4:** Run the repo test. Expected: PASS. Then run `npm run typecheck` in `backend` and `npm run build && npm test` in `packages`.
- [ ] **Step 5:** Commit `Add moderation report storage and shared types`.

### Task 6: Submitting reports

**Files:**
- Create: `backend/src/modules/moderation/targets.ts`
- Create: `backend/src/modules/moderation/service.ts`
- Create: `backend/src/modules/moderation/emails.ts`
- Create: `backend/src/modules/moderation/routes.ts`
- Create: `backend/src/modules/moderation/plugin.ts`
- Create: `backend/src/modules/moderation/index.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/moderation/plugin.test.ts`
- Test: `backend/src/modules/moderation/targets.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Consumes: every helper from Tasks 1–4, and `ModerationRepository` and `ModerationTargets` from Task 5.
- Produces:
  - `createModerationTargets(): ModerationTargets` in `targets.ts`. The mapping:

    | Target | `resolve` key | target id | title |
    |---|---|---|---|
    | `mural` | share token → `findMuralByShareToken` | mural id | mural `name` |
    | `profile` | username → `findUserIdByUsername`, any user with a username, published or not, since the private view still shows the avatar | user id | `@username` |
    | `tierlist`, `quiz` | code | row id | `name` |
    | `tournament` | id | id | `name` |
    | `card` | token | owner id | `@username` |
    | `library` | token | owner id | `@username` |
    | `comment` | comment id | comment id | first 200 characters of `text` |

    - `exists` and `takeDownPage`, per type:

      | Target | `exists(id)` | `takeDownPage` |
      |---|---|---|
      | `mural` | `findMural(id)` | `adminUnshareMural(id)` |
      | `profile` | `getUserContact(id)` is defined | `adminUnpublishProfile(id)` |
      | `tierlist` | `findTierlist(id)` | `adminDeleteTierlist(id)` |
      | `quiz` | `findQuiz(id)` | `adminDeleteQuiz(id)` |
      | `tournament` | `findTournament(id)` | `adminDeleteTournament(id)` |
      | `card` | `cardShared(id)` | `adminUnshareCard(id)` |
      | `library` | `libraryShared(id)` | `revokeLibraryShares(id)` |
      | `comment` | `findComment(id)` | `adminDeleteComment(id)` |

    - For every target, `ownerUsername` comes from `resolvePublicReaderProfile(ownerId)?.username ?? null`.
    - `url` builds the page link from `env.FRONTEND_URL`, using the paths in spec §Reporting: `/shared/murals/:key`, `/community/u/:key`, `/vote/:key`, `/play/:key`, `/arena/:key`, `/shared/cards/:key`, `/shared/library/:key`. It is `null` for a comment.
    - `images`:
      - mural: gallery ids from `muralGalleryImageIds` that still exist.
      - profile: the avatar, when the user has one, plus the gallery images of `profileMuralId`.
      - every other target: `[]`.
    - `removeImage`:
      - `gallery` runs `adminDeleteGalleryImage(id)`, then `clearMuralCoverImage(id)`.
      - `avatar` runs `adminRemoveAvatar(target.ownerId)`.
      - Both return the stale URLs from those helpers, or `[]` when nothing was there.
  - `deleteModerationUserData(userId: string): Promise<void>`. It calls `forgetReporter`. Added to the erasers array at `app.ts:180`.
  - Route `POST /moderation/reports`:
    - Auth is optional, via `getOptionalAuthenticatedUser`.
    - The rate limit uses `keyGenerator: rateLimitKey` as-is. It already authenticates the bearer token itself (`auth/guard.ts:60-64`), as `community/routes.ts:237` relies on.
    - Body: `ContentReportInput`, zod-validated, with an email field allowed only when signed out.
    - Responses: 201 `{ ok: true }`, 404 when `resolve` is undefined, 400 when invalid.
  - `reporter_key_hash` is `createHmac("sha256", env.JWT_REFRESH_SECRET).update("moderation-dedupe:" + rateLimitKey(request)).digest("hex")`. It is keyed, so an IPv4 address can't be brute-forced back out of it, and resolving the report nulls it.
  - `reporter_locale` is `localeOf(request)`.
- Emails, in `emails.ts`, built with `renderEmail` and `sendAccountEmail`. All copy goes under `moderation.*` keys in both locales:
  - Admin alert through the plugin's `alert` option, which `app.ts` passes as `alertOwner`. Subject: `Content report: {type} — {title}`, linking to `${FRONTEND_URL}/admin/moderation`.
  - Reporter receipt, for signed-in reporters only, sent to the account email via `getUserContact`.
    - A signed-out reporter's typed address gets no automatic receipt; the on-screen thank-you is the confirmation. Otherwise anyone could make the app send mail to arbitrary addresses, 10 an hour per IP.
    - A typed address still gets the decision email, because that one is sent only after a human acts.

- [ ] **Step 1: Write failing tests.**
  - The plugin test registers the plugin with a fake `ModerationTargets` and a recording email sender:

```ts
test("anonymous report on a live share link is stored and alerts the admin", async () => {
  const res = await app.inject({ method: "POST", url: "/moderation/reports", payload: { targetType: "mural", targetKey: "tok", reason: "sexual" } });
  assert.equal(res.statusCode, 201);
  assert.equal(alerts.length, 1);
});
test("a revoked token is 404 and stores nothing", async () => { /* targetKey "gone" → 404; repo.listOpen() is [] */ });
test("the same reporter twice yields one row and two 201s", async () => { /* signed-in bearer; second POST 201; listOpen().length === 1 */ });
test("signed-out email is accepted, signed-in email field is rejected 400", async () => { /* ... */ });
test("note over 1000 chars is 400", async () => { /* ... */ });
test("eleventh report in an hour is 429", async () => { /* loop 11 */ });
test("receipt goes to the account email in the account locale", async () => { /* sent[0].to === "pt@example.com", subject from pt-PT catalog */ });
test("a signed-out reporter's typed email gets no receipt", async () => { /* sent.length === 0 after an anonymous report with email */ });
```

  - `targets.test.ts` calls the real helpers against scratch DBs seeded in the test, with one case per target type for each of:
    - `resolve maps each target type to id, owner and title`
    - `url builds each page link`
    - `exists is true for a live target and false after the owner deletes it`
    - `takeDownPage makes resolve or exists reflect the takedown`
- [ ] **Step 2:** Run both tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Register the plugin in `app.ts` next to `registerReportsModule` (`app.ts:230`), passing `{ alert: alertOwner, targets: createModerationTargets() }`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Accept content reports from anyone`.

### Task 7: Admin moderation routes

**Files:**
- Modify: `backend/src/modules/moderation/service.ts`
- Modify: `backend/src/modules/moderation/routes.ts`
- Modify: `backend/src/modules/moderation/emails.ts`
- Modify: `backend/src/modules/moderation/plugin.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/src/storage/cdnPurge.ts`
- Test: `backend/src/storage/cdnPurge.test.ts`
- Modify: `backend/src/config/env.ts`
- Modify: `backend/.env.example`
- Modify: `.railway/railway.ts`
- Modify: `backend/README.md`
- Modify: `docs/services.md`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/moderation/plugin.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Consumes: `isAdminUser` from Task 1, `ModerationTargets` and the repository.
- Produces `createCdnPurge(fetchImpl = fetch): (urls: string[]) => Promise<boolean>` in `storage/cdnPurge.ts`.
  - It sends `POST https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache` with `Authorization: Bearer ${env.CLOUDFLARE_PURGE_TOKEN}` and body `{ files: urls }`.
  - It returns `true` only on HTTP 2xx with `success: true`.
  - It returns `false` without calling out when either variable is blank or `urls` is empty.
  - It throws nothing for an HTTP failure. It returns `false` and the caller logs.
- `env.ts` gains `CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_PURGE_TOKEN`, both `z.string().optional().default("")`.
  - `.railway/railway.ts` declares both as `preserve()`, beside `SOCIALS_ENCRYPTION_KEY`, so `railway config apply` keeps them.
  - `.env.example`, `backend/README.md` and `docs/services.md` document them. The token's only permission is Zone → Cache Purge on the `atmyshelf.com` zone.
- The moderation plugin takes a `purge: (urls: string[]) => Promise<boolean>` option. `app.ts` passes `createCdnPurge()`, and tests pass a fake.
- Produces routes, all behind `authGuard` plus a 403 unless `isAdminUser`:
  - `GET /moderation/reports` returns `{ reports: ModerationReport[] }`. Open reports, newest first.
    - `reporter` is `@username` for signed-in reporters, otherwise the typed email or `"anonymous"`.
    - `targetExists` comes from `targets.exists`.
    - `openReportsOnTarget` counts the other open rows on the same target.
  - `GET /moderation/reports/:id/images` returns `{ images: ModerationImage[] }`.
  - `POST /moderation/reports/:id/dismiss` returns 204. It sets status `dismissed` and sends the reporter decision ("no action").
  - `POST /moderation/reports/:id/take-down`, body `{ reason: string(1..500) }`, returns 200 `{ ownerNotified: boolean }`.
    - It returns 409 when `targets.exists` is false.
    - It calls `takeDownPage`, then resolves every open report on the target as `actioned` / `page_removed`, then emails the owner.
  - `POST /moderation/reports/:id/remove-images`, body `{ reason: string(1..500); images: { kind; id }[] (min 1) }`, returns 200 `{ ownerNotified: boolean; cachePurged: boolean }`.
    - It returns 400 when any image is not in `targets.images(target)`.
    - It removes each image and collects the stale URLs, then calls `purge(urls)` once.
    - It resolves every open report on the target as `actioned` / `images_removed`, with `removed_images` JSON. Then it emails the owner.
    - `cachePurged` is the purge result; a `false` is logged with `log.error`.
- The owner removal email goes through `getUserContact(owner_id)` in the owner's locale.
  - It names what was removed: the page title, or "N images on {title}".
  - It includes the admin's reason and a link to `${FRONTEND_URL}/terms`, and says replying to `LEGAL_CONTACT` contests it.
  - `owner_notified` is `1` when the send resolved, otherwise `0`, including when there's no contact or email is disabled.
- The reporter decision email goes to each resolved report's reporter when an email is known, in `reporter_locale` or the account locale.

- [ ] **Step 1: Write failing tests:**
  - `non-admin gets 403 on every admin route`
  - `take-down unshares via targets, resolves all open reports on the target, emails owner and each reporter`. Assert that `fakeTargets.takenDown` is `[targetId]`, both rows are `actioned`, and the sends go to the owner plus 2 reporters.
  - `take-down with no owner contact still succeeds, answers ownerNotified false and stores owner_notified 0`
  - `take-down on a deleted target is 409 and changes nothing`
  - `remove-images rejects an image not on the target (400) and removes listed ones`. Assert that `fakeTargets.removed` deep-equals the requested images.
  - `remove-images purges every stale URL in one call and answers cachePurged`. The fake purge records its calls: assert one call with all URLs and `cachePurged: true`. When it returns false, the images are still removed and the answer is `cachePurged: false`.
  - In `cdnPurge.test.ts`, against a fake fetch:
    - `cdnPurge posts files to the zone purge endpoint with the bearer token`
    - `cdnPurge returns false without fetching when the token or zone is blank`
    - `cdnPurge returns false on a non-2xx or success:false answer`
  - `dismiss resolves only that report and emails its reporter "no action"`
  - `GET /moderation/reports shows targetExists false after the owner deletes the target`
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5:** Commit `Let the admin dismiss reports, remove images or take pages down`.

### Task 8: Blocking in community

**Files:**
- Modify: `backend/src/modules/community/adapters/sqlite/schema.sql`
- Modify: `backend/src/modules/community/adapters/sqlite/sqliteCommunityRepository.ts`
- Modify: `backend/src/modules/community/domain/ports.ts`
- Modify: `backend/src/modules/community/service.ts`
- Modify: `backend/src/modules/community/domain/visibility.ts`
- Modify: `backend/src/modules/community/engagement.ts`
- Modify: `backend/src/modules/community/routes.ts`
- Modify: `packages/shared/src/community/api.ts`
- Test: `backend/src/modules/community/blocks.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Schema: `CREATE TABLE IF NOT EXISTS blocks (blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (blocker_id, blocked_id))`, plus an index on `blocked_id`.
- Repo:
  - `insertBlock(blockerId, blockedId, at): void`
  - `deleteBlock(blockerId, blockedId): boolean`
  - `listBlocked(blockerId): string[]`
  - `hiddenUserIds(viewerId): Set<string>`, the union of both directions
  - `deleteUserData` (`sqliteCommunityRepository.ts:~144`) also deletes `blocks` rows in both directions.
  - `revokePublicAccess` (`:155`) does not. It is the takeover-recovery path, and recovery must keep a harassed user's blocks.
  - `insertBlock` runs in a transaction that also deletes `feed_inbox` rows between the two users in both directions, as `revokePublicAccess` does for one user.
- Service:
  - `block(viewerId: string, username: string): void`. It removes follows both ways with `repo.deleteFollow`, never `unfollow`, then inserts the block. Blocking yourself is a 400.
  - `unblock(viewerId: string, username: string): void`
  - `listBlocked(viewerId: string): BlockedUser[]`
- Filters treat a hidden user as nonexistent (`ProfileNotFoundError`, which routes turn into 404).
  - **The primary choke point is `createVisibility(repo, viewerId)` (`community/domain/visibility.ts:43`).** It loads `hiddenUserIds(viewerId)` once and makes `standing(userId)` report a hidden user as unpublished and not followable.
  - That alone covers `contentOwner`, `follow` via `canFollow`, `visibleEventIds`, people search, feed participant names (`service.ts:216-218`) and `readerVisibility` (`:684`).
  - The table below lists where each covered call lives; add an explicit check only where a site doesn't go through visibility:

  | Where | What it does |
  |---|---|
  | `contentOwner` (`service.ts:201`) | covers profile activity and library |
  | `getProfileByUsername` (`:432`) | the profile page |
  | `toDigestItem` and `visibleEventIds` (`:250`, `:316`) | the feed; covers likes and comment create via `requireEvent` |
  | `getDiscover` (`:525-532`) | Discover |
  | `searchPeople` (`:546`) and `suggestPeople` (`:561`) | people search and suggestions |
  | `getComments` (`engagement.ts:38-50`) | filters out rows by hidden authors |
  | `follow` (`:355`) | refuses to follow a hidden user |

- Routes, all signed-in:
  - `POST /community/blocks` with `{ username }` returns 204.
  - `DELETE /community/blocks/:username` returns 204.
  - `GET /community/blocks` returns `{ users: BlockedUser[] }`.
- Shared `createCommunityApi` gains `blockUser(username)`, `unblockUser(username)` and `fetchBlockedUsers(): Promise<BlockedUser[]>`.

- [ ] **Step 1: Write failing service tests:**
  - `blocking removes follows both ways`
  - `blocked user's profile, activity and library are not found for the blocker and vice versa`
  - `blocked user's events leave the feed and their comments leave comment lists`
  - `blocked user can't like, comment on or follow the blocker (not found)`
  - `discover, people search and suggestions omit blocked users`
  - `unblock restores visibility but not the removed follows`
  - `account deletion removes the user's blocks in both directions; takeover recovery (revokePublicAccess) keeps them`
  - `feed participant names and readerVisibility omit a blocked user`
- [ ] **Step 2:** Run `npx tsx --test src/modules/community/blocks.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Thread the block set through `createVisibility` first, then add explicit filters only at the sites the tests show it doesn't reach.
- [ ] **Step 4:** Run the new test and the existing community tests. Expected: PASS. Then run `npm run typecheck` in `backend` and `packages`.
- [ ] **Step 5:** Commit `Let users block each other in community`.
- [ ] **Step 6, the PR A gate:**
  - Run `node scripts/gate.mjs`.
  - After PR A deploys, `deploy-ops` confirms `litestream databases` lists `/data/moderation.sqlite` and that its replica appears in the backups bucket.
  - Before PR A deploys, the user creates the Cloudflare token (Zone → Cache Purge, zone `atmyshelf.com`) and sets `CLOUDFLARE_PURGE_TOKEN` and `CLOUDFLARE_ZONE_ID` on Railway.
  - Open PR A.
  - Run the `security-review` skill: this branch touches who can see what.

## PR B — Shared and web

### Task 9: Shared moderation API

**Files:**
- Create: `packages/shared/src/moderation/api.ts`
- Modify: `packages/shared/src/moderation/index.ts`
- Test: `packages/shared/src/moderation/api.test.ts`
- Create: `frontend/src/api/moderation.ts`
- Modify: `frontend/src/api/community.ts`

**Interfaces:**
- Produces `createModerationApi(request: ApiRequest)`, which returns:
  - `submitContentReport(input: ContentReportInput): Promise<void>`. `POST /moderation/reports`, `auth: "optional"`.
  - `fetchModerationReports(): Promise<ModerationReport[]>`
  - `fetchModerationImages(id): Promise<ModerationImage[]>`
  - `dismissModerationReport(id): Promise<void>`
  - `takeDownModerationReport(id, reason): Promise<{ ownerNotified: boolean }>`
  - `removeModerationImages(id, reason, images: Pick<ModerationImage, "kind" | "id">[]): Promise<{ ownerNotified: boolean; cachePurged: boolean }>`
- The paths are templated with `apiPath`, following `gallery/api.ts`.
- `frontend/src/api/moderation.ts` destructures the factory with the web `request`, as `frontend/src/api/gallery.ts` does. `community.ts` re-exports the block calls.

- [ ] **Step 1:** Write a failing `api.test.ts` using the recorder pattern from `gallery/api.test.ts`. Assert the path, the method, the auth mode and the body for `submitContentReport` and `removeModerationImages`.
- [ ] **Step 2:** Run `cd packages && npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm run build && npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `Add the shared moderation API client`.

### Task 10: Web report sheet on every page and comment

**Files:**
- Create: `frontend/src/components/ReportSheet.tsx`
- Modify: `frontend/src/pages/SharedMuralPage.tsx`
- Modify: `frontend/src/pages/CommunityProfilePage.tsx`
- Modify: `frontend/src/pages/VoteTierlistPage.tsx`
- Modify: `frontend/src/pages/PlayQuizPage.tsx`
- Modify: `frontend/src/pages/ArenaViewPage.tsx`
- Modify: `frontend/src/pages/SharedCardPage.tsx`
- Modify: `frontend/src/pages/SharedLibraryPage.tsx`
- Modify: `frontend/src/components/home/CommentsSheet.tsx`
- Modify: `frontend/src/i18n/messages/en/community.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/community.ts`

**Interfaces:**
- Consumes `submitContentReport` (Task 9) and `REPORT_REASONS` and `REPORT_NOTE_MAX` (Task 5).
- Produces `ReportSheet({ targetType, targetKey, onClose }: { targetType: ReportTargetType; targetKey: string; onClose: () => void })`. It is a `Sheet` (`components/Sheet.tsx`) with:
  - one radio per reason
  - a note textarea with `maxLength={REPORT_NOTE_MAX}`
  - an email field rendered only when signed out
  - a Send button
  - on success, a `useToast` thank-you, then close; on failure, the error message inline, as `HelpSection.handleSend` does

- [ ] **Step 1:** Build `ReportSheet`, with copy keys under `community.report*` in both locales. Web message files hold only keys with their own prefix.
- [ ] **Step 2:** Add a "Report" item to each page.
  - Pages with an `OptionsMenu` (`components/OptionsMenu.tsx`) get it there. The others get a small text button in the page header.
  - The item is hidden when the signed-in viewer owns the target and the page already knows the owner.
  - Target keys: the token for mural, card and library; the code for tierlist and quiz; the id for tournament; the username for profile.
- [ ] **Step 3:** In `CommentsSheet`, add "Report" to each comment that isn't the viewer's own (`own === false`), with `targetType: "comment"` and `targetKey: comment.id`.
- [ ] **Step 4:** Run `cd frontend && npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5:** Verify in the browser:
  - Start the dev servers per `docs/dev-workflow.md`.
  - Open a shared mural signed out, send a report, and confirm the 201 in the network panel.
  - Send the same report again and confirm another 201.
  - Report a comment while signed in.
- [ ] **Step 6:** Commit `Add Report to every shared page and comment on the web`.

### Task 11: Web blocking

**Files:**
- Modify: `frontend/src/pages/CommunityProfilePage.tsx`
- Modify: `frontend/src/components/home/CommentsSheet.tsx`
- Create: `frontend/src/components/settings/BlockedPeopleSection.tsx`
- Modify: `frontend/src/pages/SettingsPage.tsx`
- Modify: `frontend/src/i18n/messages/en/settings.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/settings.ts`
- Modify: `frontend/src/i18n/messages/en/community.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/community.ts`

**Interfaces:**
- Consumes `blockUser`, `unblockUser` and `fetchBlockedUsers` (Task 8).

- [ ] **Step 1:** Add "Block" next to "Report" on the profile page and on other people's comments.
  - It asks for confirmation through `useConfirm`, with copy that says they won't be told.
  - After blocking, invalidate the `["community"]` queries and navigate away from the now-404 profile.
- [ ] **Step 2:** Build `BlockedPeopleSection`:
  - It lists `fetchBlockedUsers()` with an avatar and `@username`.
  - Each row has an Unblock button that refetches.
  - The empty state reads "You haven't blocked anyone".
  - Render it in `SettingsPage` above `<HelpSection />` (`SettingsPage.tsx:151`).
- [ ] **Step 3:** Run `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 4:** Verify in the browser.
  - Block user B from A's session. B's profile 404s and B's comment disappears.
  - Unblock from Settings and the profile returns.
- [ ] **Step 5:** Commit `Let web users block and unblock people`.

### Task 12: Web Moderation tab

**Files:**
- Create: `frontend/src/pages/AdminModerationPage.tsx`
- Create: `frontend/src/components/ModerationReportList.tsx`
- Modify: `frontend/src/lib/areas.ts`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes the Task 9 API.
- The page follows `AdminReportsPage.tsx`:
  - The `fetchIsAdmin` gate renders `<NotFoundPage />` for non-admins.
  - `<Page width="wide" title="Admin" tabs={area("admin").tabs}>`.
  - English-only copy.

- [ ] **Step 1:** Add `{ label: "Moderation", to: "/admin/moderation" }` after Inbox in `areas.ts`, and the route in `App.tsx` next to `/admin/reports`.
- [ ] **Step 2:** Build the list rows. Each row has:
  - the target type and title, linked to `targetUrl` when present
  - `@ownerUsername`, or "unknown owner"
  - the reason and note
  - the reporter and date
  - "+N more reports" when `openReportsOnTarget > 0`
  - "No longer exists" when `!targetExists`
- [ ] **Step 3:** Add the actions.
  - **Dismiss.**
  - **Remove images.** Loads `fetchModerationImages`, shows thumbnails with checkboxes, and requires a reason and at least one image.
  - **Take down page.** Requires a reason. For tierlist, quiz and tournament the confirm text warns "This deletes it, with its votes and results".
  - Take-down and remove-images are disabled when `!targetExists`.
  - After any action, refetch the list.
  - When a removal answers `ownerNotified: false`, show a toast: "Done — owner not notified (no email on file)".
  - When it answers `cachePurged: false`, show a persistent warning: "Image deleted, but Cloudflare's cache wasn't purged — purge these URLs by hand". List the image URLs with a copy button.
- [ ] **Step 4:** Run `npm run typecheck && npm run lint && npm test`. Expected: PASS.
- [ ] **Step 5:** Verify in the browser as the admin.
  - Report a fixture mural with an image, remove the image, then open the shared link: the block shows the unavailable tile.
  - Take down a reported tier list; it's gone and both its reports leave the list.
- [ ] **Step 6:** Commit `Add the admin Moderation tab`.

### Task 13: Web unavailable image tile, Terms and Privacy

**Files:**
- Modify: `frontend/src/components/murals/blocks/MiscBlocks.tsx`
- Modify: `frontend/src/i18n/messages/en/murals.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/murals.ts`
- Modify: `frontend/src/pages/TermsPage.tsx`
- Modify: `frontend/src/pages/PrivacyPage.tsx`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`

- [ ] **Step 1:** In `ImageBlockView` (`MiscBlocks.tsx:49-57`), when `block.imageId` is set but no image matches, render `<EmptyBlockState message={t("murals.imageUnavailable")} />`. Keep `muralEditor.pickGalleryImage` for blocks with no `imageId`.
- [ ] **Step 2:** Terms: add a `LegalSection` titled "Reporting content". It covers:
  - the Report action, or email to `LEGAL_CONTACT`
  - that removals are decided by a person
  - that the owner gets an email with the reason
  - that replying contests it

  Also bump `dateTime` and the `shell.termsDate` value to the ship date.
- [ ] **Step 3:** Privacy: add a section on content reports and blocks.
  - What is stored: the reporter's account or optional email, the note, and a keyed hash of the account or IP used only to stop duplicate reports. The hash is erased when the report is resolved.
  - Who sees it: the admin only.
  - How long it's kept: until the admin resolves it, and afterwards as the takedown record.

  Also bump the date.
- [ ] **Step 4:** Run `npm run typecheck && npm run lint && npm test`, then `node scripts/gate.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit `Explain reporting in Terms and Privacy, show removed mural images`. Then open PR B.

## PR C — Mobile

### Task 14: Mobile report screen on every screen and comment

**Files:**
- Create: `mobile/src/features/moderation/api.ts`
- Create: `mobile/src/features/moderation/ReportContentScreen.tsx`
- Create: `mobile/src/app/report-content.tsx`
- Modify: `mobile/src/features/public/SharedMuralScreen.tsx`
- Modify: `mobile/src/features/community/ProfileScreen.tsx`
- Modify: `mobile/src/features/tierlists/VoteTierlistScreen.tsx`
- Modify: `mobile/src/features/quizzes/QuizPlayScreen.tsx`
- Modify: `mobile/src/features/arena/ArenaViewScreen.tsx`
- Modify: `mobile/src/features/public/SharedCardScreen.tsx`
- Modify: `mobile/src/features/public/SharedLibraryScreen.tsx`
- Modify: `mobile/src/features/home/CommentsSheet.tsx`
- Modify: `mobile/src/i18n/messages/en/community.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/community.ts`

**Interfaces:**
- Consumes `createModerationApi` (Task 9) through `mobile/src/features/moderation/api.ts`, which destructures it with `request` from `../../core/api`, as `features/gallery/api.ts` does.
- Route `/report-content?type=<ReportTargetType>&key=<targetKey>` renders `ReportContentScreen`.
  - It is modelled on `features/report/ReportScreen.tsx`, but without the sign-in redirect.
  - It has reason choices, the note `Input` with `maxLength={REPORT_NOTE_MAX}`, an email `Input` only when signed out, and Send.
  - On success it shows `show(t("community.reportSent"), "success")` and calls `router.back()`.

- [ ] **Step 1:** Build the screen and route. Copy keys mirror the web `community.report*` keys.
- [ ] **Step 2:** Add a "Report" action to each listed screen.
  - Use the existing header `IconButton name="more"` with `ActionSheet` (`ui/components.tsx:454`) where a header exists. `VoteTierlistScreen` and `ArenaViewScreen` already have `headerRight` (`:123`, `:208`).
  - Hide the action when the viewer owns the target.
  - Add "Report" to other people's comments in `CommentsSheet`.
- [ ] **Step 3:** Run `cd mobile && npm run typecheck && npm test`. Expected: PASS.
- [ ] **Step 4:** Commit `Add Report to every shared screen and comment on mobile`.

### Task 15: Mobile blocking

**Files:**
- Modify: `mobile/src/features/community/ProfileScreen.tsx`
- Modify: `mobile/src/features/home/CommentsSheet.tsx`
- Modify: `mobile/src/features/community/api.ts`
- Create: `mobile/src/features/you/BlockedPeopleScreen.tsx`
- Create: `mobile/src/app/blocked-people.tsx`
- Modify: `mobile/src/features/you/YouScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/settings.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/settings.ts`

- [ ] **Step 1:** Add "Block" next to "Report" on `ProfileScreen` and on other people's comments.
  - A `ConfirmDialog` with the same copy as the web.
  - After blocking: invalidate the community queries and `router.back()`.
- [ ] **Step 2:** Build `BlockedPeopleScreen`, a list of `AuthorAvatar` + `@username` with Unblock. Link a "Blocked people" row on `YouScreen` beside the report-bug rows.
- [ ] **Step 3:** Run `npm run typecheck && npm test && npm run expo-doctor`. Expected: PASS.
- [ ] **Step 4:** Commit `Let mobile users block and unblock people`.
- [ ] **Step 5:** Run a device pass with `device-checker` on these screens:
  - the report screen, opened from a shared mural signed out and from a comment
  - the Block flow on a profile
  - the Blocked people list
  - a shared mural whose image was removed, which should show the `murals.imageUnavailable` tile already in `MuralCanvas.tsx:228`
- [ ] **Step 6:** Run `node scripts/gate.mjs`, then open PR C.
