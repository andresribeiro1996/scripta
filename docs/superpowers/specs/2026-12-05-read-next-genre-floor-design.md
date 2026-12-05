# Search → Books: fill a short page with genre rows

## Intent

A new or quiet account opening Search → Books sees two rows (Prize winners, Popular in Romance): series and authors need reading history, and the tier-list row needs a non-empty Top Shelf board. The owner found two rows looked odd. The page should never look that bare, whatever the reader's history.

Extends `2026-11-29-search-read-next-design.md`.

## Goals

- `GET /read-next?fill=1` adds extra "Popular in {genre}" rows until the server returns at least **4 sections**. With the client's tier-list row that makes 5 on screen; without it, 4.
- At least one genre row is always returned, as today, when any genre has an unowned qualifying work.
- No book appears in two rows.

## Non-goals

- New kinds of row (award shortlists, trending, friends). Shortlists are the next step if all-genre pages feel repetitive.
- Changes to the genre ranking rule (rating ≥ 3.8, ≥ 50 ratings, most-rated first) or the cache.
- The web site.

## Anti-goals

- New queries, tables or write load. The per-genre ranking is already cached for every genre (`genreRanking`, `backend/src/modules/works/readNext.ts`).
- Extra rows for a reader whose page is already full: someone with series, authors and prizes gets one genre row, same as today.

## Approaches

1. **Fill with more genre rows (chosen).** Nearly free: the ranking for every genre is already built. Trade-off: a brand-new account's page is mostly genre rows.
2. Genre rows plus a new "Shortlisted" row from award nominations (`work_awards.won = 0`). More variety, but a new section kind across server, shared and mobile.
3. Community rows (trending, people you follow). Fail exactly the new-account case. Later, not now.

The owner picked 1.

## Shape

**Backend: `buildReadNext` (`backend/src/modules/works/readNext.ts`).**
- Genre order: the reader's genres by count (as today), then every other genre in `genreRanking` by number of qualifying works, then alphabetically. *(My call: today a reader with history only ever considers their own genres; appending the rest is what lets the floor fill for them too.)*
- Keep adding genre rows while no genre row has been added yet, or the section count is under 4. Skip a genre with no free works.
- Genre rows add their books to `taken`, so a book in two genres (Fantasy and Young Adult) shows only once.

**Opt-in.** The extra rows come only with `GET /read-next?fill=1`; without it the server returns one genre row, as today. The shared `fetchReadNext` always sends `fill=1`, so new builds get the floor and installed builds don't. *(Reason: installed builds key every shelf `key={row.key}`, so several genre rows share the key `"genre"`. When the tier row arrives after the read-next response, React's keyed reconcile keeps only the last fiber per key and leaves stale duplicate shelves on screen, with no warning in release builds. `backend/AGENTS.md` makes anything an older client can't handle opt-in.)*

**Mobile: `SearchIdle.tsx`.** Key each shelf `${row.key}:${row.genre ?? ""}`, not `row.key`. `readNextRows` already maps every genre section to its own row.

**Known gap (my call, already true today).** The floor counts picks inside `buildReadNext`; the service then drops canonical duplicates and works with no card, so a page can come back with fewer than 4 sections. Rare, and harmless: the page is a little shorter.

## Left to the builder

- Unit tests in `readNext.test.ts`: empty reader gets 3 genre rows after prizes; full reader gets one; no book repeats across genre rows; a reader whose only genre is exhausted gets other genres.
- Check why the tier-list row was empty for the test account: an empty Top Shelf all-time board in that environment is expected, anything else is a bug.
