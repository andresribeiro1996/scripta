# Search → Books: something to read next

## Intent

The Books page of the mobile Search tab is empty until you type: recent searches, or an empty prompt. The owner wants it to answer "what do I read next?" before any search, so the page is useful the moment it opens and never looks empty.

## Goals

With an empty search box, the Books page shows up to five horizontal cover rows, in this order:

1. **Continue your series** — the next book you don't have in a series you've started.
2. **More from authors you love** — books by authors you rated highly or keep finishing.
3. **Top of tier lists** — community favourites from Top Shelf.
4. **Prize winners** — award-winning books.
5. **Popular in [your top genre]** — well-rated, widely-read catalog books in the genre you read most.

Each row holds up to 10 covers, hides itself when empty, and a tap opens the work page (`/work/[id]`). Recent searches stay above the rows as today.

## Non-goals

- The web site. The endpoint is reusable there later; this round is mobile only.
- The All, People and Games pages of Search. They keep their current idle content.
- Personal ranking models, collaborative filtering, or anything learned. These are rules.
- New series, author or genre data quality work. The rows use what the catalog has.

## Anti-goals

- Suggesting books the reader already has. Any book in the library, whatever its status (want to read, reading, finished), is excluded from every row.
- A slow or heavy Search tab. Opening the tab must not trigger a full scan of the ~78k-book catalog per request, and nothing here adds write load to production SQLite (the Railway volume filled once; see the `books_search` ruling in the Search tab spec).
- An API change older installed builds can't handle. This is a new route only; no existing route or field changes.

## Rules (decided with the owner)

