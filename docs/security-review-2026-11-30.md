# Security review — 2026-11-30

Whole-app review of backend, site and mobile app at `main` 4d5aeaf8. Method: five code audits (auth, authorization ×2, site, mobile), dependency + secret scans, and a read-only check of live production config. Each finding below was re-read in the code by the main session unless marked otherwise.

Verdict: no critical issue and no IDOR — every per-user route keys on the signed-in user. The real problems are one dependency reachable by uploads, one account-takeover path through Google sign-in, abuse of anonymous game endpoints, and missing web hardening.

Confidence: **CONFIRMED** = code path traced end to end. **PLAUSIBLE** = traced, but depends on something not verified.

## High

### H1. SVG uploads reach the vulnerable librsvg in sharp 0.35.4 — CONFIRMED reachable
- `backend/src/modules/gallery/service.ts:79-83`, `backend/src/modules/auth/service.ts:283-288` (avatar). Both accept any format sharp can decode; there is no format allowlist, so an uploaded SVG is rendered by librsvg.
- `npm audit`: sharp 0.35.4 → GHSA-wq5f-xc86-pv6w (librsvg). Any signed-in account can upload; signup is open.
- The advisory's exact impact on this setup was not verified.
- Fix: bump sharp to ≥0.35.5, and allow only `jpeg`, `png`, `webp`, `heif`, `gif` from `metadata.format` in gallery, avatar and cover upload.

### H2. Google sign-in takes over a password account with an unconfirmed email — CONFIRMED
- `backend/src/modules/auth/service.ts:230-237`. `loginWithGoogle` links Google to any existing account with the same email. It never checks that email was confirmed, keeps the password hash, and revokes no sessions.
- Attack: the attacker signs up as `victim@gmail.com` with their own password. When the victim later taps "Sign in with Google", they land in the attacker's account. The attacker keeps their password and refresh token and sees everything the victim adds.
- Fix: when the matched account's email is unverified, clear `password_hash` and call `revokeSessions` before linking (or refuse to link).

## Medium

### M1. Any account can grow the shared catalog without limit — CONFIRMED
- `POST /covers/resolve/batch` (`backend/src/modules/books/routes.ts:63-69`) takes 100 lookups. The limit is 1,200 requests/min per IP (`books/plugin.ts:275`). Every unknown title creates a `books` row plus keys (`books/domain/findOrCreate.ts:40`) and schedules a cover lookup. `/covers/candidates` and `/books/details` go through the same path.
- One script with a free account could fill `/data`, the 2026-10-04 disk-full outage again.
- Fix: a per-user cap on new catalog rows per day, and rate limits keyed by user rather than IP.

### M2. Anonymous votes, ballots and plays can be stuffed — CONFIRMED (quiz traced here; arena and tier lists by the audit)
- Arena: `voterToken` is any string the client picks (`arena/service.ts:492-509`). Leaving out sign-in skips the per-account dedupe. Tier list ballots without a `ballotId` and quiz plays without a `playId` always create new rows.
- 20 req/min per IP is about 28k votes a day. Duels settle on raw counts (`arena/service.ts:252-259`), and Top Shelf counts anonymous votes and plays, so one person can pick winners and push their own game onto Top Shelf.
- Fix: either count only signed-in votes for settlement and Top Shelf, or add a per-game anonymous cap.

### M3. Quiz leaderboard can be forged — CONFIRMED
- After a play, the response contains `answerIndex` for each answered question (`quizzes/service.ts:84-91, 344`). Anonymous replays are unlimited (M2). `durationMs` and `playerName` are taken from the client as-is (`quizzes/routes.ts:51-55`). The leaderboard sorts by score, then fastest time.
- Attack: play once to learn the key, then post a perfect score with `durationMs: 0` and another reader's username as `playerName`. The row is only marked by `anonymous: true`.
- Fix: time plays on the server (start token), and don't show a free-text `playerName` that matches a real username.

### M4. Site and zone hardening is missing — CONFIRMED live
- There's no `frontend/public/_headers`, and no CSP, `frame-ancestors`/`X-Frame-Options`, HSTS or Permissions-Policy on atmyshelf.com.
- The site can be framed (clickjacking on follow, vote, share-to-Bluesky). With no CSP, any future XSS can read the refresh token in localStorage (`frontend/src/auth/tokenStore.ts:57`).
- Cloudflare zone: minimum TLS is 1.0 and "Always Use HTTPS" is off. The HTTP→HTTPS redirect works today, but nothing enforces it.
- Fix: add `_headers` (CSP with a hash for the inline theme script in `index.html`, `frame-ancestors 'none'`, HSTS). Raise the zone's minimum TLS to 1.2 and turn on Always Use HTTPS (zone changes need your go-ahead).

