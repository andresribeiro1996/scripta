# Supporter Donations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Readers give a one-off €3/€5/€10 (Stripe Checkout on web, Play Billing on Android) and, if they opt in, carry a supporter mark for 12 months after their latest gift.

**Architecture:** A new `supporters` backend module owns its own SQLite DB (`gifts`), the Stripe checkout and webhook routes, the Play verify route and a daily voided-purchases job. It exports `currentSupporterIds()`: one query returning the set of user ids with a live gift. Supporters are a few dozen, so this replaces the spec's per-list batch and is still never one query per user. Visibility stays in community: a new `supporterMark` feed setting plus `published` decides `showSupporterMark`, and every reader-facing object gains an optional `supporter: true` where `showSupporterMark` holds and the id is in the set. Two PRs: PR 1 is Tasks 1–8 (backend, Stripe, the mark on both clients, the web support page). PR 2 is Tasks 9–10 (Play Billing, the mobile support screen). PR 2 needs a new native build.

**Tech Stack:** Fastify + `node:sqlite` + zod (backend), `stripe` and `google-auth-library` (new backend deps), React + react-query (web), Expo Router + `expo-iap` (mobile, PR 2), `@scripta/shared`, `node:test` via tsx everywhere.

**Spec:** `docs/superpowers/specs/2026-11-29-supporter-donations-design.md`

## Global Constraints

- Amounts are exactly 300, 500 and 1000 euro cents, one-off, currency `eur`. The server never takes a price from a client, only one of these three amounts or Play product ids.
- Supporter until = latest non-revoked gift's `created_at` + 1 year (UTC, `setUTCFullYear(+1)`). Gifts don't stack. Computed, never stored. When that date is at or before now, the status is `null`.
- A gift is recorded only from a signature-checked Stripe `checkout.session.completed` with `payment_status === "paid"`, or a server-verified Play purchase. Never from a redirect or a client claim.
- Stripe `payment_method_types` is exactly `["card", "mb_way"]`. No `automatic_tax`.
- Others see the mark only when **supporter ∧ profile published ∧ `feedSettings.supporterMark === true`**. `supporterMark` defaults to `false`. Never show an amount.
- Own view: your own header shows the Supporter chip whenever `GET /supporters/me` says you're a supporter, whatever the setting. Those headers are the web `OwnShelfView`, the mobile `MyShelfScreen` hero and the mobile You-tab `ProfileHeader`. Own views show no supporter glyph.
- A side that isn't configured shows no buy option: `GET /supporters/me` reports `stripe` and `play` booleans, and the clients hide the buttons from those.
- Play's `obfuscatedAccountIdAndroid` is the user id as is (a UUID, under Play's 64-character limit). Both sides read it from the session, so no hash is shared.
- After the name, the reader glyph comes first and the supporter glyph second.
- The Android app never mentions or links to the website's payment page.
- In Expo Go, hide the You-tab row and the buy buttons. Never import the billing module there.
- Optional integrations default to `""` and skip their routes with an `app.log.warn`, the socials way (`backend/src/modules/socials/plugin.ts:49-52`).
- Copy is in en and pt-PT on every client. Backend errors use `t(localeOf(request), key)` with keys in both backend catalogs.
- No code comments (AGENTS.md). Every new backend test file is appended to the explicit list in `backend/package.json` `"test"`.
- Account deletion purges gifts (`backend/src/app.ts:143` array).

## Review Focus

1. **Duplicate delivery.** Stripe retries a webhook, or the app re-sends a Play token after a crash. Exactly one gift exists, and the second call answers 200 / `{ recorded: false }`. Tests are in Task 3 and Task 9.
2. **Token from someone else.** User B posts user A's Play purchase token. The verify checks `obfuscatedExternalAccountId` against B and replies 403, and A's gift is untouched. Test in Task 9.
3. **Refund of an older gift.** Refunding an older gift leaves the newer one's 12 months standing. Refunding the latest falls back to the previous gift, or ends the mark. Test in Task 2.
4. **Private or opted-out supporter.** No `supporter` appears in comments, quiz boards, Daily Chapter, book readers or people search when the profile is unpublished or `supporterMark` is false. Tests in Task 4 and Task 5.
5. **Webhook after the return.** The reader lands on `/dashboard/support?paid=1` before the webhook. The same applies to a renewing supporter, who already has a date. Before redirecting, the page stores the current `supporterUntil` (or `"none"`) in `sessionStorage["supporters.before"]`. On `?paid=1` it shows "Payment received…" and refetches every 3 s until the value differs from the stored one, or stops after 30 s. Test in Task 7.

---

## PR 1

### Task 1: Shared supporter model

**Files:**
- Create: `packages/shared/src/supporters/index.ts`
- Create: `packages/shared/src/supporters/api.ts`
- Test: `packages/shared/src/supporters/supporters.test.ts`
- Test: `packages/shared/src/community/helpers.test.ts`
- Test: `packages/shared/src/works/bookScreen.test.ts`
- Modify: `packages/shared/package.json`
- Modify: `packages/shared/src/community/types.ts`
- Modify: `packages/shared/src/community/helpers.ts`
- Modify: `packages/shared/src/works/types.ts`
- Modify: `packages/shared/src/works/bookScreen.ts`
- Modify: `packages/shared/src/quizzes/types.ts`

**Interfaces:**
- Produces:
  - from `@scripta/shared/supporters`:
    - `SUPPORT_AMOUNTS = [300, 500, 1000] as const`
    - `type SupportAmount = (typeof SUPPORT_AMOUNTS)[number]`
    - `DEFAULT_SUPPORT_AMOUNT: SupportAmount = 500`
    - `SUPPORT_CURRENCY = "eur"`
    - `PLAY_PRODUCTS: Record<SupportAmount, string> = { 300: "support_eur_3", 500: "support_eur_5", 1000: "support_eur_10" }`
    - `amountForPlayProduct(productId: string): SupportAmount | null`
    - `formatEuros(cents: SupportAmount, locale: Locale): string`
    - `interface SupporterStatus { supporterUntil: string | null; stripe: boolean; play: boolean }`. `stripe`/`play` say whether that side is configured on the server.
    - `supporterGlyphSvg(color: string, size: number): string`: a complete 24×24 SVG string (a bookmark with a heart cut out using `fill-rule="evenodd"`, so the background shows through on any theme), filled with `color`. Both clients render it, the web with `dangerouslySetInnerHTML` and mobile with `SvgXml`, as the reader glyph does.
    - `createSupportersApi(request: ApiRequest)` returning `{ fetchStatus(): Promise<SupporterStatus>; startCheckout(amount: SupportAmount): Promise<{ url: string }>; submitPlayPurchase(input: { productId: string; purchaseToken: string }): Promise<{ recorded: boolean; supporterUntil: string | null }> }`
  - `FeedSettings.supporterMark?: boolean`, defaulting to `false` in `DEFAULT_FEED_SETTINGS` and kept by `normalizeFeedSettings` only when boolean
  - `supporter?: true` on `CommunityAuthor`, `WorkReader`, `BookScreenReaderRow` (copied by `readerRow`) and `ResultPlay`

