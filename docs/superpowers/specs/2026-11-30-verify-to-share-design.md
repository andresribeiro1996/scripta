# Verify to share — design

## Why

Email verification gates nothing today. Anyone can sign up with someone else's email, publish the profile or create share links, and wait. When the real owner gets the account back (Google sign-in or a password reset) and imports their library, the attacker can still read it through what they set up. The branch's earlier commits (998b688b, 9a6acb28) cut off the attacker's password and sessions and clear share links when Google takes over an unverified account. A security review found more leftovers: a published profile, feed settings, and the password-reset route, which verifies but cleans nothing. Chasing leftovers per module doesn't scale. Instead, an unverified account can't make the owner's data reachable in the first place.

## Goals

- An account whose `users.email_verified_at` is NULL cannot newly expose its data:
  - create a library share link (`POST /library/share`)
  - create a mural share link (`POST /murals/:id/share`)
  - create a community card share (`POST /community/card/share`)
  - publish its profile (`PUT /community/profile/publish`)
  - turn on any feed setting (`PUT /community/profile/feed-settings`, and the settings carried by a publish of an already-published profile)
  - put a different mural on a published profile (`PUT /community/profile/mural`, and a `muralId` carried by a publish of an already-published profile that differs from the current one). Clearing the mural stays allowed.
  - connect a social account (`POST /socials/:provider/link-session`, `POST /socials/bluesky/connect`), including reconnecting after a disconnect
- When refused, web and mobile show one "Verify your email to share" dialog with a button that sends the verification email in place.
- An unverified account sees a "Verify email" badge in the header (web: the dashboard top bar; mobile: the Home tab header only). Tapping it opens the same dialog.
- Dev seeders and fixture accounts create verified accounts, so local sharing flows keep working when email can't be sent.

## Non-goals

- Gating follows, comments, likes, saves, games (tier lists, arenas, quizzes), username, avatar or gallery uploads. They don't expose the owner's data.
- Revoking or unpublishing anything that already exists. Existing share links, published profiles and social connections of unverified accounts keep working.
- Disabling or relabelling share buttons up front. The badge is the only up-front signal; the buttons stay as they are and refusals open the dialog.
- A verified flag in the session user or the JWT.
- A mobile verify-link route. The link keeps opening the web page.
- Changing what counts as verification. The verify link, a completed password reset and Google sign-in all count, as they do now.

## Anti-goals

- Never stop anyone reducing exposure. Unshare, unpublish, disconnecting a social account, posting through an existing connection and turning a feed setting off stay ungated.
- Never break a share that already exists. Fetching or re-showing an existing share link is not gated. Only minting a new token is.
- The refusal must not look like a sign-out or a generic failure. 403 doesn't sign out today, and that stays true.
- No new way to learn whether an email has an account.

## Decided

- **Scope:** only what exposes data (the list above). Chosen over gating everything social.
- **Existing shares:** grandfathered. Only new exposure is gated.
- **Client UX:** a dialog on refusal (approaches below).
- **Feed settings rule:** a request is refused only if it switches some setting from off to on. Anything else, including turning settings off, is allowed. For a publish of an already-published profile, the same rule applies to the settings it carries. Publishing an unpublished profile is refused outright.
- **Refusal shape:** HTTP 403 with `{ error: <localized text>, code: "email_unverified" }`. `code` is the first machine-readable error code. Its value lives as a constant in `@scripta/shared`, so both clients key on the code, never on text or status. Text goes in the backend i18n files for `en` and `pt-PT`.
- **Verified state on the server** is read from the user row at request time, the row `authGuard` already loads on every request. It is not a JWT claim, so verifying takes effect on the next request with no re-login.
- **Fails closed:** if email delivery is not configured, the gate still applies. The dialog then says email can't be sent right now (the account endpoint already reports `emailEnabled`) instead of offering the button.
- **The dialog**, one component per client: names the account's email, explains that sharing needs a verified email, has a "Send verification email" button calling `POST /auth/verification-email` (the existing resend; its rate limit and 1-minute cooldown messages show as-is), and shows "Check your inbox" on success. It fetches `GET /auth/account` for the email and `emailEnabled`. After verifying in the browser, the user retries the action. No state needs refreshing.
- **Header badge (your addition).** Both clients read `emailVerified` from the existing `GET /auth/account` (query key `["account-security"]`, shared with the settings screen and the dialog) once signed in, and refetch it when the browser tab regains focus (web) or the app returns to the foreground (mobile), so the badge clears soon after the inbox link is clicked. The badge is a compact pill reading "Verify email" (pt-PT "Verificar email"). Placement:
  - **Web:** the dashboard `TopBar`'s `end` slot, before the account menu. The top bar is desktop-only (`hidden lg:block`), and narrow web has no app header (only the bottom nav and the More drawer). There the same pill sits at the top of each page's header (`Page.tsx`), hidden from `lg` up (my call).
  - **Mobile:** first in the Home tab's `HeaderActions`, before the bell. Only the Home header (your call). It must fit beside the bell and bookmark icons on a 360dp-wide phone.
  - It isn't shown while the account query is loading or has failed, so the badge never flashes for verified users.