### M5. OTA updates aren't code-signed — CONFIRMED
- `mobile/app.json:12-14` sets `updates.url` but no `codeSigningCertificate`.
- Anyone with the Expo account, an EAS token, or push access to `production` can ship JS to every installed app. That code can read each user's refresh token from SecureStore.
- Fix: expo-updates code signing with a private key kept outside EAS, plus 2FA on the Expo account.

### M6. X/Threads connect can attach the victim's account to the attacker — CONFIRMED in code, latent
- `backend/src/modules/socials/plugin.ts:82-93, 103-123`, `linkSessions.ts:46-68`. The OAuth state is the `linkId`, which isn't tied to the browser that minted it.
- Attack: the attacker mints a `linkId` and sends the victim `/socials/x/connect?linkId=…`. The victim approves the real consent screen, the tokens are saved under the attacker's user, and the attacker posts as the victim (`tweet.write`).
- Latent: `.railway/railway.ts` lists no X, Threads, Instagram or TikTok variables. It becomes High the day one is configured.
- Fix: a nonce cookie set when the link is minted, or a Bearer-authenticated confirm step after the callback.

### M7. Per-IP rate limits may be bypassable from Cloudflare Workers — PLAUSIBLE
- `backend/src/config/trustedProxies.ts:24` trusts `2a06:98c0::/29`, the range Workers send outbound requests from. A Worker that sets `X-Forwarded-For: <random>` could get a fresh rate-limit bucket per request on `/auth/login`, signup and forgot-password. There is no per-account login lockout.
- Not verified: that Cloudflare keeps a Worker-set XFF on the hop to the API.
- Fix: read `CF-Connecting-IP`, drop the Workers range, and add a per-identifier login limit.

## Low

| # | Finding | Where | Confidence |
|---|---|---|---|
| L1 | Daily Chapter answer key goes to a throwaway guest UUID; `claimGuest` then moves those plays onto an account, so perfect scores can be faked on the recap and Top Shelf | `quizzes/dailyChapterService.ts:18-22,121`, `sqliteDailyChapterRepository.ts:42-48` | CONFIRMED (audit) |
| L2 | Empty tier list ballot `{"placements":[]}` returns live standings while voting is open, and adds to `ballotCount` | `tierlists/routes.ts:57-59,356-361` | CONFIRMED (audit) |
| L3 | Public quiz leaderboard names signed-in players whose profiles are private | `quizzes/service.ts:185,383-390` | CONFIRMED |
| L4 | A malicious Android app registering `scripta://` can start its own Google flow with its own PKCE and receive the code | `mobile/src/features/auth/googleSignIn.ts:53` | PLAUSIBLE (prod allowlist not checked) |
| L5 | Dev account email and password are bundled into every release build | `mobile/src/core/auth.tsx:8` | CONFIRMED |
| L6 | Logging out in one tab can leave another tab signed in, and that tab rewrites the session to storage on its next refresh | `frontend/src/auth/tokenStore.ts:35,53-61` | PLAUSIBLE |
| L7 | A "don't remember me" session leaves the cached library (highlights, notes) in Cache Storage after the tab closes | `frontend/vite.config.ts:73-90` | CONFIRMED (audit) |
| L8 | User-set `_coverUrl` and quiz/arena cover URLs are stored without a scheme check and shown to visitors as `<img>`; usable as a tracking pixel or a LAN probe, not XSS (React blocks `javascript:`) | `library/service.ts:133`, `quizzes/routes.ts:25`, `arena/routes.ts:47-52` | CONFIRMED (audit) |
| L9 | A lookup can attach an ISBN to an ISBN-less catalog row, or fill a blank title/author, for everyone | `books/domain/findOrCreate.ts:11-35` | CONFIRMED |
| L10 | One account can burn the daily ISBNdb quota via `/books/search/external` (300/min, interactive calls uncapped) | `books/routes.ts:136-145`, `books/plugin.ts:196-197` | PLAUSIBLE |
| L11 | zod 3.25.76 memory exhaustion on oversized collections (GHSA-mrhx-c7xc-m3w5); bounded by Fastify's 1 MB body limit; fix is zod 4 (major) | root `package-lock.json` | CONFIRMED present |
| L12 | Dev/build-only advisories: vite (launch-editor), shell-quote (critical, devtools), brace-expansion, source-map-js; not shipped | `npm audit` | CONFIRMED |

