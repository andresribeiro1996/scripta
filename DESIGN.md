# Atmyshelf Design System

Local mirror of the live [Atmyshelf Design System](https://claude.ai/artifact/3X65LF3q7Tc4pqEHmReyp6) artifact, for agents (Codex, opencode/GLM) that can't reach a Claude artifact. Claude Code should prefer reading the artifact directly when available, since it has live component previews; this file exists so every agent has the same values.

**Keeping this in sync**: the artifact is the source of truth. When tokens or components change there, ask Claude Code to regenerate this file from it. This file will drift if edited independently of the artifact.

Extracted from real app source (`packages/shared/src/themes/palettes.ts` and the component files cited per section) — not invented. One theme registry, `packages/shared/src/themes/palettes.ts`, read directly by mobile and by web through `frontend/src/themes.css`, which `npm run themes --workspace frontend` generates from it (a web test fails if it goes stale). The product is Atmyshelf; "Scripta" survives only in package names and the design system's bundle global.

## Color

| Token | Light | Dark | Usage |
|---|---|---|---|
| `bg` | `#f2f0ec` | `#141210` | Page background |
| `surface` | `#ffffff` | `#2a2724` | Cards, sheets, dialogs, inputs |
| `surface-hover` | `#f7f5f1` | `#333029` | Hover/press state (mobile: `surfacePressed`) |
| `text` | `#201e1c` | `#ece8e3` | Primary text (14.6:1 / 15.3:1 on bg) |
| `text-dim` | `#6b6560` | `#a8a199` | Secondary/caption text (5.05:1+ on bg) |
| `border` | `#ddd8d0` | `#45403a` | Hairlines only — deliberately low-contrast (~1.25–1.8:1), never the sole signal for an interactive edge |
| `accent` | `#97532d` | `#e08a52` | Primary action fill, focus ring, active tab, link underlines. Accent *text* is 5.14:1 / 7.05:1 on bg; small links are still `text` with an accent underline. One accent button per view |
| `accent-soft` | `#f1e2d8` | `#3a2c22` | Accent chip/badge bg (e.g. "Coming soon", avatar initials) — `accent` text on it 4.63:1 / 5.07:1 |
| `accent-fill` | `#e0ccbf` | `#593b26` | Mobile only: selected fill that must outrank a border (`text` on it 10.7:1 / 8.3:1) |
| `danger` | `#ae412e` | `#e08072` | Destructive actions, field error text/border |
| `danger-soft` | `#f6dfda` | `#3a2420` | Error banner bg — `danger` text on it 4.59:1 / 5.16:1 |
| `success` | `#47713c` | `#8fbf7f` | The one "done"/positive state (e.g. finished tournament) — use sparingly |
| `success-soft` | `#e4efdf` | `#262f21` | Success chip bg, paired with `success` text |
| `info` | `#285f7a` | `#7fb8d4` | Running with nothing asked of you (tournament in progress) — never an action colour |
| `info-soft` | `#dcebf2` | `#1f2d33` | Info chip bg, paired with `info` text |
| `reference` | `#6b4f8f` | `#b9a3d6` | Kept permanently as the canonical result (promoted tier list) — distinct from merely finished |
| `reference-soft` | `#ebe4f3` | `#2c2536` | Reference chip bg, paired with `reference` text |
| `scrim` | `rgba(32,30,28,.48)` | `rgba(0,0,0,.64)` | Modal/sheet backdrop |
| `on-accent` | `#ffffff` | `#141210` | Text on filled `accent` (5.85:1 / 7.05:1) |
| `on-danger` | `#ffffff` | `#141210` | Text on filled `danger` |
| `image-caption-scrim` | `rgba(10,8,6,.6)` | *(same)* | Caption bar over a mural photo — deliberately identical in both themes; pairs with hardcoded white text |

### Themes

The table above is the default Light/Dark pair. The registry defines eleven themes with the same tokens: Light, Sepia, Rosé and Newsprint use the light scheme; Dark, Midnight, Forest, Matrix, Synthwave, Seventies and Oxblood use the dark scheme. Settings → Appearance picks one, or System (Light or Dark from the OS). The choice is cached per device under `theme` and synced through `GET`/`PUT /auth/appearance` while signed in (it syncs theme and both fonts); the account wins. Every theme passes the AA pairs in `packages/shared/src/themes/themes.test.ts`. Dark-scheme themes get the reversed reader-card print and Tailwind's `dark:` variant. Text on an `accent` or `danger` fill is always `on-accent` / `on-danger`, never white. Matrix, Synthwave, Seventies, Newsprint and Oxblood also carry decor (`packages/shared/src/themes/decor.ts`): flat motifs pinned to a corner or edge, behind the content, never above 0.25 opacity. Matrix has a glyph fall at the top right, Synthwave a sliced sun and horizon grid at the bottom, Seventies a triple-stripe arc at the top right, Newsprint a double rule along the top edge and a halftone corner, and Oxblood a gilt double frame with corner diamonds. Decor has no preference of its own; a plain theme is how you get none.

### Typography

Two slots, both set per theme and overridable in Settings → Appearance: **display** (web `h1`–`h3` and the `font-display` utility; mobile text of 18pt and up or with `display`) and **text** (everything else, including inputs and buttons). The catalog lives in `packages/shared/src/themes/fonts.ts`; files are bundled (`frontend/public/fonts`, `mobile/assets/fonts`, licences alongside (SIL OFL; Apache-2.0 for Special Elite)). Defaults: Light, Dark and Midnight Playfair / System; Sepia Literata / Literata; Rosé and Forest Fraunces / System; Matrix VT323 / JetBrains Mono; Synthwave Orbitron / System; Seventies Righteous / System; Newsprint Special Elite / Literata; Oxblood Cormorant Garamond / Literata. Text with its own font (book-card and mural styles) keeps it. The choice syncs with the theme through `/auth/appearance`.

### Tier-rank colors (not theme tokens — per-tierlist mutable data, default presets)

`tier-s #c9482f` · `tier-a #d98a3d` · `tier-b #c9a53d` · `tier-c #5c9e5c` · `tier-d #4a7fc9` (the one blue in the palette) · `tier-grey #8a8580` (neutral/catch-all preset). Never alias these to `accent`/`danger`/`success` even where a hue is close — rank and state are different meanings.

## Type

In-app `h1`–`h3` (web) and mobile text 18pt and up (or with `display`) render in the theme's **display** font; body copy, buttons and inputs render in the theme's **text** font — see the Typography section above for the catalog, defaults, and how the choice is picked and synced.

Three self-hosted, Latin-subset fonts also exist separately for book-cover title/author overlay text and mural blocks, one of 6 user-selectable options (`CardFontFamily`/`BlockFontFamily`): `Playfair Display`, `Inter`, `JetBrains Mono` (files under `frontend/public/fonts/`), plus 3 unstyled system stacks — card and mural styles keep whichever of these they set for themselves, regardless of the theme's display/text choice. `Playfair Display` and `JetBrains Mono` share their font-family name with the theme catalog above: Playfair ships a 700 face for headings while the 400 face stays for card styles, and JetBrains Mono ships both 400 and 700, so a bold card/block title in either now renders the real bundled face rather than synthesized bold; `Inter` stays single-weight and still relies on `font-synthesis` for bold.

Sentence case throughout; no uppercase eyebrow labels.

App text scale (mobile named, web uses the equivalent Tailwind size):

| Style | Size/Line | Weight | Usage |
|---|---|---|---|
| `caption` | 12/16 | 400 | Helper/error text. Web: `text-xs` |
| `body` | 14/20 | 400 | Default body copy. Web: `text-sm` |
| `body-strong` | 14/20 | 700 | Labels, row titles, button text — web uses `font-semibold` (the single most-used weight, 190+ sites); mobile uses `typography.strong` (700) |
| `input` | 16/22 | 400 | Field text, mobile only (16px avoids iOS auto-zoom). Web: `text-base` |
| `title` | 18/24 | 700 | Sheet/dialog headers. Web: `text-lg/xl` |
| `heading` | 24/30 | 700 | Screen headings. Web: `text-2xl/3xl` |

## Spacing (4px base unit)

`space-0` 0 · `space-xs` 4 · `space-sm` 8 (most common) · `space-md` 12 · `space-lg` 16 (card padding, button padding) · `space-xl` 20 (sheet padding) · `space-2xl` 24 · `space-3xl` 32 · `space-4xl` 48 (rare). `minimumTouchTarget` = 44px, hard floor for any tappable control.

## Radius

`radius-sm` 6 · `radius-md` 8 (default: buttons/inputs/toasts) · `radius-lg` 12 (dialogs) · `radius-xl` 16 (sheets' top corners, default book-cover radius) · `radius-full` 999 (pills, icon buttons, FAB, badges).

## Shadow

Used sparingly — surfaces are normally separated by `border`, not shadow.
- `shadow-overlay`: `0 20px 25px -5px rgb(0 0 0/.1), 0 8px 10px -6px rgb(0 0 0/.1)` — web dialogs/sheets only.
- `shadow-fab`: `0 4px 8px rgb(0 0 0/.3)` — mobile FAB only, the one elevated control on mobile.
- `shadow-cover`: `0 1px 2px rgb(32 30 28/.2), 0 12px 24px -12px rgb(32 30 28/.5)` light, `0 1px 2px rgb(0 0 0/.6), 0 14px 28px -12px rgb(0 0 0/.9)` dark — web book covers (`BookCover`) only.

## Iconography

No bundled icon library, by design:
- **Mobile**: native glyphs via `expo-symbols` (SF Symbols/Material Symbols), addressed by a shared `IconName` vocabulary.
- **Web**: hand-authored inline SVG — `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth` 1.9–2, round caps/joins. Nav icons 18–22px, toolbar icons 16–18px.

## Layout

Pages sit in one of three widths, centred, with gutters outside the width (16px, 24px from `sm`, 32px from `lg`): **wide** 1440px, **default** 1200px, **narrow** 760px. Library, Series, Collections, Gallery and shared libraries use the owner's content-width preference (`contentMaxWidth`, 800–1800px, default **1600px**) for their body in place of the wide width. The tabs of one area share one width, so switching tab never moves the page edge. Book grid: CSS Grid `repeat(auto-fill, minmax(cardFloor,1fr))`, `space-lg` gap, phone-width override guarantees 3 columns. No custom breakpoints — stock Tailwind v4 defaults (`sm` = 640px, `lg` = 1024px).

### The frame

Navigation comes from one map, `frontend/src/lib/areas.ts`. `AREAS` lists Home, Library, Murals, Games, Reader card, Community, Settings and Admin, each with its `to` and its tabs. `NAV_AREAS` is all but Admin (the More drawer), `TOP_BAR_AREAS` drops Settings too (it lives in the account menu), `footerAreas(isAdmin)` adds Admin for admins, and `BOTTOM_BAR_AREAS` (Home, Library, Murals, Games) is the phone bottom bar, with the rest behind "More". `areaIdForPath` finds the active area, `activeTabTo` the active tab, and `backTo(kind)` the back link for a detail page (tierlist, quiz, tournament, mural, book, profile).

`SessionLayout` picks `DashboardLayout` when the session has a username and `PublicLayout` otherwise. Both render `TopBar` (`components/page/TopBar.tsx`): a 64px bar with a hairline under it, `bg` at 88% with a backdrop blur (solid under `prefers-reduced-transparency`), the brand lockup at the left, the areas as pills (`accent-soft` / `accent` when active, a Home badge) and, at the right, the `AccountMenu` (avatar, My shelf, Settings, Admin, Log out). From `lg` it is sticky. Below `lg` Dashboard hides it and shows the bottom bar and the More drawer instead; Public keeps it at every width, with Log in or Open my library at the right and no areas. Dashboard also provides the outlet context `setNavHidden` for full-screen editors. The bar's first focus stop is a "Skip to content" link to `#content`.

`--app-top` is 0 below `lg` and 4rem from `lg`; `scroll-padding-top` uses it, and `OfflineBanner` publishes its height as `--offline-h`. `ToolbarRow` sticks at `top: calc(var(--app-top) + var(--offline-h, 0px))`; `OfflineBanner`, `SwipeTabs` and the mural sticky strips stick at `top-(--app-top)`; the book cover and Reader card columns stick at `--app-top` plus 1.5rem.

Page rules:
- No title band. The header is a back link (when there is one), then the title row — the `font-display` title (`text-3xl`, 40px from `lg`, wraps) with the actions at the right — then the subtitle, then the tabs. Back links and tab links are 44px high. Quiz results title the page with the quiz name, as the play screen does; the results section below it is the score, the viewer's rank once the board has loaded, and the cover fan, with no repeated name.
- Tabs sit under the header with the hairline drawn as an inset shadow on the row (`TAB_NAV`), so the current tab's 2px `accent` underline (`tabClass`) paints over it. A tabbed header always keeps a one-line subtitle slot (`min-h-11`), so the tab row sits at the same height on every tab of an area, and one area keeps one `h1` (Admin, Games). Book sections are `?tab=` links with the same classes. Settings passes `sideTabs`: from `lg` its tabs become a 220px column beside the content, which is capped at `max-w-3xl`; below `lg` they are the usual row.
- On phones and tablets (and in the mobile app), quiz results use Quick look: a large score beside the cover fan, expandable answer rows (misses first, each with its prompt and a link to the book; rows with nothing more to show have no chevron), Your answers / Leaderboard tabs, and one challenge action below the selected panel. Desktop keeps full answer comparisons and the sharing/leaderboard column.
- The shared library body uses the owner's width. The Style tab keeps the default frame while dragging "Content width". The mural canvas stays 1152px.
- Reader card editor previews keep the same card width for Flip, Book and One back. Book pages browse individually in the editor; the full viewer can open a two-page spread.
- One accent button per view: `BUTTON_PRIMARY` for it, `BUTTON_SECONDARY` for the rest. `BUTTON_DANGER` and `BUTTON_DANGER_OUTLINE` for destructive actions, `chipClass(selected)` for filter pills; all in `components/page/buttonClasses.ts`.
- Library keeps Add a book and a More actions menu visible at every width. Sync, import, CSV template, selection, styling and sharing live in that menu. Its toolbar (`ToolbarRow`) sticks under the top bar, and its search is the shared `SearchField`.
- Every control is at least 44px. Checkboxes, radios and ranges use `CHECKBOX_CLASS`, `RADIO_CLASS` and `RANGE_CLASS`; `OptionsMenu`'s default trigger is 44px, and a row with several actions folds them into one menu.
- Fields use `FIELD_CLASS` (`surface`, `border`, `radius-md`, 16px text, 44px; `accent` border on focus, `danger` when `aria-invalid`); a title that is edited in place uses `TITLE_FIELD_CLASS`, which inherits the heading's size.
- Panels, not shadows, group content (`components/page/surfaceClasses.ts`): `PANEL` is `surface` + `border` at `radius-lg` (12px, `rounded-xl`); `LIST_PANEL` is a `PANEL` of rows divided by hairlines, each row a `LIST_ROW` (44px, 16px padding) or a `LIST_ROW_LINK` (hover `surface-hover`, focus ring drawn inside the row so the panel doesn't clip it); `CARD` is the `radius-xl` (16px, `rounded-2xl`) variant for tiles. Section headings are `SECTION_HEADING` (`font-display` 24px bold) and, inside a panel or setting group, `PANEL_HEADING` (text font, 16px bold). Settings pages are `SettingGroup`s of `SettingRow`s: label, optional description and leading element on the left, controls wrapping at the right.
- Book covers are `BookCover` (`components/book/BookCover.tsx`): 2:3, a flat left edge (`2px 5px 5px 2px` corners) with a 6% spine highlight, `shadow-cover`, and a 3px lift on hover inside a `group`. `BookCard` keeps the user's `cardRadius` instead.

## Motion

Web keyframes 130–200ms on `cubic-bezier(0.32, 0.72, 0, 1)` for dialogs/sheets/menus/toasts. Mobile toasts fade 180ms; skeletons pulse 700ms. The brand mark plays its theme's entrance (scan, rise, fan, register or gild; 560–700ms, `ENTRANCE` in `packages/shared/src/themes/brand.ts`) once per page load or app launch, and picking a theme fades for 250ms (a View Transition on web, a veil in the old background colour on mobile). Both fully respect `prefers-reduced-motion` / `AccessibilityInfo.isReduceMotionEnabled()`, snapping instantly instead of animating.

## Brand lockup

One lockup wherever the product names itself: the brand mark at 28px (`components/BrandMark.tsx`, drawn in the active theme's treatment) beside "Atmyshelf" in the system stack, 18px bold (`components/BrandLockup.tsx`). Used by the top bar and mobile drawer, the landing nav and footer, and every sign-in screen, where it links to `/`.

The name stays live system-stack text, not Playfair: the lockup is interface chrome, and Playfair's single 400 weight reads thin at 18px beside the 28px mark. The stacked lockup (`logo.png`) sets the name in Playfair Display because an image can't carry the system stack; use it only where the product isn't drawing its own UI (store listings, press, a README).

Mobile draws the same mark (`ui/BrandMark.tsx`) above the name on the login screen and beside the Home title.

## Public pages

Landing (`/`), privacy (`/privacy`) and the sign-in journey use the same tokens as the app. The theme follows the OS until the landing header's toggle (light/dark) or Settings → Appearance (any theme) picks one; `index.html` applies the choice (`localStorage` `theme`) as `data-theme` on `<html>` before first paint, so it carries into the app. Extra rules: show the product through real screenshots (regenerated with `npm run screenshots:landing --workspace frontend`, never hand-mocked), one accent button per view, no store badges or links until they point somewhere real, unreleased features labelled with an `accent-soft` "Coming soon" chip. Content width 1152px with `px-4 sm:px-6` gutters.

## Logos

The mark is a capital A made of two books leaning together on a shelf. The thin book on the left and the thick one on the right give it the thick–thin stress of a serif A (Playfair's included); a crossbar and the shelf rule finish the letter. Flat shapes only, so it holds at 16px; the notch where the tops meet and the lifted outer corners of the books only show from about 48px up.

Masters are in `design/brand/`: `mark.svg` (a 76-unit square box) and `lockup.svg` (the mark over "Atmyshelf" in Playfair Display 400, outlined to paths so nothing depends on an installed font; it carries its own copy of the mark, so change both). `node design/brand/render.mjs` rasterises every file below with Chromium — edit the SVGs and rerun it, never retouch a PNG.
- `frontend/public/favicon-48.png`, `icon-192.png`, `icon-512.png` — paper (`#f2f0ec`) mark on a full-bleed dark `bg` (`#141210`) square. `icon-512.png` is also the maskable icon, so the mark stays inside the central 80% circle.
- `frontend/public/logo.png` — the stacked lockup, ink (`#201e1c`) on transparent, 992×1070.
- `frontend/public/email/mark.png` and `mark-dark.png` — the mark at 112×112 (shown at 28px in the account emails), ink / dark-theme `text` (`#ece8e3`) on transparent.
- `mobile/assets/images/icon.png` and `favicon.png` — the web icons' treatment. `adaptive-foreground.png` and `adaptive-monochrome.png` — paper mark on transparent, inside Android's 66dp safe circle, over `app.json`'s `#141210`. `splash-icon.png` / `splash-icon-dark.png` — ink / dark-theme `text` (`#ece8e3`) mark on transparent. `amsicon-source.png` — the mark at 1254px, ink on transparent.

In the app the mark follows the theme (`markTreatment` in `packages/shared/src/themes/brand.ts`). Matrix, Synthwave, Seventies, Newsprint and Oxblood draw their themed finish, accent included: banded, sliced, a triple-stripe echo, an off-register red plate, and a gilt bookplate. Every other theme draws the plain mark in its text colour. Files outside the app (the icons, splash and `logo.png` above) keep two treatments only: ink on paper or transparent, paper on the dark `bg`. `frontend/public/Gemini_Generated_Image_....jfif` is an unrelated AI-test image, not a brand asset.

## Components

Full guidelines, states and prop shapes live in the artifact's per-component READMEs — this is the condensed version. Source files are cited so you can go straight to the real implementation.

### Core controls (`mobile/src/ui/components.tsx`; web shares `BUTTON_PRIMARY` / `BUTTON_SECONDARY` (`components/page/buttonClasses.ts`), `Sheet`, `OptionsMenu` and the `Toolbar.tsx` control classes)

- **Button** — variants `primary` (filled `accent`/`on-accent`) / `secondary` (`surface` + `border`, hover → `surface-hover`) / `destructive` (filled `danger`/`on-danger`). 44px min-height, `radius-md`, `body-strong` label. `disabled` → 0.55 opacity; `loading` → spinner replaces label. One primary button per screen.
- **IconButton** — glyph-only (44×44, `radius-full`) or glyph+label (pill). `tone: default | danger | accent` (accent = filled `accent`/`on-accent`, pressed `accent-soft`). Always set `accessibilityLabel`.
- **Input** — label (`body-strong`) + field (`surface`, `radius-md`, `input` text) + hint/error (`caption`). Border: `border` default → `accent` focused → `danger` on error (error wins). Optional leading icon and password show/hide toggle, each reserving 44px.
- **Toast** — `default` (`surface`/`border`) / `success` (mobile only) / `error` (`danger-soft`/`danger`). `radius-md`, `shadow-overlay` on web. One at a time, replaces not stacks.
- **EmptyState** — shared shape for "nothing here" (neutral) and "error" (`danger-soft` card, `radius-lg`). Centered column, optional primary-button action.

### Content cards

- **BookCard** (`frontend/src/components/BookCard.tsx` + `BookGrid`) — cover fills tile at `cardRadius` (user pref, default `radius-xl`/16px, 0–32 range). Optional title/author overlay in one of 6 `CardFontFamily` choices, over a scrim. No-cover fallback: plain `surface` tile with centered title, never a broken-image icon.
- **GameTicket** (`components/games/GameTicket.tsx`, mobile `DiscoverRow.tsx`) — shared by Games and Discover, drawn as a stub ticket: body (art thumbnail, 2-line title, meta line of author and icon stats) | dashed perforation with notches in the page color | ~56pt stub. The stub is `-soft` kind-tone when it waits on the viewer, neutral when the owner has setup left, punched (dimmed, dashed ring) once played; it holds an icon plus round dots or a slots bar, or the champion cover when completed. No visible words but the title, the username and numbers; every other word is in the accessibility label. ⋯ holds Delete and See books. Tapping the stub does what tapping the row does. On mobile the stub drops under the body above 1.3× font scale. The shared grid fits tickets at a 384px minimum width (or the available phone width).
- **TournamentStatusBadge** (`components/arena/TournamentStatusBadge.tsx`) — pill: `seeding` (`border`/`surface`/`text-dim`) / `active` (`accent`/`accent-soft`) / `completed` (`success`/`success-soft`, the only other place `success` appears).
- **AwardPill** (`mobile/src/features/works/BookScreen.tsx`, `frontend/src/components/book/BookScreen.tsx`) — a book prize in the work page's hero, above the genre chips: `radius-full`, `caption` / `text-xs`, not tappable. A win is `accent-soft` with `accent` text and the trophy icon (mobile `champion`, web `ArenaIcon` at 12px); a nomination is the genre chip (`border`, `text-dim`) with "· nominee" in its label. Author prizes are not pills but a `text-dim` caption line under the author.
- **TierRow** (`components/tierlist/TierRowShell.tsx`) — colored label chip (raw per-tierlist hex, white text + shadow) + wrapping `6em×4em` book tiles. Empty row still renders at 4em min-height ("Drag books here") — never collapses to zero.
- **MuralBlock** (`components/murals/blocks/*.tsx`) — 8 variants: `shelf`/`currentlyReading` (horizontal scroll, hand-curated order; `currentlyReading` covers carry an `accent`-on-`border` progress bar + percent, no captions), `spotlight` (full-bleed single cover), `quote` (vertically centered pull-quote), `quoteCollection` (left-ruled citations, `accent` as a structural rule), `text` (no color muting — user's own words), `profile` (avatar + eyebrow-label sections, reuses `accent-soft`/`accent` as chip), `image` (zero inner padding, `image-caption-scrim`), `stats` (numbers hardcoded to `accent`, a badge not body text; when total, finished and in-progress are all selected, a library breakdown bar — `accent` / `accent-fill` / `border` — with legend replaces the number strip). `shelf`/`currentlyReading`/`quoteCollection`/`tierlist` titles are eyebrow headings (`text-dim`, sentence case), with a book count on the two book rows. All blocks size text in `em` not `rem` so per-block `fontSize` cascades. Block chrome (`radius-lg`/`border`/`surface`) applied uniformly by `MuralCanvas.tsx`.
- **DuelCard** (`components/arena/DuelCard.tsx`) — two book sides with **2px** border (the one 2px control in the system — the border carries the primary signal here), live tally bar (`accent` fill on `border` track). Winner side border → `accent`; no separate loser-red treatment.
- **BracketMap** (`components/arena/BracketMap.tsx`) — tournament bracket, pure-CSS connectors: equal `flex-1` cells per round so a parent match centers exactly on its two child matches, connected by small absolutely-positioned 1px-`border` stub elements (no SVG, no JS measuring). Winner: 2px `accent` ring on cover. Loser: 0.45 opacity. Empty slot: dashed `border`.

### Page frame (web)

- **Page** (`components/page/Page.tsx`) — every page renders inside it: gutters outside a width of `wide` / `default` / `narrow` (`PAGE_WIDTHS`; `maxWidth` overrides it for the owner's width on library pages), a header without a band (back link, `font-display` title row with right-aligned actions, subtitle, tabs) and the content below it. `sideTabs` turns the tabs into a side column from `lg` (Settings). See the page rules under Layout.
- **TopBar** (`components/page/TopBar.tsx`) with **AccountMenu** (`components/page/AccountMenu.tsx`) — the sticky top navigation from `lg`; see The frame.
- **SidebarNav** (`components/page/SidebarNav.tsx`) — the area list in the mobile More drawer: 44px rows, icon + label, `accent-soft` / `accent` when active, optional description and Home badge.
- **Sheet** (`components/Sheet.tsx`) — the shared dialog; takes a `footer` pinned under the scrolling body, right-aligned, for the dialog's actions.

### Forms (web)

- **AuthCard** (`frontend/src/auth/AuthStage.tsx`) — the frame of every sign-in screen: the landing page's nav, footer and radial background (`publicPageClass` / `publicPageBackground`), then a 400px column with no card chrome. A centred 30px heading in the system stack at weight 200 and `text` at 85%, an optional `text-dim` line. Fields are 52px, `radius-lg`, `surface` at 60% with a soft `text` glow on focus and `danger` when `aria-invalid`; the login form groups its fields in one `rounded-3xl` block divided by hairlines, labelled with `sr-only` labels and placeholders, with the signup hints under the block (an error replaces its hint). The submit is a 52px pill in `text` on `bg` with an arrow, "Continue with Google" an outlined pill after an "or" divider, then a text link to switch log in/sign up. The stage sets no `color-scheme`, so native and autofill controls follow the chosen theme's own (`themes.css`), not the OS; checkboxes take `text` as their accent.
- **Mobile auth screens** (`mobile/src/features/auth/AuthStage.tsx`) — login, forgot password and choose username share the web layout: brand lockup, the light heading over a `text-dim` line, the grouped field block (24px radius, error and hint captions under it), `text`-filled submit pill with an arrow, text links (`text` with an `accent` underline). Login adds "Forgot password?", the "or" divider and Google pill, the log in/sign up switch link, and a quiet `text-dim` "Play today's chapter" link at the foot of the screen.

### Other controls

- **ToggleSwitch** (`ui/components.tsx`; Settings → Socials, Feed settings) — 44×24 pill, `accent` fill when on (not `success` — this is a settings toggle, not a status indicator).
- **TierColorPicker** (`components/tierlist/TierColorPicker.tsx`) — 6 preset swatches (S/A/B/C/D/Grey) + custom `<input type="color">` in a dashed tile. Commits on **blur**, not `change`, so dragging the native color wheel doesn't spam re-renders.

### Headers (mobile — native stack bar via `useScreenOptions()`)

- A header carries the back chevron, the title, at most **two** actions and the `⋯` overflow menu — everything else belongs in the menu or in screen content. The `⋯` trigger opens an `ActionSheet` (grouped rows with icon tiles, the destructive group last); the native `Menu` is only for short one-of-N pickers anchored to their control.
- Every header action is a bare-glyph **`IconButton`** — no `label`, no `framed` border — with an `accessibilityLabel` that names it; the `IconButton` already gives the glyph a 44pt target and a pressed fill. Home's notification bell (with its badge) and saved-games bookmark, the `⋯` menu trigger and every Share, Scan and Top Shelf action follow the same rule.
- Creation stays on **FABs** (thumb zone), not the header; header buttons navigate (`Browse`, `Library`) or open modals (`Add`, `Upload`, `Save`).
- The mural, tier list and quiz editors show their name as a page heading (`EditorHeading`, tap to rename where renaming exists) at the top of the content, and the editors carry a glyph-only Save state button — the save glyph on an accent fill while there are unsaved changes, dimmed while saving, and a checkmark when saved, with the accessibility label naming the state — because an editor's title can't share a narrow header with its actions.
- A screen's primary social action (Follow) is a full-width `Button` in the profile content, never a header pill.

### Gesture components (mobile only — Reanimated + haptics, not reproducible in a static doc)

- **ArenaVoteDeck** (`mobile/src/features/arena/ArenaVoteDeck.tsx`) — drag up to vote win, down to vote lose. Commit threshold 100px drag OR velocity >850px/s + 30px travel. Rotation ±5° at threshold, tint (`success`/`danger`) ramps 0→0.25 opacity, "WINS"/"LOSES" pill fades in only in the last ~25px before commit. Spring back `dampingRatio 0.8` if released early. Always pair with a tap-to-vote fallback.
- **TierSortDeck** (`mobile/src/features/tierlists/TierSortDeck.tsx`) — long-press (220ms) + drag a book toward a ring of tier targets placed by trigonometry. Drag must *start* below the ring's center or it's ignored. Nearest target within 56px highlights and scales 1.18×; haptic on drag-start and again only on a successful drop.

---
*Regenerate this file from the [live artifact](https://claude.ai/artifact/3X65LF3q7Tc4pqEHmReyp6) via Claude Code when tokens or components change there.*