- [ ] **Step 1: Write the failing tests** in `supporters.test.ts`:
  - `amountForPlayProduct("support_eur_5") === 500`
  - `amountForPlayProduct("nope") === null`
  - `formatEuros(500, "en")` matches `/€\s?5/`
  - `supporterGlyphSvg("#97532d", 16)` contains `width="16"`, `fill="#97532d"` and `fill-rule="evenodd"`
  - `createSupportersApi` with a recording fake `request` calls:
    - `GET` `/supporters/me` with `auth: "required"`
    - `POST` `/supporters/checkout` with body `{ amount: 500 }`
    - `POST` `/supporters/play` with body `{ productId, purchaseToken }`

  Then add to the existing community helpers test:
  - `normalizeFeedSettings({ ...DEFAULT_FEED_SETTINGS, supporterMark: true }).supporterMark === true`
  - `DEFAULT_FEED_SETTINGS.supporterMark === false`

  And to the existing bookScreen test: a `WorkReader` with `supporter: true` yields a row with `supporter: true`.
- [ ] **Step 2: Run, expect FAIL.** `npm test --workspace @scripta/shared`
- [ ] **Step 3: Implement.** Build the API with the `apiPath` tag, like `packages/shared/src/socials/api.ts:5-23`. Add `"./supporters"` to `package.json` `exports`, mirroring `"./community"`.
- [ ] **Step 4: Run, expect PASS.** `npm run build --workspace @scripta/shared && npm test --workspace @scripta/shared`
- [ ] **Step 5: Commit.** "Add shared supporter model and supporterMark setting"

### Task 2: Supporters module, gifts table, status route

**Files:**
- Create: `backend/src/modules/supporters/index.ts`
- Create: `backend/src/modules/supporters/plugin.ts`
- Create: `backend/src/modules/supporters/routes.ts`
- Create: `backend/src/modules/supporters/service.ts`
- Create: `backend/src/modules/supporters/domain/ports.ts`
- Create: `backend/src/modules/supporters/domain/supporterUntil.ts`
- Create: `backend/src/modules/supporters/adapters/sqlite/schema.sql`
- Create: `backend/src/modules/supporters/adapters/sqlite/connection.ts`
- Create: `backend/src/modules/supporters/adapters/sqlite/sqliteSupportersRepository.ts`
- Test: `backend/src/modules/supporters/service.test.ts`
- Test: `backend/src/modules/supporters/routes.test.ts`
- Modify: `backend/src/config/env.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/.env.example`
- Modify: `backend/litestream.yml`
- Modify: `backend/package.json`

