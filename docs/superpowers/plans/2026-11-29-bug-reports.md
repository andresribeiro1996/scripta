# Bug Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Beta testers send a bug report (message, optional screenshot, build info) from Settings on mobile and web; the owner reads them on a web admin page and gets an email for each.

**Architecture:** A new backend `reports` module with its own SQLite file and a private screenshot store (a separate R2 bucket in production, a non-served directory in dev). Shared types, field names and the build-line formatter live in `@scripta/shared`. The web gets a Settings sheet and an `/admin/reports` page; mobile gets a You-tab row and a `/report-bug` screen.

**Tech Stack:** Fastify 5 + `@fastify/multipart` + `@fastify/rate-limit`, `node:sqlite`, sharp, zod; React + TanStack Query + Tailwind (web); Expo Router + expo-image-picker + expo-updates (mobile); `node:test` everywhere.

**Spec:** `docs/superpowers/specs/2026-11-29-bug-reports-design.md`

## Global Constraints

- Message: trimmed, 1–4000 characters (`REPORT_MESSAGE_MAX = 4000`), required.
- Client build strings (`os`, `runtimeVersion`, `updateId`, `webCommit`): cut to 300 characters (`REPORT_FIELD_MAX = 300`), never rejected for length; empty → null.
- `platform` is exactly `"android" | "ios" | "web"`.
- Screenshot: one, optional; upload cap 10 MiB; input ≤ 8000px per side; re-encoded `.rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 })`; key `reports/<uuid>.webp`.
- Screenshots are never reachable through `GET /files/*`, the public images bucket, or any public URL.
- Admin = `ADMIN_USER_ID` non-empty and equal to the user id; non-admins get 403.
- Rate limit: 10 per user per hour, on `POST /reports` only.
- User-facing strings in en and pt-PT (backend, web Settings, mobile). Admin page and admin-only error bodies are English literals, like the other admin pages.
- No new native mobile dependency (`expo-updates` is already in `mobile/package.json:39`). No `app_version`, no versionCode.
- API changes are additive only (`backend/AGENTS.md`).
- No code comments (root `AGENTS.md`).

## Review Focus

1. A tester attaches a screenshot and the store is down → 503, nothing saved, and the client keeps the text and screenshot for a retry (Task 3 test `store outage saves nothing`; the keep-draft half is checked in the Task 6 browser pass and the Task 7 device pass, since neither client has an interaction test harness).
2. A screenshot written to the dev store is fetched through `GET /files/reports/<uuid>.webp` → must be 404 (Task 4 test `a reports key is never served by /files`).
3. A very tall phone screenshot (e.g. 1290×2796) → re-encoded without cropping, long edge 2000 (Task 3 test `tall screenshots keep their aspect ratio`). HEIC is not decodable by this repo's sharp build, so the web picker accepts only JPEG, PNG and WebP and the server's error names those formats.
4. A user with no username sends a report → email subject falls back to the email, the inbox shows the email once (Task 1 test `reportSender`, Task 4 alert test, Task 6 row test).
5. `R2_REPORTS_BUCKET` set to the public images bucket by mistake → boot fails rather than publishing screenshots (Task 2 test `the reports bucket cannot be the images or backups bucket`).

---

### Task 1: Shared report types and formatting

**Files:**
- Create: `packages/shared/src/reports/types.ts`
- Create: `packages/shared/src/reports/format.ts`
- Create: `packages/shared/src/reports/index.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/reports/format.test.ts`

**Interfaces:**
- Produces (all re-exported from `@scripta/shared`):
  - `type BugReportPlatform = "android" | "ios" | "web"`
  - `const BUG_REPORT_PLATFORMS: readonly BugReportPlatform[]`
  - `const REPORT_MESSAGE_MAX = 4000`, `const REPORT_FIELD_MAX = 300`
  - `interface ReportBuild { platform: BugReportPlatform; os: string | null; runtimeVersion: string | null; updateId: string | null; webCommit: string | null }`
  - `interface ReportFields extends ReportBuild { message: string }`
  - `interface BugReport extends ReportFields { id: string; userId: string; username: string | null; email: string; hasScreenshot: boolean; createdAt: string; doneAt: string | null }`
  - `reportFieldEntries(fields: ReportFields): [string, string][]` — the multipart text fields both clients append, skipping nulls; names `message, platform, os, runtimeVersion, updateId, webCommit`.
  - `interface ReportBuildWords { build: string; update: string; builtIn: string; commit: string; unknown: string }` and `REPORT_BUILD_WORDS_EN: ReportBuildWords = { build: "build", update: "update", builtIn: "built-in", commit: "commit", unknown: "unknown" }`
  - `reportBuildLine(build: ReportBuild, words: ReportBuildWords = REPORT_BUILD_WORDS_EN): string` — mobile passes translated words so the pt-PT caption isn't half English; backend email and web admin use the default.
  - `reportSender(report: Pick<BugReport, "username" | "email">): string` — `@username`, or the email when username is null.

