# Post to Instagram and TikTok Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Post the share images Atmyshelf already draws (and tier-list videos) to Instagram and TikTok through their APIs, with tokens that renew themselves.

**Architecture:** The socials backend module gains token renewal, a media upload that turns one tall PNG into 4:5 JPEG slides on the public R2 images bucket, and Instagram/TikTok publishers. `@scripta/shared` gets the client calls. The phone's `ContentShareSheet` captures the image as today, uploads it, and opens a compose sheet per platform; the website's `ShareModal` does the same for the reader card.

**Tech Stack:** Fastify + `@fastify/multipart`, `sharp`, `node:sqlite`, R2 object store; Expo/React Native; React/Vite; `node:test` via `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-03-instagram-tiktok-posting-design.md`

## Global Constraints

- Instagram scopes `instagram_business_basic,instagram_business_content_publish`; host `graph.instagram.com`; JPEG only; feed aspect between 4:5 and 1.91:1; carousel ≤ 10 items; 100 posts / 24 h.
- TikTok scopes `user.info.basic,video.publish`; host `open.tiktokapis.com`; photos `PULL_FROM_URL`, JPEG, ≤ 1080p, ≤ 20 MB, ≤ 35 per post; Direct Post only; privacy level has **no default**; "Allow comments" off by default; commercial disclosure off by default and, when on, a brand option is required before Post.
- Slides are exactly 4:5, at most 1080 wide, at most 10 per post.
- Uploaded media lives under the R2 key prefix `social/` and is deleted by a 1-day lifecycle rule.
- Posting needs a verified email (same check as connect).
- Every user-visible string in en and pt-PT, using each client's existing i18n files.
- API changes are additive (`backend/AGENTS.md`): existing routes and fields stay as they are.
- Every new backend `*.test.ts` is appended by name to `backend/package.json`'s `test` script.
- Mobile code under test imports no Expo native module (tests run under plain Node); pure helpers live in their own files.
- No new native mobile packages, so PR 3 can ship as an OTA.
- Run the `security-review` skill before merging PR 1 and PR 2.

## Review Focus

1. A tall image whose row boundaries are all further apart than one slide (one huge tier row) must still cut at slide height, not loop or drop content — `toSlides` test in Task 5.
2. A token that expires between upload and post must renew, not fail — Task 2's `getUsableConnection` is called by the post route, not the upload route; test in Task 7.
3. A renewal that the platform refuses must surface "reconnect" in Settings, not a generic "post rejected" — Task 2 test plus Task 4 display.
4. A media id posted by a different user, or twice, must be refused — Task 6 test.
5. TikTok Post pressed with no privacy chosen must be impossible, also through the API — Task 8 route test (400) and Task 10 `canPostToTikTok` test.

---

## PR 1 — Connections that last

### Task 1: Store renewed tokens and a reconnect flag

**Files:**
- Modify: `backend/src/modules/socials/adapters/sqlite/schema.sql`
- Modify: `backend/src/modules/socials/adapters/sqlite/connection.ts`
- Modify: `backend/src/modules/socials/adapters/sqlite/sqliteSocialsRepository.ts`
- Modify: `backend/src/modules/socials/domain/ports.ts`
- Modify: `backend/src/modules/socials/domain/types.ts`
- Modify: `backend/src/modules/socials/service.ts`
- Modify: `packages/shared/src/socials/types.ts`
- Test: `backend/src/modules/socials/adapters/sqlite/sqliteSocialsRepository.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Produces: column `needs_reconnect INTEGER NOT NULL DEFAULT 0` on `social_connections`; repo methods `updateTokens(userId: string, provider: SocialProvider, tokens: { accessTokenEnc: string; refreshTokenEnc: string | null; expiresAt: string | null }): void` and `markNeedsReconnect(userId: string, provider: SocialProvider): void`; `updateTokens` keeps the stored refresh token when given `null`; `upsertConnection` resets `needs_reconnect` to 0; `listStatuses(userId, enabledByProvider, now: Date)` also reports `needsReconnect` for an Instagram or Threads row whose `expires_at` is in the past (those can't be renewed); `SocialConnectionRow.needs_reconnect: number`; `SocialStatus.needsReconnect: boolean` (shared, additive).

- [ ] **Step 1: Write the failing test** — new file, real SQLite in a `mkdtempSync` dir, env preamble as in `routes.test.ts`:
  - `updateTokens replaces tokens and expiry, keeps handle and connected_at`
  - `markNeedsReconnect sets the flag; upsertConnection clears it`
  - `updateTokens with a null refresh token keeps the old one`
  - `an existing database without the column gains it, and its instagram, threads and tiktok rows start as needs_reconnect = 1` — create the old table by hand with an x and an instagram row, open through `connection.ts`, assert x is 0 and instagram is 1 (they hold short-lived tokens or lack the new scopes).
  - `listStatuses reports needsReconnect for an Instagram row whose expires_at has passed`
- [ ] **Step 2:** `cd backend && npx tsx --test src/modules/socials/adapters/sqlite/sqliteSocialsRepository.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Add the column to `schema.sql`; in `connection.ts` add it with `ALTER TABLE social_connections ADD COLUMN needs_reconnect INTEGER NOT NULL DEFAULT 0` only when `PRAGMA table_info` lacks it, and in the same step `UPDATE social_connections SET needs_reconnect = 1 WHERE provider IN ('instagram','threads','tiktok')`. `listStatuses` maps `needs_reconnect === 1` to `needsReconnect`; providers without a row get `false`.
- [ ] **Step 4:** run the test → PASS; `npm run build --workspace @scripta/shared && npm run typecheck --workspace backend` → clean.
- [ ] **Step 5:** append the test file to `backend/package.json` `test`; commit.

