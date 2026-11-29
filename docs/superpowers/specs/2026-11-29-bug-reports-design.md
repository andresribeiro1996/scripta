# Bug reports — design

2026-11-29

## Why

The owner is about to open Atmyshelf to beta testers. Testers need a way to say "this is broken" from inside the app, and the owner needs one place to read what came in. Today there is no feedback, contact or report feature anywhere; the only contact is the privacy mailto on `frontend/src/pages/PrivacyPage.tsx:8`.

Success: a tester on the Android app or the website can send a description plus an optional screenshot in under a minute, and the owner sees it — with enough build information to know which version broke — on a web admin page and in an email.

## Goals

- A "Report a bug" entry in Settings on mobile (the You tab) and on the web (Settings page).
- A report carries: the tester's message, an optional screenshot, and build information collected automatically.
- Screenshots are private: no public URL ever reaches them. Only the admin can view them, through an authenticated route.
- A "Bug reports" page in the existing web admin area: newest first, shows the screenshot, mark done / reopen, email link back to the tester.
- An email to the owner (`ALERT_EMAIL`) for each new report.

## Non-goals

- An inbox in the mobile app (mobile has no admin screens today).
- Replying inside the app; the owner replies by email.
- Reports from signed-out visitors.
- More than one screenshot per report, automatic screen capture, log attachments, crash reporting (no Sentry today).
- Statuses beyond open/done, tags, priorities, assignment, or a delete button in the inbox.
- Push notifications.

## Anti-goals

- A screenshot reachable through any public URL — the public `/files/*` route, the public images bucket, or a guessable link.
- The client showing "sent" when the report was not saved.
- An email failure that fails the submission or goes unlogged.
- Collecting device data the tester can't see: the form shows what will be attached.

## Approaches considered

Screenshots were the user's call (text-only was the cheaper alternative). For where screenshots live:

1. **New private R2 bucket** — no public access, served only through an admin-guarded backend route. One-time setup: create the bucket, set one Railway variable. **Chosen by the user.**
2. **Existing public images bucket, `reports/` prefix** — no setup, but every object in that bucket is public by design through `R2_IMAGES_PUBLIC_URL`; random keys make links hard to guess, not private. Rejected: screenshots can show a tester's email or library.
3. **Inside SQLite as blobs** — private with no infra, but every screenshot lands in Litestream replication and on the `/data` volume, which has already filled up once. Rejected.

Everything else had one sensible shape, set out below.

## Design

### Data captured

Signed-in only (both entry points sit behind auth). One report row:

| Field | Source | Notes |
|---|---|---|
| `id` | server, `randomUUID()` | |
| `user_id`, `username`, `email` | server, from `request.user` at submit | a snapshot — the inbox never joins across modules. `username` may be null; the inbox and email then show the email |
| `message` | tester | trimmed, 1–4000 characters, required |
| `platform` | client | `"android" \| "ios" \| "web"`, validated |
| `os` | client | mobile: `Android <Platform.constants.Release>` or `iOS <Platform.Version>`; web: `navigator.userAgent` |
| `runtime_version` | client | mobile: `Updates.runtimeVersion` (the fingerprint, which names the native build); web: null |
| `update_id` | client | mobile: `Updates.updateId`, but null when `Updates.isEmbeddedLaunch` or in Expo Go / dev — null means "the bundle built into the app"; web: null |
| `web_commit` | client | web: the commit baked into the bundle at build time (below); mobile: null. Taken from the bundle, not the server, because an open tab keeps running old code across a deploy |
| `screenshot_key` | server | nullable, `reports/<uuid>.webp` |
| `created_at`, `done_at` | server | `done_at` null while open |

No `app_version`: `mobile/app.json:5` is fixed at `1.0.0` and EAS manages the build number remotely, so it never changes between builds. Reading the Android versionCode would need `expo-application` as a direct dependency, which can change the fingerprint and force a store build; the runtime fingerprint already identifies the native build.

All client-supplied strings are untrusted: cut to 300 characters (not rejected — user agents run long) and stored as given, never interpreted.

### Backend: `reports` module

New `backend/src/modules/reports/`, laid out like `waitlist/` (`plugin.ts`, `routes.ts`, `service.ts`, `index.ts`, `domain/ports.ts`, `adapters/sqlite/{connection.ts,schema.sql,…Repository.ts}`).

