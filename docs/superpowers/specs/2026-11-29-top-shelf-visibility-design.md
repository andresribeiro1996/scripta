# Top Shelf visibility — short design

## Why

Top Shelf (the community hall of fame) is only reachable from an unlabelled trophy in the Games header, plus a monthly recap card on Home that one tap dismisses. The user feels it is too hidden.

## Approaches

1. **Always-on Home teaser** — picked. Home is the daily screen; the leader changes, so it stays worth a glance.
2. **Banner atop Games → Browse** — picked alongside 1. Catches people already looking for something to play.
3. Label the header trophy — rejected on its own: same corner, still easy to miss.
4. Web Top Shelf page — out of scope; separate work.

## Design

**Home teaser** (`mobile/src/features/topShelf/TopShelfHomeTeaser.tsx`, rendered in `HomeScreen` after `HomeNewGames`, before `HomeReadingRow`):

- `HomeSectionHeader` titled "Top Shelf", link "See all" → `/top-shelf`.
- Up to two rows in the `HomeNewGames` row style:
  - Champion: cover, caption "Book of the month", title. Opens the work.
  - Hottest game: `games[0]`, caption "Hottest game", name. Opens the game.
- Data: `fetchTopShelf({ period: "month", genre: null })` with query key `["topShelf", "month", null]` — the same key `TopShelfScreen` uses, so opening the screen is instant.
- *My call:* with a 5-voter minimum, a month can be empty early on. If the month has no champion and no game, fall back to `period: "all"` and caption the champion "All-time champion". Hide the teaser if both periods are empty, and while loading (no skeleton jump on Home) — or when the first load fails. A failed refresh keeps the last result on screen, as New games does.
- Its two exact query keys are invalidated on Home focus/pull-to-refresh like the other Home sections.
- The `top-shelf` routes move from `(arena)` to `(home,arena)` so Home opens Top Shelf in its own stack.

**Browse banner** (in `DiscoverPane`, as the `FlatList` header, opt-in via a `header` prop so `DiscoverScreen` is unchanged):

- One pressable row: trophy icon tile, "Top Shelf", caption "This month's champions and hottest games", chevron → `/top-shelf`.
- Static copy, no extra request. It appears once Discover has loaded, as the list header.
- *My call:* hidden while a search or a type filter is active, so results start at the top.

Strings added in en and pt-PT. The Games header trophy and the recap card stay as they are.

## Left to the builder

Exact spacing within existing tokens; the pure fallback/row logic goes in `topShelfModel.ts` with unit tests.