### Task 2: Renew tokens on use

**Files:**
- Create: `backend/src/modules/socials/tokenRenewal.ts`
- Modify: `backend/src/modules/socials/service.ts`
- Modify: `backend/src/modules/socials/domain/errors.ts`
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/socials/tokenRenewal.test.ts`
- Test: `backend/src/modules/socials/service.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Consumes: Task 1 repo methods.
- Produces:
  - `type FetchLike = typeof fetch`
  - `renewalDue(provider: Exclude<SocialProvider, "bluesky">, expiresAt: string | null, now: Date): boolean` — X/TikTok: true when `expiresAt` is ≤ now + 5 min; Instagram/Threads: true when the token is more than 1 day old, i.e. `expiresAt` ≤ now + 59 days; `expiresAt === null` → false.
  - `renewTokens(provider, conn: DecryptedConnection, config: OAuthProviderConfig, fetchImpl: FetchLike, now: Date): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: string | null }>` — X `POST https://api.x.com/2/oauth2/token` `grant_type=refresh_token` (Basic auth with client id/secret); TikTok `POST https://open.tiktokapis.com/v2/oauth/token/` `grant_type=refresh_token&client_key&client_secret&refresh_token`; Instagram `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=`; Threads `GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=`. Throws `SocialReconnectRequiredError(displayName)` on 400/401 or missing refresh token; other failures throw `SocialPostRejectedError`.
  - `createSocialsService(repo, encryptionKey, deps?: { fetchImpl?: FetchLike; now?: () => Date })` — defaults `fetch`, `() => new Date()`.
  - `SocialsService.getUsableConnection(userId: string, provider: SocialProvider): Promise<DecryptedConnection>` — throws `SocialNotConnectedError` if none; renews when `renewalDue`, persists via `updateTokens`; on `SocialReconnectRequiredError` calls `markNeedsReconnect` then rethrows. `postToSocial` uses it.
  - `SocialReconnectRequiredError(provider: string)` key `socials.reconnectRequired` — routes map it to 409.
  - `isReconnectError(provider, status: number, body: unknown): boolean` — 401/403 for every provider; for Instagram and Threads also Meta error `code` 190 (bad token), 10 or 200 (missing permission) whatever the status. Any platform call that matches marks reconnect and throws `SocialReconnectRequiredError` (replaces X's and Threads' 401/403 `SocialPostRejectedError`).

- [ ] **Step 1: Write failing tests.** `tokenRenewal.test.ts` with a fake `fetchImpl` recording requests:
  - `renewalDue: X expiring in 4 minutes is due, in 6 is not`
  - `renewalDue: Instagram token issued 2 days ago (expires in 58 days) is due, issued 1 hour ago is not`
  - `renewTokens sends TikTok's refresh grant with client_key and returns the new expiry from expires_in`
  - `renewTokens throws SocialReconnectRequiredError on a 400 invalid_grant`
  `service.test.ts` (new) with a real SQLite repo and fake fetch:
  - `postToSocial renews an expired X token before posting and stores the new one`
  - `a refused renewal marks the connection needsReconnect and throws SocialReconnectRequiredError`
  - `a 401 from the X post endpoint marks needsReconnect`
  - `isReconnectError: a Meta 400 with error code 190 or 10 is a reconnect; a 400 with code 100 is not`
