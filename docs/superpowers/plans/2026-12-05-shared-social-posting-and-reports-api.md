# Shared Social Posting and Reports API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** TikTok post polling, the caption limits, the post-eligibility rule and the status precedence each live once in `@scripta/shared/socials`. The reports API goes through the shared request port. No behaviour change.

**Architecture:** In-process pure modules in `packages/shared/src/socials/`, and a `createReportsApi(request)` like `createSocialsApi`. The clients keep their JSX, their i18n keys and how they build `FormData`.

**Tech Stack:** TypeScript, `node:test` with `mock.timers`, React and React Native.

**Spec:** `docs/superpowers/specs/2026-12-05-shared-social-posting-and-reports-api-design.md`

**Base:** `main`. This lane touches `packages/shared/`, `frontend/`, `mobile/`, and the zod limits in `backend/src/modules/socials/routes.ts` (`:54-67`, `:221`).
- The backend lane (`2026-12-05-user-data-and-access-rules`) edits other lines of that file. Rebase on `main` before opening the PR.
- Before starting, check that no open PR or running session edits the mobile sharing or socials sheets (`gh pr list`; the content-moderation mobile PR is pending).
- Line numbers are as of `7727e66b`.

## Global Constraints

- No behaviour change. Web stays photos-only, and duet and stitch stay hard-coded `false` on web.
- No comments in code. Drop imports and constants that become unused.
- Shared code exports through `packages/shared/src/socials/index.ts` and `packages/shared/src/reports/index.ts`. Both are re-exported from the package root, so clients import from `"@scripta/shared"`.
- Shared tests sit beside the source and use `node:test` and `node:assert/strict`. The shared runner globs `src/**/*.test.ts`.
- Verify each task with `node scripts/gate.mjs` before committing.
- This lane changes no rendered layout, so it needs no device pass.

## Review Focus

- **A poll result that lands after the sheet closed** (cancel was called) must not set the outcome. Test in Task 2.
- **A fetch still in flight when the 25th tick fires** must not overwrite "slow" with a late "published". After any outcome, later results are ignored. Test in Task 2.
- **A mobile video title over 90 characters** is still allowed (up to 2200), and only photo titles stop at 90. Task 1 keeps `maxLength={video ? TIKTOK_TITLE_MAX : TIKTOK_PHOTO_TITLE_MAX}`.
- **Web's "not connected" fallback** is still the per-provider hint (`t(meta.hint)`), not a generic "not connected". Task 1.
- **A report sent from mobile while the session needs a refresh** still retries, because the port's `request` goes through `apiClient` with `auth: true`. Task 4.

---

### Task 1: Social limits and status rules

**Files:**
- Create: `packages/shared/src/socials/limits.ts`
- Create: `packages/shared/src/socials/status.ts`
- Test: `packages/shared/src/socials/status.test.ts`
- Modify: `packages/shared/src/socials/index.ts`
- Modify: `frontend/src/components/ShareModal.tsx`
- Modify: `frontend/src/components/TikTokComposeFields.tsx`
- Modify: `frontend/src/components/SocialsSection.tsx`
- Modify: `mobile/src/features/socials/InstagramComposeSheet.tsx`
- Modify: `mobile/src/features/socials/TikTokComposeSheet.tsx`
- Modify: `mobile/src/features/sharing/ContentShareSheet.tsx`
- Modify: `mobile/src/features/socials/SocialsSection.tsx`

**Interfaces:**
- Produces:
  - `INSTAGRAM_CAPTION_MAX = 2200`, `TIKTOK_TITLE_MAX = 2200`, `TIKTOK_PHOTO_TITLE_MAX = 90`, `TIKTOK_DESCRIPTION_MAX = 4000`;
  - `canPostWith(status: SocialStatus | undefined): boolean`;
  - `type SocialStatusKind = "notConfigured" | "needsReconnect" | "connected" | "notConnected"`;
  - `socialStatusKind(status: SocialStatus): SocialStatusKind`.

