# Post to Instagram and TikTok — design

Date: 2026-12-03

## Why

Connecting a social account only makes sense if Atmyshelf can post there. Today X and Threads post text (`postToSocial`, `backend/src/modules/socials/service.ts:146`), while Instagram and TikTok connect with read-only scopes (`instagram_business_basic`, `user.info.basic` in `providerConfig.ts`) and nothing offers them anywhere. The user wants to post the things they make in Atmyshelf — murals, tier lists, recaps, the library, the reader card, and later tournaments and quizzes — straight to Instagram and TikTok, mostly from the phone app.

TikTok's Production review is waiting on this: it should be submitted once with posting and a demo of a real post, not now with a connection that does nothing.

## Goals

- From the phone's share sheet, post the image Atmyshelf already draws to Instagram or TikTok without leaving the app.
- Tall images (tier lists, libraries) post as a swipeable carousel, cut between rows where possible, so every slide stays readable.
- Tier-list videos (the published tier list's existing "Send video", rendered by the server in `backend/src/modules/tierlists/shareVideo.ts`) can go to TikTok as a video.
- Connections stay usable: tokens renew before they expire, for every OAuth provider (fixes Threads and X too).
- Settings says what each platform actually does.
- The website can post the reader card (the one image the server draws) to both.
- The Daily Chapter poster counts as a share image too (call: the rule is every `ContentShareSheet` with an image).

## Non-goals

- Tournament and quiz images, and mural videos: nothing draws them today; they get their own design once this works.
- Instagram Reels or Stories, TikTok drafts (inbox upload mode), scheduling, multi-account.
- Posting murals or tier lists from the website (it doesn't draw them).
- Changing X, Threads or Bluesky posting beyond token renewal.

## Anti-goals

- A post that silently fails or lands somewhere the user didn't choose. Every post ends with a visible result: posted (with a link when the platform gives one), processing, or a specific error.
- Defaulting a TikTok privacy level or pre-ticking consent. TikTok forbids it and the audit would fail.
- Keeping posted images around longer than the platforms need to fetch them.
- Making content public on Atmyshelf without saying so. Posting may create a share link, but the compose step tells the user first.

## Constraints (from the platforms' docs, 2026-12-01; recheck while building)

Instagram (API with Instagram Login, host `graph.instagram.com`):
- Needs `instagram_business_content_publish` besides `instagram_business_basic`; only business or creator accounts can post.
- JPEG only, fetched from a public URL. Feed images must be between 4:5 and 1.91:1. Carousels allow up to 10 items (check the current limit).
- Flow: create a container per image (`POST /<IG_ID>/media`, `is_carousel_item` for carousels), a carousel container for several, then `POST /<IG_ID>/media_publish`. Containers can be polled for `status_code`.
- 100 API posts per 24 hours. Short-lived token 1 hour → exchange for a 60-day long-lived token, refreshable.
- Accounts other than the app's testers need Advanced Access: Meta App Review plus Business Verification.

TikTok (Content Posting API, `open.tiktokapis.com`):
- Direct Post needs the `video.publish` scope and the Direct Post configuration approved in the developer portal.
- Photos: `POST /v2/post/publish/content/init/` with `media_type: "PHOTO"`, `source: "PULL_FROM_URL"`, up to 35 URLs, `photo_cover_index`. JPEG or WebP, max 1080p, 20 MB each. Video: `POST /v2/post/publish/video/init/` with `PULL_FROM_URL`.
- URLs must be https, not redirect, on a domain verified in the app's URL properties (atmyshelf.com is verified; `images.atmyshelf.com` is under it), and reachable for an hour.
- Call `POST /v2/post/publish/creator_info/query/` before showing the post screen. The screen must show the creator's nickname, a privacy dropdown with no default (options from creator_info), "Allow comments" off by default (videos also Duet/Stitch), the commercial-content disclosure (off; when on, a brand option must be chosen before posting), the consent line, and a preview. Tell the user processing takes a few minutes. Poll `POST /v2/post/publish/status/fetch/`.
- Until TikTok audits the app, posts are `SELF_ONLY`, at most 5 users per day, and the poster's account must be private.
- Access tokens last about 24 hours; refresh tokens about a year.

## Approaches considered

- **A. Hand off to the apps** — share-sheet buttons open Instagram or TikTok with the image. No review, no tokens, posting in their own editor. Not chosen: the user wants Atmyshelf itself to post.
- **B. Post through the APIs — chosen.** Atmyshelf posts from the connected account. Needs scopes, reviews, token renewal, public image links, and TikTok's posting screen.
- Image source within B: **the phone uploads the image it already draws** (chosen), versus teaching the server to draw murals, tier lists and the rest. The app already captures every share image (`ContentShareSheet` → `captureRef`), so the server only stores and slices.

## Design

### Connecting

- Scopes: Instagram `instagram_business_basic,instagram_business_content_publish`; TikTok `user.info.basic,video.publish`.
- Instagram's and Threads' callbacks exchange the short-lived token for the long-lived one before storing it (Threads stores the 1-hour token today, `plugin.ts:116-124`, so existing Threads connections need a reconnect too).
- Connections made before the scope change can't post. Show them as "reconnect to post" (the builder decides how to tell: a stored scope list or a failed post).
- Settings hints (web `SocialsSection.tsx` `PROVIDER_META`, and mobile's): per platform, what it does — e.g. Instagram/TikTok "Post images you share from Atmyshelf", X/Threads "Post text and links", Bluesky as today.

### Token renewal

- Renewal happens on use, no background job (call: one person's app; a scheduled refresher isn't worth its moving parts yet). Before any call with a stored OAuth token: X and TikTok renew with `refresh_token` when the access token has expired or expires within a few minutes; Instagram (`ig_refresh_token`) and Threads (`th_refresh_token`) renew their 60-day token whenever it is more than a day old. Store the new tokens and expiry.
- A long-lived token left unused past its expiry can't be renewed: Settings shows that connection as needing reconnect.
- If renewal fails because the grant is gone, mark the connection as needing reconnect and tell the user; don't report it as a generic failure.

### Images

- New authenticated upload: the phone sends the captured image (PNG) and, for tall images, optional row boundaries (y offsets where a cut won't split content). Requires a connected Instagram or TikTok account.
- The server converts to JPEG with `sharp` and prepares slides:
  - Fits within 4:5 (Instagram limit) → one slide, padded to 4:5 with the image's background colour. TikTok gets the same slides.
  - Taller → cut into 4:5 slides, each cut at the last row boundary that fits, else at the slide height; each slide padded to 4:5. At most 10 slides; if more would be needed, scale the image down until it fits 10.
  - Slides are at most 1080 wide.
- Slides go to the existing R2 images bucket (`images.atmyshelf.com`) under a dedicated prefix with random names, and are deleted by an R2 lifecycle rule after 1 day.
- Tier-list videos: the phone uploads the MP4 it already gets from "Send video"; stored the same way; TikTok only.
- The reader card on the website: the browser fetches the card's existing public image (`/community/cards/shared/:token/image.jpg`) and uploads it like the phone does, so the socials module needs nothing from the community module.

### Posting

- New post call per platform taking the uploaded media and caption fields. Instagram: caption. TikTok: title, description, privacy level, allow comments, commercial disclosure choices.
- Instagram posts single image or carousel, returns the permalink when available.
- TikTok posts photo or video via Direct Post and returns "processing" with a publish id; the client polls a status call until published or failed, and tells the user it can take a few minutes.
- Errors map to specific messages: not connected, reconnect needed, account type not allowed (Instagram personal account), TikTok account must be private while unaudited, rate limited, platform rejected.

### Phone app

- In `ContentShareSheet`'s image view, add Instagram and TikTok buttons next to Save and Share, shown for connected accounts.
- Instagram: a compose step with the slide preview and a caption prefilled with the title and share link, then Post.
- TikTok: the required posting screen (nickname, preview, title prefilled with the content title, description with the share link, privacy dropdown with no default, Allow comments, commercial disclosure, consent line), then Post, then a processing state.
- The caption always carries the content's share link. When the content has none yet (a mural without a public link, a tier list not opened for voting, an unshared library), posting creates it through that surface's existing enable-link call (`ContentShareSheet`'s `onEnableLink`), so anyone seeing the post can open it on Atmyshelf (user's decision, 2026-12-03). The compose step says so before Post ("Posting creates a public link to this mural"), and the link is created only when Post is pressed. A tier list that isn't open for voting posts without a link: its only way to get one is opening voting, which is more than a link (call, 2026-12-03). Recaps, Daily Chapter and open tier lists already have their link.
- Published tier lists offer photo or video for TikTok; the video is the MP4 "Send video" already gets from the server (`renderTierlistShareVideo`), which the phone then uploads like an image (the server doesn't keep it today).
- Every surface that already uses `ContentShareSheet` with an image (murals, tier lists, recaps, library, reader card, Daily Chapter poster) gets this; surfaces without an image (tournaments, works, quizzes) don't change.

### Website

- `ShareModal` offers Instagram and TikTok for the reader card only, with the same compose steps.

## Rollout

1. Token renewal for all providers, Instagram long-lived exchange, new scopes, Settings hints.
2. Backend: upload + slicing + storage, Instagram and TikTok post and status calls.
3. Phone: share-sheet buttons and both compose screens.
4. Tier-list video to TikTok.
5. Website reader card.

Then the user's steps: Instagram testers and Meta App Review with Business Verification; TikTok Direct Post configuration, `video.publish`, and the Production review with a demo video of a real post; swap TikTok to the Production keys once approved. Privacy page gains a line that images you post are stored briefly at an unguessable public link so the platform can fetch them.

## Left to the builder

- Endpoint names and request shapes; whether upload and post are one call or two.
- How "reconnect to post" is detected.
- Where row boundaries come from in each share view (tier rows, library sections); views that can't provide them fall back to even cuts.
- The R2 prefix and lifecycle rule setup, and upload size limits.
- Polling intervals for Instagram containers and TikTok status.
- Exact copy, following the existing i18n pattern (en + pt-PT).