- [ ] **Step 2:** run both files → FAIL.
- [ ] **Step 3: Implement** as in Interfaces. Add `socials.reconnectRequired` ("{provider} needs reconnecting. Turn it off and on again in Settings." / pt-PT "É preciso voltar a ligar {provider}. Desliga e volta a ligar nas Definições.") to both backend message files; map to 409 in `routes.ts` beside `SocialNotConnectedError`.
- [ ] **Step 4:** run both files and `routes.test.ts` → PASS; backend typecheck clean.
- [ ] **Step 5:** append both test files to `backend/package.json`; commit.

### Task 3: Long-lived tokens and posting scopes at connect

**Files:**
- Modify: `backend/src/modules/socials/tokenRenewal.ts`
- Modify: `backend/src/modules/socials/plugin.ts`
- Modify: `backend/src/modules/socials/providerConfig.ts`
- Test: `backend/src/modules/socials/tokenRenewal.test.ts`
- Test: `backend/src/modules/socials/plugin.test.ts`

**Interfaces:**
- Produces: `exchangeLongLived(provider: "instagram" | "threads", shortToken: string, clientSecret: string, fetchImpl: FetchLike, now: Date): Promise<{ accessToken: string; expiresAt: string }>` — Instagram `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=&access_token=`; Threads `GET https://graph.threads.net/access_token?grant_type=th_exchange_token&client_secret=&access_token=`; `expiresAt = now + expires_in`.
- Scopes: instagram `["instagram_business_basic", "instagram_business_content_publish"]`; tiktok `["user.info.basic", "video.publish"]`.
- `plugin.ts`: after `getAccessTokenFromAuthorizationCodeFlow` and before `createPendingConnection`, Instagram and Threads replace the token and `expiresAt` with the long-lived pair; the others keep the exchange's `expires_at`.
- Instagram `fetchProfile` reads `/me?fields=user_id,username` and stores `user_id` as the account id (the professional account id `/{IG_ID}/media` needs; `id` can be app-scoped).

- [ ] **Step 1:** add tests `exchangeLongLived calls ig_exchange_token with the client secret and returns now + expires_in` and the Threads twin; in `plugin.test.ts`, `the Instagram callback parks the long-lived token and its expiry` (stub `globalThis.fetch` for the exchange and profile).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement; update the scopes.
- [ ] **Step 4:** `tokenRenewal.test.ts` and `plugin.test.ts` → PASS.
- [ ] **Step 5:** commit.

### Task 4: Say what each platform does, and when to reconnect

**Files:**
- Modify: `frontend/src/components/SocialsSection.tsx`
- Modify: `frontend/src/i18n/messages/en/community.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/community.ts`
- Modify: `mobile/src/features/socials/SocialsSection.tsx`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`
- Test: `frontend/scripts/test-socials-section.mts`

**Interfaces:**
- Consumes: `SocialStatus.needsReconnect` (Task 1).
- Copy (en / pt-PT): `hintPostImages` "Post the images you share from Atmyshelf." / "Publica as imagens que partilhas no Atmyshelf."; `hintPostText` "Post text and links you share from Atmyshelf." / "Publica texto e links que partilhas no Atmyshelf."; `reconnectToPost` "Reconnect to keep posting." / "Volta a ligar para continuar a publicar.". Web keys under `community.*`, mobile under `sharing.*`. X/Threads use `hintPostText`, Instagram/TikTok `hintPostImages`; `community.hintPostAndRead` is no longer used and is removed from both web files.
- Mobile rows show the hint under the label (mobile has none today) and `reconnectToPost` in the danger colour instead of "Connected as" when `needsReconnect`.

- [ ] **Step 1: Write the failing test** (new `.mts`, render with `renderToString`, seeding the `["socials"]` query cache as `frontend/scripts/test-i18n-community.mts:92-97` does): `Instagram and TikTok rows say they post images; X says text and links`; `a connection needing reconnect shows "Reconnect to keep posting."`.
- [ ] **Step 2:** `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-socials-section.mts` → FAIL.
- [ ] **Step 3:** implement web and mobile.
- [ ] **Step 4:** test → PASS; `npm run typecheck --workspace frontend`, `npm run lint --workspace frontend`, `npm run typecheck --workspace mobile` clean.
- [ ] **Step 5: Device pass** (`device-checker`): mobile Settings → Socials shows the hints and, for a connection flagged in the dev DB through the app's own reconnect path, "Reconnect to keep posting."
- [ ] **Step 6:** commit. Open PR 1.

## PR 2 — Media and publishing (backend + shared)

### Task 5: Slice a share image into 4:5 slides

**Files:**
- Create: `backend/src/modules/socials/slides.ts`
- Test: `backend/src/modules/socials/slides.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Produces: `toSlides(png: Buffer, rowBoundaries: number[]): Promise<Buffer[]>` — JPEG slides, each exactly 4:5, width `min(1080, source width)`, padded with the source's top-left pixel colour.

