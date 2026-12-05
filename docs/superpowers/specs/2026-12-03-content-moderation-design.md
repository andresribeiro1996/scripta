# Content reporting, takedown and blocking — design

2026-12-03

## Why

Users can upload images (gallery images on murals, avatars) and write text that other people see, often anonymously through share links. Nothing lets a viewer report any of it, and the owner has no way to take someone else's content down.

The owner wants this for three reasons:
- **Google Play's user-generated content policy:** in-app reporting, and action on what is reported.
- **Apple App Store guideline 1.2.** iOS is coming. Apple also requires the ability to block abusive users.
- **The EU Digital Services Act**, as a hosting service in Portugal:
  - Article 16 requires a notice mechanism anyone can use.
  - Article 17 requires a statement of reasons to the owner when their content is removed.

Known CSAM is handled separately by Cloudflare's CSAM Scanning Tool on `images.atmyshelf.com`. That is a dashboard toggle the owner switches on, and it is not part of this work.

Success means:
- Anyone viewing someone else's page, signed in or not, can report it in a few taps.
- The owner gets an email, opens a Moderation tab on the web, and takes the page down or dismisses the report in one action.
- The content's owner gets an email saying what was removed and why.
- A signed-in user can block another user, after which neither sees the other in community.

## Goals

### Reporting

- **Pages.** A Report action on every page that shows one user's content to someone else:

  | Target | Where it's seen |
  |---|---|
  | `mural` | shared mural link (`/shared/murals/:token`), and the published mural on a community profile |
  | `profile` | community profile (`/community/u/:username`): username, avatar, published mural |
  | `tierlist` | tier list voting page and public directory |
  | `quiz` | quiz play page |
  | `tournament` | arena tournament page |
  | `card` | shared reader card link |
  | `library` | shared library link |

- **Comments.** A Report action on each activity comment written by someone other than the viewer.
- **Both platforms.** Report appears on web *and* mobile, on every screen that shows one of these targets owned by someone else. That includes the mobile tier-list, quiz, tournament, card and mural screens reached from community and the feed, and the shared-link screens. Store review checks the app, not the site.
- **How a report names its target** (my call):
  - The client sends what its URL carries: a share token (mural, card, library), a code or id (tier list, quiz, tournament), a username (profile) or a comment id.
  - At submit time the server resolves it to a stable target id, owner id, owner username and title, and stores those.
  - A token or code that no longer resolves gets a 404, and nothing is stored.
  - The target is the row the page shows. A promoted tier-list copy is reported and taken down as that copy, owned by its `owner_user_id`.
- **One open report per reporter per target** (my call). A repeat from the same account, or from the same IP when signed out, returns success without adding a row.
- **Anyone can report**, signed in or not. The pages most likely to carry abuse are the anonymous share links.
- **The report form:**
  - A reason, required: sexual content / harassment or hate / illegal content / other.
  - An optional note, up to 1000 characters.
  - An optional email address, shown only to signed-out reporters. Signed-in reporters are identified by their account.
  - A thank-you state after sending.
- **Rate limit:** 10 reports per hour per key, using the existing `rateLimitKey` pattern (`reports/routes.ts:45`). The key is the account for signed-in users and the IP address otherwise.
- **Owner alert:** each report emails the owner through the existing `alertOwner` (`app.ts`). The email links to the Moderation tab.

### Takedown (web admin only)

- **A Moderation tab** in the admin area (`frontend/src/lib/areas.ts`), next to Inbox.
- **It lists open reports**, newest first. Each shows:
  - the target, with a link that opens it
  - the target's owner
  - the reason and note
  - when it was reported
  - how many other open reports point at the same target
- **Three actions per report.** Each of the two removal actions takes a short reason from the admin, which goes to the content's owner.
  - **Dismiss.** Resolves the report with no change to content.
  - **Remove images.** The admin ticks the offending images. The page stays up, and each image is replaced by a default.
  - **Take down the page.** For problems in the user's own text.
- **Taking down the page or removing images resolves every open report on the same target.**
- **Remove images, the default for image problems.** Only murals and profiles carry uploaded images. Tier lists, quizzes, tournaments, cards and libraries show catalog book covers.

  | Image | Removal | What shows instead |
  |---|---|---|
  | mural block image (gallery) | delete the blob and gallery row, as the owner's own delete does | a neutral "image removed" placeholder tile in that block |
  | mural cover (gallery) | same, and clear the mural's `cover_image_id` | the mural's default cover, as when none was chosen |
  | avatar | delete it: new admin-side removal in auth, mirroring `DELETE /auth/avatar` | the default avatar, as for users who never set one |
  | catalog book cover on any page | the existing admin "Reject cover" item in the book screen's menu (`POST /books/cover/reject`). The admin opens the book and uses it; no new code. | the default book cover, everywhere that book appears |

  - **Murals handle deleted images on the server.** Mural blocks hold `imageId`s, the public payload builds image URLs without checking them (`murals/domain/publicPayload.ts:58`), and only the owner's client scrubs deleted ids. So the payload must map a gallery id whose row is gone to "removed", and web and mobile render the placeholder tile for it.
  - **Images are deleted, never just hidden.** `/gallery/:id/file` answers with a cacheable 301 to the public R2 URL, so only deleting the blob takes an image off the web.
  - **Then Cloudflare's cache is purged.** Images are served with a one-year immutable cache header, so a deleted blob keeps being served from Cloudflare's edge until purged.
    - After deleting, the backend asks Cloudflare to purge the image's public URL and its `/gallery/:id/file` or `/auth/avatar/:id/file` redirect (owner's choice: automatic, not manual).
    - It uses a token limited to cache purge on the zone (`CLOUDFLARE_PURGE_TOKEN`, `CLOUDFLARE_ZONE_ID`).
    - If the purge fails or isn't configured, the removal still stands, and the Moderation tab warns and lists the URLs to purge by hand.
