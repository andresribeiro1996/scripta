# Supporter donations

Agreed with the user on 2026-11-29, over a conversation and two rounds of mockups (mark "A + C", support page "A, plain").

## Why

Atmyshelf is one person's app, and it has monthly bills: Railway (always-on compute and the `/data` volume), ISBNdb Basic (its data must be deleted if the subscription lapses), R2 once the free allowance is passed, and the Apple fee if iOS ships (`docs/services.md`). The user wants readers to be able to chip in toward those costs. In return a reader gets a **supporter mark** that other readers can see. The app is meant to be social (`docs/superpowers/specs/2026-09-30-social-loop-design.md`), so the reward is recognition among readers, not features.

## Goals

- A signed-in reader can give a one-off €3, €5 or €10 on the website (Stripe Checkout) or in the Android app (Google Play Billing).
- A gift makes the reader a supporter for 12 months from that gift. On web and Android they share one account, so the mark shows everywhere whichever platform the gift came from.
- If the supporter has a published profile and chooses to show it, other readers see a small supporter glyph after the name wherever they see that reader, and a "Supporter" chip on that reader's profile.
- The supporter sees on the support page until when their mark runs.

## Non-goals

- Subscriptions or recurring gifts.
- Perks or unlocked features. Supporters get the mark and nothing else.
- Pay-what-you-want amounts. Play only sells fixed products, and the web matches it.
- iOS. Leave it out until iOS ships.
- A cost-transparency bar ("€41 of €60 covered"). The user picked the plain page.
- An admin screen for gifts. The Stripe and Play Console dashboards cover that.
- Expiry reminders. The app has no push notifications.
- Gifts on behalf of someone else, and anonymous gifts (a gift must belong to an account to give it a mark).

## Anti-goals

- Showing anyone how much a reader gave. Only "supports Atmyshelf" is ever public.
- Revealing that a private reader, or one who hasn't opted in, has paid.
- Granting the mark from a browser redirect or a client's say-so. Only a verified Stripe webhook or a server-side Play check records a gift.
- Any mention of, or link to, the website's Stripe page inside the Android app. Google Play policy forbids steering to outside payment for digital goods, and a tip to the developer counts as one. Charities are the only exception.
- Perks creeping in later as "just one small extra". That would make it a paywall with two code paths to test forever.

## Approaches

1. **A new `supporters` backend module with its own SQLite database (picked).** It holds the gifts, the Stripe and Play endpoints and the daily refund check. `app.ts` passes a batched "who of these users is a supporter" lookup into the auth module's profile resolver. This follows the one-module-one-DB convention (`backend/src/config/env.ts:68-94`) and keeps payment webhooks and Google credentials out of the auth module, which holds logins and OAuth tokens. It costs one more DB to replicate with Litestream and to put under the Railway volume, plus a second-DB read on profile resolution.
2. **A gifts table in the auth DB.** Rejected. It gives the cheapest read (the flag joins into the existing `users` query), but it grows the security-sensitive auth module with payment code and a third-party service account.
3. **No local records: ask Stripe and Google on each profile read.** Rejected. Profiles render in lists, so this would make network calls per row.

Delivery is in two PRs, decided by the user's pick:

- **PR 1:** backend module, Stripe on the web, the mark on web and mobile, and the support page on web.
- **PR 2:** Android Play Billing. It adds a native module, so the app needs a new native build and can't go out over the air (`mobile/app.json` uses `runtimeVersion.policy: fingerprint`).

## Decided

### Giving

- Amounts: €3, €5, €10, one-off. They live in `@scripta/shared` as one constant both clients and the backend read. *(Amounts and currency: my call, accepted by the user in the money playback.)*
- The reader must be signed in.
- **Supporter until** = the latest non-revoked gift's date + 12 months. A new gift restarts the 12 months from that gift. Gifts don't stack. Compute it from the gifts; don't store it.
- A refund or chargeback revokes that gift. If it was the latest gift, the mark falls back to the previous one, or ends.
- Deleting an account deletes its gifts. Add the module's purge to the user-deletion list in `backend/src/app.ts` (around 174-178).

### Web (Stripe)