Found during the fixes:
- **L13:** `/books/details` spends the shared non-search ISBNdb budget (4,800 a day) through the interactive catalog. One account could drain it in about 16 minutes. Fixed in phase 3 with a per-user cap of 300 ISBNdb-backed details calls a day. The external-search cap is 100 a day, not 500.
- `/covers/candidates` (cover picker) shares that same 300/day cap.
- **Follow-up:** new catalog rows from `/covers/resolve` queue cover lookups in the cover worker. Those lookups can reach ISBNdb without a user context, so they're bounded only by the 10k/day row quota. They need a design for each owner's share of the background budget.
- **Follow-up (phase 3, Codex blocking):** `fillMissingIdentity` fills a blank title or author on an existing row without the 500-character bound or the quota, so large text can still reach the catalog DB.
- **Follow-up (phase 3):**
  - A cover resolve refused by the quota returns a result that web and mobile cache for 7 days, so they don't retry after the reset.
  - A details response during a source outage can still return empty genres. This predates the branch.
- Accepted: interactive search still doesn't count against `ISBNDB_SEARCH_RESERVE`. Per-user caps reduce exhaustion of the shared quota but don't remove it for someone using many accounts.

## Fix status

| Phase | PR | State |
|---|---|---|
| 1 uploads, deps | #475 | merged |
| 2 auth, socials | #479, #481 | merged |
| 3 catalog quotas | #483, #485 | merged |
| 4 games | #477 | merged; the quiz-screen device pass must gate the OTA |
| 5 web headers | #474 | merged |
| 6 mobile App Link | #482 | open, no auto-merge; merges once the device pass passes. No OTA from `main` can reach vc22 anyway, because #467 added the native `expo-iap`. So phases 2, 4 and 6 reach phones only through the next native build, and the allowlist entry must be set before that build goes out. |
| 7 zod 4 | #486 | auto-merge; Codex r2 on the fix commit was skipped by the user |

Nothing is deployed yet. The site and API go live only when `production` moves.

## Hardening (no exploit path found)
- `logout-everywhere` and theft-detection revoke don't bump `auth_version`, so access tokens live up to 15 more min (`auth/service.ts:194,214`).
- `OAuthAccountConflictError` in the Google callback returns a 500 (`auth/plugin.ts:211`).
- `JWT_REFRESH_SECRET` is required but unused.
- `/auth/console` (keeps tokens in localStorage) is served in production.
- Google-only accounts confirm deletion with just the username.
- Signup returns 409 for an existing email (enumeration), and anyone can trigger verification emails to any address.
- `android.allowBackup` defaults to true, so AsyncStorage (voter tokens, guest id, ballot ids) gets backed up. Per-user AsyncStorage keys survive sign-out.
- `mobile/src/core/config.ts:5-7` accepts `http:` outside dev.
- `ci.yml` and `cover-trial.yml` have no top-level `permissions: contents: read`.
- `R2_REPORTS_BUCKET` and `METRICS_TOKEN` are set on Railway but missing from `.railway/railway.ts`, so `railway config apply` would delete them.
- The service worker's `media-covers` rule also caches `/covers/resolve` JSON for 60 days.
- `/shared/*` pages carry tokens in the path and have no `noindex`.
- Mutation routes for murals, tier lists and quizzes have no rate limit, and their arrays are unbounded apart from the body limit.
- No way to remove a follower or block someone.
- `frontend/README.md:80` says tokens arrive in the URL fragment; they no longer do.

## Checked and sound
- **Auth:**
  - JWT is HS-only, with a ≥64-hex secret and 15-minute expiry. The user is re-read on every request.
  - Refresh tokens are 48 random bytes stored hashed. Rotation has no race, and a replayed token revokes everything.
  - Reset and verify tokens are high entropy, single use and expiring. Password and email changes revoke sessions.
  - Login takes the same time for unknown users. Forgot-password always returns 202.
  - Google OAuth: state is checked against a cookie, PKCE is required, the redirect allowlist is exact match, and the code is valid 45 s and single use.
- **Authorization:**
  - Library, gallery, socials, murals, tier lists, quizzes, arena and community all scope by `request.user.id` or `getOwned`.
  - Share tokens are random UUIDs and revocable. Admin routes check `ADMIN_USER_ID`.
  - No owner or visibility field can be set from the request body.
- **Import:** runs in a sandboxed child process with heap, CPU and time caps. Kobo SQLite is opened read-only.
- **Storage:** an object-key regex blocks path traversal. Uploads are re-encoded to WebP with metadata stripped.
- **Site:**
  - Tokens go in Bearer headers, never in URLs. Only SVG strings reach `dangerouslySetInnerHTML`, and they are escaped.
  - No markdown, `postMessage` or third-party scripts. `safeAuthReturnTo` blocks open redirects.