- [ ] **Step 1: Write the failing tests** in `format.test.ts`:
  - `reportBuildLine` mobile: `{ platform: "android", os: "Android 14", runtimeVersion: "8cce1f22aa55", updateId: "1a2b3c4d-5e6f", webCommit: null }` → `"Android 14 · build 8cce1f22 · update 1a2b3c4d"`.
  - mobile with `updateId: null` → `"Android 14 · build 8cce1f22 · update built-in"`; with `runtimeVersion: null` → `"… · build unknown · …"`; with `os: null` → starts with `"android · "`.
  - web: `{ platform: "web", os: "Mozilla/5.0 X", webCommit: "abcdef1234", … }` → `"web · commit abcdef1 · Mozilla/5.0 X"`; `webCommit: null` → `"web · commit unknown · Mozilla/5.0 X"`.
  - custom words: the mobile case with `updateId: null` and `{ build: "versão", update: "atualização", builtIn: "incluída", commit: "commit", unknown: "desconhecida" }` → `"Android 14 · versão 8cce1f22 · atualização incluída"`.
  - `reportFieldEntries({ message: "m", platform: "ios", os: "iOS 18", runtimeVersion: null, updateId: null, webCommit: null })` deep-equals `[["message","m"],["platform","ios"],["os","iOS 18"]]`.
  - `reportSender({ username: "ana", email: "a@x.test" })` → `"@ana"`; `{ username: null, email: "a@x.test" }` → `"a@x.test"`.
- [ ] **Step 2: Run** `npm test --workspace @scripta/shared` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `types.ts`, `format.ts`, `index.ts` (re-exports both), and add `export * from "./reports/index.js";` to `packages/shared/src/index.ts`. Short ids: runtime and update take the first 8 characters, commit the first 7.
- [ ] **Step 4: Run** `npm test --workspace @scripta/shared && npm run build --workspace @scripta/shared` — expect PASS and a clean build.
- [ ] **Step 5: Commit** `Shared bug report types and build line`.

### Task 2: Backend env, object keys and deploy config

**Files:**
- Modify: `backend/src/config/env.ts`
- Modify: `backend/src/storage/objectStore.ts`
- Modify: `backend/litestream.yml`
- Modify: `.railway/railway.ts`
- Modify: `backend/.env.example`
- Modify: `backend/README.md`
- Modify: `docs/services.md`
- Test: `backend/src/config/env.test.ts`
- Test: `backend/src/storage/objectStore.test.ts`

**Interfaces:**
- Produces: `env.REPORTS_DB_PATH: string` (default `join(dirname(AUTH_DB_PATH), "reports.sqlite")`, same transform as `WAITLIST_DB_PATH` at `env.ts:188`); `env.R2_REPORTS_BUCKET: string` (default `""`); `isObjectKey("reports/<uuid>.webp") === true`.

- [ ] **Step 1: Write the failing tests.**
  - `env.test.ts`: add `delete process.env.REPORTS_DB_PATH` beside the waitlist one and a test `the reports database defaults to the directory that holds the accounts database` → `/srv/volume/reports.sqlite`.
  - `env.test.ts`: add `R2_REPORTS_BUCKET: "atmyshelf-reports"` to `r2Env` so the existing "all five R2 image variables boot" test keeps booting; add `on Railway, a missing reports bucket fails the boot` → `bootWithVolume({ ...volumeDatabases, ...r2Env, R2_REPORTS_BUCKET: "" })` exits 1 and stderr matches `/R2_REPORTS_BUCKET/`.
  - `env.test.ts`: `off Railway, no reports bucket boots` — the existing off-volume shape with all `r2Env` but `R2_REPORTS_BUCKET: ""` exits 0.
  - `env.test.ts`: `the reports bucket cannot be the images or backups bucket` — on the volume, `R2_REPORTS_BUCKET: "atmyshelf-images"` (same as `R2_IMAGES_BUCKET`) exits 1 matching `/R2_REPORTS_BUCKET/`; so does `R2_REPORTS_BUCKET` equal to an `R2_BACKUPS_BUCKET` passed in the env.
  - `env.test.ts`: `off Railway, a reports bucket without the R2 credentials fails the boot` — `{ ...requiredEnv, R2_REPORTS_BUCKET: "atmyshelf-reports" }` exits 1 and names `R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY`.
  - `objectStore.test.ts`: `isObjectKey` accepts `reports/<uuid>.webp` and still rejects `reports/<uuid>-thumb.png` and `other/<uuid>.webp`.
