# Scripta Mobile

Expo / React Native client for the Scripta backend (Fastify, see `../backend`). Third client beside the Vite PWA in `../frontend`. Built per the plan in `../docs/history/2026-09-06-parallel-mobile-migration.md` — Task numbers below refer to it.

## Running

```bash
npm install                # from repo root (npm workspaces: backend, frontend, mobile, packages/*)
node scripts/dev-phone.mjs # from repo root
```

Idempotent — safe to re-run any time. Builds `@scripta/shared` if this worktree hasn't yet, seeds a dev account with a 24-book fixture library (`scripts/dev-account.mjs`) plus `fixture_alice/bob/charlie` (password `scripta123`) into `backend/data/dev/`, starts a real backend against that same directory in plain-http LAN mode, and starts Metro advertising on the LAN. Prints an `exp://<lan-ip>:8081` url — open that in Expo Go on a phone on the same Wi-Fi. Pass `--reset` to wipe `backend/data/dev/` and reseed from scratch; `LAN_IP=192.168.1.20 node scripts/dev-phone.mjs` overrides a wrong network-interface guess. `npm run dev:release` frees the ports when done.

That script exists because the manual version below has a trap: `dev-account.mjs` seeds `backend/data/dev/`, but a bare `npm run backend` serves `backend/data/*.sqlite` — a different database — so the seeded dev account 401s and the app just says it can't reach the server, with nothing pointing at why. Worth knowing about directly for troubleshooting, or to run each side by hand:

```bash
EXPO_PUBLIC_API_URL=http://<your-mac-lan-ip>:3000 npm run mobile
```

Local previews enable `EXPO_PUBLIC_DEV_AUTO_LOGIN=true`: after an invalid or missing session, a development build signs into the synthetic fixture account through `/auth/login`. Valid saved sessions remain in use; release builds never auto-login.

Backend must be up, serving the SAME database `dev-account.mjs` seeded — `node --import tsx scripts/dev-account.mjs` from the repo root prepares the dev account and enables auto-login in `mobile/.env.local`, but only a backend started with `devDataDirEnv()`'s overrides (see `scripts/devDataDir.mjs`) reads that same `backend/data/dev/` directory. Open in Expo Go by entering `exp://<lan-ip>:8081`. `EXPO_PUBLIC_API_URL` is validated at startup — the app refuses to boot with it unset or non-http(s).

## Testing on an emulator

A physical phone works (see above), but it locks its screen, can't be driven
headlessly, and is a single shared device across concurrent worktrees. For
anything scripted — an agent verifying a change, a quick "does this still
work" — an Android emulator has none of those problems: no lock screen, no
screen timeout, and `adb`/`uiautomator` drive it the same as a real device.

One-time setup (no `sudo`, ~3GB):

```bash
brew install openjdk
brew install --cask android-commandlinetools
export JAVA_HOME=/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=/opt/homebrew/share/android-commandlinetools PATH="$JAVA_HOME/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
yes | sdkmanager --licenses
sdkmanager platform-tools emulator platforms\;android-35 "system-images;android-35;google_apis;arm64-v8a"
```

Then, from the repo root, any time:

```bash
node scripts/dev-emulator.mjs
```

If the primary checkout's default ports are occupied, pass `--slot 1` to use
the next port set without stopping the existing process. Release that slot
with `npm run dev:release` after testing.

Idempotent — boots the `scripta-dev` AVD if it isn't running (creating it
first, on a machine that's never run this before), sideloads Expo Go if
it's missing or built for a different SDK major, builds `@scripta/shared`
if this worktree hasn't yet, seeds the dev data (below), starts the
backend and Metro if either isn't already up, and opens Expo Go pointed
at this worktree's servers. Safe to re-run any time — re-running while
everything is already up just re-launches Expo Go against the current
bundle. By default, re-running **preserves** whatever you did
in the app last time; pass `--reset` to wipe the seeded data back to its
initial state:

Metro here binds `127.0.0.1` only, closed to the LAN — the emulator
reaches it through the `adb reverse` tunnel this script also sets up, so
LAN advertisement buys nothing and only costs: every worktree's Metro
that DOES advertise shows up on every device's Expo Go home screen, which
is how a reload or crash reconnects the app to a different worktree's
bundler. `adb root` drops that tunnel (it restarts `adbd`); `npm run
dev:status` warns when it's gone and `npm run dev:tunnels` puts it back.
Physical-phone testing (above) still needs LAN and is unaffected.

```bash
node scripts/dev-emulator.mjs --reset
```

