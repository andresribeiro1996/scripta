# Top Shelf Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface Top Shelf with a permanent Home teaser and a banner atop Games → Browse.

**Architecture:** A pure `topShelfTeaser` picks what Home shows (month, falling back to all-time). `TopShelfHomeTeaser` renders it on Home; the `top-shelf` routes move into the shared `(home,arena)` group so Home pushes them in its own stack. `TopShelfBanner` is a static row passed to `DiscoverPane` as an opt-in list header.

**Tech Stack:** Expo Router, React Native, TanStack Query, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-11-29-top-shelf-visibility-design.md`

## Global Constraints

- Mobile only. No backend, shared-package or web changes.
- No code comments. Reuse `HomeSectionHeader`, `BookCover`, `contentTarget`, `workPath`, existing `ui` tokens; no new colors, spacing or radii (`DESIGN.md`).
- Every new string in both `mobile/src/i18n/messages/en/sharing.ts` and `mobile/src/i18n/messages/pt-PT/sharing.ts`.
- The Games header trophy and `RecapHomeCard` stay unchanged.
- Verify: `npm run build --workspace @scripta/shared`, `npm run typecheck --workspace mobile`, `npm test --workspace mobile` (or `node scripts/gate.mjs` before committing).

## Review Focus

- Top Shelf data fails to load on Home → teaser renders nothing; no error state, rest of Home unaffected.
- From Home, "See all" or a teaser row opens in the Home tab's stack and back returns to Home — not a jump to the Games tab.
- After the route move, the Games trophy, Leaderboard redirect and Recap close fallback (`/top-shelf`) still land on Top Shelf.
- Browse banner disappears while a search or type filter is active and comes back when cleared.
- Long titles and large font scale: rows stay one line per text, truncated, touch target ≥ `minimumTouchTarget`.

---

### Task 1: Home teaser

**Files:**
- Modify: `mobile/src/features/topShelf/topShelfModel.ts`
- Test: `mobile/src/features/topShelf/topShelfModel.test.ts`
- Create: `mobile/src/features/topShelf/TopShelfHomeTeaser.tsx`
- Modify: `mobile/src/features/home/HomeScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`
- Create: `mobile/src/app/(app)/(home,arena)/top-shelf/index.tsx`
- Create: `mobile/src/app/(app)/(home,arena)/top-shelf/[view].tsx`
- Delete: `mobile/src/app/(app)/(arena)/top-shelf/index.tsx`
- Delete: `mobile/src/app/(app)/(arena)/top-shelf/[view].tsx`

**Interfaces:**
- Produces: `export type TopShelfTeaser = { champion: TopShelfBook | null; game: TopShelfGame | null; period: TopShelfPeriod }` and `export function topShelfTeaser(month: TopShelf | undefined, all: TopShelf | undefined): TopShelfTeaser | null` in `topShelfModel.ts`.
- Produces: `export const TOP_SHELF_MONTH_KEY = ["topShelf", "month", null] as const`, `export const TOP_SHELF_ALL_KEY = ["topShelf", "all", null] as const` and `export function TopShelfHomeTeaser()` in `TopShelfHomeTeaser.tsx`.

- [ ] **Step 1: Write the failing tests** in `topShelfModel.test.ts`, reusing its `book` and `data` helpers (a game fixture `{ item: <DiscoverItem>, likes: 0, votes: 0, comments: 0 }` cast as `TopShelfGame` is enough):
  - `topShelfTeaser waits for the month` — `topShelfTeaser(undefined, undefined) === null`.
  - `topShelfTeaser prefers the month` — month with `boards.champions: [book(9)]` and `games: [game]`, all-time also populated → `{ champion: book(9), game, period: "month" }`.
  - `topShelfTeaser shows a month game without a champion` — month `games: [game]` only → `{ champion: null, game, period: "month" }`.
  - `topShelfTeaser waits for all-time when the month is empty` — `topShelfTeaser(data(), undefined) === null`.
  - `topShelfTeaser falls back to all-time` — empty month, all-time `boards.champions: [book(3)]` → `{ champion: book(3), game: null, period: "all" }`.
  - `topShelfTeaser hides when both are empty` — `topShelfTeaser(data(), data({ period: "all" })) === null`.

- [ ] **Step 2: Run** `npm test --workspace mobile` — expected: FAIL, `topShelfTeaser` not exported.

- [ ] **Step 3: Implement `topShelfTeaser`** — use `month` when it has `boards.champions?.[0]` or `games[0]`; otherwise `all` the same way; `null` when the chosen side is undefined or empty.

- [ ] **Step 4: Run** `npm test --workspace mobile` — expected: PASS.

- [ ] **Step 5: Move the routes** — `git mv` both files from `(app)/(arena)/top-shelf/` to `(app)/(home,arena)/top-shelf/`, contents unchanged.

- [ ] **Step 6: Add strings** to `en` / `pt-PT` `sharing.ts`:
  - `"sharing.allTimeChampion"`: `"All-time champion"` / `"Campeão de sempre"`
  - `"sharing.hottestGame"`: `"Hottest game"` / `"Jogo mais popular"`

- [ ] **Step 7: Build `TopShelfHomeTeaser`.**
  - Month query: key `TOP_SHELF_MONTH_KEY` (matches `TopShelfScreen`'s `["topShelf", period, genre]`), `fetchTopShelf({ period: "month", genre: null })`, `retry: false`.
  - All-time query: key `TOP_SHELF_ALL_KEY`, `enabled` only when the month has loaded and `topShelfTeaser(month, undefined)` is `null`.
  - `const teaser = topShelfTeaser(month.data, all.data)`; render `null` when it is `null` (covers loading and errors).
  - `HomeSectionHeader` titled `t("sharing.topShelf")`, link `t("community.homeSeeAllGames")` → `router.push("/top-shelf")`.
  - Rows in `HomeNewGames`' row style (surface, `radii.lg`, chevron):
    - Champion: `BookCover` (48×72), caption `t(period === "month" ? "sharing.bookOfTheMonth" : "sharing.allTimeChampion")` in `colors.accent`, title, author in `colors.textDim`; opens `workPath(champion.workId, segments)`.
    - Game: `CoverFan` of `game.item.content.covers` as `HomeNewGames` does, caption `t("sharing.hottestGame")`, name `game.item.content.name`; opens `contentTarget(game.item.content)`.

- [ ] **Step 8: Wire into Home** — render `<TopShelfHomeTeaser />` between `<HomeNewGames />` and `<HomeReadingRow … />`; add `queryClient.invalidateQueries({ queryKey: TOP_SHELF_MONTH_KEY, exact: true })` and the same for `TOP_SHELF_ALL_KEY` to both the focus effect and `onRefresh` — exact keys, so Leaderboard and genre-filtered Top Shelf screens open in the Games stack don't refetch on every Home focus.

- [ ] **Step 9: Verify** — `npm run build --workspace @scripta/shared && npm run typecheck --workspace mobile && npm test --workspace mobile`, all pass.

- [ ] **Step 10: Commit** — `git add` the files above, `git commit -m "Show Top Shelf on Home"`.

### Task 2: Browse banner

**Files:**
- Create: `mobile/src/features/topShelf/TopShelfBanner.tsx`
- Modify: `mobile/src/features/community/DiscoverPane.tsx`
- Modify: `mobile/src/features/arena/ArenaHomeScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`

**Interfaces:**
- Consumes: the `/top-shelf` route from Task 1.
- Produces: `export function TopShelfBanner()`; `DiscoverPane` gains `header?: ReactNode`.

- [ ] **Step 1: Add string** `"sharing.topShelfBannerBody"`: `"This month's champions and hottest games"` / `"Os campeões e os jogos mais populares do mês"`.

- [ ] **Step 2: Build `TopShelfBanner`** — one `Pressable` (`accessibilityRole="link"`, label `t("sharing.topShelf")`, hint the body string) → `router.push("/top-shelf")`. Icon tile like `HomeNewGames`' `iconTile` with `Icon name="champion"` on `colors.accentSoft`; title `t("sharing.topShelf")` bold, caption the body string in `colors.textDim`, both `numberOfLines={1}`; chevron. `marginHorizontal: spacing.md`, `marginBottom: spacing.md`, surface background, `radii.lg`.

- [ ] **Step 3: Wire it** — `DiscoverPane` passes `ListHeaderComponent={filter === "all" && !needle ? header : null}` to its `FlatList`; `ArenaHomeScreen`'s Browse page passes `header={<TopShelfBanner />}`. `DiscoverScreen` is untouched. The banner therefore shows only once Discover has loaded (not during its skeleton or error state) — accepted, no restructuring of `DiscoverPane`'s branches.

- [ ] **Step 4: Verify** — `npm run typecheck --workspace mobile && npm test --workspace mobile`, both pass.

- [ ] **Step 5: Commit** — `git commit -m "Add Top Shelf banner to Games Browse"`.

### Task 3: Device pass

**Files:**
- Modify: `mobile/src/features/topShelf/TopShelfHomeTeaser.tsx`
- Modify: `mobile/src/features/home/HomeScreen.tsx`
- Modify: `mobile/src/features/topShelf/TopShelfBanner.tsx`
- Modify: `mobile/src/features/community/DiscoverPane.tsx`

- [ ] `device-checker` on: Home (teaser visible below New games; "See all" and both rows open in the Home stack, back returns to Home; how much the rows below jump when the teaser appears), Games → Browse (banner on top; gone while searching or filtering; tap opens Top Shelf), Games trophy still opens Top Shelf, and a cold `/recap/<month>` deep link closed with no history (its `router.replace("/top-shelf")` now matches two route copies — note which tab it lands in). Fix anything it finds in the files above, then rerun Task 1's verify commands.