- [ ] **Step 1: Write the status tests in `status.test.ts`**
  - `canPostWith(undefined) === false`.
  - Connected and not needing reconnect → `true`.
  - Connected but needing reconnect → `false`.
  - Not connected → `false`.
  - `socialStatusKind` gives `"notConfigured"` when `!enabled`, even if connected.
  - It gives `"needsReconnect"` when enabled and `needsReconnect`, even if connected.
  - It gives `"connected"` when enabled and connected.
  - It gives `"notConnected"` otherwise.
- [ ] **Step 2: Run `npm test --workspace @scripta/shared`.** Expected: FAIL, because the module doesn't exist yet.
- [ ] **Step 3: Implement `limits.ts` and `status.ts` and export them.**
- [ ] **Step 4: Use them in the clients**
  - Web:
    - `ShareModal.tsx:17,144,347` use `INSTAGRAM_CAPTION_MAX`, and `:297` uses `canPostWith(status)`.
    - `TikTokComposeFields.tsx:11-12` constants go, replaced by the shared ones.
    - `SocialsSection.tsx:128-137` switches on `socialStatusKind(status)` and keeps today's keys, including `t(meta.hint)` for `notConnected`.
  - Mobile:
    - `InstagramComposeSheet.tsx:47,64` use `INSTAGRAM_CAPTION_MAX`.
    - `TikTokComposeSheet.tsx:15,146-147,183-184` use the TikTok constants.
    - `ContentShareSheet.tsx:61` becomes `socials.some((status) => status.provider === provider && canPostWith(status))`.
    - `SocialsSection.tsx:89` derives both the label and the colour from `socialStatusKind`: danger for `needsReconnect`, accent for `connected`, textDim otherwise.
- [ ] **Step 5: Check no literal is left**

  Run: `rg -n "\b(2200|4000)\b|= 90\b" frontend/src mobile/src --glob '!*.test.*'`
  Expected: no caption or title limit left.
- [ ] **Step 6: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Share social caption limits and connection status rules"`.

### Task 2: Shared TikTok post watcher

**Files:**
- Create: `packages/shared/src/socials/tiktokPoll.ts`
- Test: `packages/shared/src/socials/tiktokPoll.test.ts`
- Modify: `packages/shared/src/socials/index.ts`
- Modify: `frontend/src/components/TikTokComposeFields.tsx`
- Modify: `mobile/src/features/socials/TikTokComposeSheet.tsx`

**Interfaces:**
- Produces:
  - `TIKTOK_POLL_MS = 5000`, `TIKTOK_MAX_POLLS = 24`;
  - `type TikTokPostOutcome = { status: "published" | "failed" | "slow"; reason: string | null }`;
  - `watchTikTokPost(fetchStatus: () => Promise<TikTokPostStatus>, onOutcome: (outcome: TikTokPostOutcome) => void): () => void`.

- [ ] **Step 1: Write the tests in `tiktokPoll.test.ts`**

  Use `mock.timers.enable({ apis: ["setInterval"] })`, and settle promises with `await Promise.resolve()` between ticks. The tests:
  - `"reports published with the status reason and stops polling"`: the first fetch resolves `{ status: "published" }`, so the outcome is `{ status: "published", reason: null }`. After 3 more ticks, the fetch count is still 1.
  - `"reports failed with TikTok's reason"`: `{ status: "failed", reason: "spam" }` gives `{ status: "failed", reason: "spam" }`.
  - `"keeps polling while processing and gives up as slow after 24 polls"`: the fetch always resolves `processing`. After 25 ticks, there have been exactly 24 fetches and one outcome, `{ status: "slow", reason: null }`.
  - `"a 4xx rejection fails with its message"`: the fetch rejects `Object.assign(new Error("gone"), { status: 404 })`, so the outcome is `{ status: "failed", reason: "gone" }`.
  - `"a 5xx or network rejection is slow"`: rejecting with `status: 503`, or with a plain `TypeError`, gives `{ status: "slow", reason: null }`.
  - `"cancel stops fetching and drops a result still in flight"`: call cancel, then resolve the pending fetch. `onOutcome` is never called, and no more fetches happen.
  - `"a result after the outcome is ignored"`: `onOutcome` is called exactly once in every test above.
- [ ] **Step 2: Run `npm test --workspace @scripta/shared`.** Expected: FAIL.
- [ ] **Step 3: Implement `watchTikTokPost`**

  Use one `setInterval(TIKTOK_POLL_MS)` and one `done` flag. Every exit path sets the flag and clears the interval.