- **Mobile:**
  - The refresh token is in SecureStore and the access token stays in memory; both are cleared on sign-out.
  - No WebViews. Deep links trigger no actions without a tap. HTTPS only.
- **Secrets:** none in the working tree, the git history (3,867 commits, pattern scan) or the client bundles.
- **CI:** no `pull_request_target`. The deploy workflow passes its input through an env var, not shell interpolation.
- **Production:**
  - CORS is not reflected. Errors leak no stack traces. No docs or metrics endpoints are exposed.
  - The backups bucket is not public. No TCP proxy is exposed. SSL mode is `full`.

## Decisions (2026-11-30)
- **Fix all.** Every finding gets fixed, except the accepted risks below.
- **OTA signing (M5):** expo-updates code signing, with the private key as an EAS secret so the production-update workflow keeps publishing. This protects against tampering on the update server, not against someone taking over the Expo account. 2FA on the Expo account is the user's to turn on. **Deferred:** Expo offers EAS Update code signing only on the Production and Enterprise plans, and this account is on Free. Phase 6 ships without it. On 2026-11-30 the user chose to defer M5 and rely on Expo account 2FA.
- **Anonymous votes (M2):** anonymous votes, ballots and plays still count and still show on the game. Duel winners, Top Shelf and quiz leaderboard rank use signed-in votes first. Anonymous votes break a tie among signed-in votes, which includes 0–0.
- **zod:** migrate the backend, the only package that uses zod, to zod 4 as its own last PR.
- **Mobile Google redirect (L4):** switch to the verified App Link `https://atmyshelf.com/oauth-redirect`. `scripta://oauth-redirect` stays on the production allowlist until testers have the new build, because installed apps can't be updated from here. Only removing it closes L4.
- **Cloudflare zone (M4):** applied 2026-11-30. Minimum TLS 1.2, Always Use HTTPS on, HSTS 6 months with includeSubDomains and no preload.

- **H2 scope:** when an unverified account is claimed by Google sign-in, the fix does all of the following:
  - clears the password and revokes sessions
  - revokes share links (library, mural, reader card)
  - unpublishes the community profile
  - deletes follows in both directions

  A genuine unverified user loses publish state and followers on their first Google sign-in. Attacker-created content that the owner can see and remove is accepted.

### Accepted risks
- **L1 and the M3 answer oracle:** a quiz that shows the right answers after a play can always be replayed under a second identity to learn the key. Server timing, signed-in-first ranking and the username guard limit the damage. They can't remove it.
- **Tracking pixels (L8):** an https-only rule blocks LAN probes. A user-chosen https host can still see who views a shared page. A host allowlist would break covers from arbitrary sources.
- **L9, whole finding:** a lookup can still attach an ISBN to a matching ISBN-less row, or fill a blank title or author. The fix broke deliberate ISBN adoption, which three tests pin, and would create a bare duplicate row on every later ISBN-only lookup. The text is not executable, and a wrong match can be fixed by an admin.
- **Hardening items not taken:**
  - Signup returning 409 (fixing it needs a verify-first signup flow).
  - Google-only accounts confirming deletion with the username (fixing it needs re-auth with Google).
  - No block or remove-follower (a product feature).
  - Device-scoped guest, voter and play ids surviving sign-out (scoped on purpose).
  - Unrate-limited mural, tier list and quiz CRUD (documented as deliberate).
  - Verification-email sends to any address, which is already limited to 3/min per IP.
  - Per-user AsyncStorage keys surviving sign-out. They're keyed by user id, so another account never reads them.
  - Login lockout by someone who knows an identifier (from the M7 fix). Google sign-in and password reset still work.
  - The shared email/username login budget lets someone test whether an email and a username belong to the same account.
- **Moved to phase 6:** a malicious app that owns `scripta://` could catch the mobile socials OAuth return and confirm with its own token. This is the same class as L4. The return moves to the App Link `https://atmyshelf.com/socials-redirect`. It's latent while no socials provider is configured.
  - Swallowed mobile logout network error.
  - Non-atomic gallery quota.
  - IP-keyed import slots.
  - Bluesky connect as a password-guessing proxy, which is already limited to 30/min per IP.

## Not covered
- Cloudflare Pages project settings and whether the WAF managed ruleset is enabled.
- Whether `scripta://` is in production's `MOBILE_OAUTH_REDIRECT_ALLOWLIST`.
- Runtime confirmation: nothing was executed against production beyond unauthenticated header checks.
- History secret scan used patterns, not a dedicated scanner (gitleaks is not installed).