- **Database:** its own file. `REPORTS_DB_PATH` optional in `backend/src/config/env.ts`, defaulting to `join(dirname(AUTH_DB_PATH), "reports.sqlite")` like `WAITLIST_DB_PATH` (`env.ts:94,188`), so Railway needs no new path variable and the existing volume check (`env.ts:195-199`) covers it. `schema.sql` uses `CREATE TABLE IF NOT EXISTS`, with an index on `created_at`.
- **Private screenshot store:** a second `ObjectStore` instance, separate from `createObjectStore()`'s public one.
  - Production: `createR2ObjectStore` with `bucket: env.R2_REPORTS_BUCKET`, reusing `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. `urlFor` is never called for this store.
  - Dev (no `R2_REPORTS_BUCKET`): `createFsObjectStore` rooted at `<dirname(REPORTS_DB_PATH)>/report-screenshots` — a directory the public `GET /files/*` route (`app.ts:116-124`) does not serve.
  - `OBJECT_KEY` in `backend/src/storage/objectStore.ts` gains `reports`.
  - `env.ts`: `R2_REPORTS_BUCKET` (default `""`). Whenever R2 images are required (`env.ts:191-194`, i.e. on the Railway volume), `R2_REPORTS_BUCKET` is required too, so production can never fall back to writing screenshots on the volume.
- **Screenshot processing:** like the avatar pipeline (`auth/service.ts:276-299`) — sniff with `sharp(buffer).metadata()` and reject non-images with 400 regardless of client MIME; reject inputs over 8000px on a side; then `.rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 })`. sharp drops EXIF/GPS by default — keep it that way. Upload cap 10 MiB.
- **Admin rule:** the same rule as `booksService.isAdmin` (`books/booksService.ts:559-561`): `ADMIN_USER_ID` non-empty and equal to the user id. Non-admins get 403, matching the books admin routes.

Routes (all `preHandler: authGuard`):

| Route | Who | Behaviour |
|---|---|---|
| `POST /reports` | any signed-in user | multipart: text fields `message`, `platform`, `os`, `runtimeVersion`, `updateId`, `webCommit` + optional file `screenshot`. 201 `{ id }`. 400 on validation (with the field), 413 over the cap, 429 rate limit, 503 when the store is unavailable (`ObjectStoreUnavailableError`) — nothing saved in that case |
| `GET /reports` | admin | every report, newest first, as `BugReport[]` |
| `PATCH /reports/:id` | admin | body `{ done: boolean }`; sets/clears `done_at`; 200 with the updated report; 404 unknown id |
| `GET /reports/:id/screenshot` | admin | the webp bytes, `Content-Type: image/webp`, `Cache-Control: private, no-store`; 404 when the report has none |

- **Rate limit:** on `POST /reports` only, keyed per user with `rateLimitKey` (`auth/guard.ts:60`); 10 reports per hour. Not module-wide: the admin page fetches one screenshot per report and must not hit it.
- **Multipart:** `@fastify/multipart` registered in the module's scope (`files: 1`, `fileSize` 10 MiB), with a matching `bodyLimit` on the POST route, as `auth/plugin.ts:106-113` does.
- **Write order:** process and `put` the screenshot, then insert the row; if the insert throws, delete the object (log a failed cleanup) and rethrow.
- **Owner email:** hoist the inline `alert` closure in `app.ts:178-182` into a named function and pass it to both `registerBooksModule` and the reports module. After the row is saved, call `alert?.(subject, text).catch((error) => app.log.error(...))` — the books pattern (`books/plugin.ts:92-93`). Subject `Bug report from @<username>` (or the email when there is no username); body: the message (first 1000 characters), one build line, and `${FRONTEND_URL}/admin/reports`. The response does not wait on or depend on the email.
- **Account deletion:** export `deleteReportsUserData(userId)` and add it to the eraser list in `app.ts:142-144`. It deletes the user's screenshot objects first, then their rows, so a failed object delete leaves rows to retry and the account deletion fails loudly rather than leaving orphaned screenshots.

### Shared

`packages/shared/src/reports/{types.ts,index.ts}`, re-exported from `src/index.ts`: `BugReport` (the JSON shape the admin routes return, camelCase: `id, userId, username, email, message, platform, os, runtimeVersion, updateId, webCommit, hasScreenshot, createdAt, doneAt`), `BugReportPlatform`, and `REPORT_MESSAGE_MAX = 4000` so backend validation and both forms agree. The submit is multipart and the shared `ApiRequest` port carries JSON only (`packages/shared/src/api/port.ts`), so each client sends its own `FormData`, as the avatar upload does.

### Mobile

- **Entry:** a "Report a bug" row on `mobile/src/features/you/YouScreen.tsx`, between Account security and Sign out, same `Pressable` + `chevronRight` pattern as the Account security row (`YouScreen.tsx:65-76`), pushing `/report-bug`.
- **Screen:** new route `mobile/src/app/report-bug.tsx`, shaped like `account-security.tsx`: `Redirect` to login with `returnTo` when signed out, `<Screen top={false} bottom>`, native Stack header titled "Report a bug".

```
┌──────────────────────────────┐
│ ‹  Report a bug              │
├──────────────────────────────┤
│ Tell us what went wrong and  │
│ what you were doing.         │
│ ┌──────────────────────────┐ │
│ │                          │ │
│ │  (multiline, 4000 max)   │ │
│ │                          │ │
│ └──────────────────────────┘ │
│ [ Add screenshot ]           │
│   or  [thumb]  Remove        │
│                              │
│ Also sent: Android 14 ·      │
│ build 8cce1f22 · update      │
│ 1a2b3c4d (or "built-in")     │
│                              │
│ [          Send            ] │
└──────────────────────────────┘
```

  - Message: the `ui` `Input` with `multiline` (`ui/components.tsx:320,335`), `maxLength` `REPORT_MESSAGE_MAX`.
  - Screenshot: the avatar picker pattern (`features/you/ProfileHeader.tsx:38-47`) — `requestMediaLibraryPermissionsAsync`, the existing `shell.photoAccessOffChange` message when off, then `launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 0.8 })`. Shows a thumbnail with Remove.
  - "Also sent" line lists exactly the build fields that will be attached.
  - Send: disabled while the trimmed message is empty or a send is in flight. Posts a `FormData` through `apiClient.request(..., { method: "POST", body: form, auth: true })` like `core/auth.tsx:158-163`. On 201: success toast and `router.back()`. On any failure: an error toast, and the text and screenshot stay so the tester can retry.
- **Build info:** one small helper reading `expo-updates` and `Platform`. `expo-updates` is already a dependency (`mobile/package.json:39`) and so already in the native binary — this ships by OTA, no new build. No new native dependency.
- **Strings:** en and pt-PT in `mobile/src/i18n/messages/*/` (the catalog test at `i18n/i18n.test.ts:10-12` enforces both).

### Web

- **Entry:** in `frontend/src/pages/SettingsPage.tsx`, a new `SettingGroup` placed just before `DeleteAccountSection` (the danger zone stays last), with one `SettingRow` "Report a bug" / "Something broken? Tell us." and a `BUTTON_SECONDARY` "Report" that opens a `Sheet` (`components/Sheet.tsx`).
- **Sheet:** the same form as mobile — a `textarea` with `FIELD_CLASS` (`components/page/buttonClasses.ts:9`), a hidden `<input type="file" accept="image/jpeg,image/png,image/webp">` (this repo's sharp build can't decode HEIC) behind an "Add screenshot" button (the avatar row's pattern, `SettingsPage.tsx:84-96`), a preview with Remove, an "Also sent: your browser and device type, and the site version" line, and Send. Platform `web`, `os` = `navigator.userAgent`, `webCommit` = the baked-in commit. Posts `FormData` through `apiFetch`. Same success/failure rules as mobile: close only on 201, keep the draft on failure.
- **Build commit:** `frontend/vite.config.ts` gains a `define` that bakes `process.env.CF_PAGES_COMMIT_SHA` (set by Cloudflare Pages during its build) into the bundle; it is empty in local builds and the report sends null.
- **Strings:** en and pt-PT in `frontend/src/i18n/messages/*/settings.ts`.
- **Admin page:** `/admin/reports`, "Bug reports" tab appended to the admin area in `frontend/src/lib/areas.ts:53-59`, route beside the others in `App.tsx:102-105`. Shaped like `AdminTranslationsPage.tsx`: the `["books-admin"]` `fetchIsAdmin` guard (`NotFoundPage` for non-admins), `<Page width="wide" title="Admin" tabs={area("admin").tabs}>`, `EmptyState` when there are none, English-only like the other admin pages.
  - Two lists: Open (newest first), then Done.
  - Each row (`LIST_ROW`): `@username` (or nothing when null), the email as a `mailto:` link with subject "Your Atmyshelf bug report", time, one build line (platform · os · runtime + update, or web commit), the message with preserved line breaks, the screenshot thumbnail if any, and "Mark done" / "Reopen".
  - Screenshots: requests carry a Bearer header, which an `<img src>` cannot send, so the page fetches `/reports/:id/screenshot` as a blob and shows an object URL; clicking opens it full size in a new tab. Object URLs are revoked on unmount.
  - Mark done/reopen updates the query cache with `setQueryData`, the `TranslationReviewList` pattern.

### Privacy page

Add a "Bug reports" section to `PrivacyPage.tsx` and bump its date: when you send a bug report we keep your message, any screenshot you attach, your username and email, and your app version and device type, to fix the problem and reply to you; screenshots are stored privately and only we can see them; reports are deleted with your account.

### Deploy

1. Create an R2 bucket for reports (e.g. `atmyshelf-reports`) with public access off and no custom domain. Check that the R2 API token behind `R2_ACCESS_KEY_ID` can read and write it (if the token is scoped to named buckets, add this one).
2. Set `R2_REPORTS_BUCKET` on Railway **before the branch merges** — any later Deploy run ships it, and startup validation refuses to boot without it (or when it names the images or backups bucket). Add `R2_REPORTS_BUCKET: preserve()` to `.railway/railway.ts`.
3. Add a `/data/reports.sqlite` block to `backend/litestream.yml`.
4. `backend/.env.example` and `backend/README.md` document `R2_REPORTS_BUCKET` and `REPORTS_DB_PATH`.
5. After the first web deploy, send a test report with a screenshot from the site, open it in the inbox (proves the bucket and the token's access), and confirm it shows a web commit. If it is empty, `CF_PAGES_COMMIT_SHA` isn't reaching the Pages build — check the Pages build settings.
6. Mobile ships by OTA after the backend is live. Confirm the fingerprint is unchanged before publishing. Old app builds simply don't show the row.

### Testing

- Backend plugin tests (`reports/plugin.test.ts`, the `waitlist/plugin.test.ts` + `socials/plugin.test.ts` auth-stub pattern): submit with and without a screenshot; message empty / over 4000 → 400; bad platform → 400; a non-image file → 400; rate limit → 429; non-admin on each admin route → 403; screenshot route returns webp with `private, no-store`; `GET /files/reports/<uuid>.webp` → 404 in fs mode after a report with a screenshot; mark done / reopen; `deleteReportsUserData` removes the user's rows and objects and nobody else's; the alert is called after save, and an alert rejection is logged and still returns 201.
- Env tests: `R2_REPORTS_BUCKET` required on the volume.
- Mobile: catalog test passes; the build-info helper; the screen's send/failure behaviour if the repo has a screen test pattern for it. A `device-checker` pass on the You row and the report screen before merge.
- Web: the Settings sheet (send success closes, failure keeps the draft) and the admin page (lists, mark done, blob thumbnail) with the existing frontend test patterns.

## Calls made by the designer (not asked of the user)

- Signed-in only; username/email snapshotted on the report.
- Inbox is web-only, inside the existing admin area; English-only like the other admin pages.
- Email the owner on every report through the existing `ALERT_EMAIL` hook.
- Mark done / reopen is the only inbox action; no delete button. Reports are removed with the account.
- One screenshot, picked from the photo library (testers take it first), re-encoded to webp at ≤ 2000px, 10 MiB upload cap.
- Message required, max 4000 characters; 10 reports per user per hour, on the submit route only.
- Build identity: mobile sends the runtime fingerprint and the update id (null = built-in bundle), no app version or versionCode, so no new native dependency and no store build. The web sends the commit baked into its bundle, because an open tab can run older code than the server.
- Mobile entry point is a full screen, not a sheet, because of the keyboard and the picker.

## Left to the builder

- Exact component split, file names inside the module, and test file layout.
- Multipart parsing details (parts iterator vs `request.file()` with fields).
- How the admin page fetches a blob through `apiFetch` (it may need a small blob variant).
- PR split (e.g. backend + web first, then mobile).