- **Take down the page, for problems in the user's own text:**

  | Target | Action |
  |---|---|
  | `mural` | unshare it, with the existing `murals` `unshare` |
  | `profile` | unpublish it, as `DELETE /community/profile/publish` does |
  | `tierlist`, `quiz`, `tournament` | delete it, through the module's existing delete. These have no unpublish, because their public code or id is set once and never rotated. The admin sees a warning that votes and results go with it. |
  | `card` | revoke that card's share token |
  | `library` | revoke that library share |
  | `comment` | delete it |
- **Statement of reasons.** After a takedown, the content's owner gets an email through the existing Resend sender. It says what was removed (target type and its name or title), the reason the admin wrote, the rule it broke (a link to `/terms`), and that they can reply to the contact address to contest it. It is written in the owner's saved locale (`users.locale`), or English when that is unset.
- **Notifying the owner is best effort, never a precondition** (my call).
  - DSA Article 17 applies where the owner's contact details are known, and some aren't: comment authors, profiles published before verify-to-share, and email turned off locally.
  - The takedown always goes through.
  - The record stores whether the owner was notified, and the Moderation tab shows "owner not notified" when they weren't.
- **Reporter emails** (my call, from DSA Article 16(4)–(5)).
  - When an email is known, the reporter gets a short decision (removed, or no action) once the report is resolved. The email is the reporter's account email, or the one a signed-out reporter typed.
  - Signed-in reporters also get a short receipt email once the report is stored. A signed-out reporter's typed address gets no receipt; the on-screen thank-you is the confirmation. Otherwise anyone could make the app email arbitrary addresses, 10 an hour per IP.
  - Locale: the account's, or for signed-out reporters the request locale at submit time, stored on the report.
  - Best effort, as above.
- **Content that disappears before review** (my call). If the owner deletes the target, or their account, while a report is open, the report stays open. The tab shows it as "no longer exists", Take down is disabled, and the admin dismisses it.
- **Every report keeps its record:**
  - the target type and id
  - the owner's id and username
  - the target's name or title at report time
  - the reason, the note, and the reporter (id or email)
  - the status: `open`, `actioned` or `dismissed`
  - the action taken and the admin's reason
  - the resolution time

### Blocking (signed-in users)

- **Where users block:**
  - A Block action next to Report on a community profile and on another user's comment, on web and mobile.
  - A "Blocked people" list in Settings (web and mobile), with Unblock. This is the only way back to a blocked user, because their profile disappears for you.
- **Blocking works in both directions.** For both users, the other disappears from:
  - the feed
  - Discover and people search
  - comments and likes
  - community profile pages, including the published mural, tier lists, quizzes and tournaments listed there. Opening the profile directly answers not found.
- **Blocking also:**
  - removes any follow between the two, in either direction
  - prevents following, commenting on or liking each other's activity until unblocked
- **The blocked user is not told.**
- **How far a block reaches** (my call):
  - The browse surface for games is community Discover, which blocking already filters. `GET /tierlists/public` is left alone: no web or mobile client calls it.
  - Direct links still open: a vote code, a quiz code, a tournament id, a share link. Blocking hides people from browsing; it doesn't break links.
  - The admin's Moderation tab ignores blocks.

### Terms and privacy

- **`/terms` gets a "Reporting content" section** covering:
  - how to report: the in-app Report action, or email to the existing `LEGAL_CONTACT` for people who can't use it
  - what happens on removal: an email with the reason
  - how to contest a removal: reply to that email