**Interfaces:**
- Consumes: `SupporterStatus` and `SupportAmount` (Task 1), `authGuard` (`backend/src/modules/auth/index.ts`).
- Produces:
  - Repository and service:
    - `type GiftSource = "stripe" | "play"`
    - `SupportersRepository` with:
      - `insertGift(g: { id; userId; source; externalId; amountCents; currency; createdAt }): boolean` (false when `(source, externalId)` exists)
      - `revoke(source, externalId, at: string): void`
      - `latestLiveGiftAt(userId): string | null`
      - `liveSupporterIds(since: string): string[]`
      - `deleteUserData(userId): void`
    - `createSupportersService(repo, now: () => Date = () => new Date())` returning `{ recordGift(input: { userId: string; source: GiftSource; externalId: string; amountCents: SupportAmount; currency: string }): boolean; revokeGift(source: GiftSource, externalId: string): void; status(userId: string): SupporterStatus; currentSupporterIds(): ReadonlySet<string> }`
    - `supporterUntil(latest: string | null, now: Date): string | null` (latest + 1 year, or `null` when that is at or before `now`) and `liveSince(now: Date): string` (now − 1 year), in `domain/supporterUntil.ts`
  - From `index.ts`:
    - `registerSupportersModule`
    - `deleteSupportersUserData(userId: string): void`
    - `currentSupporterIds(): ReadonlySet<string>`, backed by a lazily opened repository like `deleteSocialsUserData` (`backend/src/modules/socials/plugin.ts:153-157`)
  - The plugin builds one service and passes it straight to its route builders (this task's `buildSupportersRoutes(service, sides)` and later `buildStripeRoutes`/`buildPlayRoutes`).
  - The plugin registers `fastifyRateLimit` (`{ max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey }`, like books/plugin.ts:~286) before its routes, so route-level `config.rateLimit` works.
  - Route: `GET /supporters/me` (authGuard) returns `{ supporterUntil: string | null; stripe: boolean; play: boolean }`. `stripe` is `stripeConfigured` and `play` is `playConfigured`; until Task 3/9 add them, both are `false`.

Schema (exact):

```sql
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('stripe', 'play')),
  external_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS gifts_user_created ON gifts (user_id, created_at);
```

- [ ] **Step 1: Write the failing tests.** Use an in-memory DB built from `schema.sql`, like `community/topShelfRecapService.test.ts:20-21`, and a fixed `now`. In `service.test.ts`:
  - `supporterUntil("2026-11-29T10:00:00.000Z", new Date("2026-12-01T00:00:00Z")) === "2027-11-29T10:00:00.000Z"`
  - `supporterUntil(null, now) === null`
  - **Expiry:** a single gift on 2025-06-01 with `now = 2026-11-29` gives `status.supporterUntil === null`
  - `recordGift` twice with the same `("stripe","pi_1")` returns `true` then `false`, and one row exists
  - gifts on 2026-01-10 and 2026-06-10, then revoke the June one: `status.supporterUntil === "2027-01-10…"`. Revoking both gives `null`.
  - **Review Focus 3:** revoking the older gift leaves the June date
  - `currentSupporterIds()` with `now = 2026-11-29`:
    - includes a user whose gift was 2025-12-01
    - excludes 2025-11-28
    - excludes a revoked gift
  - `deleteUserData("u1")` removes only u1's rows

  In `routes.test.ts`, an app helper like `socials/routes.test.ts:19-31`:
  - `GET /supporters/me` without a bearer gives 401
  - with a bearer it gives 200 `{ supporterUntil: null, stripe: false, play: false }`
- [ ] **Step 2: Run, expect FAIL.** `npm exec --workspace backend -- tsx --test src/modules/supporters/service.test.ts src/modules/supporters/routes.test.ts`
- [ ] **Step 3: Implement.**
  - Add `SUPPORTERS_DB_PATH: z.string().min(1).optional()` beside `WAITLIST_DB_PATH` (env.ts:94), and derive it in the same transform (env.ts:187): `SUPPORTERS_DB_PATH: e.SUPPORTERS_DB_PATH ?? join(dirname(e.AUTH_DB_PATH), "supporters.sqlite")`. Production then lands on `/data/supporters.sqlite` with no Railway variable. A plain `./data/...` default would resolve outside the volume on Railway and fail the boot check at env.ts:190-200.
  - In `app.ts`, register after socials (app.ts:185), and add `deleteSupportersUserData` to the array at app.ts:143.
  - Add a `litestream.yml` entry with `path: /data/supporters.sqlite`, the same shape as community.
  - Add a commented-out `# SUPPORTERS_DB_PATH=` line to `.env.example`, next to the waitlist one if it has one.
  - Append both test files to `backend/package.json` `"test"`.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace backend && npm exec --workspace backend -- tsx --test src/modules/supporters/service.test.ts src/modules/supporters/routes.test.ts`
- [ ] **Step 5: Commit.** "Add supporters module with gifts and status route"

### Task 3: Stripe checkout and webhook

**Files:**
- Create: `backend/src/modules/supporters/stripeRoutes.ts`
- Test: `backend/src/modules/supporters/stripeRoutes.test.ts`
- Modify: `backend/src/modules/supporters/plugin.ts`
- Modify: `backend/src/config/env.ts`
- Modify: `backend/.env.example`
- Modify: `.railway/railway.ts`
- Modify: `backend/package.json`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `docs/services.md`

**Interfaces:**
- Consumes: `createSupportersService` and `SUPPORT_AMOUNTS` (Tasks 1–2).
- Produces:
  - `buildStripeRoutes(deps: { service: SupportersService; stripe: Stripe; webhookSecret: string; returnUrl: string })`, where the plugin passes `returnUrl: \`${env.FRONTEND_URL}/dashboard/support\`` (the `successRedirectBase` pattern, socials/plugin.ts:32-34)
  - Routes:
    - `POST /supporters/checkout` (authGuard, `config.rateLimit { max: 10, timeWindow: "1 minute" }`). Body `{ amount: 300 | 500 | 1000 }` (zod `z.union` of literals); anything else gives 400. Replies `{ url: session.url }`.
    - `POST /supporters/stripe/webhook`. No auth, `config: { rateLimit: false }`. It lives in **its own nested context**, so the raw-buffer parser never touches checkout:

      ```ts
      await app.register(async (hook) => {
        hook.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
        hook.post("/supporters/stripe/webhook", { config: { rateLimit: false } }, handler);
      });
      ```

      A missing `stripe-signature`, or a `Stripe.errors.StripeSignatureVerificationError` from `constructEvent`, gives 400. Catch only that error; let others propagate. Otherwise 200 `{ received: true }`.
  - env:
    - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: `z.string().optional().default("")`
    - `export const stripeConfigured` is both non-blank

Checkout session parameters (exact):

```ts
{ mode: "payment", payment_method_types: ["card", "mb_way"], client_reference_id: userId,
  metadata: { userId, amountCents: String(amount) },
  payment_intent_data: { metadata: { userId } },
  line_items: [{ quantity: 1, price_data: { currency: "eur", unit_amount: amount, product_data: { name: "Support Atmyshelf" } } }],
  success_url: `${returnUrl}?paid=1`, cancel_url: returnUrl }
```

Webhook handling:
- `checkout.session.completed` with `payment_status === "paid"`: `recordGift({ userId: client_reference_id, source: "stripe", externalId: payment_intent, amountCents: amount_total, currency })`. Ignore an `amount_total` that isn't one of `SUPPORT_AMOUNTS`, and log it.
- `charge.refunded`: `revokeGift("stripe", charge.payment_intent)`.
- `charge.dispute.created`: `revokeGift("stripe", dispute.payment_intent)`.
- Every other event: 200 and nothing else.

- [ ] **Step 1: Write the failing tests.** Use a real `new Stripe("sk_test_x")` for `webhooks.generateTestHeaderString`/`constructEvent`, and stub `checkout.sessions.create` with a fake returning `{ url: "https://checkout.stripe.test/s" }`.
  - checkout with `{ amount: 500 }` gives 200 `{ url }`, and the fake received `unit_amount: 500`, `payment_method_types: ["card","mb_way"]` and `client_reference_id: "viewer"`
  - checkout with `{ amount: 400 }` gives 400 (and `{ amount: 500 }` passing proves the JSON body still parses)
  - checkout without a bearer gives 401
  - a webhook with a bad signature gives 400 and records no gift
  - a signed `checkout.session.completed` (paid, `payment_intent: "pi_1"`, `amount_total: 500`) gives 200 and one gift
  - **Review Focus 1:** the same event again gives 200 and still one gift
  - `payment_status: "unpaid"` records no gift
  - `charge.refunded` for `pi_1` makes `status("viewer").supporterUntil === null`
  - a signed `charge.dispute.created` with `payment_intent: "pi_2"` revokes that gift
  - `GET /supporters/me` reports `stripe: true` when configured
- [ ] **Step 2: Run, expect FAIL.** `npm exec --workspace backend -- tsx --test src/modules/supporters/stripeRoutes.test.ts`
- [ ] **Step 3: Implement.**
  - Run `npm install stripe --workspace backend`, and check that the installed types accept `"mb_way"`.
  - In `plugin.ts`, register `buildStripeRoutes` only when `stripeConfigured`, otherwise warn.
  - Add the two env vars to `.env.example` and to `railway.ts` with `preserve()`.
  - Add a Stripe row to `docs/services.md`, including the webhook URL `https://api.atmyshelf.com/supporters/stripe/webhook` and its three events.
  - Append the test to `package.json`.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace backend && npm exec --workspace backend -- tsx --test src/modules/supporters/stripeRoutes.test.ts`
- [ ] **Step 5: Commit.** "Add Stripe checkout and webhook for supporter gifts"

### Task 4: Community visibility for the supporter mark

**Files:**
- Modify: `backend/src/modules/community/adapters/sqlite/connection.ts`
- Modify: `backend/src/modules/community/adapters/sqlite/sqliteCommunityRepository.ts`
- Modify: `backend/src/modules/community/domain/ports.ts`
- Modify: `backend/src/modules/community/domain/visibility.ts`
- Modify: `backend/src/modules/community/service.ts`
- Modify: `backend/src/modules/community/engagement.ts`
- Modify: `backend/src/modules/community/plugin.ts`
- Modify: `backend/src/modules/community/routes.ts`
- Modify: `backend/src/modules/community/topShelfService.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/community/domain/visibility.test.ts`
- Test: `backend/src/modules/community/engagement.test.ts`
- Test: `backend/src/modules/community/service.test.ts`
- Test: `backend/src/modules/community/adapters/sqlite/schema.test.ts`
- Test: `backend/src/modules/community/topShelfRecapService.test.ts`

**Interfaces:**
- Consumes: `currentSupporterIds()` (Task 2) and `FeedSettings.supporterMark` (Task 1).
- Produces:
  - `show_supporter_mark INTEGER NOT NULL DEFAULT 0` on `profiles`. It needs its own `tableColumns` check in `syncFeedSettingColumns` (connection.ts:85-111), because the existing guard only checks `show_publications`. Add it to the reconcile `UPDATE`'s explicit column list (connection.ts:94-102). Map it in `feedSettingColumns`, `ALL_OFF`, the repo upsert/select (sqliteCommunityRepository.ts:87-101, 222-229) and `VisibilityRow`, and update the hand-built `VisibilityRow` fake at topShelfRecapService.test.ts:~30.
  - `feedSettingsSchema` gains `supporterMark: z.boolean().optional()` (routes.ts:34).
  - `visibility.ts`:
    - `export const showsSupporterMark = (s: Standing): boolean => s.published && s.settings.supporterMark === true;`
    - `ReaderListing.showSupporterMark: boolean`
  - `CommunityDeps.supporterIds?: () => ReadonlySet<string>`, optional and read as `deps.supporterIds?.() ?? new Set()`, so the ~10 test files that build `CommunityDeps` keep compiling unchanged. In app.ts the community options pass `supporterIds: currentSupporterIds`.
  - `createGlyphLookup` becomes `createBadgeLookup(deps)`, returning `(userId) => Badges` where `type Badges = { readerGlyph?: IdentityKey; supporter?: true }`. `supporter` is set iff `visibility.standing(userId)` satisfies `showsSupporterMark` and the supporter set (read once per lookup) has the id. `withGlyph` becomes `withBadges(author, userId, badgesOf)` at every call site listed at service.ts:165-547. `buildDiscoverItems` (service.ts:153) and `DiscoverDeps` (topShelfService.ts:22) are `Pick<CommunityDeps, …>` and gain `"supporterIds"`.
  - `CommunityService.authorBadges(userIds: string[]): Map<string, Badges>`, batched via `visibility.standings`. Engagement's `community` Pick adds it. `getComments` spreads it into each author (engagement.ts:35-39).

- [ ] **Step 1: Write the failing tests.**
  - `showsSupporterMark` is true only for `{ published: true, settings.supporterMark: true }`.
  - `readerListing(...).showSupporterMark` mirrors it.
  - Migration, in `schema.test.ts` next to the existing drop/re-add case at :257: a DB that already has `show_publications` but not `show_supporter_mark` gains the column, and a `feed_settings` JSON with `supporterMark: true` reconciles to 1.
  - Service, with a fake repo and `supporterIds: () => new Set(["sup"])`:
    - a published `sup` with `supporterMark: true` gets `user.supporter === true` on the profile and in people search
    - **Review Focus 4:** unpublished `sup`, or `supporterMark: false`, has no `supporter` key
    - a non-supporter with the setting on has no key
    - with `readerGlyph` also on, both keys are present
  - `getComments`: a published, opted-in supporter's comment author has `supporter: true`, and an opted-out one doesn't.
  - `PUT /community/profile/feed-settings` with `supporterMark: true` round-trips through `GET` own profile.
- [ ] **Step 2: Run, expect FAIL.** `npm exec --workspace backend -- tsx --test src/modules/community/service.test.ts src/modules/community/adapters/sqlite/schema.test.ts src/modules/community/domain/visibility.test.ts src/modules/community/engagement.test.ts`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace backend && npm test --workspace backend`
- [ ] **Step 5: Commit.** "Show the supporter mark through community visibility"

### Task 5: Supporter flag on book readers, quiz boards, Daily Chapter

**Files:**
- Modify: `backend/src/app.ts`
- Modify: `backend/src/modules/works/service.ts`
- Modify: `backend/src/modules/works/plugin.ts`
- Modify: `backend/src/modules/quizzes/service.ts`
- Modify: `backend/src/modules/quizzes/plugin.ts`
- Modify: `backend/src/modules/quizzes/dailyChapterService.ts`
- Modify: `backend/src/modules/quizzes/domain/dailyChapter.ts`
- Modify: `packages/shared/src/quizzes/dailyChapter.ts`
- Test: `backend/src/modules/works/service.test.ts`
- Test: `backend/src/modules/quizzes/service.test.ts`
- Test: `backend/src/modules/quizzes/dailyChapter.test.ts`

(`works/plugin.ts` only needs a change if its options type spells out `WorksDeps` fields; skip it otherwise.)

**Interfaces:**
- Consumes: `ReaderListing.showSupporterMark` (Task 4), `currentSupporterIds()` (Task 2), and `supporter?: true` on `WorkReader`/`ResultPlay` (Task 1).
- Produces:
  - In app.ts, one helper: `const visibleSupporters = (userIds: string[]): Set<string>`. It filters `getCommunityPublicApi().readerVisibility(null, userIds)` to entries with `showSupporterMark`, intersected with `currentSupporterIds()`. This is the only supporter source for works and quizzes; they don't read `showSupporterMark` themselves, so the works-local `Visibility` type (works/service.ts:6) stays as is.
  - Passed in as:
    - works: `WorksDeps.visibleSupporters(userIds: string[]): Set<string>`, added in app.ts's works options (app.ts:234-250)
    - quizzes: `QuizzesPluginOptions.visibleSupporters?` (quizzes/plugin.ts:22), passed to `createQuizzesService` as a new trailing optional argument after `resolveProfiles` (service.ts:184)
    - Daily Chapter: `DailyChapterPeople.visibleSupporters(userIds: string[]): Set<string>` (domain/dailyChapter.ts:24), with `NO_DAILY_PEOPLE` returning `new Set()`, and app.ts's `dailyPeople` (app.ts:228-232) gaining `visibleSupporters`
  - Use sites:
    - `works/service.ts:58-75` readers: `supporter: true` when the id is in `deps.visibleSupporters(holderIds)`, called once per `readers` call
    - `toResultPlay` (quizzes/service.ts:78): `supporter: true` for voters in the set, which `profilesFor` fetches once per results call
    - `people()` (dailyChapterService.ts:50-62): `supporter: true` on each `DailyChapterPerson` whose id is in `people.visibleSupporters(named)`. `DailyChapterPerson` (packages/shared/src/quizzes/dailyChapter.ts:153) gains `supporter?: true`.

- [ ] **Step 1: Write the failing tests.**
  - Works: `visibleSupporters: () => new Set(["sup"])` makes reader `sup` `supporter: true`, and others lack the key.
  - Quizzes: a play by `sup` has `supporter: true`, and an anonymous play lacks it.
  - Daily Chapter: a followee `sup` in `people()` has `supporter: true`.
  - **Review Focus 4:** `visibleSupporters: () => new Set()` gives no `supporter` key anywhere.
- [ ] **Step 2: Run, expect FAIL.** `npm exec --workspace backend -- tsx --test src/modules/works/service.test.ts src/modules/quizzes/service.test.ts src/modules/quizzes/dailyChapter.test.ts`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run build --workspace @scripta/shared && npm run typecheck --workspace backend && npm test --workspace backend`
- [ ] **Step 5: Commit.** "Carry the supporter flag to book readers, quiz boards and Daily Chapter"

### Task 6: Web supporter glyph and chip

**Files:**
- Create: `frontend/src/components/SupporterGlyph.tsx`
- Create: `frontend/src/components/SupporterChip.tsx`
- Create: `frontend/src/api/supporters.ts`
- Test: `frontend/scripts/test-supporter-glyph.mts`
- Test: `frontend/scripts/test-i18n-community.mts`
- Modify: `frontend/src/components/home/FeedCard.tsx`
- Modify: `frontend/src/components/home/SuggestedReaders.tsx`
- Modify: `frontend/src/components/home/CommentsSheet.tsx`
- Modify: `frontend/src/components/book/BookScreen.tsx`
- Modify: `frontend/src/components/games/DiscoverTicket.tsx`
- Modify: `frontend/src/pages/PeoplePage.tsx`
- Modify: `frontend/src/pages/CommunityProfilePage.tsx`
- Modify: `frontend/src/components/OwnShelfView.tsx`
- Modify: `frontend/src/components/quiz/QuizBoardRows.tsx`
- Modify: `frontend/src/i18n/messages/en/community.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/community.ts`

**Interfaces:**
- Consumes: `supporter?: true` on the shared types (Tasks 1, 5), `supporterGlyphSvg` (Task 1), and `GET /supporters/me` through `fetchSupporterStatus`/`SUPPORTER_STATUS_KEY` (created here in `frontend/src/api/supporters.ts`; Task 7 adds checkout to the same file).
- Produces:
  - `SupporterGlyph({ size = 16 }: { size?: number })`: a `span` with `role="img"` and `aria-label={t("community.supporterLabel")}` ("Supports Atmyshelf" / "Apoia o Atmyshelf"), holding `supporterGlyphSvg("var(--color-accent)", size)` via `dangerouslySetInnerHTML`, as `ReaderGlyph.tsx` does.
  - `SupporterChip({ to }: { to?: string })`: an `accent-soft` bg, `accent` text, `rounded-full px-2.5 text-xs font-semibold` pill reading `t("community.supporterChip")` ("Supporter" / "Apoiante"). When `to` is set it is a `<Link to="/dashboard/support">`.
  - It is placed right after the existing `<ReaderGlyph>` (or after the name where there's none) wherever `supporter` is true, at:
    - FeedCard.tsx:117
    - SuggestedReaders.tsx:56
    - BookScreen.tsx:486
    - DiscoverTicket.tsx:33
    - PeoplePage.tsx:118
    - CommunityProfilePage.tsx:224
    - CommentsSheet.tsx:115
    - QuizBoardRows.tsx, after the player name, when `play.supporter`
  - The chip goes under the name in `CommunityProfilePage`'s `ProfileHeader` (line 217) when `user.supporter`, with `to="/dashboard/support"`.
  - Own view: `OwnShelfView` shows the chip next to the `@username` title (OwnShelfView.tsx:148) when `fetchSupporterStatus` returns a non-null `supporterUntil`, whatever the setting, with no glyph.

- [ ] **Step 1: Write the failing test.** `renderToString` of `SupporterGlyph` contains `aria-label="Supports Atmyshelf"`. `renderToString` of `SupporterChip` with `to` inside a `MemoryRouter` contains `href="/dashboard/support"` and `Supporter`. Add both new keys to the existing `test-i18n-community.mts` parity, if it checks key sets.
- [ ] **Step 2: Run, expect FAIL.** `npm test --workspace frontend`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run build --workspace @scripta/shared && npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend`
- [ ] **Step 5: Commit.** "Show the supporter glyph and chip on web"

### Task 7: Web support page, menu item, setting, privacy

**Files:**
- Create: `frontend/src/pages/SupportPage.tsx`
- Modify: `frontend/src/api/supporters.ts`
- Create: `frontend/src/components/readerCard/SupporterMarkSetting.tsx`
- Create: `frontend/src/i18n/messages/en/supporters.ts`
- Create: `frontend/src/i18n/messages/pt-PT/supporters.ts`
- Test: `frontend/scripts/test-support-page.mts`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/lib/areas.ts`
- Modify: `frontend/src/components/page/AccountMenu.tsx`
- Modify: `frontend/scripts/test-top-bar.mts`
- Modify: `frontend/src/pages/ReaderCardPage.tsx`
- Modify: `frontend/src/i18n/messages/en/index.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/index.ts`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`
- Modify: `frontend/src/pages/PrivacyPage.tsx`

**Interfaces:**
- Consumes: `createSupportersApi`, `SUPPORT_AMOUNTS`, `DEFAULT_SUPPORT_AMOUNT` and `formatEuros` (Task 1); the routes from Tasks 2–3; `SupporterGlyph` (Task 6).
- Produces:
  - Route `/dashboard/support` → `SupportPage` inside `RequireAuth`/`RequireUsername`, beside the settings routes (App.tsx:99). `PREFIXES` maps `/dashboard/support` to `settings` for the active state.
  - `accountMenuItems` inserts `{ label: t("shell.support"), onClick: () => navigate("/dashboard/support") }` after the areas spread and before Log out (AccountMenu.tsx:17-18). `test-top-bar.mts:44-53` expects `["My shelf","Settings","Support Atmyshelf","Log out"]` and the admin variant `[…,"Admin","Support Atmyshelf","Log out"]`.
  - `frontend/src/api/supporters.ts` (from Task 6) gains `startSupporterCheckout(amount, before: string | null)`. It writes `sessionStorage["supporters.before"] = before ?? "none"` (in a try/catch for blocked storage), awaits the POST, then calls `window.location.assign(url)`.
  - `SupporterMarkSetting`: the same shape as `ReaderGlyphSetting.tsx:14-52`, but toggling `supporterMark`. It renders only when `supporterUntil !== null`, and its caption reads `t("supporters.markAfterPublish")` when unpublished. It is mounted under `ReaderGlyphSetting` at ReaderCardPage.tsx:74, and on `SupportPage` under the status line.

`SupportPage` copy (en; pt-PT translated in the same keys):

- title "Support Atmyshelf"
- body "Atmyshelf is made by one person. Servers, book data and image storage cost money every month. A gift helps keep it running."
- note "You'll get a supporter mark next to your name for a year. Others see that you support Atmyshelf, never how much."
- three amount buttons labelled with `formatEuros`, €5 preselected, styled like the mockup with an `accent` border on the selected one
- primary button "Give {amount}"
- footer "One-off. No subscription."
- when `supporterUntil` is set: the status line "You're a supporter until {date}. Thank you!" with `SupporterGlyph`, and the date in the locale's long format
- with `?paid=1`, while `supporterUntil` still equals the stored `supporters.before` value: "Payment received. Your mark will appear in a moment." The page refetches every 3 s for up to 30 s, then shows the normal page. This covers renewals too.
- a failed checkout POST shows the `ApiError` message in a toast
- when `status.stripe` is false, there are no amount buttons, just "Giving isn't available right now."

Privacy page: add one paragraph naming Stripe (web) and Google Play (Android) as payment processors. It says Atmyshelf stores only that a gift happened, its amount and date, and never card details. Show the draft to the user before merging.

- [ ] **Step 1: Write the failing tests.**
  - `test-support-page.mts`, rendering with a seeded `QueryClient`:
    - with `{ supporterUntil: null }`, the markup contains "Give €5", "€3" and "€10", and no "supporter until"
    - with `"2027-11-29T10:00:00.000Z"`, it contains "You're a supporter until" and "2027"
    - **Review Focus 5:** with `?paid=1`, a null status and `supporters.before = "none"`, it contains "Payment received". With `?paid=1`, status `"2027-…"` and `before = "2026-…"`, it doesn't. With `?paid=1` and `before` equal to the current date (a renewal not yet recorded), it does.
    - with `stripe: false`, there's no "Give" button, and "Giving isn't available right now" is shown
  - Update `test-top-bar.mts` as above.
- [ ] **Step 2: Run, expect FAIL.** `npm test --workspace frontend`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend`
- [ ] **Step 5: Commit.** "Add the web support page, menu item and supporter mark setting"

### Task 8: Mobile supporter glyph, chip and setting

**Files:**
- Create: `mobile/src/features/supporters/SupporterGlyph.tsx`
- Create: `mobile/src/features/supporters/SupporterChip.tsx`
- Create: `mobile/src/features/supporters/api.ts`
- Create: `mobile/src/features/supporters/SupporterMarkSetting.tsx`
- Create: `mobile/src/i18n/messages/en/supporters.ts`
- Create: `mobile/src/i18n/messages/pt-PT/supporters.ts`
- Test: `mobile/src/features/supporters/supporters.i18n.test.ts`
- Modify: `mobile/src/i18n/messages/en/index.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/index.ts`
- Modify: `mobile/src/features/community/PersonRow.tsx`
- Modify: `mobile/src/features/community/DiscoverRow.tsx`
- Modify: `mobile/src/features/home/HomeFeedRow.tsx`
- Modify: `mobile/src/features/home/CommentsSheet.tsx`
- Modify: `mobile/src/features/search/ReaderPortraitCard.tsx`
- Modify: `mobile/src/features/works/BookScreen.tsx`
- Modify: `mobile/src/features/quizzes/LeaderboardRows.tsx`
- Modify: `mobile/src/features/dailyChapter/daily-chapter-day-screen.tsx`
- Modify: `mobile/src/features/readerCard/ProfileCardHero.tsx`
- Modify: `mobile/src/features/community/ProfileScreen.tsx`
- Modify: `mobile/src/features/community/MyShelfScreen.tsx`
- Modify: `mobile/src/features/you/ProfileHeader.tsx`
- Modify: `mobile/src/features/readerCard/ReaderCardEditorScreen.tsx`

**Interfaces:**
- Consumes: `supporterGlyphSvg` and `createSupportersApi` (Task 1), `supporter?: true` (Tasks 1, 5).
- Produces:
  - `SupporterGlyph({ size = 16 })`: `SvgXml` of `supporterGlyphSvg(colors.accent, size)`. It is hidden from accessibility like `ReaderGlyph.tsx`, and callers append `t("supporters.label")` ("Supports Atmyshelf") to their row's `accessibilityLabel`, as they do with `glyphLabel`.
  - `SupporterChip({ onPress }: { onPress?: () => void })`: a `radii.full` pill with `accentSoft` bg (use `accent` at low opacity if the theme lacks `accentSoft`) and `accent` text, reading `t("supporters.chip")`. In PR 1 `onPress` is undefined, so it doesn't respond to taps. PR 2 wires it.
  - `mobile/src/features/supporters/api.ts` exports `fetchSupporterStatus` and `SUPPORTER_STATUS_KEY = ["supporters","me"]`.
  - Glyph placed after `ReaderGlyph` (or the name) at:
    - PersonRow.tsx:35
    - DiscoverRow.tsx:27
    - HomeFeedRow.tsx:46
    - ReaderPortraitCard.tsx:51
    - BookScreen.tsx:296
    - LeaderboardRows.tsx:23
    - CommentsSheet.tsx:39
    - daily-chapter-day-screen.tsx:46-48
  - `ProfileHeroIdentity` (ProfileCardHero.tsx:93) gains `supporter?: boolean`, rendering the glyph after `glyph` and `SupporterChip` under the name:
    - ProfileScreen.tsx:132 passes `profileUser.supporter`
    - MyShelfScreen.tsx:244 is your own view: it passes a separate `ownSupporter={status.supporterUntil !== null}`, which shows the chip only, with no glyph, whatever the setting (Global Constraints)
  - Own You header (ProfileHeader.tsx:92) shows `SupporterChip` when `fetchSupporterStatus` says `supporterUntil !== null`, whatever the setting.
  - `SupporterMarkSetting` mirrors `ReaderGlyphSetting.tsx:14-56` for `supporterMark`, renders only for supporters, and is mounted under it at ReaderCardEditorScreen.tsx:91.

- [ ] **Step 1: Write the failing test.** `supporters.i18n.test.ts`: the en and pt-PT supporters catalogs have identical key sets, and `en["supporters.label"] === "Supports Atmyshelf"`. Follow `community.i18n.test.ts`.
- [ ] **Step 2: Run, expect FAIL.** `npm test --workspace mobile`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run build --workspace @scripta/shared && npm run typecheck --workspace mobile && npm test --workspace mobile`
- [ ] **Step 5: Device pass** via `device-checker`: a profile, the people list, comments, a quiz board, and the You header for a supporter fixture.

  How the fixture becomes a supporter:
  - Set dummy `STRIPE_SECRET_KEY=sk_test_dummy` and `STRIPE_WEBHOOK_SECRET=whsec_dummy` in the worktree's `backend/.env`, then restart the backend.
  - Post a signed `checkout.session.completed` to the local `/supporters/stripe/webhook`. Its payload is `{ client_reference_id: <fixture user id>, payment_status: "paid", payment_intent: "pi_fixture", amount_total: 500, currency: "eur" }`, and its header comes from `stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_dummy" })`, run from a one-off `tsx -e` in `backend/`.
  - Turn on the fixture's `supporterMark` through `PUT /community/profile/feed-settings`.

  Never write to the DB directly.
- [ ] **Step 6: Commit.** "Show the supporter glyph, chip and setting on mobile"

---

## PR 2

### Task 9: Play purchase verification and voided-purchases job

**Files:**
- Create: `backend/src/modules/supporters/play.ts`
- Create: `backend/src/modules/supporters/playRoutes.ts`
- Test: `backend/src/modules/supporters/play.test.ts`
- Test: `backend/src/modules/supporters/playRoutes.test.ts`
- Modify: `backend/src/modules/supporters/plugin.ts`
- Modify: `backend/src/config/env.ts`
- Modify: `backend/.env.example`
- Modify: `.railway/railway.ts`
- Modify: `backend/package.json`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `docs/services.md`

**Interfaces:**
- Consumes: the service the plugin builds (Task 2), and `amountForPlayProduct` and `PLAY_PRODUCTS` (Task 1).
- Produces:
  - `interface PlayClient { getPurchase(productId: string, token: string): Promise<{ purchaseState: number; consumptionState: number; obfuscatedExternalAccountId?: string }>; consume(productId: string, token: string): Promise<void>; voidedTokens(sinceMs: number): Promise<string[]> }`
  - `createPlayClient(credentialsJson: string, packageName: string): PlayClient`. It uses a `google-auth-library` `JWT` with scope `https://www.googleapis.com/auth/androidpublisher` against:
    - `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{pkg}/purchases/products/{productId}/tokens/{token}`
    - its `:consume` endpoint
    - `.../purchases/voidedpurchases?startTime={ms}&type=0`

    Every call uses `signal: AbortSignal.timeout(10_000)`. A non-2xx answer throws `PlayApiError(status: number)`.
  - `POST /supporters/play` (authGuard, rateLimit `{ max: 10, timeWindow: "1 minute" }`). Body `{ productId: string; purchaseToken: string }`.
    - An unknown `productId` gives 400.
    - `purchaseState !== 0` gives 409.
    - **Review Focus 2:** an `obfuscatedExternalAccountId` that isn't `request.user.id` gives 403.
    - Otherwise: `recordGift({ source: "play", externalId: purchaseToken, amountCents: amountForPlayProduct(productId), currency: "eur" })`, then `consume` when `consumptionState === 0`, then 200 `{ recorded, supporterUntil }`.
    - From `getPurchase`, a `PlayApiError` with a 4xx status (bad or unknown token) gives 409 and isn't retried by the app. A 5xx, timeout or network error gives 502, and the app retries it. Nothing is recorded unless `getPurchase` succeeded.
    - If `consume` fails after the gift is recorded, reply 502. The retry finds the gift already recorded and consumes again.
  - Daily job `"play voided purchases"`: `createJobs(app.log)`, 24 h interval, first run after 240 000 ms, stopped `onClose` (pattern: books/plugin.ts:255-272). It fetches `voidedTokens(Date.now() - 30 days)` and calls `revokeGift("play", token)` for each.
  - env:
    - `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: z.string().optional().default("")`
    - `GOOGLE_PLAY_PACKAGE_NAME: z.string().default("com.atmyshelf.app")`
    - `export const playConfigured = GOOGLE_PLAY_SERVICE_ACCOUNT_JSON !== ""`. When it's false, skip the route and the job with a warn. `GET /supporters/me`'s `play` reads it.
  - Backend error keys for 403 and 409, in en and pt-PT.

- [ ] **Step 1: Write the failing tests** with a fake `PlayClient`:
  - a valid purchase gives 200 `{ recorded: true }`, one gift of 500 for `support_eur_5`, and `consume` called once
  - **Review Focus 1:** the same token again gives 200 `{ recorded: false }`, still one gift, and `consume` not called again when `consumptionState === 1`
  - another user's account id gives 403 and no gift
  - `productId: "x"` gives 400
  - `purchaseState: 1` gives 409
  - `getPurchase` throwing `PlayApiError(400)` gives 409, and `PlayApiError(503)` or a `TypeError` gives 502
  - `consume` throwing after a fresh record gives 502, and a retry gives 200 `{ recorded: false }` and calls `consume` again
  - the job function revokes the tokens `voidedTokens` returns
  - `GET /supporters/me` reports `play: true` when configured
- [ ] **Step 2: Run, expect FAIL.** `npm exec --workspace backend -- tsx --test src/modules/supporters/play.test.ts src/modules/supporters/playRoutes.test.ts`
- [ ] **Step 3: Implement.**
  - Run `npm install google-auth-library --workspace backend`.
  - Add the env vars to `.env.example` and to `railway.ts` with `preserve()`.
  - Add a "Google Play Developer API" row to `docs/services.md`.
  - Append the tests to `package.json`.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace backend && npm test --workspace backend`
- [ ] **Step 5: Commit.** "Verify Play supporter purchases and revoke voided ones"

### Task 10: Mobile Play Billing and support screen

**Files:**
- Create: `mobile/src/core/expoGo.ts`
- Create: `mobile/src/features/supporters/billing.ts`
- Create: `mobile/src/features/supporters/SupportScreen.tsx`
- Create: `mobile/src/features/supporters/supportModel.ts`
- Create: `mobile/src/app/support.tsx`
- Test: `mobile/src/features/supporters/supportModel.test.ts`
- Modify: `mobile/package.json`
- Modify: `mobile/app.json`
- Modify: `mobile/src/features/you/YouScreen.tsx`
- Modify: `mobile/src/features/supporters/SupporterChip.tsx`
- Modify: `mobile/src/features/readerCard/ProfileCardHero.tsx`
- Modify: `mobile/src/features/you/ProfileHeader.tsx`
- Modify: `mobile/src/app/_layout.tsx`
- Modify: `mobile/src/i18n/messages/en/supporters.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/supporters.ts`

**Interfaces:**
- Consumes: `PLAY_PRODUCTS` and `createSupportersApi().submitPlayPurchase` (Task 1), `POST /supporters/play` (Task 9), and the `supporters.*` keys (Task 8).
- Produces:
  - `export const isExpoGo: boolean = Constants.executionEnvironment === ExecutionEnvironment.StoreClient` in `core/expoGo.ts`.
  - `billing.ts`:
    - `loadBilling(): Promise<Billing | null>` returns `null` when `isExpoGo`, and otherwise loads `expo-iap` with a dynamic `import()`.
    - `Billing = { products(): Promise<Array<{ productId: string; localizedPrice: string }>>; buy(productId: string, accountId: string): Promise<{ productId: string; purchaseToken: string } | null>; unfinished(): Promise<Array<{ productId: string; purchaseToken: string }>> }`
    - `buy` passes `obfuscatedAccountIdAndroid: accountId`, where `accountId` is the signed-in user's id from `useAuth().user.id`, and returns `null` on user cancel.
  - `supportModel.ts`: `supportButtons(products: Array<{ productId; localizedPrice }>): Array<{ amount: SupportAmount; productId: string; label: string }>`. It is ordered 300/500/1000, drops unknown ids and drops amounts Play didn't return. Labels are the `localizedPrice` values, never `formatEuros`.
  - `SupportScreen`: the same copy as the web page, minus anything about the web, with three buttons from `supportButtons`, €5 preselected, and "Give {localizedPrice}".
    - After `buy`, it calls `submitPlayPurchase`, then invalidates `SUPPORTER_STATUS_KEY`.
    - On a 502 or network error it shows "Payment received. Your mark will appear in a moment." and leaves the purchase unfinished for the retry. A 4xx shows the `ApiError` message instead and isn't retried.
    - It shows `SupporterMarkSetting` once you're a supporter.
    - If `loadBilling()` returns null or `status.play` is false, it shows "Giving isn't available right now." with no buttons. That way a server without Play credentials never takes a payment it can't record.
  - Retry on launch: in `mobile/src/app/_layout.tsx`, once signed in and not `isExpoGo`, call `billing.unfinished()` and `submitPlayPurchase` for each one. Catch only network errors and 502 `ApiError`s, which leave the purchase for the next launch; anything else propagates. The pure `shouldRetry(error: unknown): boolean` lives in `supportModel.ts`.
  - Route `mobile/src/app/support.tsx`, root-level like `account-security.tsx`, with the title `t("supporters.title")`.
  - YouScreen.tsx:64: a "Support Atmyshelf" row before the Account and security row, in `accent` text, with `router.push("/support")`. Hidden when `isExpoGo`.
  - `SupporterChip` in `ProfileCardHero` and `ProfileHeader` gets `onPress={isExpoGo ? undefined : () => router.push("/support")}`.
  - `app.json` plugins gain `"expo-iap"`. Install with `npx expo install expo-iap`, and check it supports SDK 58 before writing code. If it doesn't, stop and report.

- [ ] **Step 1: Write the failing test.** For `supportButtons`:
  - `[{productId:"support_eur_10",localizedPrice:"10,00 €"},{productId:"support_eur_3",localizedPrice:"3,00 €"},{productId:"other",localizedPrice:"1 €"}]` gives amounts `[300,1000]` with labels `["3,00 €","10,00 €"]`
  - an empty list gives `[]`
  - `shouldRetry(new ApiError(502, "x"))` and `shouldRetry(new TypeError("Network request failed"))` are true; `shouldRetry(new ApiError(409, "x"))` is false
- [ ] **Step 2: Run, expect FAIL.** `npm test --workspace mobile`
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run, expect PASS.** `npm run typecheck --workspace mobile && npm test --workspace mobile && (cd mobile && npx expo-doctor)`
- [ ] **Step 5: Expo Go check** via `device-checker`: in Expo Go, the You tab has no Support row, the chip doesn't respond to taps, and nothing crashes on launch. A real purchase needs a Play internal-testing build, and the user runs that on request (mobile/CLAUDE.md release rules). Don't build.
- [ ] **Step 6: Commit.** "Add Play Billing support screen on Android"

---

## Not in this plan

- **Game owners** (a spec line) get no mark. The book page turns a game's owner into a plain `detail` string (`packages/shared/src/works/bookScreen.ts:73`) with no name element to put a glyph next to. The user agreed to drop it on 2026-11-29.

- **Public mural share pages** and `SharedCardPage` show no supporter mark, though the spec mentioned the murals public payload. They show no reader glyph today either, and the mural payload has no visibility data (`murals/domain/publicPayload.ts:77-78`). The user agreed to drop it on 2026-11-29.
- Top Shelf recap players (`community/topShelfRecapService.ts:77-81`) only carry `{ username, perfect }`, so they get no mark.
- Deploy notes for `deploy-ops`:
  - PR 1 needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on Railway, plus the Stripe webhook endpoint for its three events. `SUPPORTERS_DB_PATH` is derived, so it needs no variable.
  - One more Litestream DB means more R2 ListObjects calls; watch the bill.
  - PR 2 changes the native fingerprint, so OTAs stop until an Android release. `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` also goes on Railway.
- Run the `security-review` skill before each PR merges.
- The user's own setup steps: the Stripe account, the webhook endpoint and MB WAY, the three Play products, the service account, the Data safety form, and approving the privacy text. These are listed in the spec under "Outside the code".
