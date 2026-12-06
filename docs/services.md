# External services

Index of third-party services Scripta depends on. Plan and price columns marked `?` are not recorded anywhere in the repo; confirm in each dashboard. Credentials are env var names only.

## Production

| Service | Used for | Where | Plan | Cost risk |
|---|---|---|---|---|
| Railway | Fastify API at api.atmyshelf.com, 5 GB `/data` volume | `.railway/railway.ts`, `backend/scripts/*litestream.sh` | ? | Paid, usage-based. Volume growth (SQLite + uploads) and always-on compute |
| Cloudflare R2 | `atmyshelf-images` (public, images.atmyshelf.com), `atmyshelf-reports` (private, bug report and idea screenshots), `atmyshelf-backups` (Litestream, 14 day retention) | `backend/src/storage/`, `backend/litestream.yml` | ? (pay-as-you-go with free allowance) | Free while under the monthly storage and operation allowance; egress is free. Grows with covers, gallery uploads and daily snapshots of 13 DBs |
| Cloudflare Pages | Web PWA at atmyshelf.com, `assetlinks.json` | dashboard only, no wrangler config | ? (presumably free) | Free tier is generous; builds per month are the only limit |
| Cloudflare DNS | atmyshelf.com, api., images. | dashboard | Free | none. Registrar unknown, renewal is a yearly cost |
| Resend | Auth emails, waitlist, ISBNdb alert | `backend/src/modules/auth/email.ts` (emails listed in `docs/emails.md`) | ? | Free tier has daily and monthly send caps; signups past that need a paid plan |
| Stripe | Supporter donations: Checkout (card, MB WAY) and a signed webhook at `https://api.atmyshelf.com/supporters/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` and `charge.dispute.created` | `backend/src/modules/supporters/stripeRoutes.ts` | Pay per transaction, no monthly fee | Per-payment fees. Without `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` the buy button is hidden |
| Google Play Developer API | Supporter donations on Android: server-side verification and consumption of one-off purchases, and a daily check of voided purchases | `backend/src/modules/supporters/play.ts` | Free | Needs a service account with Play Console access and the consumable products `support_eur_2`, `support_eur_5`, `support_eur_10`, `support_eur_20` and `support_eur_50`. Without `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` the Android buy buttons are hidden |
| Google OAuth | Sign-in (web and mobile). Mobile uses Credential Manager. Google allows one SHA-1 per Android OAuth client, so the Quickstart project (which also holds the "Atmyshelf Web" client that `GOOGLE_CLIENT_ID` names) has one `com.atmyshelf.app` client per signing key: Play app signing `27:E8:…:97:2B`, the EAS keystore that uploads to Play and signs dev builds `D9:6E:…:0C:5F`, and the stock Expo debug keystore `5E:8F:…:F6:25`. A build signed by any other key gets "Google sign-in failed" | `backend/src/modules/auth/plugin.ts` | Free | While the consent screen is in Testing, only listed test users can sign in, on web and mobile. Verification may be needed as users grow |
| ISBNdb | Edition metadata, covers, search | `backend/src/modules/books/adapters/isbndb/` | Basic (paid) | Already paid, about 1 req/s and 5,000/day. Data must be deleted if the subscription lapses |
| Apple iTunes Search API | Best free cover source | `adapters/sources/apple.ts` | Free, keyless | Rate limited (about 20/min), can be throttled or changed |
| Open Library | Catalog and low-res covers | `adapters/openlibrary/` | Free, keyless | Rate limited, no cost |
| Wikidata (SPARQL) | Book prizes: a daily server refresh of the last two years, plus `fill-awards.mjs`, `fill-series.mjs` and `import-award-books.mjs` run by hand | `backend/src/modules/books/adapters/wikidata/sparql.ts` | Free, keyless | Rate limited: the client waits 5 s before every page and retries a 429, 5xx or timeout after 60 s, three attempts, sending a User-Agent. The daily job calls it in production, so a block or outage means no new prizes until it clears and logs `awards refresh failed`; nothing else depends on it |
| Hardcover | Series, synopses and genres, filled by the owner-run `fill-hardcover.mjs` | `backend/src/modules/books/adapters/hardcover/` | Free: 5,000 requests a day, 60 a minute, burst 10, one request per top-level field | None. The token expires and Hardcover may reset tokens during the API beta; nothing at runtime depends on it |
| PT publisher sites | Cover scraping | `seed/publishers.ts` | Free | Legal/robots risk, not cost |
| Grafana Cloud | Metrics dashboard, uptime check, email alerts | `docs/grafana.md`, `backend/src/metrics.ts` | Free | Free while under 10k active series and the synthetic-check allowance |
| Litestream 0.5.17 | SQLite replication to R2 | `backend/scripts/install-litestream.sh` | OSS | Build depends on GitHub Releases |

## Mobile

| Service | Used for | Plan | Cost risk |
|---|---|---|---|
| Expo EAS | Build, Submit, Workflows, Update (`@am-yngwie/scripta`) | Free | 15 Android + 15 iOS builds a month, 1 concurrent. OTA capped at 1,000 unique devices and 100 GiB. 6 Android builds used by 2026-09-30. Check `npx eas-cli account:usage am-yngwie --json`. Past either cap means the Starter plan (paid) |
| Google Play Console | Internal testing track, `com.atmyshelf.app` | One-time fee (paid) | none recurring |
| Apple Developer | iOS bundle id configured, no submit profile or workflow | ? | Yearly fee when iOS ships |

## CI and source

| Service | Used for | Plan | Cost risk |
|---|---|---|---|
| GitHub Actions | `ci.yml`, manual `cover-trial.yml` (up to 340 min a run) | ? | If the repo is private on Free: 2,000 min/month. One cover-trial run can use about 5.5 h |
| GitHub | Repo, `main-protect` ruleset, Railway and Pages deploy hooks | ? | Rulesets on private repos need a paid plan |
| npm registry | all packages | Free | none |

## Optional / not live

| Service | Used for | Status |
|---|---|---|
| X, Instagram, Threads, TikTok, Bluesky | Social account linking (`backend/src/modules/socials/`) | Env vars blank in `.env.example`; skipped when unset. X API access is paid at most tiers |
| Google Books | Dropped in PR #57 | Not used |

## Not present

No Sentry, analytics, push notifications, crash reporting or Google Fonts. Server metrics, an uptime check and email alerts now run in Grafana Cloud.

## Env vars by service

- R2: `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_IMAGES_BUCKET`, `R2_IMAGES_PUBLIC_URL`, `R2_BACKUPS_BUCKET`
- Resend: `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, `ALERT_EMAIL`
- Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `OAUTH_SUCCESS_REDIRECT_URL`, `MOBILE_OAUTH_REDIRECT_ALLOWLIST`
- ISBNdb: `ISBNDB_API_KEY` (also a GitHub Actions secret)
- TypeSafe (Jev genre classification): `TYPESAFE_API_KEY`
- Cloudflare cache purge: `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_PURGE_TOKEN` (token permission: Zone → Cache Purge on `atmyshelf.com`, nothing else)
- Socials: `SOCIALS_ENCRYPTION_KEY`, `X_*`, `INSTAGRAM_*`, `THREADS_*`, `TIKTOK_*`
- Grafana Cloud: `METRICS_TOKEN` (also pasted into the scrape job in Grafana)
- Web build: `VITE_API_URL`, `VITE_IMAGES_URL`
- Mobile: `EXPO_PUBLIC_API_URL`

## Open questions

- Railway, R2, Pages, Resend and GitHub plans
- Domain registrar and renewal date
- Apple Developer account status