- **The privacy page covers:**
  - content reports, and what they store (the reporter's account or optional email, and the note)
  - blocks

## Non-goals

- Suspending or banning accounts. A repeat offender's account is deleted by hand.
- A formal appeals system. DSA Article 20 internal complaint handling applies to online platforms, and micro and small enterprises are exempt. Replying to the removal email is the route.
- Automated screening of images or text: an NSFW classifier, Jev, SafeSearch. See "Open after this" for Apple's filtering requirement.
- A moderation screen on mobile. The alert email links to the web tab.
- Reporting or blocking from anonymous vote and play flows (tier-list votes, quizzes, arena voting). Reporting the page itself covers their content.
- Per-item reports inside a page: one image, one caption, one tier label. Comments are the one exception.
- Blocking that hides anonymous share links. A link has no identity to filter on.
- Changes to bug reports and ideas.

## Anti-goals

- **Any automatic takedown** (owner's rule). A report only stores a row and sends an email. No number of reports, no reason and no reporter ever hides, unshares, deletes or replaces anything on its own. Every removal is a human admin action in the Moderation tab, so a group of people mass-reporting someone can't knock their content down.
- A report path that needs an account to see abuse on a share link.
- A takedown that leaves the offending image reachable at its public URL.
- Losing the record of a takedown when the reporter or the owner later deletes their account.
- A reporter or blocker revealed to the person they reported or blocked.
- Bug-report code learning about content reports.

## Constraints

- **Repo rules:**
  - Minimum code, reuse before new code.
  - No swallowed errors.
  - Each module owns its own SQLite file.
  - Shared client logic goes in `@scripta/shared`.
- **Admin is `ADMIN_USER_ID`** (`env.ts:139`). The check is currently copied in three places (`books/booksService.ts:599`, `reports/routes.ts:33`, `quizzes/plugin.ts:43`). The new module needs it too.
- **Email:**
  - Sending is off unless `FRONTEND_URL` is https (`auth/email.ts:3`).
  - `alertOwner` is undefined when email or `ALERT_EMAIL` is missing.
  - Both must degrade the way bug reports do: the report is still stored.
- **Mural blocks reference gallery images by `imageId`.** The public payload builds image URLs without checking the image still exists (`murals/domain/publicPayload.ts:58`). Scrubbing deleted images from murals happens only in the owner's client (`scrubImageFromMurals`). After an admin image delete, an unshared mural still holds the dead id until the owner's client next scrubs.
- **Deletions:**
  - Deleting an account calls each module's `delete…UserData`.
  - The moderation module must keep report records through that. Null the reporter id, and keep the owner id and username snapshot.
  - It must delete the user's blocks.

## Approaches

1. **Extend bug reports.** Add a `content` kind to `bug_reports` with target fields and an action record, and list content reports in the existing Inbox. This reuses the submit route, alert and inbox page. But that table is bug-shaped (platform, OS, runtime, screenshot), and its submit route needs sign-in, so anonymous reports need a second route anyway. Its account deletion erases a user's reports, which would destroy takedown records. The bug code would fill with content-only branches.
2. **New `moderation` backend module** with its own table and routes, a Moderation admin tab, and takedowns that call each module's existing unshare, unpublish and delete operations. Reuses `alertOwner`, the Resend sender and the admin page pattern. **Chosen.** Without approach 1's special cases the code size is about the same. Takedown records stay separate from the bug tracker and survive account deletion on their own terms.
3. **A plain "email us" link, no backend.** Dropped. Play and Apple want in-app reporting, and there would be no record of takedowns.

Blocking lives in the community module under every approach, because it already owns follows, comments, likes, the feed, Discover and profiles.

## Decided

- Reportable targets: whole pages plus activity comments (owner's choice of option A, plus comments).
- Anyone can report. Signed-out reporters may leave an email.
- Takedown is web-only, triggered from an email alert.
- An image problem removes the image and shows a default in its place; the page stays up (owner's call). Catalog covers go through the existing cover reject. Page takedowns, as tabled above, are for problems in the user's own text. Images are deleted, not hidden.
- The statement-of-reasons email goes to the owner on every takedown.
- No suspension and no formal appeals.
- Blocking ships now, because iOS is coming. It is mutual invisibility in community, removes follows, and is unblockable from a Settings list.
- A new `moderation` module (approach 2).

## Left to the builder

- **Table, column and route names.** Whether reports and blocks get their own SQLite files: the moderation module does; blocks live in the community DB.
- **How the moderation module reaches other modules for takedowns.** Follow the existing ports-and-public-API pattern, e.g. `getCommunityPublicApi()`. Add an owner-less admin variant where a module's operation is owner-scoped today.
- **Whether to extract the copied `ADMIN_USER_ID` check** into one shared helper while adding the fourth use.
- **Where a blocked-user filter is applied in community queries.** One `hiddenUserIds(viewerId)` set used everywhere is the intent; the builder finds every read of another user's content.
- **The exact report-sheet and block-confirmation UI** on web and mobile, following existing sheet and menu patterns. Where Report sits on each page.
- **The look of the "image removed" placeholder tile**, matching the existing mural block styles.
- **Copy for the report form, alert email, removal email, Terms section and privacy text.** pt-PT strings are needed alongside en (`backend/src/i18n/messages`, and the clients' message files).

## Open after this

- **Apple guideline 1.2 also asks for "a method for filtering objectionable material from being posted".** Reporting and blocking don't cover that. Before the iOS submission, a separate piece of work should add screening at the moment content goes public: when a mural is shared, a profile is published or an avatar is set. Google SafeSearch is the candidate today; Jev once its image support leaves preview.
- **The owner switches on Cloudflare's CSAM Scanning Tool** for the zone serving `images.atmyshelf.com`.