- [ ] **Step 4: Use it in both compose screens**

  Replace the polling `useEffect` bodies (`TikTokComposeFields.tsx:75-107`, `TikTokComposeSheet.tsx:89-112`) with:

  ```ts
  if (!publishId) return;
  return watchTikTokPost(() => fetchTikTokPostStatus(publishId), (outcome) => {
    setOutcome(outcome.status);
    setReason(outcome.reason);
  });
  ```

  Drop the local `POLL_MS`/`MAX_POLLS` constants, and drop `ApiError` imports that become unused.
- [ ] **Step 5: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Share the TikTok post watcher between web and mobile"`.

### Task 3: Backend reads the shared limits

**Files:**
- Modify: `backend/src/modules/socials/routes.ts`

**Interfaces:**
- Consumes: the Task 1 constants and `canPostWith`, from `"@scripta/shared"`.

- [ ] **Step 1: Swap the literals for the shared constants**

  - `postMediaSchema` `caption` (`:54`) uses `.max(INSTAGRAM_CAPTION_MAX)`.
  - `tiktokPostSchema` `title`/`description` (`:58-59`) use `TIKTOK_TITLE_MAX` and `TIKTOK_DESCRIPTION_MAX`.
  - The local `TIKTOK_PHOTO_TITLE_MAX` (`:67`) is deleted, and `:221` uses the shared one.
  - `:239` uses `canPostWith(status)` where it tests `connected && !needsReconnect`.
- [ ] **Step 2: Check and commit**

  Run: `cd backend && npx tsx --test src/modules/socials/routes.test.ts`, then `node scripts/gate.mjs`.
  Expected: PASS. The existing over-limit tests pin the values.
  Then commit with `git commit -m "Validate social captions with the shared limits"`.

### Task 4: Reports API through the request port

**Files:**
- Create: `packages/shared/src/reports/api.ts`
- Test: `packages/shared/src/reports/api.test.ts`
- Modify: `packages/shared/src/reports/index.ts`
- Modify: `frontend/src/api/reports.ts`
- Create: `mobile/src/features/report/api.ts`
- Modify: `mobile/src/features/report/ReportScreen.tsx`

**Interfaces:**
- Consumes: `ApiRequest` from `packages/shared/src/api/port.ts`.
- Produces: `createReportsApi(request: ApiRequest): ReportsApi`, where `ReportsApi = { submitReport(form: FormData): Promise<{ id: string }>; fetchReports(): Promise<BugReport[]>; setReportDone(id: string, done: boolean): Promise<BugReport> }`.

- [ ] **Step 1: Write `reports/api.test.ts`**

  Follow `packages/shared/src/socials/api.test.ts`: a recording `request` stub, with one test per method.
  - `submitReport(form)` → `["/reports", { method: "POST", body: form, auth: "required" }]`.
  - `fetchReports()` → `["/reports", { auth: "required" }]`.
  - `setReportDone("a b", true)` → `["/reports/a%20b", { method: "PATCH", body: { done: true }, auth: "required" }]`.
- [ ] **Step 2: Run `npm test --workspace @scripta/shared`.** Expected: FAIL.
- [ ] **Step 3: Implement and export `createReportsApi`.**
- [ ] **Step 4: Web uses the port**

  In `frontend/src/api/reports.ts`:
  - `const api = createReportsApi(request)`, using `request` from `./request`.
  - `submitReport(fields, screenshot)` builds the same `FormData` and returns `api.submitReport(form)`.
  - `fetchReports` and `setReportDone` come from `api`.
  - `webReportFields`, `replaceReport` and `fetchReportScreenshot` stay.
  - The callers (`AdminReportsPage.tsx`, `HelpSection.tsx`) don't change.
- [ ] **Step 5: Mobile uses the port**

  - `mobile/src/features/report/api.ts` exports `submitReport`, from `createReportsApi(request)` with `request` from `../../core/api`.
  - `ReportScreen.tsx:62` calls `submitReport(form)` instead of `apiClient.request`, and drops the `apiClient` import if it becomes unused.
- [ ] **Step 6: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Send bug reports through the shared request port"`.