- [ ] **Step 2: Run** `cd backend && npx tsx --test src/config/env.test.ts src/storage/objectStore.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** `env.ts`: `REPORTS_DB_PATH: z.string().min(1).optional()` next to `WAITLIST_DB_PATH`, defaulted in the same `.transform`; `R2_REPORTS_BUCKET: z.string().default("")` beside the R2 vars. In `superRefine`:
  - when `volume` is set and `R2_REPORTS_BUCKET` is empty → issue on `["R2_REPORTS_BUCKET"]`: `bug report screenshots live in a private R2 bucket on Railway — set R2_REPORTS_BUCKET`;
  - when `R2_REPORTS_BUCKET` is set and equals `R2_IMAGES_BUCKET` or `process.env.R2_BACKUPS_BUCKET` → issue on `["R2_REPORTS_BUCKET"]`: `must be its own private bucket, not the images or backups bucket`;
  - when `R2_REPORTS_BUCKET` is set and any of `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` is empty → one issue naming the missing ones, in the shape of the existing images check.
  `objectStore.ts`: `OBJECT_KEY` prefix group becomes `(covers|gallery|avatars|reports)`.
- [ ] **Step 4: Deploy config and docs.** `litestream.yml`: a `/data/reports.sqlite` block identical in shape to `community.sqlite`'s. `.railway/railway.ts`: `R2_REPORTS_BUCKET: preserve()` in the R2 group. `.env.example`: `R2_REPORTS_BUCKET=` in the R2 block (required on Railway, its own bucket with public access off) and a `REPORTS_DB_PATH` comment beside the waitlist one. `backend/README.md`: the object-key table (`:905-908`) gains `reports/`, "Production needs R2" (`:915`) names `R2_REPORTS_BUCKET`, and the Litestream database list (`:990`) gains `reports.sqlite`. `docs/services.md:10`: add the reports bucket and bump the database count.
- [ ] **Step 5: Run** `cd backend && npx tsx --test src/config/env.test.ts src/storage/objectStore.test.ts && npm run typecheck` — expect PASS.
- [ ] **Step 6: Commit** `Reports DB path, private reports bucket and reports object keys`.

### Task 3: Reports repository, screenshot pipeline and service

**Files:**
- Create: `backend/src/modules/reports/domain/ports.ts`
- Create: `backend/src/modules/reports/domain/errors.ts`
- Create: `backend/src/modules/reports/adapters/sqlite/schema.sql`
- Create: `backend/src/modules/reports/adapters/sqlite/connection.ts`
- Create: `backend/src/modules/reports/adapters/sqlite/sqliteReportsRepository.ts`
- Create: `backend/src/modules/reports/screenshot.ts`
- Create: `backend/src/modules/reports/screenshotStore.ts`
- Create: `backend/src/modules/reports/service.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `backend/package.json`
- Test: `backend/src/modules/reports/service.test.ts`

**Interfaces:**
- Consumes: Task 1 `BugReport`, `ReportBuild`, `BugReportPlatform`; Task 2 `env.REPORTS_DB_PATH`, `env.R2_REPORTS_BUCKET`, `reports/` keys; `ObjectStore`, `ObjectStoreUnavailableError` (`backend/src/storage/objectStore.ts`), `createR2ObjectStore`, `createFsObjectStore`; `AuthenticatedUser` from `../auth/index.js`.
- Produces:
  - `interface ReportRow extends ReportBuild { id: string; userId: string; username: string | null; email: string; message: string; screenshotKey: string | null; createdAt: string; doneAt: string | null }`
  - `interface ReportsRepository { insert(row: ReportRow): void; list(): ReportRow[]; find(id: string): ReportRow | null; setDone(id: string, doneAt: string | null): ReportRow | null; screenshotKeysFor(userId: string): string[]; deleteForUser(userId: string): void }` — `list()` newest first.
  - `openReportsDb(): DatabaseSync`, `createSqliteReportsRepository(db: DatabaseSync): ReportsRepository`
  - `MAX_SCREENSHOT_UPLOAD_BYTES = 10 * 1024 * 1024`; `encodeScreenshot(bytes: Buffer): Promise<Buffer>` throwing `InvalidScreenshotError` (key `reports.invalidScreenshot`) or `ScreenshotDimensionsTooLargeError` (key `reports.screenshotTooLarge`, vars `{ px: 8000 }`), both extending `class ScreenshotError extends LocalizedError {}` — the `gallery/domain/errors.ts:5-12` pattern with backend `BackendKey`s.
  - `createScreenshotStore(): ObjectStore` — R2 with `bucket: env.R2_REPORTS_BUCKET` and `publicUrl: ""` when the bucket is set, else `createFsObjectStore(join(dirname(env.REPORTS_DB_PATH), "report-screenshots"), "")`.
  - `interface NewReport extends ReportFields { screenshot: Buffer | null }`
  - `interface ReportsService { submit(user: AuthenticatedUser, report: NewReport): Promise<BugReport>; list(): BugReport[]; setDone(id: string, done: boolean): BugReport | null; screenshot(id: string): Promise<Buffer | null> }`
  - `createReportsService(repo: ReportsRepository, store: ObjectStore, now: () => Date, log: { error(obj: unknown, msg: string): void }): ReportsService`
  - `eraseUserReports(repo: ReportsRepository, store: ObjectStore, userId: string): Promise<void>` — standalone so the account eraser needs no logger.

