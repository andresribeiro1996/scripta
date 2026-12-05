# Social posting rules and the reports API in `@scripta/shared`

From the 2026-12-05 architecture review (candidates 3 and 5). Line numbers are as of `7727e66b`.

## Problem

- **TikTok post polling** is written twice, almost line for line:
  - web: `frontend/src/components/TikTokComposeFields.tsx:8-11, 77-112`;
  - mobile: `mobile/src/features/socials/TikTokComposeSheet.tsx:14-15, 89-112`.

  Both poll every 5 s and give up after 24 polls with "slow". A 4xx rejection means "failed" with the error message, and any other rejection means "slow". Neither copy has a test. They can't share the `instanceof ApiError` check, because each client has its own `ApiError` class.
- **Caption and title limits** are literals in three places:
  - web: `ShareModal.tsx:17` (2200) and `TikTokComposeFields.tsx:10-11` (90, 4000);
  - mobile: `InstagramComposeSheet.tsx:47,64` and `TikTokComposeSheet.tsx:15,146-147,183-184`;
  - backend: `socials/routes.ts:54,58-59,67,221`.
- **"Can post with this connection"** (`connected && !needsReconnect`) is written in `ShareModal.tsx:297`, `ContentShareSheet.tsx:61` and `socials/routes.ts:239`.
- **The status label precedence** (not configured → needs reconnect → connected → not connected) is written in `frontend/src/components/SocialsSection.tsx:128-137` and in `mobile/src/features/socials/SocialsSection.tsx:89`. Mobile's label colour follows the same states.
- **Reports** is the one feature whose API bypasses the shared request port.
  - Web: `frontend/src/api/reports.ts` calls `apiFetch` directly.
  - Mobile: `ReportScreen.tsx:63` calls `apiClient.request("/reports")` from inside the screen.

  The port already carries `FormData` bodies; `createSocialsApi().uploadSocialMedia` does it.

## Decision

No behaviour change. Web keeps photos only and mobile keeps photo and video; duet and stitch stay hard-coded off on web.

### `@scripta/shared/socials`

- `limits.ts`: `INSTAGRAM_CAPTION_MAX = 2200`, `TIKTOK_TITLE_MAX = 2200`, `TIKTOK_PHOTO_TITLE_MAX = 90`, `TIKTOK_DESCRIPTION_MAX = 4000`. Web, mobile and the backend's zod schemas all read these.
- `status.ts`:
  - `canPostWith(status: SocialStatus | undefined): boolean`, which is `connected && !needsReconnect`;
  - `socialStatusKind(status: SocialStatus): "notConfigured" | "needsReconnect" | "connected" | "notConnected"`. Each client maps the kind to its own message keys: web's per-provider hint stays web's fallback for `notConnected`.
- `tiktokPoll.ts`: `TIKTOK_POLL_MS = 5000`, `TIKTOK_MAX_POLLS = 24`, plus
  `watchTikTokPost(fetchStatus: () => Promise<TikTokPostStatus>, onOutcome: (outcome: TikTokPostOutcome) => void): () => void`,
  where `TikTokPostOutcome = { status: "published" | "failed" | "slow"; reason: string | null }`. The returned function cancels.
  - A rejection counts as a 4xx when it is an `Error` with a numeric `status` from 400 to 499. That is the duck-typed check `saveFailureMessage` already uses (`packages/shared/src/library/saveFailure.ts:5`), so both clients' `ApiError`s match.
  - Tests run in-process with `node:test`'s `mock.timers`.
- Both compose screens replace their polling `useEffect` body with `watchTikTokPost`.

### Reports API

`packages/shared/src/reports/api.ts` adds `createReportsApi(request: ApiRequest)`, with `auth: "required"` on every call:

- `submitReport(form: FormData): Promise<{ id: string }>`: `POST /reports`;
- `fetchReports(): Promise<BugReport[]>`: `GET /reports`;
- `setReportDone(id: string, done: boolean): Promise<BugReport>`: `PATCH /reports/:id`.

Each client still builds its own `FormData`, because the screenshot is a DOM `File` on web and an `expo-file-system` `File` on mobile.

- Web keeps `webReportFields`, `replaceReport` and `fetchReportScreenshot` (a blob, admin-only, web-only) local.
- Mobile gets `mobile/src/features/report/api.ts`, and `ReportScreen` calls `submitReport` from it.

## Not in scope

- A blob response mode on the request port. Only web's admin screenshot needs it.
- Sharing `useFeedSettingToggle`. It would pull react-query into `@scripta/shared` for one hook.
- Moving gallery and avatar uploads onto the port. That is the same pattern, and a later candidate if this one holds.