Algorithm (not determined by the signature):
```
canvas: W = min(1080, width), H = round(W * 5 / 4)  — fixed for every slide
fit image to width W: scale = W / width; h = height * scale; b = sorted(rowBoundaries * scale) within (0, h)
if h <= H: one slide, image centred vertically
else cut greedily: from y, next cut = largest b in (y, y + H], else y + H
if that gives > 10 slides: scale = 10 * H / height (image narrower than W), h = 10 * H,
  recut evenly every H, each slice centred horizontally on the W x H canvas
each slice sits at the top of its canvas; the rest is the pad colour
decode with sharp's limitInputPixels: 16_777_216 (16 MP, the phone's snapshotSize cap)
```

- [ ] **Step 1: Write failing tests** (build PNGs with `sharp({ create })`):
  - `an image already within 4:5 becomes one 1080x1350 slide`
  - `a 1200x4000 image with boundaries at 1300 and 2700 cuts at those rows` — 3 slides; assert slide 1 holds source rows 0–1300 (sample a pixel band coloured per row)
  - `a row taller than a slide is cut at slide height` (no boundaries inside the window)
  - `an image needing more than 10 slides is scaled down to exactly 10`
  - `every slide is JPEG 4:5 and at most 1080 wide`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement with `sharp` (`resize`, `extract`, `extend`, `jpeg({ quality: 88 })`). **Step 4:** run → PASS. **Step 5:** add to `package.json`; commit.

### Task 6: Upload media for a post