- [ ] **Step 1: Write the failing tests** in `service.test.ts` (in-memory `DatabaseSync(":memory:")` with `schema.sql` executed, an fs `ObjectStore` in a `mkdtempSync` dir, env preamble as in `waitlist/plugin.test.ts:9-16` plus `REPORTS_DB_PATH`, `R2_REPORTS_BUCKET: ""` and `R2_IMAGES_BUCKET: ""` so a developer `.env` can't send tests to real R2; images built with `sharp({ create: … })` as in `gallery/service.test.ts:43`):
  - `submit without a screenshot stores the snapshot` — returned `BugReport` has `username`/`email` from the user, `hasScreenshot: false`, `doneAt: null`, `createdAt` = `now().toISOString()`.
  - `submit with a screenshot stores a webp under reports/` — row's key matches `/^reports\/[0-9a-f-]{36}\.webp$/`, `store.get(key)` is a webp (sharp metadata `format === "webp"`), `hasScreenshot: true`.
  - `tall screenshots keep their aspect ratio` — 1290×2796 PNG → stored image is 923×2000 (±1).
  - `small screenshots are not enlarged` — 300×600 → 300×600.
  - `a non-image is rejected and nothing is stored` — `Buffer.from("not an image")` rejects with `InvalidScreenshotError`; `list()` is empty.
  - `an oversized input is rejected` — 8001×10 → `ScreenshotDimensionsTooLargeError`.
  - `store outage saves nothing` — a store whose `put` throws `ObjectStoreUnavailableError` → `submit` rejects with it; `list()` is empty.
  - `a failed insert removes the screenshot` — a repo whose `insert` throws → `submit` rejects, the object written is deleted.
  - `list is newest first`, `setDone(id, true)` sets `doneAt` to now, `setDone(id, false)` clears it, `setDone("missing", true)` → `null`.
  - `screenshot(id)` returns the bytes; for a report without one, or an unknown id → `null`.
  - `eraseUserReports removes only that user's rows and objects` — two users with screenshots; after `eraseUserReports(repo, store, "a")`, user a's object `get` → null and rows gone; user b untouched.
  - `eraseUserReports keeps rows when an object delete fails` — store `delete` throws → rejects, rows still present.
- [ ] **Step 2: Run** `cd backend && npx tsx --test src/modules/reports/service.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.**
  - `schema.sql`: `CREATE TABLE IF NOT EXISTS bug_reports` with snake_case columns for every `ReportRow` field (`platform TEXT NOT NULL CHECK (platform IN ('android','ios','web'))`), plus `CREATE INDEX IF NOT EXISTS bug_reports_created_at ON bug_reports(created_at)` and one on `user_id`.
  - `connection.ts`: copy of `waitlist/adapters/sqlite/connection.ts` with `env.REPORTS_DB_PATH`.
  - `screenshot.ts`: the avatar sniff pattern (`auth/service.ts:276-290`), then the Global Constraints encode.
  - `service.submit`: encode → `put(key, bytes, "image/webp")` → `insert`; on insert failure `delete(key)` (log a failed cleanup with `log.error`) and rethrow. `eraseUserReports`: delete every key from `screenshotKeysFor` first, then `deleteForUser`.
  - i18n (en and pt-PT): `reports.invalidMessage` ("Describe what went wrong, in up to {max} characters."), `reports.invalidPlatform` ("Unknown platform."), `reports.invalidScreenshot` ("Use a JPEG, PNG or WebP image."), `reports.screenshotTooLarge` ("Screenshots can be at most {px} pixels on a side."), `reports.screenshotTooBig` ("Screenshots can be at most {mb} MB.").
  - `backend/package.json` `test`: append `src/modules/reports/service.test.ts`.
- [ ] **Step 4: Run** `cd backend && npx tsx --test src/modules/reports/service.test.ts src/i18n/i18n.test.ts && npm run typecheck` — expect PASS.
- [ ] **Step 5: Commit** `Reports repository, screenshot pipeline and service`.

### Task 4: Reports routes, plugin and app wiring

**Files:**
- Create: `backend/src/modules/reports/routes.ts`
- Create: `backend/src/modules/reports/alert.ts`
- Create: `backend/src/modules/reports/plugin.ts`
- Create: `backend/src/modules/reports/index.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/package.json`
- Test: `backend/src/modules/reports/plugin.test.ts`
- Test: `backend/src/storage/filesRoute.test.ts`

**Interfaces:**
- Consumes: Task 3 service, repository, `createScreenshotStore`, errors, `MAX_SCREENSHOT_UPLOAD_BYTES`; Task 1 `reportBuildLine`, `reportSender`, `REPORT_MESSAGE_MAX`, `REPORT_FIELD_MAX`, `BUG_REPORT_PLATFORMS`; `authGuard`, `rateLimitKey` from `../auth/index.js`.
- Produces:
  - `reportsPlugin(app: FastifyInstance, options: { alert?: (subject: string, text: string) => Promise<void> } = {})`, exported from `index.ts` as `registerReportsModule`, plus `deleteReportsUserData(userId: string): Promise<void>` — lazy `erasingReports ??= { repo: createSqliteReportsRepository(openReportsDb()), store: createScreenshotStore() }` (the `tierlists/plugin.ts:74-78` pattern), then `eraseUserReports(erasingReports.repo, erasingReports.store, userId)`.
  - `reportAlert(report: BugReport, frontendUrl: string): { subject: string; text: string }` — subject `Bug report from ${reportSender(report)}`; text = first 1000 characters of the message, a blank line, `reportBuildLine(report)`, then `${frontendUrl}/admin/reports`.
  - HTTP: `POST /reports` → 201 `{ id }`; `GET /reports` → `BugReport[]`; `PATCH /reports/:id` body `{ done: boolean }` → `BugReport`; `GET /reports/:id/screenshot` → `image/webp`. All `preHandler: authGuard`.

- [ ] **Step 1: Write the failing tests.** `plugin.test.ts`: env preamble (Task 3's plus `ADMIN_USER_ID = "admin"`); a `reportsApp()` helper building a fresh Fastify app per test, as `socials/plugin.test.ts:23-29` does, so rate-limit counts never carry between tests; `app.decorate("authenticateAccessToken", (token) => …)` returning the admin for `"admin"`, `{ id: "tester", email: "t@x.test", username: "tester", avatarId: null }` for `"tester"`, `{ id: "nameless", email: "n@x.test", username: null, avatarId: null }` for `"nameless"`, and a separate `"spammer"` user for the rate-limit test; multipart payloads built by hand as in `gallery/routes.test.ts:49-54`.
  - `a report without a screenshot is saved` — 201, `id` is a uuid; admin `GET /reports` returns it with `hasScreenshot: false` and the fields as sent.
  - `a report with a screenshot is served to the admin` — then `GET /reports/:id/screenshot` as admin → 200, `content-type: image/webp`, `cache-control: private, no-store`.
  - `an empty or whitespace message is 400 with field message`; `4001 characters is 400`; `platform "desktop" is 400 with field platform`.
  - `long build strings are cut, not rejected` — `os` of 500 chars → 201 and stored `os.length === 300`.
  - `a non-image screenshot is 400`; `a screenshot over 10 MiB is 413` (send `MAX_SCREENSHOT_UPLOAD_BYTES + 1` bytes).
  - `the 11th report in an hour is 429` and `the admin's GET /reports is not rate limited` (12 GETs after the 429 all 200).
  - `non-admins get 403` on `GET /reports`, `PATCH /reports/:id`, `GET /reports/:id/screenshot`; no token → 401 on all four.
  - `PATCH done then reopen` → `doneAt` set, then null; unknown id → 404.
  - `screenshot route 404s for a report without one`.
  - `the alert gets the report after it is saved` — `alert` spy receives subject `Bug report from @tester` and text containing the message, `reportBuildLine(...)` and `/admin/reports`; for `"nameless"` the subject is `Bug report from n@x.test`.
  - `a failing alert still returns 201` — `alert` rejects; response 201, the report is listed.
  - `deleteReportsUserData` removes the user's reports (admin list no longer has them).
  - `filesRoute.test.ts`: `a reports key is never served by /files` — add `REPORTS_DB_PATH: join(dir, "reports.sqlite")` and `R2_REPORTS_BUCKET: ""` to its env block, write bytes with `writeFileSync` to `join(dir, "report-screenshots", "reports", `${id}.webp`)` (the dev screenshot store's layout — no import across the module boundary), then `GET /files/reports/<id>.webp` → 404.
- [ ] **Step 2: Run** `cd backend && npx tsx --test src/modules/reports/plugin.test.ts src/storage/filesRoute.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.**
  - `plugin.ts`: open the DB, build repo + `createScreenshotStore()` + service; `await app.register(fastifyRateLimit, { global: false })`; `await app.register(fastifyMultipart, { limits: { fileSize: MAX_SCREENSHOT_UPLOAD_BYTES, files: 1 } })`; register `buildReportsRoutes(service, onSubmitted)` where `onSubmitted(report)` runs `const { subject, text } = reportAlert(report, env.FRONTEND_URL); options.alert?.(subject, text).catch((error) => app.log.error({ err: error }, "bug report alert failed"))`.
  - `routes.ts`: `buildReportsRoutes(service: ReportsService, onSubmitted: (report: BugReport) => void)`, calling `onSubmitted` after a successful `submit` and before replying. `POST /reports` with `bodyLimit: MAX_SCREENSHOT_UPLOAD_BYTES + 64 * 1024` and `config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: rateLimitKey } }`. Read with `request.parts()`: text parts into a record, the `screenshot` file part via `toBuffer()`. Validate with zod (message trimmed 1–`REPORT_MESSAGE_MAX`, platform enum, other fields `.slice(0, REPORT_FIELD_MAX)` with `""` → null). 400 bodies use `t(localeOf(request), key, vars)` and `field`. Map `ScreenshotError` → 400, `app.multipartErrors.RequestFileTooLargeError` → 413 with `reports.screenshotTooBig` (`{ mb: 10 }`), `ObjectStoreUnavailableError` → 503 (`common.requestFailed`); let everything else propagate. Admin routes: `if (env.ADMIN_USER_ID === "" || request.user.id !== env.ADMIN_USER_ID) return reply.code(403).send({ error: "Only the admin can read bug reports." })`; unknown id `{ error: "No such report." }`. `PATCH` body `z.object({ done: z.boolean() })`.
  - `app.ts`: hoist the `alert` closure at `app.ts:178-182` into `const alertOwner = …` above the module registrations and pass `alert: alertOwner` to `registerBooksModule`; register `registerReportsModule, { alert: alertOwner }`; add `deleteReportsUserData` to the eraser list at `app.ts:143`.
  - `backend/package.json` `test`: append `src/modules/reports/plugin.test.ts`.
- [ ] **Step 4: Run** `npm test --workspace backend && npm run typecheck --workspace backend` — expect PASS.
- [ ] **Step 5: Commit** `Bug report routes, owner alert and account erasure`.

### Task 5: Web "Report a bug" in Settings

**Files:**
- Create: `frontend/src/api/reports.ts`
- Create: `frontend/src/lib/webCommit.ts`
- Create: `frontend/src/components/ReportBugSection.tsx`
- Modify: `frontend/src/api/client.ts`
- Modify: `frontend/vite.config.ts`
- Modify: `frontend/src/pages/SettingsPage.tsx`
- Modify: `frontend/src/pages/PrivacyPage.tsx`
- Modify: `frontend/src/i18n/messages/en/settings.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/settings.ts`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`
- Test: `frontend/scripts/test-report-bug.mts`

