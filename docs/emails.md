# Emails

The backend sends thirteen emails, all through Resend. Each has an HTML part (branded, light and dark) and a plain-text part. Emails 1–7 follow the language of the request that triggered them (`Accept-Language`, English or European Portuguese); emails 8, 9 and 10 are operator alerts and stay English. Emails 11–13 follow the recipient's account language, or for a signed-out reporter the language of their report request. The subjects below are the English ones.

| # | Subject | Trigger | Recipient | Link expiry | Code |
|---|---|---|---|---|---|
| 1 | Verify your Atmyshelf email | Signup, resend, or an email change | The address being verified | 24 hours, single use | `auth/accountSecurity.ts` `sendLink("verify")` |
| 2 | Reset your Atmyshelf password | Forgot password on an account with a password | The account email | 30 minutes, single use | `auth/accountSecurity.ts` `sendLink("reset")` |
| 3 | Sign in to Atmyshelf | Forgot password on a Google-only account | The account email | none (links to `/login`) | `auth/accountSecurity.ts` `forgotPassword` |
| 4 | Your Atmyshelf password changed | A completed password reset | The account email | none | `auth/accountSecurity.ts` `resetPassword` |
| 5 | Your Atmyshelf password changed | A password change in Settings | The account email | none | `auth/accountSecurity.ts` `changePassword` |
| 6 | Your Atmyshelf account was deleted | Account deletion | The account email | none | `auth/accountSecurity.ts` `deleteAccount` |
| 7 | You’re on the Atmyshelf launch list | A new waitlist signup (a repeat signup sends nothing) | The address that signed up | none | `waitlist/confirmation.ts`, `waitlist/plugin.ts` |
| 8 | ISBNdb rejected the API key | ISBNdb answers 401/403 | `ALERT_EMAIL` | none | `books/plugin.ts`, wired in `app.ts` |
| 9 | TypeSafe rejected the genre, synopsis or translation requests | TypeSafe answers 401 (at most one alert a day) | `ALERT_EMAIL` | none | `books/jevJobs.ts`, `books/plugin.ts`, wired in `app.ts` |
| 10 | Content report: {type} — {title} | A new content report (the title is cut to 200 characters) | `ALERT_EMAIL` | none | `moderation/emails.ts` `moderationAlert`, `moderation/plugin.ts` |
| 11 | We received your report | A signed-in user files a content report | The reporter's account email | none | `moderation/emails.ts` `reporterReceipt`, `moderation/plugin.ts` |
| 12 | Content removed from your Atmyshelf account | The admin takes down a page or removes images | The content owner's account email | none (links to `/terms`) | `moderation/emails.ts` `ownerRemoval`, `moderation/plugin.ts` |
| 13 | About your report | The admin takes down or removes images for a reported target | The reporter's account email, or the email they gave when signed out | none | `moderation/emails.ts` `reporterDecision`, `moderation/plugin.ts` |

## How they are built

`sendAccountEmail(to, subject, text, html?)` in `backend/src/modules/auth/email.ts` posts to Resend's HTTP API. `renderEmail(content, siteUrl, locale)` in `backend/src/modules/auth/emailLayout.ts` turns `{ heading, paragraphs, button?, footnote? }` into `{ text, html }`; every input is a plain string and is HTML-escaped, so there is no raw-HTML input. `locale` sets `<html lang>` and the "Or paste this link…" line; the copy itself comes from the `email.*` and `waitlist.*` keys in `backend/src/i18n/messages/`. `text` is sent as the fallback part and carries the link on its own line.

The HTML is a table layout with inline styles, so mail clients that ignore `<style>` still show the light design. Dark mode is a `prefers-color-scheme: dark` block in `<head>` using class names, with `!important` over the inline defaults. The look is black and white on the app's paper background: black (light) or paper-white (dark) for the card border, top bar, button and links, with no accent colour. The background, surface and text tones come from the light and dark themes in `frontend/src/themes.css`. The header mark has a light and a dark `<img>`, one shown at a time. Both load from `<FRONTEND_URL>/email/mark.png` and `mark-dark.png`, so the images only show once the frontend that ships `frontend/public/email/` is deployed.

## Config

- `RESEND_API_KEY` and `AUTH_EMAIL_FROM` (a sender on a verified Resend domain).
- `FRONTEND_URL` must be HTTPS. It builds the links and the image URLs.
- `ALERT_EMAIL` for emails 8, 9 and 10. Without it the alerts are not sent.

Without the first three, `emailEnabled` is false: recovery and verification return 503, and the notification emails and waitlist confirmations are skipped.

## When sending fails

- Failures are logged without the address or link.
- Password-changed and account-deleted emails (4, 5, 6) are best effort. The change is not rolled back if the email fails.
- Verify and forgot-password emails (1, 2, 3) are not queued. The request that triggered them fails or is retried by the user after the one-minute cooldown.
- Waitlist confirmations (7) and the operator alerts (8, 9) are logged on failure. The signup is still kept.

## Adding an email

1. Add the subject and copy to both catalogs, take a `locale` from `localeOf(request)` captured before any background `deliver(...)`, call `renderEmail({ heading, paragraphs, button?, footnote? }, frontendUrl, locale)` and pass `mail.text` and `mail.html` to the sender. Inside `createAccountSecurity`, use `notify(to, subject, content, locale)`.
2. Keep the link in `button.url`; do not put URLs in paragraphs. Put "ignore this" and expiry sentences in `footnote`.
3. Add the row above and tests that assert the subject and the link in English and in Portuguese.

## Logo assets

`frontend/public/email/mark.png` and `mark-dark.png` are generated by `design/brand/render.mjs` (see `DESIGN.md`, Logos). Never edit the PNGs by hand.