**Files:**
- Modify: `backend/src/storage/objectStore.ts`
- Modify: `backend/src/storage/r2ObjectStore.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/src/modules/socials/mediaSessions.ts`
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `backend/src/modules/socials/plugin.ts`
- Modify: `frontend/src/pages/PrivacyPage.tsx`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`
- Test: `backend/src/storage/objectStore.test.ts`
- Test: `backend/src/storage/r2ObjectStore.test.ts`
- Test: `backend/src/modules/socials/routes.test.ts`

**Interfaces:**
- Object store: `OBJECT_KEY` also accepts `social/<uuid>(-<n>)?.(jpg|mp4)`; the dev `/files/*` route sends `image/jpeg` / `video/mp4` / `image/webp` by extension.
- `mediaSessions.ts`: `type SocialMedia = { kind: "photo"; urls: string[] } | { kind: "video"; url: string }`; `createMediaSessions(now?: () => number)` → `{ put(userId: string, media: SocialMedia): string; get(userId: string, mediaId: string): SocialMedia | null; remove(mediaId: string): void }` — in-memory, 1-hour TTL, `get` returns null for another user's id; the post routes `remove` only after a successful post, so a failed post can be retried and a posted one can't be posted twice.
- `buildSocialsRoutes(service, isEmailVerified, media: { store: ObjectStore; sessions: MediaSessions })` — the plugin passes `createObjectStore()` and one `createMediaSessions()`; tests pass an in-memory store.
- Route `POST /socials/media` (authGuard, verified email, and a connected Instagram or TikTok account not needing reconnect, else 409 `socials.notConnected`; `bodyLimit: 20 MiB + 64 KiB`; multipart registered in the socials plugin scope with `files: 1`, `fileSize: 20 MiB`, read with `request.parts()`): field `rowBoundaries` (zod: array of ≤ 200 non-negative numbers, JSON; bad → 400) and part `file`. The type comes from the bytes, not the MIME header: `sharp(...).metadata()` format `png` or `jpeg` → `toSlides` → `put("social/<uuid>-<n>.jpg")`; bytes with `ftyp` at offset 4 → stored as `social/<uuid>.mp4`; anything else 400. Reply `{ mediaId: string; kind: "photo" | "video"; urls: string[] }`. 413 when too large.
- `r2ObjectStore` sends `Cache-Control: public, max-age=3600` for `social/` keys (the 1-day lifecycle deletes them; a year-long immutable cache would outlive that).
- Privacy page "Sharing" section gains, in this PR because posting goes live with it: "When you post to Instagram or TikTok from Atmyshelf, the image is stored for up to a day at an unguessable link so the platform can fetch it, then deleted." Update its `dateTime` and `shell.privacyDate` (en + pt-PT) to the merge date.

- [ ] **Step 1: Failing tests:** `objectStore.test.ts`: `social/<uuid>-0.jpg and social/<uuid>.mp4 are valid keys; social/x.png is not`. `routes.test.ts` (in-memory object store fake, real `toSlides`): `uploading a PNG returns a mediaId and one URL per slide`; `a JPEG labelled image/png is accepted as a photo`; `rowBoundaries sent before the file reach toSlides`; `malformed rowBoundaries answer 400`; `an unverified account gets 403`; `no Instagram or TikTok connection answers 409`; `a GIF, and bytes labelled video/mp4 without ftyp, are refused with 400`; `mediaSessions: get by another user returns null; after remove, get returns null`. `r2ObjectStore.test.ts`: `social/ keys get max-age=3600, covers keep the immutable year`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS; typecheck. **Step 5:** commit.

### Task 7: Publish to Instagram

**Files:**
- Create: `backend/src/modules/socials/instagram.ts`
- Modify: `backend/src/modules/socials/service.ts`
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `backend/src/modules/socials/domain/errors.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/socials/instagram.test.ts`
- Test: `backend/src/modules/socials/routes.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- `publishInstagram(conn: DecryptedConnection, urls: string[], caption: string, fetchImpl: FetchLike, wait?: (ms: number) => Promise<void>): Promise<{ postUrl?: string }>` — one URL: `POST /{accountId}/media {image_url, caption}`; several: one `is_carousel_item` container each, then `media_type: "CAROUSEL", children, caption`. Poll `GET /{container}?fields=status_code` every 2 s up to 30 s until `FINISHED` (`ERROR`/`EXPIRED` → rejected), then `POST /{accountId}/media_publish {creation_id}`, then `GET /{mediaId}?fields=permalink`.
- Platform errors go through Task 2's `isReconnectError` first.
- Errors: Meta error subcode for a non-professional account → `SocialPostRejectedError` with key `socials.instagramAccountType` ("Instagram only lets business or creator accounts post from other apps. Switch your account type in Instagram's settings." / pt-PT "O Instagram só deixa contas profissionais ou de criador publicar a partir de outras apps. Muda o tipo de conta nas definições do Instagram."); HTTP 429 or error code 4/9 → key `socials.rateLimited` ("{provider} is limiting posts right now. Try again later." / "O {provider} está a limitar publicações. Tenta mais tarde."); 401/403 → reconnect (Task 2).
- `SocialsService.postMedia(userId, provider: "instagram" | "tiktok", media: SocialMedia, input: PostMediaInput): Promise<{ postUrl?: string; publishId?: string }>` — uses `getUsableConnection`; Instagram refuses `kind: "video"` with 400.
- `type PostMediaInput = { caption: string } | TikTokPostInput` (`TikTokPostInput` from `@scripta/shared`, Task 9).
- Route `POST /socials/:provider/post-media` (authGuard, verified email) body for Instagram `{ mediaId, caption (≤ 2200) }`; looks up `mediaSessions.get` and calls `remove` only on success (404 `socials.mediaExpired` "That image expired. Share it again." / "Essa imagem expirou. Partilha-a de novo." when null).

- [ ] **Step 1: Failing tests** (fake fetch scripted per URL): `one slide publishes a single image and returns its permalink`; `three slides publish a carousel with three children`; `a container in ERROR is reported as rejected`; `a personal account gets the account-type message`; route: `a failed post keeps the media so Post can be retried; a successful one removes it`; `an unknown mediaId answers 404 mediaExpired`; `the token is renewed at post time, not upload time` (stored Instagram connection whose `expiresAt` is 30 days away, i.e. older than a day; assert the `refresh_access_token` request happens during post-media and not during upload).
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS; typecheck. **Step 5:** add test file to `package.json`; commit.

### Task 8: Publish to TikTok

(Do Task 9 before this one: the server uses its shared `canPostToTikTok` and types.)

**Files:**
- Create: `backend/src/modules/socials/tiktok.ts`
- Modify: `backend/src/modules/socials/service.ts`
- Modify: `backend/src/modules/socials/routes.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Test: `backend/src/modules/socials/tiktok.test.ts`
- Test: `backend/src/modules/socials/routes.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- `type TikTokCreatorInfo = { nickname: string; avatarUrl: string; privacyLevelOptions: string[]; commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxVideoPostDurationSec: number }`.
- `TikTokPostInput` (shared, Task 9) = `{ title: string; description: string; privacyLevel: string; allowComments: boolean; allowDuet: boolean; allowStitch: boolean; commercial: { on: boolean; yourBrand: boolean; brandedContent: boolean } }` — `allowDuet`/`allowStitch` only apply to video and start off.
- `SocialsService.tiktokCreatorInfo(userId): Promise<TikTokCreatorInfo>` and `SocialsService.tiktokPostStatus(userId, publishId): Promise<TikTokPostStatus>`, both through `getUsableConnection`; all three TikTok routes map errors exactly as the post routes do (409 reconnect/not connected, 502 rejected).
- `queryCreatorInfo(conn, fetchImpl): Promise<TikTokCreatorInfo>` — `POST /v2/post/publish/creator_info/query/`.
- `publishTikTok(conn, media: SocialMedia, input: TikTokPostInput, fetchImpl): Promise<{ publishId: string }>` — photos: `POST /v2/post/publish/content/init/` with `post_info { title, description, privacy_level, disable_comment: !allowComments, brand_content_toggle, brand_organic_toggle }`, `source_info { source: "PULL_FROM_URL", photo_images: urls, photo_cover_index: 0 }`, `post_mode: "DIRECT_POST"`, `media_type: "PHOTO"`; video: `POST /v2/post/publish/video/init/` with `post_info { title, privacy_level, disable_comment, disable_duet: !allowDuet, disable_stitch: !allowStitch, brand_content_toggle, brand_organic_toggle }` (video has no description: the title, up to 2200, carries title + link) and `source_info { source: "PULL_FROM_URL", video_url }`.
- `fetchTikTokStatus(conn, publishId, fetchImpl): Promise<{ status: "processing" | "published" | "failed"; reason?: string }>` — `POST /v2/post/publish/status/fetch/`; `PUBLISH_COMPLETE` → published, `FAILED` → failed, else processing.
- Routes: `GET /socials/tiktok/creator-info` → `TikTokCreatorInfo`; `POST /socials/tiktok/post-media` body `{ mediaId } & TikTokPostInput` (photo title ≤ 90, description ≤ 4000; video title ≤ 2200) → `{ publishId }`; `GET /socials/tiktok/status/:publishId` → status. 400 when shared `canPostToTikTok(input, creatorInfo)` (Task 9) is false — the server fetches creator info and uses the same rule as the app.
- Errors: TikTok `unaudited_client_can_only_post_to_private_accounts` → key `socials.tiktokPrivateOnly` ("Until TikTok approves Atmyshelf, you can only post to a private TikTok account." / "Até o TikTok aprovar o Atmyshelf, só podes publicar numa conta privada do TikTok."); `spam_risk_too_many_posts` / 429 → `socials.rateLimited`.

- [ ] **Step 1: Failing tests:** `photo post sends DIRECT_POST with PULL_FROM_URL and the chosen privacy`; `video post sends video_url, puts the link in the title and sends disable_duet/disable_stitch`; `creator-info with a refused token answers 409 reconnect`; `status maps PUBLISH_COMPLETE to published`; `the unaudited private-account error gets its own message`; route: `post-media without privacyLevel answers 400`; `a privacyLevel the creator doesn't offer answers 400`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS; typecheck. **Step 5:** add to `package.json`; commit.

### Task 9: Client calls in `@scripta/shared`

**Files:**
- Modify: `packages/shared/src/socials/api.ts`
- Modify: `packages/shared/src/socials/types.ts`
- Create: `packages/shared/src/socials/tiktok.ts`
- Create: `packages/shared/src/socials/caption.ts`
- Modify: `packages/shared/src/socials/index.ts`
- Modify: `frontend/src/api/socials.ts`
- Modify: `mobile/src/features/socials/api.ts`
- Test: `packages/shared/src/socials/api.test.ts`

**Interfaces:**
- Types `SocialMediaUpload = { mediaId: string; kind: "photo" | "video"; urls: string[] }`, `TikTokCreatorInfo` (as Task 8), `TikTokPostInput`, `TikTokPostStatus`.
- `uploadSocialMedia(form: FormData): Promise<SocialMediaUpload>` → `POST /socials/media` (body passed through as FormData).
- `postToInstagram(mediaId: string, caption: string): Promise<{ postUrl?: string }>` → `POST /socials/instagram/post-media`.
- `fetchTikTokCreatorInfo(): Promise<TikTokCreatorInfo>`; `postToTikTok(mediaId: string, input: TikTokPostInput): Promise<{ publishId: string }>`; `fetchTikTokPostStatus(publishId: string): Promise<TikTokPostStatus>`.
- `canPostToTikTok(input: Partial<TikTokPostInput>, info: TikTokCreatorInfo): boolean` in `tiktok.ts` — false without a privacy level from `info.privacyLevelOptions`, false when commercial is on with neither brand option chosen, false for branded content with `SELF_ONLY`.
- `captionWithLink(title: string, link: string | null): string` in `caption.ts` — `title`, a blank line, the link; the title alone without a link.

- [ ] **Step 1:** failing cases in `api.test.ts` pinning each call's `{ path, init }`, plus `canPostToTikTok: no privacy → false; commercial on with no brand → false; branded content with SELF_ONLY → false; valid → true` and `captionWithLink puts the link after a blank line, and omits it when null`.
- [ ] **Step 2:** `npm test --workspace @scripta/shared` → FAIL. **Step 3:** implement; re-export from mobile `features/socials/api.ts` and `frontend/src/api/socials.ts`. **Step 4:** PASS; `npm run build --workspace @scripta/shared`. **Step 5:** commit. Open PR 2.

## PR 3 — Posting from the phone

### Task 10: Instagram and TikTok in the share sheet

**Files:**
- Modify: `mobile/src/features/sharing/ContentShareSheet.tsx`
- Create: `mobile/src/features/socials/InstagramComposeSheet.tsx`
- Create: `mobile/src/features/socials/TikTokComposeSheet.tsx`
- Create: `mobile/src/features/socials/postMedia.ts`
- Create: `mobile/src/features/socials/boundaries.ts`
- Test: `mobile/src/features/socials/boundaries.test.ts`
- Modify: `mobile/src/features/community/MyShelfScreen.tsx`
- Modify: `mobile/src/features/library/LibraryScreen.tsx`
- Modify: `mobile/src/features/murals/MuralShareSheet.tsx`
- Modify: `mobile/src/features/murals/MuralsScreen.tsx`
- Modify: `mobile/src/features/murals/MuralEditorScreen.tsx`
- Modify: `mobile/src/features/dailyChapter/your-chapters-screen.tsx`
- Modify: `packages/shared/src/socials/caption.ts`
- Test: `packages/shared/src/socials/api.test.ts`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`

**Interfaces:**
- Consumes: Task 9 calls; `useSocials()`.
- `ContentShareSheet` new optional props: `createLinkForPost?: () => Promise<string>`; `rowBoundaries?: () => number[]` (in capture-view points); `videoForPost?: (pngUri: string) => Promise<string>` (Task 12).
- `boundaries.ts` (no Expo imports): `scaleBoundaries(points: number[], viewHeight: number, imageHeight: number): number[]`.
- `postMedia.ts`: `uploadCapture(uri: string, mime: "image/png" | "video/mp4", boundaries: number[]): Promise<SocialMediaUpload>` — FormData with field `rowBoundaries` (JSON) appended **before** the `file` part (`new File(uri)` from `expo-file-system`). Captions use shared `captionWithLink`.
- Image view: Instagram and TikTok `Button`s beside Share image, each only when that provider is connected and not `needsReconnect`. Pressing captures as `exportImage` does (same `snapshotSize`), uploads, then opens the compose sheet; capture release in `finally`.
- Link: the compose sheets show `sharing.postCreatesLink` ("Posting creates a public link to this so people can open it." / "Publicar cria um link público para que as pessoas o possam abrir.") when `url` is empty and `createLinkForPost` exists; on Post they call it first and put the link in the caption. `MyShelfScreen`, `LibraryScreen`, `MuralShareSheet` pass `createLinkForPost` wrapping their existing link calls (`enableCardLink`, `share()`, the mural's `onEnableLink`); `TierlistEditorScreen` passes none (spec: unopened tier lists post without a link).
- Instagram sheet: slide previews (horizontal), caption `TextInput` prefilled with `captionWithLink`, Post → `postToInstagram`; success shows "Posted to Instagram." with the permalink as a link.
- TikTok sheet: `fetchTikTokCreatorInfo` on open; shows nickname and avatar, preview, title (prefilled with the content title, ≤ 90), description (prefilled with the link), privacy picker listing `privacyLevelOptions` with nothing selected, "Allow comments" switch off (disabled when `commentDisabled`), "Disclose commercial content" switch off revealing "Your brand" / "Branded content" checkboxes, consent line "By posting, you agree to TikTok's Music Usage Confirmation." (pt-PT "Ao publicar, aceitas a Confirmação de Utilização de Música do TikTok."), Post enabled only when `canPostToTikTok`. After Post: "TikTok is processing your post. It can take a few minutes to appear." and poll `fetchTikTokPostStatus` every 5 s up to 2 min; then "Posted to TikTok.", the failure reason, or, still processing after 2 min, "TikTok is still processing. Check your profile in a few minutes." (pt-PT "O TikTok ainda está a processar. Vê o teu perfil daqui a uns minutos."). Video adds "Allow Duet" and "Allow Stitch" switches, off, disabled when the creator info says so; video has no description field, its title carries the link.
- Error text: show the server's message as the sheet's error.

- [ ] **Step 1: Failing test** in `boundaries.test.ts`: `scaleBoundaries maps view points to captured pixels`.
- [ ] **Step 2:** `cd mobile && node --import tsx --test src/features/socials/boundaries.test.ts` → FAIL. **Step 3:** implement. **Step 4:** PASS; `npm run typecheck --workspace mobile`. **Step 5:** commit.
- [ ] **Step 6: Device pass** (`device-checker`): reader card → Instagram and TikTok sheets render, TikTok Post disabled until privacy chosen; mural without a link shows the public-link note.

### Task 11: Cut tall images between rows

**Files:**
- Modify: `mobile/src/features/tierlists/TierlistShareImage.tsx`
- Modify: `mobile/src/features/tierlists/TierlistEditorScreen.tsx`
- Modify: `mobile/src/features/tierlists/VoteTierlistScreen.tsx`
- Modify: `mobile/src/features/library/LibraryScreen.tsx`
- Modify: `mobile/src/features/library/components/LibraryShareImage.tsx`

**Interfaces:**
- Consumes: `ContentShareSheet` `rowBoundaries` (Task 10).
- `TierlistShareImage` and `LibraryShareImage` accept `onRowBoundaries?: (ys: number[]) => void`, reporting each row's bottom edge in their own coordinates (from `onLayout`); the screens keep the latest array in a ref and pass `rowBoundaries={() => ref.current}`.

- [ ] **Step 1:** implement; typecheck.
- [ ] **Step 2: Device pass** (`device-checker`): a tier list with more than 5 rows posts as several slides with no row cut in half (check slide images via the upload response URLs in the dev backend).
- [ ] **Step 3:** commit.

### Task 12: Tier-list video to TikTok

**Files:**
- Modify: `mobile/src/features/tierlists/TierlistEditorScreen.tsx`
- Modify: `mobile/src/features/socials/TikTokComposeSheet.tsx`
- Modify: `mobile/src/features/sharing/ContentShareSheet.tsx`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`

**Interfaces:**
- `TierlistEditorScreen` passes `videoForPost={(png) => renderTierlistShareVideo(current.id, png)}` when frozen. The TikTok sheet then shows a Photo / Video choice (Photo selected); Video uploads the MP4 via `uploadCapture(uri, "video/mp4", [])`.

- [ ] **Step 1:** implement; typecheck.
- [ ] **Step 2: Device pass** (`device-checker`): frozen tier list → TikTok → Video uploads and reaches the processing state (Sandbox account).
- [ ] **Step 3:** commit. Open PR 3.

## PR 4 — Website reader card

### Task 13: Instagram and TikTok in the web share modal

**Files:**
- Modify: `frontend/src/components/ShareModal.tsx`
- Create: `frontend/src/components/TikTokComposeFields.tsx`
- Modify: `frontend/src/components/OwnShelfView.tsx`
- Modify: `frontend/src/i18n/messages/en/community.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/community.ts`
- Test: `frontend/scripts/test-share-modal-media.mts`

**Interfaces:**
- `ShareModal` new optional prop `socialImageUrl?: string | null`. When set and a link exists, Instagram and TikTok appear beside X and Threads for connected providers. Posting fetches the image (`fetch(socialImageUrl)` → Blob), uploads with `uploadSocialMedia` as `file`, then the same compose fields as the phone (Instagram caption; TikTok via `TikTokComposeFields` with `canPostToTikTok`) and the same messages.
- `OwnShelfView` passes `${API_BASE}/community/cards/shared/${shareToken}/image.jpg` (use the existing API base helper) when the card is shared.

- [ ] **Step 1: Failing test:** `ShareModal shows Instagram and TikTok only when socialImageUrl is given`; `TikTok Post is disabled until a privacy level is chosen`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS; frontend typecheck, lint, test. **Step 5:** browser check of the reader card share on the dev stack; commit. Open PR 4.

## Ops and the user's steps

Before PR 1 deploys (the new scopes are refused until the portals list them):
- TikTok developer portal (user): add the Content Posting API product, the `video.publish` scope and the Direct Post configuration to the Sandbox.
- Meta (user): add `instagram_business_content_publish` to the Instagram app.

Before PR 2 deploys:
- R2 lifecycle rule on bucket `atmyshelf-images`: prefix `social/`, delete after 1 day (`deploy-ops`).

After PR 3:
- TikTok: Sandbox test, record the demo, submit the Production review; swap `TIKTOK_CLIENT_KEY`/`TIKTOK_CLIENT_SECRET` to the Production pair when approved.
- Meta: Instagram testers can post right away; App Review + Business Verification for everyone else.
- Existing Threads, Instagram and TikTok connections reconnect once (short-lived tokens, new scopes).
- Deploy, then an OTA for the phone app if the fingerprint allows; otherwise the next native release.