**Interfaces:**
- Consumes: Task 1 `reportFieldEntries`, `ReportFields`, `REPORT_MESSAGE_MAX`, `BugReport`; Task 4 HTTP routes.
- Produces:
  - `apiFetchBlob(path: string): Promise<Blob>` in `client.ts` — same token + one refresh-retry as `apiFetch`; non-OK responses throw through `parseOrThrow`. Implement by extracting the shared send-and-retry into one private `authedResponse(path, init)` both use.
  - `WEB_COMMIT: string | null` in `lib/webCommit.ts`, from a Vite `define` of `__WEB_COMMIT__` = `JSON.stringify(process.env.CF_PAGES_COMMIT_SHA ?? "")`; read with `typeof __WEB_COMMIT__ === "string" && __WEB_COMMIT__ ? __WEB_COMMIT__ : null` so the tsx test runner, which has no define, gets null.
  - `api/reports.ts`: `submitReport(fields: ReportFields, screenshot: File | null): Promise<{ id: string }>`, `fetchReports(): Promise<BugReport[]>`, `setReportDone(id: string, done: boolean): Promise<BugReport>`, `fetchReportScreenshot(id: string): Promise<Blob>`.
  - `webReportFields(message: string, userAgent: string): ReportFields` in `api/reports.ts` → `{ message, platform: "web", os: userAgent, runtimeVersion: null, updateId: null, webCommit: WEB_COMMIT }`.
  - `ReportBugSection` — a `SettingGroup` (`settings.helpGroup`) with one `SettingRow` (`settings.reportBug` / `settings.reportBugHint`) whose `BUTTON_SECONDARY` (`settings.reportBugButton`) opens a `Sheet` titled `settings.reportBug`. The draft (text and file) lives in `ReportBugSection`, not inside the sheet body, because `Sheet` closes on Escape and backdrop clicks; reopening shows the same draft until a successful send clears it.