`--reset` deletes `backend/data/dev/` (every module's database and upload
directory for this workflow — there's no reliable per-user teardown, see
`scripts/devDataDir.mjs`'s own comment) before reseeding, so it also
affects anything you did as the fixture users below, not just the dev
account.

### One server, one database, four logins

`dev-emulator.mjs` starts a single real backend
(`backend/src/server.ts`, same as `npm run backend`) against a dedicated
`backend/data/dev/` directory, and seeds it with the following before that
server starts:

- A dedicated local-only dev account (`scripta-dev@local.test` /
  `scripta_dev`, seeded by `scripts/dev-account.mjs`) carrying a 24-book
  fixture library (`scripts/fixtures/library.json`) — two series, two
  collections, mixed read statuses, ratings and read dates on finished
  books, genres on every book, four highlights, and both a book-level and a
  series-level style override. It reads as a settled classics reader, so
  the shelf preset offers the reader card, a passage and Favourites. The
  Expo app auto-signs into this account on boot (dev builds only — see
  `src/core/devSession.ts`'s own comment; it never overwrites a real
  signed-in session).
- The three-user fixture (`backend/scripts/three-users.mjs --shared`,
  see its own `backend/scripts/three-users.md`) — `fixture_alice`,
  `fixture_bob`, `fixture_charlie`, password `scripta123` for all three —
  for exercising multi-user flows (shared libraries, murals, tier-list
  polls, Arena) against that same server and database. Sign into one of
  these manually in the app (or a second Expo Go session/device) alongside
  the auto-signed-in dev account.
- Every boot also runs `scripts/dev-editions.mjs` (The Hobbit and Dune
  with several editions, synopses and genres) and `scripts/dev-community.mjs`
  (published profiles, follows, alice's finished book, and a dev-account
  quiz that alice has played).

`library.json` and the three-user fixture reach an existing
`backend/data/dev/` only with `--reset`; the editions and community seeds
reach it on the next boot. Feed and participation rows leave Home 30 days
after they were seeded — `--reset` brings them back.

Without `--reset`, re-running preserves both the dev account's and the
fixture users' state, so testing progress across a session survives a
re-run; `--reset` wipes all of it back to each fixture's initial seed.

Every file this workflow touches (`backend/.env`, `backend/data/dev/`,
`mobile/.env.local`) is gitignored and worktree-local — it never touches
your own `backend/data/*.sqlite`. If something is already listening on
the slot's backend port, both `dev-emulator.mjs` and `scripts/dev-
phone.mjs` just adopt it as this workflow's own server rather than
re-verifying who it is — true as long as it was started by one of these
two scripts to begin with; starting a backend any other way on the same
port (a bare `npm run backend` in this worktree) leaves something a
re-run will wrongly trust. `npm run dev:release` first if in doubt.
`scripts/dev-phone.mjs` runs this exact same seeding against the exact
same directory for a physical phone over LAN instead of an emulator over
adb — see "Running" above.

## Layout

- `src/core/` — config (validated API URL), token store (refresh token in `expo-secure-store`, access token in memory only), API client, `AuthProvider` (cold-start refresh).
- `src/app/` — Expo Router file routes. `(public)/` unauthenticated (login), `(app)/` auth-guarded tab shell (Home, Library, Search, Games, You). The guard redirects to login when no session.
- Public share, arena, and ballot routes are outside the authenticated `(app)` group. Dashboard URLs redirect into guarded native screens.

## Route adaptations

The web route tree has a native equivalent. The native tab shell uses shorter internal paths while incoming web links keep working through redirects.

| Web route | Native destination |
|---|---|
| `/dashboard` | Home tab `/` |
| `/dashboard/series`, `/dashboard/collections`, `/dashboard/style` | Library tab views |
| `/dashboard/gallery`, `/dashboard/murals` | `/gallery`, `/murals`, reached from the You tab |
| `/dashboard/settings` | You tab `/you`, which holds the settings |
| `/dashboard/arena` | Games tab `/my-arena` |
| `/dashboard/arena/tierlist/:id`, `/dashboard/arena/:id/seed` | Guarded native editor routes |
| `/welcome-avatar` | Native skippable avatar onboarding |
| `/oauth-success`, `/oauth-redirect` | Native OAuth returns on the verified App Link `https://atmyshelf.com/oauth-redirect` (the web fallback page at that path offers a "Return to the app" tap); socials connect returns the same way on `https://atmyshelf.com/socials-redirect`; `+native-intent` keeps both returns from navigating while the app is open and sends a cold start to `/` |

`/daily`, `/arena`, `/arena/:id`, `/vote/:code`, `/play/:code`, `/shared/library/:token`, `/shared/murals/:token`, and `/shared/cards/:token` remain public and never pass through the app auth guard.

## Conventions

- Import accepts Kobo SQLite, `library.json`, Goodreads, StoryGraph, Calibre CSV catalogs, LibraryThing TSV exports, BookWyrm book-list CSVs and spreadsheet CSVs. CSV files use the backend preview endpoint and shared parsers; confirm the preview to merge/save. **Save CSV template** in the import screen opens the system share sheet for saving a spreadsheet template. Title and Author are required; optional blank fields preserve existing data. Status is `to-read`, `reading` or `read`, ratings are 0–5, dates are `YYYY-MM-DD`, and ISBNs should be stored as text. Calibre standard metadata is supported; custom reading-status columns are not inferred.

- One React version across the workspace: root `package.json` `overrides` pins `react`/`react-dom` to Expo SDK 58's exact version, and `frontend` declares the same. Do not widen either range without checking the other — two React copies in one Metro bundle fail with "Invalid hook call".
- No `metro.config.js`: `@expo/metro-config` auto-detects the npm workspace root.
- Shared logic goes in `@scripta/shared` (`packages/shared`, compiled `dist`), never duplicated between clients. Wave 1 fills it.
- Commands: `npm run typecheck --workspace mobile` (CI runs typecheck + `expo-doctor`).

### Mural editing

Long-press a block to drag it. Reanimated keeps drag positioning and collision previews on the UI thread. Neighboring blocks animate into place with a small snap buffer to avoid repeated rearrangement around a row boundary. Downward dragging switches order as soon as the dragged block enters the next row, even when the next block is tall. Side-by-side blocks swap left/right at half overlap of the narrower block when both fit in the row, preserving each block's dimensions and the rows below. Intervening blocks shift sideways to keep the row together when widths differ. Small vertical drift still permits a horizontal swap. Blocks keep their size while dragging, use the standard 8pt gutter, and stay anchored through release and interrupted settling. The scroll area grows by whole rows rather than resizing every animation frame. Every selected block moves as a single native layer and stays within the canvas bounds. Edge scrolling eases into its speed while accounting for the scroll offset. The dragged block fades to 75% of its usual opacity while neighbors preview the shared `moveMuralBlock()` collision cascade and vertical compaction; blocks pack upward in their columns, closing empty rows on load and after edits. Selected blocks have a single-row floating toolbar: Edit opens Content/Style/Size tabs, More opens an action sheet named for the block type, and Done deselects. The action sheet uses full-row touch targets for Move to top and Duplicate, with Delete separated and shown in red text. Width and height expansion live in the Size tab alongside their steppers; labels change from Expand to Restore when active. Move to top keeps the block’s size and column, rearranges affected blocks, scrolls to the top and supports Undo. Every toolbar action is a full-width native press target, without native popup wrappers in the dock. The size tab uses full-width steppers. The editing sheet fits the safe screen area with a maximum height of 640pt; its preview scales with the available space and hides on short screens, at large text sizes or while the keyboard is shown. Save is labelled Save, Saving… or Saved, and Done only deselects the block. Independent width and height toggles fill free space in both directions until another block, the mural's horizontal edges or the visible top/bottom above the action bar. Toggling again restores the original position and size, remembered in `expandedFrom` after saving. Manual resizing clears only the resized axis's toggle and rearranges affected neighbors, so shrinking and growing remain reversible. Editing controls hide during dragging and return on release or cancellation. The block toolbar and Undo also hide during mural scrolling, including momentum, and return when scrolling stops without clearing the selected block or changing the canvas layout. Undo restores the full block snapshot, including every shifted block and expansion state. Edits and undo remain local until Save.

### Home

Home shows “Your reading circle”: followed readers’ publications, reading activity and murals. The bell in the header carries an unread badge. It opens the Activity screen: new followers (with Follow back), plays of your games, and winners from tournaments you joined. Seeing that screen marks them seen, which also clears the Home tab badge. Own reading/progress and next-book widgets no longer occupy Home. Posts use theme tokens, inset separators and aligned actions.

Above the feed, a card announces a prize win from the last 14 days (`GET /awards/recent`, no sign-in needed). A book prize shows the winner's cover, "Title · Author" and, for a book you hold, whether you've read it, are reading it or have it on your to-read shelf, else how many nominees you hold. An author prize (Nobel, Camões) shows the honoree and how many of their books you hold, and opens Search. Tapping a book prize opens the winner's page. Dismissing a card is stored per device as `awardDismissed:<prize>:<year>` and reveals the next announcement. A failed request hides the card.

Real activity posts support likes, comments and native sharing. Tier-list publications show their book pool; new ranking events show the reader’s actual mini tiers. Quizzes, tournaments and murals have content previews and direct actions. Tap a reader to open their profile, use Want to read without changing an existing book’s reading status, and bookmark games or murals into Home’s Saved sheet. Comments and saved content use Expo UI sheets with pagination and retry states.

### Reader suggestions

Suggestions on Search → People and Home → People are `SuggestionCard`s: a narrow carousel on Search and a wide list on Home. Each shows the reader's visitor card (from `readerCard`) beside up to three shared covers on a shelf, then avatar, name, reader glyph and the overlap reason, with Follow. Private readers show covers only, with no Follow.

### Adding books

Library → Add opens a native chooser with Search by title and Scan barcode. Search opens the Add a book sheet; Scan barcode opens it with the rear camera active and searches the detected ISBN through the same catalog lookup. The sheet opens with a Search card (search box, a scan button and a search button, then results); tapping a result, or a search with exactly one result, fills Title, Author, Total pages, Genre, ISBN and Publisher and the cover preview, and folds the card to a line naming the book. Tapping the card header opens it again with the query and results kept. Below it: a 2:3 cover preview with Find cover (the same cover candidates as the book page, needs a title or ISBN) and Upload (photo library to the You → Gallery), Title and Author (required), Format (Hardcopy, Ebook, Audiobook, Other; default Hardcopy), optional Total pages, Genre chips with an + Add list, Add as (Reading, To read, Finished; default Reading) and a folded More details with ISBN and Publisher (opened by a scan). Add to library is pinned under the form. A cover chosen by hand survives a later result pick or scan; a cover that only came from a search result is a preview and is not saved on the book. A photo uploaded from the sheet that does not end up as the saved book's cover is deleted from the gallery when it is replaced, and when the sheet is closed, backed out of or swiped away without adding (including during a save that fails); a failed delete shows a toast. Genres the reader edits are saved without the catalog tag so a catalog refresh never overwrites them. The first book barcode stops scanning and fills the form when an edition is found. Other product barcodes are ignored. Camera access is requested when scanning starts; denied access leaves manual entry available, with an Open Settings action when permission cannot be requested again. Leaving the screen or backgrounding the app stops scanning.

`expo-camera` works in Expo Go. Existing standalone builds need a new native release before they can use this module; an OTA update alone cannot add it.

### Series

Search and Add Book results and the book page show a book's series or collection under its title, such as "Name · 3". On the book page, signed in and inside the tabs, the line is a link that returns the Search tab to its own screen with the series name as the query and runs it, replacing any query already there. From the Search tab that is `router.dismissTo`; from another tab it is `router.navigate` with `pop`, so a book page parked above Search is dropped and there is never a second Search screen (it would lose the scan receiver). Signed out, or on a public page above the tabs, the line is plain text.

### Account access

The shared Input supports password visibility and field hints. Login/signup validate fields before submission, preserve autofill, scroll above the keyboard, and prevent competing sign-in attempts. Sessions continue to use SecureStore and remain signed in by default.

`/forgot-password` requests a recovery email; the link completes recovery on the HTTPS web client. The You tab's "Account and security" row opens `/account-security` for password changes, email verification, and correction. Existing accounts remain usable while unverified. Sign-in destinations survive username and avatar onboarding.

Google sign-in returns on the App Link `https://atmyshelf.com/oauth-redirect`, so the backend's `MOBILE_OAUTH_REDIRECT_ALLOWLIST` must contain exactly that string for this build. iOS cannot use an https callback with ASWebAuthenticationSession before iOS 17.4 and the site has no AASA file, which is fine while the app ships on Android only. Its fallback button is an `intent://` link with the app's package, because Chrome keeps a same-host https tap in the browser. The socials connect return on `https://atmyshelf.com/socials-redirect` uses the same filter and `+native-intent` handling. Expo Go can't exercise Google sign-in: only a development or release build carries the intent filter that claims the App Link.

### The Daily Chapter

`/daily` is public and opens from Home or sign-in. Five questions are shared with the website's official UTC edition. Guest identities and answer drafts use AsyncStorage; scores and theme history are server-graded and stored. Signing in attaches unclaimed guest results without replacing an account result. Editorial review and scheduling live in the web editor at `/admin/daily-chapter`.