- **Entry points** that must open the dialog on that code. Today some show the server message and some swallow it into a generic failure; all must recognise the code:
  - **Share links.** Web: `ShareModal` (library, murals list, mural editor, shelf card). Mobile: `ContentShareSheet` (library, My shelf, mural share sheet, mural editor).
  - **Profile publish, feed settings and shelf mural.** Web: `OwnShelfView`, `FeedSettingsDialog`, `ReaderGlyphSetting`, and the shelf-mural picker. Mobile: `MyShelfScreen`, `mobile/src/features/community/FeedSettingsDialog.tsx`, `ReaderGlyphSetting`, and the shelf-mural picker.
  - **Social connect.** Web and mobile `SocialsSection`, plus any other connect entry point found while building.
- **Backfill existing accounts.** An idempotent boot migration in the auth DB's existing connection migrations sets `email_verified_at` (to the migration time) where it is NULL and either:
  - **the account is a Google account** (`google_id IS NOT NULL`) (my call). Today only the web OAuth callback marks these verified, so a Google user who has stayed signed in since before verification shipped is still unverified, though Google vouched for the address. These accounts can't change email (`canChangeEmail`), so this can't verify an address nobody proved.
  - **the account was created before verification shipped** (`created_at < '2026-09-16T00:00:00Z'`) (your decision). Verification merged on 2026-09-15. The cutoff is the end of that day (my call), since deploys were manual then. Accounts created later got a verification email at signup, or should have. This deliberately accepts that a pre-cutoff account an attacker created gets through, the same risk grandfathering existing shares already accepts. Because the backfill writes `email_verified_at`, Google sign-in also stops taking over those accounts. Accepted (your call): production has two real accounts, both yours, so the simple data write was chosen over a rule computed at request time.

  Both cases get a test. The migration runs on every boot but only touches rows still NULL, and post-cutoff password accounts are never touched.
- **Assumption:** email delivery is live in production. If it isn't, unverified accounts created after the cutoff can't verify, so they can't share until it is. The gate stays on either way.
- **Dev/test accounts:** `scripts/dev-account.mjs`, `backend/scripts/three-users.mjs` and `scripts/dev-community.mjs` mark their accounts verified. Backend tests that share or publish verify their accounts in setup.

## Approaches considered

1. **Dialog when refused (picked).** The server refuses, and the client opens one shared dialog with the send button. One component per client, no stale client state, nothing changes for verified users.
   Later you added a header badge on top of it, which reads the existing account endpoint rather than a session flag.
2. **Prompt up front.** A verified flag in the session user, with share buttons replaced by a prompt. Clearer, but more UI in both apps, and the flag goes stale when someone verifies in a browser while the app is open.
3. **Server message only.** Clients show the refusal text. Least work, but the user has to find Settings, and the screens that swallow errors still need fixing.

## Left to the builder

- Where the gate lives: a preHandler exported by the auth module, a function injected via `app.ts` (the `userHasUsername` pattern), or `emailVerified` added to the request user. Keep auth internals behind `auth/index.ts`.
- How "existing share link is not gated" is enforced. Library share returns the existing token when there is one (`library/service.ts:552`), so the check likely belongs where a new token is minted, not at the route.
- How each client's `ApiError` carries `code`, and whether a shared helper (`isEmailUnverified(error)`) lives in `@scripta/shared`.
- Dialog look, using each client's existing dialog/sheet components and design tokens.
- Copy wording in both locales, frontend and mobile.
- Test split. Each gated route gets a refused-when-unverified and an allowed-when-verified test. The feed-settings widen/narrow rule and the grandfathered existing share link get their own tests.