- [ ] **Step 1: Write the failing tests** in `test-report-bug.mts` (the `test-i18n-settings.mts` setup: storage shims, dynamic imports, `renderToStaticMarkup`):
  - `webReportFields` returns platform `web`, the given user agent, `webCommit: null` under the test runner.
  - `submitReport` builds a `FormData` with exactly the `reportFieldEntries` pairs plus `screenshot` when a `File` is given (stub `globalThis.fetch`, capture the body, assert `body.getAll("message")`, `body.get("screenshot") instanceof File`, and no `Content-Type` header set by the client).
  - `apiFetchBlob` returns the blob on 200 and throws `ApiError` with status 403 on a 403 JSON body.
  - The Settings page renders the "Report a bug" row in en and in pt-PT (assert both copies appear, and that it is rendered before the delete-account section).
- [ ] **Step 2: Run** `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-report-bug.mts` — expect FAIL.
- [ ] **Step 3: Implement.**
  - Sheet body: intro (`settings.reportBugIntro`), `textarea` with `FIELD_CLASS`, `rows={6}`, `maxLength={REPORT_MESSAGE_MAX}`; hidden `<input type="file" accept="image/jpeg,image/png,image/webp">` behind a `BUTTON_SECONDARY` (`settings.reportBugAddScreenshot`), an object-URL preview with a Remove button (`settings.reportBugRemoveScreenshot`; revoke the URL on remove/unmount); a dim line `settings.reportBugAlsoSent`; footer Send button (`settings.reportBugSend`) disabled while the trimmed message is empty or sending. On success: toast `settings.reportBugSent`, clear and close. On failure: show the `ApiError` message inline with `role="alert"`, keep text and file.
  - `SettingsPage.tsx`: `<ReportBugSection />` between `<SocialsSection />` and `<DeleteAccountSection />`.
  - `vite.config.ts`: the `define` above in the returned config. Add `declare const __WEB_COMMIT__: string | undefined;` in `webCommit.ts`.
  - en copy: `settings.helpGroup` "Help", `settings.reportBug` "Report a bug", `settings.reportBugHint` "Something broken? Tell us.", `settings.reportBugButton` "Report", `settings.reportBugIntro` "Tell us what went wrong and what you were doing. A screenshot helps.", `settings.reportBugAddScreenshot` "Add screenshot", `settings.reportBugRemoveScreenshot` "Remove", `settings.reportBugAlsoSent` "Also sent: your browser and device type, and the site version.", `settings.reportBugSend` "Send", `settings.reportBugSent` "Thanks — your report was sent." pt-PT translations for each, in European Portuguese.
  - `PrivacyPage.tsx`: a `Section title="Bug reports"` before "Retention and deletion" with the spec's paragraph, and bump the `dateTime`/`shell.privacyDate` to 2026-11-29 (en + pt-PT `shell.privacyDate`).