- The support page sends an authed POST to create a Checkout Session. The server sets `client_reference_id` to the user id and fixes the amount from the shared constant. The client only sends which of the three amounts, never a price.
- The frontend goes to `session.url`. This is the same redirect-and-return shape as socials linking (`frontend/src/api/socials.ts:11-14`).
- Stripe returns to the web support page. The webhook (`checkout.session.completed`), checked against `STRIPE_WEBHOOK_SECRET`, records the gift, keyed on the Payment Intent id so refund and dispute events map back to it.
- `charge.refunded` and `charge.dispute.created` revoke the gift.
- Webhook events are idempotent: a repeated event leaves the record unchanged.
- Payment methods: card (which in Checkout includes Apple Pay and Google Pay) and **MB WAY** (added by the user). Stripe supports MB WAY in Checkout for one-time EUR payments from customers in Portugal. Confirmation is immediate: the customer approves in the MB WAY app within 4 minutes, and refunds and disputes go through the same events as cards ([Stripe docs](https://docs.stripe.com/payments/mb-way)).
  - Pass `payment_method_types: ["card", "mb_way"]` explicitly rather than using dynamic payment methods. A delayed method switched on in the Dashboard then can't appear. *(My call.)*
  - The user enables MB WAY in the Stripe Dashboard.
  - The webhook records a gift only when the session's `payment_status` is `paid`.
  - No delayed methods such as Multibanco or SEPA Debit, so there's no pending state. Multibanco can come later with an `async_payment_succeeded` handler.
- No tax collection: Stripe Tax is off, and €3/€5/€10 is exactly what the buyer pays. *(Decided by the user. They handle VAT with their accountant, and turning on `automatic_tax` later is a settings change.)*
- The webhook needs the raw body. Scope a buffer content-type parser to the supporters plugin's encapsulated context so other modules' JSON parsing is unchanged. No route in the repo does this today.

### Android (Play Billing)

- Three one-time consumable products, one per amount, created by the user in the Play Console at €3, €5 and €10. Play converts them into local prices.
- The Android buttons show the localised price the billing library reports, never the shared constant, so the page never shows a price other than what Play charges. A Play gift records the product's nominal euro amount from the shared constant. *(My call.)*
- The app buys through a billing library and sends the purchase token and product id to the backend.
- The backend verifies the token with the Google Play Developer API (`purchases.products.get`) using a service account. It records the gift idempotently on the purchase token, then consumes the purchase so the same amount can be bought again. Unacknowledged purchases are refunded automatically after 3 days, so a failed verify must be retried. The app retries any purchase it has not finished on its next launch.
- A daily job reads the Voided Purchases API and revokes matching gifts. No Pub/Sub or real-time notifications. The backend already runs a daily job (the awards refresh), so add this one the same way.
- In Expo Go the billing module can't run. The You-tab row and the support page's buy buttons are hidden there. The repo has no Expo Go guard yet, so this adds the first one.
- On Android the support page sells only through Play and never mentions the website.

### The mark

- **Glyph:** a small bookmark-with-heart icon in `accent`, after the name, wherever other readers see the reader:
  - community authors and comments
  - person and Discover rows
  - leaderboards and Daily Chapter
  - home feed and activity rows
  - readers on a book page
  - profile headers

  Accessibility label: "Supports Atmyshelf".
- **Chip:** an `accent-soft` / `accent` "Supporter" pill under the name on the profile (web `CommunityProfilePage`, mobile `ProfileScreen`, and the reader's own `ProfileHeader`). Tapping it on any profile opens the support page.
- **Who sees it (decided by the user after the builder check):** the mark is opt-in, like the reader glyph. It shows to others only when all three hold:
  - the reader is a supporter
  - their profile is published
  - they turned on a new "Show my supporter mark" setting, which is off by default

  A private reader's gift is never visible. Public mural share links show no mark (decided 2026-11-29, after the plan review).
- **Data:** follow the reader-glyph path, not the auth profile resolver.
  - Add a `supporterMark` field to `FeedSettings` (`@scripta/shared/community`), stored as a `show_supporter_mark` column next to `show_reader_glyph`. Accept it in the feed-settings route schema (`backend/src/modules/community/routes.ts:34`).
  - Add a visibility rule beside `showsGlyph` (`backend/src/modules/community/domain/visibility.ts:19`): published, the setting on, and supporter right now.
  - Supporter status comes from a batched "which of these user ids are supporters" lookup that the supporters module exports and `app.ts` passes in.
  - Carry an optional `supporter: true` wherever `readerGlyph` already rides: `withGlyph` and the other community build sites, and `works/service.ts`. Also carry it to the places the glyph doesn't reach yet but the mark should: quiz and Daily Chapter rows, comment authors (`community/engagement.ts:35-39`), and `BookScreenReaderRow` (`packages/shared/src/works/bookScreen.ts:17`, rebuilt on the clients). Each extra site goes through the same visibility rule. Game owners and public mural payloads are out: the owner is plain text in a detail line, and the mural payload carries no visibility data (decided 2026-11-29).
  - Don't put the flag in `toReaderProfile`. It has no visibility check.
  - The lookup is batched per list of user ids. Never one query per user.
- **The setting's UI:** a switch on the support page, shown once you're a supporter, right under the "supporter until" line. It also sits with the existing reader-glyph setting on each client (mobile `ReaderGlyphSetting`, and the web equivalent). If the profile isn't published, the switch's caption says the mark appears once it is. *(Placement: my call.)*
- **Own view:** your own profile header shows the Supporter chip whenever you're a supporter, so you can see what you have, even with the setting off. *(My call.)*
- **Order after the name:** the reader glyph first (it's the reader's identity), then the supporter glyph. *(My call.)*
- When the 12 months end, the glyph and chip disappear with no notice.

### Support page

The same content on web and Android:

- Title "Support Atmyshelf".
- A short why: one person makes it, and servers, book data and image storage cost money each month.
- What you get: a mark for a year, and others see that you support, never how much.
- The three amounts with €5 preselected, a "Give €5" button that follows the choice, and "One-off. No subscription."
- Once you're a supporter, a line at the top: "You're a supporter until <date>. Thank you!"
- **Returning from payment:** the page reloads the reader's status. If the webhook or verify hasn't landed yet, it shows "Payment received. Your mark will appear in a moment." and checks again briefly. *(My call.)*

Entry points:

- Android: a "Support Atmyshelf" row on the You tab, above Account & security.
- Web: a "Support Atmyshelf" item in the account menu, between Settings and Log out.
- Anywhere: tapping a Supporter chip.

All new copy goes through the clients' existing translation catalogs, in English and pt-PT.

### API

All under the supporters module:

- `GET /supporters/me` returns `{ supporterUntil: string | null }`.
- An authed POST creates a Stripe Checkout Session.
- The Stripe webhook (unauthenticated, signature-checked).
- An authed POST takes a Play purchase.

Exact paths are left to the builder.

### Config

- New zod env vars in `backend/src/config/env.ts`, each defaulting to `""`:
  - `SUPPORTERS_DB_PATH`
  - `STRIPE_SECRET_KEY`
  - `STRIPE_WEBHOOK_SECRET`
  - the Play service-account credentials
  - the Play package name, or read it from config
- Add `stripeConfigured` / `playConfigured` predicates, following the socials pattern (`backend/src/modules/socials/plugin.ts:49`). An unconfigured side skips its routes quietly, and the support page then shows no buy option for that platform.
- Add the new DB to `backend/litestream.yml` and the Railway volume rule (`env.ts:195-199`).
- Add rows for Stripe and Google Play Developer API to `docs/services.md`.

## Outside the code (the user does these)

- Create a Stripe account, get the secret key, register the webhook endpoint to get its signing secret, and enable MB WAY under payment methods.
- Create the three Play products in the Play Console, and a Google Cloud service account linked to the Play Console with permission to view and manage orders.
- Update the Play Console Data safety form (purchase history), and the `/privacy` page to name Stripe and Google Play as payment processors. The builder drafts the text, and the user approves it.

## Left to the builder

- Which billing library (`expo-iap` or `react-native-iap`). It must ship a config plugin and work with Expo SDK 58.
- Whether to use the official `stripe` and `google-auth-library` packages or hand-roll the HMAC check and service-account JWT. Prefer the official packages for signature checking: this is security code.
- The exact table shape. Expect: `gifts(id, user_id, source, external_id, amount_cents, currency, created_at, revoked_at)`, unique on `(source, external_id)`.
- The glyph's exact SVG and size, within the mockup's look.
- Route paths, file layout inside the module, and test layout. Test webhook signature rejection, idempotency, refund revocation, the 12-month computation, and the profile flag.