- **Owned** = any `library_books` row for the user, matched on canonical work id (`canonicalWorkIds` / `knownWorkIds`, `backend/src/modules/library/works.ts`). Owned works never appear in any row.
- **Continue your series:** start from series that contain a work the user is reading (status 1) or has finished (status 2), using each work's best series (`bestSeriesOf`, `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`). The server needs the reverse lookup too (series → member works with positions); `castRows` in the same file already resolves a work's series members to canonical roots. For each such series, show the lowest-positioned member work the user doesn't own, one book per series. Only whole-number positions as parsed by `parseSeriesString` (`backend/src/modules/books/domain/series.ts`) count; fractional positions (0.5 novellas), ranges (omnibus "1-3") and unparseable ones are skipped. Series order: newest library rows first (`library_books.position` descending; the app appends new books at the end), then name. "Library order" means the same everywhere in this spec.
- **Authors you love:** an author qualifies if the user finished one of their books and rated it 4★ or 5★ (the user's own rating, `library_books.rating`), or finished two or more of their books regardless of rating. Authors are plain strings on `works.author` / `library_books.author`; match by normalized name (case- and accent-insensitive, reusing `normalizeWords` in `backend/src/modules/books/domain/normalize.ts`). Works with a blank author never match. Show unowned catalog works by those authors, at most 3 per author, each author's works ordered by catalog rating_count descending (no rating floor: an author you love is the signal), and the row interleaves authors (one from each, then the second from each) so one prolific author can't fill it.
- **Prize winners:** all-time winners from `work_awards` (`won = 1`), newest year first, owned works excluded. Only prizes whose `PRIZES[key].honours` is `"work"` (`packages/shared/src/works/awards.ts`); Nobel and Camões honour an author and are left out. Unknown prize keys (`isPrizeKey` false) are left out. The existing `/awards/recent` (14-day window) and the Home award card are unchanged.
- **Top of tier lists:** Top Shelf's `highestTier` board (`period=all`, fetched with `view` so it returns the full board of 10); if that board has no book the reader doesn't own, its `tiered` board (most tier-list appearances). The client does both the fallback and the owned filter: `TopShelfBook` already carries title, author and cover, and the Search screen already holds the library (`useLibrary`, matched on work id with `withWorkIds` / `workIdOf` as in `SearchScreen.tsx`). No refill if most of the board is owned; the row just shows fewer or hides. "See all" pushes the Top Shelf board route for whichever board the row shows (export `topShelfHref` from `mobile/src/features/topShelf/TopShelfScreen.tsx`); that route lives in the Games stack, so the app switches to the Games tab. That screen's genre filter answers "find books often at the top of tier lists".
- **Popular in your top genre:** the user's top genre is the most frequent catalog genre across their finished and reading books, each work counting once per genre it carries; ties go to the genre with more qualifying catalog works, then alphabetically. If the top genre has no qualifying unowned works, try the next genre; if none qualify, the row hides. A reader with no genre history gets the genre with the most qualifying works, taken from the cached ranking. Ranking is described under Constraints.

## Approaches considered

1. **One new endpoint; global lists cached in memory (chosen).** `GET /read-next` returns the series, authors, prizes and genre rows in one call. Prize winners and per-genre top lists are the same for every reader, so the server builds them in one pass and keeps them in memory for about an hour. Series and author picks are computed per request from the user's own rows, which are small. The tier-list row calls the existing `GET /top-shelf` directly. No new tables, one request from the app, logic stays on the server where web can reuse it.
2. **Same endpoint, plus a stored genre-ranking table** rebuilt by a job. Faster cold start, but a new table, a rebuild job, and recurring writes on production SQLite. The in-memory cache covers the need without them. Rejected.
3. **Several small endpoints the app combines** (series, authors, genre, prizes). Flexible, but four round trips and ranking logic in the mobile app, which the web would then have to copy. Rejected.

The owner picked 1.

## Shape

### Backend

- New auth-guarded route `GET /read-next`, rate-limited like `GET /community/people/suggested` (`backend/src/modules/community/routes.ts`). No query parameters.
- Lives in the works module (it already joins catalog works with library holders and awards); new dependencies come in through `deps` in `backend/src/app.ts`.
- Response:

  ```ts
  type ReadNextBook = { workId: string; title: string; author: string; coverUrl: string | null; coverColor: string | null };
  type ReadNextSection =
    | { kind: "series"; books: Array<ReadNextBook & { series: string; position: number }> }
    | { kind: "authors"; books: ReadNextBook[] }
    | { kind: "prizes"; books: Array<ReadNextBook & { prize: PrizeKey; year: number }> }
    | { kind: "genre"; genre: string; books: ReadNextBook[] };
  type ReadNext = { sections: ReadNextSection[] };
  ```

  Types in `@scripta/shared` (works), client function next to `createWorksApi`. The server returns structured facts, not text; the caption under each cover is built in shared and localized on the client: "Book 3 · The Expanse" / "Livro 3 · The Expanse" for series (new shared i18n key), `prizeLabel(prize, locale)` + year for prizes (`packages/shared/src/works/awards.ts`, already localized), nothing for the other rows. Empty sections are omitted by the server; the client still hides any empty one. The route takes no locale.
- Global caches (prize winners, per-genre ranking) are built lazily on first request and rebuilt after ~1 hour; a request never waits on a rebuild once a cached copy exists. Owned-work filtering happens per request after the cache.

### Mobile

- `SearchIdle` (`mobile/src/features/search/SearchIdle.tsx`) gets the rows for `scope === "books"`, replacing the Books empty prompt. `idleSections` in `searchModel.ts` gains the flag for it.
- Queries gated on the Books page having been shown (every Search page mounts at once): `["readNext"]` → `GET /read-next`, and the existing Top Shelf fetch per board (`fetchTopShelf({ period: "all", genre: null, view })`). Every row is also filtered by the client's owned set, so a book just added drops out before the next refetch.
- Row order is fixed: series, authors, tier lists, prizes, genre. Each row: section title, horizontal covers (reuse the cover/strip pattern already used in Top Shelf and the book screen; follow `DESIGN.md` tokens), loading skeleton, and an error row with Retry like the existing idle sections.
- Titles in en and pt-PT. The genre row title uses the existing localized genre name.

## Constraints

- **Popular-in-genre ranking (my call):** within the genre, catalog works whose best edition (the `bestRating` rule in `backend/src/modules/works/service.ts`) has rating ≥ 3.8 and rating_count ≥ 50, ordered by rating_count descending. This keeps 5.0-from-one-vote books out and makes "popular" mean many ratings.
- Genres are JSON text on `books.genres`; per-work genres come from `catalogGenresWith` / `workGenres` (`backend/src/modules/books/works.ts`). The one-pass build over the catalog runs at most hourly.
- Production has no ANALYZE stats: pin every new statement's `EXPLAIN QUERY PLAN` in a test, as `sqliteBooksRepository.test.ts` already does. Series lookup by name uses the existing `idx_work_series_name_key` (`backend/src/modules/books/adapters/sqlite/connection.ts`); no new index.
- New `*.test.ts` files go in the backend `npm test` list.
- Additive only: a new route; existing routes and fields are untouched.

## Calls made without the owner

- Rows appear on the Books page only, not on All.
- Up to 10 books per row; rows hide when empty.
- An empty library still shows tier lists, prize winners and the fallback genre row.
- The ranking thresholds above (3.8 / 50).
- "See all" on the tier-list row switches to the Games tab, where Top Shelf lives, rather than duplicating the Top Shelf screens into the Search stack.
- No "See all" on the other four rows this round.
- Whole-number series positions only; series order by most recent activity.
- Authors: up to 3 books each, interleaved, ordered by rating_count, no rating floor.
- Genre row falls through to the next genre when the top one has nothing to show.
- Captions are built on the client from structured fields, so the endpoint stays locale-free.

## Left to the builder

- Exact cache implementation and rebuild timing.
- Whether series membership reuses `castRows` logic or a new repository method (the plan picks a new `seriesMembers`).
- How many author/series candidates to consider before trimming to 10, and tie-breaks inside a row.
- Rate-limit number (follow the suggested-people route).
- Component structure inside `SearchIdle`.