- [ ] **Step 4: Run** `npm test --workspace frontend && npm run typecheck --workspace frontend && npm run lint --workspace frontend` — expect PASS.
- [ ] **Step 5: Commit** `Report a bug from web Settings`.

### Task 6: Web admin "Bug reports" page

**Files:**
- Create: `frontend/src/pages/AdminReportsPage.tsx`
- Create: `frontend/src/components/BugReportList.tsx`
- Modify: `frontend/src/lib/areas.ts`
- Modify: `frontend/src/App.tsx`
- Test: `frontend/scripts/test-admin-reports.mts`
- Modify: `frontend/scripts/test-areas.mts`
- Modify: `frontend/scripts/test-page-frame.mts`

**Interfaces:**
- Consumes: Task 5 `fetchReports`, `setReportDone`, `fetchReportScreenshot`; Task 1 `BugReport`, `reportBuildLine`, `reportSender`; `fetchIsAdmin` (`api/books.ts:13`).
- Produces: `BugReportList({ reports, onSetDone, loadScreenshot }: { reports: BugReport[]; onSetDone: (id: string, done: boolean) => Promise<void>; loadScreenshot: (id: string) => Promise<Blob> })`; `replaceReport(reports: BugReport[], updated: BugReport): BugReport[]` (exported from `BugReportList.tsx`, used by the page's `setQueryData`); route `/admin/reports`; admin tab `{ label: "Bugs", to: "/admin/reports" }` appended last (short label: the Admin row must fit 328px, as `test-page-frame.mts` enforces) in `areas.ts:57-59`.

- [ ] **Step 1: Write the failing tests** in `test-admin-reports.mts` (pattern of `test-admin-translations.mts`):
  - With one open and one done report: html contains `Open (1)` and `Done (1)`, the open one listed first; each row shows `@username`, the email as a `mailto:` link with `subject=Your%20Atmyshelf%20bug%20report`, the `reportBuildLine`, and the message; one `>Mark done<` and one `>Reopen<`.
  - A report with `username: null` shows no `@` sender and its email exactly once as link text.
  - Empty list renders the empty state text `No bug reports yet.`
  - `replaceReport` swaps the matching id and leaves the others and their order unchanged.
  - `test-areas.mts:22`: the admin tabs list becomes `["/admin/daily-chapter", "/admin/genres", "/admin/synopses", "/admin/translations", "/admin/reports"]`.
- [ ] **Step 2: Run** `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-admin-reports.mts` — expect FAIL.
- [ ] **Step 3: Implement.** `AdminReportsPage` copies the `AdminTranslationsPage` guard and frame (`["books-admin"]` query, `NotFoundPage`, `<Page width="wide" title="Admin" tabs={area("admin").tabs}>`, `EmptyState` "No bug reports yet." / "Reports from testers show up here.", error `<p role="alert">` "Bug reports didn't load."), query key `["bug-reports"]`, and on set-done replaces the report in the cache with `setQueryData`. `BugReportList`: two `LIST_PANEL` sections in that order, rows `LIST_ROW items-start!`, message with `whitespace-pre-wrap`, time via `<time dateTime>`, a thumbnail for `hasScreenshot` loaded with `loadScreenshot` into an object URL (revoked on unmount) and wrapped in an `<a target="_blank">` to the same URL; per-row busy/error state as `TranslationReviewList` does. `App.tsx`: `<Route path="/admin/reports" element={<AdminReportsPage />} />` beside the other admin routes.
- [ ] **Step 4: Run** `npm test --workspace frontend && npm run typecheck --workspace frontend && npm run lint --workspace frontend` — expect PASS.
- [ ] **Step 5: Commit** `Bug reports inbox in the web admin area`.
- [ ] **Step 6: Browser pass** with `node scripts/web-snapshot.mjs` (flags in `docs/dev-workflow.md`; it supports `--upload`) against the local stack, with `ADMIN_USER_ID` set to the fixture account in the worktree's `backend/.env`. Settings: open Report a bug, type, upload a PNG, Remove, upload again, close with Escape and reopen (draft still there), send → toast and the sheet closes. Stop the backend, send again → inline error, text and file kept. Admin: `/admin/reports` lists the report under Open with its thumbnail; Mark done moves it to Done; Reopen moves it back. Report what was seen, with snapshots.

### Task 7: Mobile "Report a bug" row and screen

**Files:**
- Create: `mobile/src/features/report/buildInfo.ts`
- Create: `mobile/src/app/report-bug.tsx`
- Modify: `mobile/src/features/you/YouScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/shell.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/shell.ts`
- Test: `mobile/src/features/report/buildInfo.test.ts`

**Interfaces:**
- Consumes: Task 1 `ReportBuild`, `ReportBuildWords`, `reportBuildLine`, `reportFieldEntries`, `REPORT_MESSAGE_MAX`; Task 4 `POST /reports`.
- Produces: `mobileReportBuild(input: { os: "android" | "ios"; release: string; runtimeVersion: string | null; updateId: string | null; isEmbeddedLaunch: boolean }): ReportBuild` → `{ platform: input.os, os: "Android <release>" | "iOS <release>", runtimeVersion, updateId: isEmbeddedLaunch ? null : updateId, webCommit: null }`.

- [ ] **Step 1: Write the failing test** `buildInfo.test.ts`: android embedded launch → `updateId: null`, `os: "Android 14"`; ios with an update → `os: "iOS 18.1"`, `updateId` kept; `reportBuildLine(mobileReportBuild(...))` for the android case equals `"Android 14 · build 8cce1f22 · update built-in"`.
- [ ] **Step 2: Run** `cd mobile && node --import tsx --test src/features/report/buildInfo.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.**
  - `buildInfo.ts`: the pure function only (no `expo-updates` import, so it runs under `node --test`).
  - `report-bug.tsx`: shaped like `account-security.tsx` — signed-out `Redirect` to `/login` with `returnTo: "/report-bug"`, `<Screen top={false} bottom>`, `<Stack.Screen options={{ headerShown: true, title: t("shell.reportBugTitle") }} />`, `KeyboardAvoidingView` + `ScrollView keyboardShouldPersistTaps="handled"`. Build is `mobileReportBuild({ os: Platform.OS === "ios" ? "ios" : "android", release: Platform.OS === "android" ? Platform.constants.Release : String(Platform.Version), runtimeVersion: Updates.runtimeVersion ?? null, updateId: Updates.updateId ?? null, isEmbeddedLaunch: Updates.isEmbeddedLaunch })`. Body: intro text, `Input multiline maxLength={REPORT_MESSAGE_MAX}` with a min height of about six lines, "Add screenshot" `Button` using the `ProfileHeader.tsx:38-47` permission flow with `shell.photoAccessOffAdd` and `launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: false, quality: 0.8 })`, a thumbnail `Image` with a Remove button once picked, a caption `t("shell.reportBugAlsoSent", { build: reportBuildLine(build, words) })` where `words` comes from `shell.reportBugWordBuild`, `shell.reportBugWordUpdate`, `shell.reportBugWordBuiltIn`, `shell.reportBugWordCommit`, `shell.reportBugWordUnknown`, and a Send `Button` disabled while the trimmed message is empty or busy. Send builds `FormData` from `reportFieldEntries({ ...build, message })` plus `form.append("screenshot", new File(asset.uri))` (as `core/auth.tsx:158-163`) and calls `apiClient.request<{ id: string }>("/reports", { method: "POST", body: form, auth: true })`. Success: `show(t("shell.reportBugSent"), "success")` and `router.back()`. Failure: error toast with the error message (`shell.connectFailedShort` for `TypeError`), draft kept.
  - `YouScreen.tsx`: a row identical to the Account security row (`YouScreen.tsx:66-69`), between it and Sign out, `router.push("/report-bug")`, label `shell.youReportBug`.
  - en copy: `shell.youReportBug` "Report a bug", `shell.reportBugTitle` "Report a bug", `shell.reportBugIntro` "Tell us what went wrong and what you were doing. A screenshot helps.", `shell.reportBugPlaceholder` "What happened?", `shell.reportBugAddScreenshot` "Add screenshot", `shell.reportBugRemoveScreenshot` "Remove screenshot", `shell.reportBugAlsoSent` "Also sent: {build}", `shell.reportBugWordBuild` "build", `shell.reportBugWordUpdate` "update", `shell.reportBugWordBuiltIn` "built-in", `shell.reportBugWordCommit` "commit", `shell.reportBugWordUnknown` "unknown", `shell.reportBugSend` "Send", `shell.reportBugSent` "Thanks — your report was sent." pt-PT for each.
- [ ] **Step 4: Run** `npm test --workspace mobile && npm run typecheck --workspace mobile` — expect PASS.
- [ ] **Step 5: Commit** `Report a bug from the You tab`.
- [ ] **Step 6: Device pass** — `device-checker` on the You tab (new row between Account security and Sign out) and `/report-bug`: type a message, add and remove a screenshot, the "Also sent" line in en and pt-PT, send against the local backend and land back on You with the success toast; then with the backend unreachable, send → error toast, text and screenshot kept. Gates merge, not the PR.

## After all tasks

- [ ] `node scripts/gate.mjs` before the final commit lands, then `branch-reviewer` and `node scripts/codex-review.mjs branch docs/superpowers/specs/2026-11-29-bug-reports-design.md docs/superpowers/plans/2026-11-29-bug-reports.md` in parallel.
- [ ] Branch touches who can see what (admin-only screenshots): run the `security-review` skill before merge.
- [ ] **Before merge** (user or `deploy-ops` with the user's OK): create the private `atmyshelf-reports` bucket (public access off, no custom domain), check the R2 token behind `R2_ACCESS_KEY_ID` can read and write it, and set `R2_REPORTS_BUCKET` on Railway. Any Deploy run after merge — including a batch deploy from another session — ships this commit, and without the variable the backend refuses to boot and every later backend change stays undeployed.
- [ ] **After deploy:** `railway config plan` shows no destroys; send a web report **with a screenshot**, open it in `/admin/reports` (proves the bucket and the token scope — a token without access answers 403, which becomes a 500 on submit) and confirm the row shows a web commit (else `CF_PAGES_COMMIT_SHA` isn't reaching the Pages build).
- [ ] **Mobile OTA:** confirm the fingerprint is unchanged from the installed production build before the `production-update` workflow publishes (`mobile/AGENTS.md`); this branch adds no native dependency.
