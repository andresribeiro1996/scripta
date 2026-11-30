# Search → Books read-next rows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With an empty search box, the mobile Search → Books page shows up to five cover rows that suggest something to read next.

**Architecture:** A new auth-guarded `GET /read-next` in the works module returns four rows (series, authors, prizes, genre). A pure `buildReadNext` applies the rules. Prize winners and the per-genre ranking are global and live in an hourly in-memory cache. Series and author picks are computed per request from the reader's `library_books` rows. The tier-list row is built on the client from the existing `GET /top-shelf`.

**Tech Stack:** Fastify + better-sqlite3 (backend), `@scripta/shared` (types, API client, captions), Expo/React Native + TanStack Query (mobile), `node --test` / `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-11-29-search-read-next-design.md`

## Global Constraints

- Owned = any `library_books` row for the user, on canonical work id, any status. Owned works never appear in any row.
- Each row holds up to 10 books (`READ_NEXT_ROW = 10`) and hides when empty.
- Server rows, in this order: `series`, `authors`, `prizes`, `genre`. Mobile row order: series, authors, tier lists, prizes, genre.
- Series: only whole-number positions (`/^\d+$/`), with one book per series (the lowest unowned position). Series come from works with status 1 (reading) or 2 (finished).
- "Library order" means newest rows first: `library_books ORDER BY position DESC`. The stored books array keeps import order, and the app appends new books at the end (`backend/src/modules/library/service.ts:489`).
- Loved author: one finished book rated 4 or 5, or two or more finished books. Key = `firstAuthor(author)` from `@scripta/shared`; a blank key never matches. Up to 3 books per author, interleaved; consider at most 10 loved authors (`LOVED_AUTHORS = 10`), in library order.
- Every row, tier row included, is filtered by the client's `owned` set too. That keeps a book the reader just added out of the rows before `["readNext"]` refetches.
- Prizes: `won = 1`, newest year first, only `PRIZES[key].honours === "work"`, only `isPrizeKey` keys.
- Genre ranking: a work qualifies when its best edition (most ratings) has rating ≥ 3.8 and rating_count ≥ 50, ordered by rating_count descending. Only confident genres count (`WorkGenres.genres`, not `possibleGenres`).
- Cache: global lists last 1 hour (`READ_NEXT_CACHE_MS = 3_600_000`). The first build is synchronous; after that a request never waits for a rebuild (it gets the stale copy while a rebuild is scheduled).
- Route: `GET /read-next`, `{ preHandler: authGuard }`, inside the works plugin's scoped `fastifyRateLimit` `{ max: 30, timeWindow: "1 minute" }`, `Cache-Control: no-store`, no query parameters.
- Additive API only. No existing route or field changes.
- No comments in code. New backend `*.test.ts` files must be appended to the `test` script in `backend/package.json`.
- Mobile copy (en / pt-PT):
  - "Continue your series" / "Continue as suas séries"
  - "More from authors you love" / "Mais dos autores de que gosta"
  - "Top of tier lists" / "No topo das tabelas de níveis"
  - "Prize winners" / "Livros premiados"
  - "Popular in {genre}" / "Populares em {genre}"
  - "Couldn't load suggestions." / "Não foi possível carregar as sugestões."
- Series caption (shared): "Book {position} · {series}" / "Livro {position} · {series}".

## Review Focus

1. **A library with rows that have no `work_id`, or a merged (non-canonical) one.** Expect it to still exclude the canonical work, and never to crash. Task 6 pins it with `test("merged library work ids still exclude their canonical work")`.
2. **A reader whose top genre is fully owned or has no qualifying works.** Expect the row to fall through to the next genre, or hide. Task 5 pins it with `test("genre row falls through to the next genre when the top one has nothing unowned")`.
3. **A work picked by two rows (e.g. a prize winner by a loved author).** Expect it to appear only in the first row that picks it. Task 5 pins it with `test("a work appears in only the first server row that picks it")`.
4. **An empty library (new reader).** Expect only the prizes and fallback-genre rows from the server, plus the tier row. Task 5 pins it with `test("empty library gets prizes and the catalog's biggest genre")`.
5. **An expired cache under load.** Expect a stale copy and a single rebuild, not one rebuild per request. Task 6 pins it with `test("expired cache serves stale and rebuilds once")`.
6. **Opening the Search tab on another page.** `SwipeableTabs` mounts every page (`mobile/src/ui/components.tsx:613,709`). Expect `/read-next` not to fire until the Books page has been active once. Task 8 gates on `active`.

---

### Task 1: Shared types, API client and series caption

**Files:**
- Modify: `packages/shared/src/works/types.ts`
- Modify: `packages/shared/src/works/api.ts`
- Modify: `packages/shared/src/works/labels.ts`
- Modify: `packages/shared/src/i18n/messages/en.ts`
- Modify: `packages/shared/src/i18n/messages/pt-PT.ts`
- Test: `packages/shared/src/works/labels.test.ts`

**Interfaces:**
- Produces (types.ts):
  ```ts
  export type ReadNextBook = { workId: string; title: string; author: string; coverUrl: string | null; coverColor: string | null };
  export type ReadNextSeriesBook = ReadNextBook & { series: string; position: number };
  export type ReadNextPrizeBook = ReadNextBook & { prize: string; year: number };
  export type ReadNextSection =
    | { kind: "series"; books: ReadNextSeriesBook[] }
    | { kind: "authors"; books: ReadNextBook[] }
    | { kind: "prizes"; books: ReadNextPrizeBook[] }
    | { kind: "genre"; genre: string; books: ReadNextBook[] };
  export type ReadNext = { sections: ReadNextSection[] };
  ```
- Produces (api.ts): `fetchReadNext(): Promise<ReadNext>`, which calls `request<ReadNext>("/read-next", { auth: "required" })`.
- Produces (labels.ts): `readNextCaption(book: ReadNextBook | ReadNextSeriesBook | ReadNextPrizeBook, locale: Locale): string | null`.
  - A series book gets the `shared.works.seriesBook` text.
  - A prize book gets `` `${prizeLabel(prize, locale)} ${year}` `` when `isPrizeKey(prize)`, else null.
  - Any other book gets null.
- Produces (i18n): key `"shared.works.seriesBook"`.
  - en: `"Book {position} · {series}"`
  - pt-PT: `"Livro {position} · {series}"`

- [ ] **Step 1: Write the failing tests** in `labels.test.ts`:
  ```ts
  test("readNextCaption labels series and prize books", () => {
    const base = { workId: "w", title: "T", author: "A", coverUrl: null, coverColor: null };
    assert.equal(readNextCaption({ ...base, series: "The Expanse", position: 3 }, "en"), "Book 3 · The Expanse");
    assert.equal(readNextCaption({ ...base, series: "The Expanse", position: 3 }, "pt-PT"), "Livro 3 · The Expanse");
    assert.equal(readNextCaption({ ...base, prize: "booker", year: 2023 }, "en"), "Booker Prize 2023");
    assert.equal(readNextCaption({ ...base, prize: "booker", year: 2023 }, "pt-PT"), "Prémio Booker 2023");
    assert.equal(readNextCaption({ ...base, prize: "nope", year: 2023 }, "en"), null);
    assert.equal(readNextCaption(base, "en"), null);
  });
  ```
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npm test --workspace @scripta/shared`. Expected: FAIL, because `readNextCaption` is not exported.
- [ ] **Step 3: Add the types, `fetchReadNext`, the i18n keys and `readNextCaption`.** Tell book kinds apart with `"series" in book` / `"prize" in book`.
- [ ] **Step 4: Run the tests and the build.** Run `npm test --workspace @scripta/shared && npm run build --workspace @scripta/shared`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `Add read-next types, client and captions to shared`.

### Task 2: Reader rows from the library

**Files:**
- Modify: `backend/src/modules/library/workHolders.ts`
- Modify: `backend/src/modules/library/index.ts`
- Test: `backend/src/modules/library/workHolders.test.ts`

**Interfaces:**
- Produces: `readerRows(userId: string): ReaderRow[]`, exported from `library/index.ts`, with
  `export type ReaderRow = { workId: string | null; author: string; readStatus: 0 | 1 | 2; rating: number | null }`.
  - Rows come back newest first (`position` descending).
  - `readStatus` goes through the existing `statusOf`.
  - `author` defaults to `""` when NULL.
- Pattern: a new statement in `createWorkHolders(db)`, exported as `READER_ROWS_SQL` = `SELECT work_id, author, read_status, rating FROM library_books WHERE user_id = ? ORDER BY position DESC`, plus a lazy module-level wrapper like the existing ones.

- [ ] **Step 1: Write the failing tests.**
  - `test("readerRows lists a user's rows newest first with status and rating")`.
    - Seed two users' `library_books` rows the way the file's existing tests do: position 0 is `{ work_id: null, author: null, read_status: 0 }` and position 1 is `{ work_id: "w2", author: "Ann Leckie", read_status: 2, rating: 5 }`.
    - Assert the target user gets `[{ workId: "w2", author: "Ann Leckie", readStatus: 2, rating: 5 }, { workId: null, author: "", readStatus: 0, rating: null }]`, in that order.
    - Assert no rows leak from the other user.
  - `test("readerRows seeks the primary key")`: `EXPLAIN QUERY PLAN ${READER_ROWS_SQL}` matches `/SEARCH library_books USING (INDEX sqlite_autoindex_library_books_1|PRIMARY KEY)/`.
- [ ] **Step 2: Run it and confirm it fails.** Run `cd backend && npx tsx --test src/modules/library/workHolders.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement it and export it.**
- [ ] **Step 4: Run the test and the typecheck.** Run the same command, then `npm run typecheck --workspace backend`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `Read a reader's library rows for read-next`.

### Task 3: Catalog lookups for series, authors and cards

**Files:**
- Modify: `backend/src/modules/books/domain/ports.ts`
- Modify: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`
- Modify: `backend/src/modules/books/works.ts`
- Modify: `backend/src/modules/books/index.ts`
- Test: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.test.ts`
- Test: `backend/src/modules/books/works.test.ts`

**Interfaces:**
- Produces (repository, `BooksRepository`):
  - `seriesOf(workIds: string[]): Map<string, { name: string; nameKey: string; position: string | null }>` exposes the existing `bestSeriesWithKey`.
  - `seriesMembers(nameKey: string): Array<{ workId: string; position: string | null }>` mirrors `castRows` (`sqliteBooksRepository.ts:1333-1357`):
    1. Get the candidate ids from `seriesWorkIdsStmt` (exported SQL `SERIES_WORK_IDS_SQL`).
    2. Map them to canonical roots.
    3. Run `bestSeriesWithKey` over those roots.
    4. Keep the roots whose best series `nameKey` equals the argument, with that best position. A work whose best series is another series, or another source's numbering, never comes in.
  - `authorWorks(authorKey: string, limit: number): string[]` uses the exported SQL constant `AUTHOR_WORKS_SQL`.
    - It matches `substr(title_key, instr(title_key, '|') + 1) GLOB ?`, with the parameter `` `${authorKey}|*` ``.
    - It returns canonical ids `COALESCE(w.merged_into, w.id)`, grouped, ordered by `MAX(b.rating_count) DESC`, then id.
  - `workCards(workIds: string[]): Array<{ id: string; title: string; author: string; cover_image_id: string | null; cover_color: string | null }>` uses the exported SQL `WORK_CARDS_SQL`. Per work, it picks the edition with the highest rating_count that has a cover, else nulls.
- Produces (books/works.ts, exported from books/index.ts):
  - `seriesOfWorks(workIds: string[]): Array<{ workId: string; name: string; members: Array<{ workId: string; position: number }> }>`.
    - It is built from `seriesOf` and then `seriesMembers(nameKey)`, using the stored `nameKey`, with each name key fetched once.
    - It keeps only `/^\d+$/` positions and sorts by position.
  - `worksByAuthor(authorKey: string, limit: number): string[]`
  - `readNextCards(workIds: string[]): Map<string, ReadNextBook>`, with the cover URL from `coverUrlFor(imageId, "file")`, as `getWorkPage` does.
  - Each comes with a `…With(books, …)` variant for tests, following `getWorkPageWith`.

- [ ] **Step 1: Write the failing repository tests.**
  - `test("authorWorks orders an author's canonical works by rating count and seeks the author index")`. Seed three editions across two works plus a merged work; assert the order. Assert `EXPLAIN QUERY PLAN ${AUTHOR_WORKS_SQL}` matches `/USING INDEX idx_books_author_key/`.
  - `test("workCards takes the cover of the most-rated edition that has one")`.
  - `test("series name lookup seeks the name_key index")`: the plan of `SERIES_WORK_IDS_SQL` matches `/idx_work_series_name_key/`.
  - `test("work cards seek editions by work")`: the plan of `WORK_CARDS_SQL` matches `/SEARCH books USING (COVERING )?INDEX idx_books_work_years/`.
  - `test("seriesMembers takes each member's best series and position")`:
    - Work X is "The Expanse" #3 from wikidata and #1 from ol-subject. Expect position "3", as its work page shows.
    - Work Y has its best series as a different series, plus a lower-ranked "The Expanse" row. Expect it to be excluded.
- [ ] **Step 2: Write the failing works test.** `test("seriesOfWorks keeps whole-number positions on canonical members")`.
  - Positions "1", "2", "2.5" and null, plus a member merged into another work.
  - Expect members `[{workId:"a",position:1},{workId:"b",position:2}]`, with `b` canonical.
- [ ] **Step 3: Run the tests and confirm they fail.** Run `cd backend && npx tsx --test src/modules/books/adapters/sqlite/sqliteBooksRepository.test.ts src/modules/books/works.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement it.**
- [ ] **Step 5: Run the tests and the typecheck.** Expected: PASS.
- [ ] **Step 6: Commit.** Message: `Add catalog lookups for read-next series, authors and cards`.

### Task 4: Catalog lists for prize winners and rated genre works

**Files:**
- Modify: `backend/src/modules/books/domain/ports.ts`
- Modify: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`
- Modify: `backend/src/modules/books/works.ts`
- Modify: `backend/src/modules/books/index.ts`
- Test: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.test.ts`
- Test: `backend/src/modules/books/works.test.ts`

**Interfaces:**
- Produces (repository):
  - `awardWinners(): Array<{ work_id: string; prize: string; year: number }>` uses the exported SQL `AWARD_WINNERS_SQL`: `won = 1`, canonical via `COALESCE(works.merged_into, work_awards.work_id)`, `ORDER BY year DESC, prize`.
  - `ratedWorks(minCount: number): Array<{ work_id: string; rating: number; rating_count: number }>` uses the exported SQL `RATED_WORKS_SQL`. For each canonical work, it returns the rating and count of its edition with the most ratings, among works where that count ≥ `minCount`.
- Produces (books/works.ts, exported):
  - `awardWinners(): Array<{ workId: string; prize: PrizeKey; year: number }>` keeps only `isPrizeKey(prize) && PRIZES[prize].honours === "work"`, one entry per work (newest kept).
  - `ratedGenreWorks(): Array<{ workId: string; genres: string[]; ratingCount: number }>`. It uses `ratedWorks(50)`, keeps works with `validBookRating(rating) >= 3.8`, takes genres from `catalogGenresWith(books, ids)` `.genres`, and drops works with none.
  - Both have `…With(books)` variants.

- [ ] **Step 1: Write the failing tests.**
  - `test("awardWinners lists canonical winners newest first")`: a nominee, a merged winner, and two years.
  - `test("awardWinners drops author prizes and unknown keys")`: rows for `nobel-literature`, `camoes`, `booker`, and `"made-up"`; only `booker` stays.
  - `test("ratedGenreWorks keeps works whose most-rated edition clears 3.8 and 50")`:
    - Work A has editions (4.2, 60) and (3.0, 5); it stays.
    - Work B has (4.9, 10); it is dropped.
    - Work C has (3.5, 400); it is dropped.
    - Work D has (4.0, 80) but only possible genres; it is dropped.
  - `test("winner and rated-work statements keep their planned shape")`: snapshot the `EXPLAIN QUERY PLAN` detail lines of `AWARD_WINNERS_SQL` and `RATED_WORKS_SQL` (an expected `SCAN`, with any `USING INDEX` steps), so a later change to either plan fails this test.
- [ ] **Step 2: Run the tests and confirm they fail.** Use the Task 3 command. Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the tests and the typecheck.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `Add prize-winner and rated-genre catalog lists`.

### Task 5: Read-next rules

**Files:**
- Create: `backend/src/modules/works/readNext.ts`
- Test: `backend/src/modules/works/readNext.test.ts`
- Modify: `backend/package.json`

**Interfaces:**
- Produces:
  ```ts
  export const READ_NEXT_ROW = 10;
  export const LOVED_AUTHORS = 10;
  export const BOOKS_PER_AUTHOR = 3;
  export type ReadNextInput = {
    reader: Array<{ workId: string | null; author: string; readStatus: 0 | 1 | 2; rating: number | null }>;
    series: Array<{ workId: string; name: string; members: Array<{ workId: string; position: number }> }>;
    authorWorks: Map<string, string[]>;
    winners: Array<{ workId: string; prize: string; year: number }>;
    genreRanking: Map<string, string[]>;
    readerGenres: Map<string, string[]>;
  };
  export type ReadNextPicks = Array<
    | { kind: "series"; books: Array<{ workId: string; series: string; position: number }> }
    | { kind: "authors"; workIds: string[] }
    | { kind: "prizes"; books: Array<{ workId: string; prize: string; year: number }> }
    | { kind: "genre"; genre: string; workIds: string[] }
  >;
  export function lovedAuthors(reader: ReadNextInput["reader"]): string[];
  export function buildReadNext(input: ReadNextInput): ReadNextPicks;
  ```
- `reader` work ids are already canonical (Task 6 does that). The owned set is every non-null `reader.workId`.
- `buildReadNext` checks reader status itself. It uses only `series` entries whose `workId` is a reader work with status 1 or 2, and `readerGenres` only from status 1 or 2 works, even if the input carries more.
- `lovedAuthors` returns `firstAuthor` keys in first-appearance order, capped at `LOVED_AUTHORS`.
- `series` follows `reader` order of their `workId`. One pick per series name: the lowest-position unowned member.
- Authors: up to 3 per author, interleaved round-robin across authors.
- Genre:
  1. Count genres over `readerGenres` of reader works with status 1 or 2.
  2. Sort by count descending, then `genreRanking.get(g).length` descending, then name.
  3. Take the first genre that has unowned, not-yet-picked works.
  4. With no counts, use the `genreRanking` genres sorted by length descending, then name.
- Cross-row: a work id appears only in the first row that picks it, in the order series, authors, prizes, genre.
- Every row is capped at `READ_NEXT_ROW`, and empty rows are omitted.

- [ ] **Step 1: Write the failing tests** (append `src/modules/works/readNext.test.ts` to `backend/package.json` `test`):
  - `test("series row picks the lowest unowned whole position per series")`: own book 1 and book 3, not book 2. Expect book 2 with `position: 2`.
  - `test("series from want-to-read only books are ignored")`
  - `test("lovedAuthors needs a 4+ finished book or two finished books")`:
    - one 5★ finished book qualifies
    - two unrated finished books qualify
    - one 3★ finished book does not
    - one reading book does not
    - a blank author does not
    - "Ursula K. Le Guin, Translator" keys as `firstAuthor` would
  - `test("authors row interleaves up to three per author")`: author A has 5 unowned works and author B has 2. Expect `A1, B1, A2, B2, A3`.
  - `test("owned works never appear in any row")`
  - `test("a work appears in only the first server row that picks it")`
  - `test("genre row falls through to the next genre when the top one has nothing unowned")`
  - `test("genre ties go to the genre with more qualifying works, then by name")`
  - `test("empty library gets prizes and the catalog's biggest genre")`
  - `test("rows are capped at ten and empty rows are omitted")`
- [ ] **Step 2: Run the tests and confirm they fail.** Run `cd backend && npx tsx --test src/modules/works/readNext.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `lovedAuthors` and `buildReadNext`.**
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.** Message: `Add read-next rules`.

### Task 6: Service, cache, route and wiring

**Files:**
- Modify: `backend/src/modules/works/readNext.ts`
- Modify: `backend/src/modules/works/service.ts`
- Modify: `backend/src/modules/works/plugin.ts`
- Modify: `backend/src/modules/works/routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/src/modules/works/readNext.test.ts`
- Test: `backend/src/modules/works/service.test.ts`
- Test: `backend/src/modules/works/routes.test.ts`

**Interfaces:**
- Consumes:
  - Task 2: `readerRows`
  - Task 3: `seriesOfWorks`, `worksByAuthor`, `readNextCards`
  - Task 4: `awardWinners`, `ratedGenreWorks`
  - Existing: `canonicalWorks`, `catalogGenres`
  - Task 5: `buildReadNext`, `lovedAuthors`
  - Task 1: the `ReadNext` types
- Produces (readNext.ts):
  ```ts
  export const READ_NEXT_CACHE_MS = 3_600_000;
  export type ReadNextGlobals = { winners: Array<{ workId: string; prize: string; year: number }>; genreRanking: Map<string, string[]> };
  export function buildReadNextGlobals(winners: ReadNextGlobals["winners"], rated: Array<{ workId: string; genres: string[]; ratingCount: number }>): ReadNextGlobals;
  export function createStaleCache<T>(build: () => T, opts: { ttlMs: number; now: () => number; defer: (run: () => void) => void; onError: (error: unknown) => void }): () => T;
  ```
  - `buildReadNextGlobals` builds `genreRanking` from `rated` sorted by `ratingCount` descending, then by work id.
  - The cache's first call builds synchronously, and an error there propagates to the caller.
  - After `ttlMs`, a call returns the stale value and schedules exactly one rebuild through `defer`. While that rebuild is pending, further calls schedule nothing.
  - A deferred rebuild that throws reports through `onError`. The stale value stays, and the next call is free to try again. No error escapes the deferred callback.
- Produces (`WorksDeps` additions):
  ```ts
  readerRows(userId: string): Array<{ workId: string | null; author: string; readStatus: 0 | 1 | 2; rating: number | null }>;
  canonicalWorks(ids: string[]): Map<string, string>;
  seriesOfWorks(workIds: string[]): Array<{ workId: string; name: string; members: Array<{ workId: string; position: number }> }>;
  worksByAuthor(authorKey: string, limit: number): string[];
  catalogGenres(workIds: string[]): Map<string, { genres: string[] }>;
  readNextGlobals(): ReadNextGlobals;
  readNextCards(workIds: string[]): Map<string, ReadNextBook>;
  ```
- `plugin.ts` builds `readNextGlobals` from `createStaleCache`:
  - The build is `() => timeSync(app.log, "read-next:globals", () => buildReadNextGlobals(deps.awardWinners(), deps.ratedGenreWorks()))`, using `timeSync` from `backend/src/stallLog.ts`, the same as `app.ts:260`.
  - Options: `{ ttlMs: READ_NEXT_CACHE_MS, now: Date.now, defer: setImmediate, onError: (error) => app.log.error({ err: error }, "read-next globals rebuild failed") }`.
  - The plugin's own deps type adds `awardWinners()` and `ratedGenreWorks()`; `WorksDeps` sees only `readNextGlobals`.
- Produces: `WorksService.readNext(userId: string): ReadNext`.
  - It canonicalizes reader work ids.
  - It calls `seriesOfWorks` only for status 1 or 2 works, and `worksByAuthor(key, BOOKS_PER_AUTHOR + owned count by that author)` for each loved author.
  - `readerGenres` comes from `catalogGenres` of the reader's status 1 or 2 works.
  - Picks are hydrated with `readNextCards`, dropping ids without a card. A section left empty after hydration is dropped.
- Route: `app.get("/read-next", { preHandler: authGuard }, …)` sends `service.readNext(request.user.id)` with `Cache-Control: no-store`.
- `plugin.ts` wraps only the books-module deps (`canonicalWorks`, `seriesOfWorks`, `worksByAuthor`, `catalogGenres`, `awardWinners`, `ratedGenreWorks`, `readNextCards`) in the `WorkResolutionError` try/catch. `readerRows` reads the library DB and stays unwrapped, like `holdersOfWorks`.
- `app.ts` passes the new deps from `./modules/books/index.js` and `./modules/library/index.js`.

- [ ] **Step 1: Write the failing tests.**
  - `readNext.test.ts`:
    - `test("cache builds once, then serves until the ttl")`
    - `test("expired cache serves stale and rebuilds once")`: use a fake clock and a `defer` that collects callbacks; three calls after expiry give one deferred rebuild.
    - `test("a failed rebuild keeps the stale value and reports through onError")`
    - `test("buildReadNextGlobals ranks each genre by rating count")`
  - `service.test.ts`:
    - `test("readNext hydrates picks into cards and drops ids without one")`
    - `test("a section emptied by hydration is omitted")`
    - `test("merged library work ids still exclude their canonical work")`
  - `routes.test.ts`:
    - `test("GET /read-next needs a signed-in reader")`: expect 401 without auth.
    - `test("GET /read-next returns the service's sections without caching")`: expect 200, the body equals the stub's `{ sections }`, and `cache-control` is `no-store`. Follow the file's existing auth setup for signed-in requests.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `cd backend && npx tsx --test src/modules/works/readNext.test.ts src/modules/works/service.test.ts src/modules/works/routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the cache, service method, route, plugin wrapping and app wiring.**
- [ ] **Step 4: Run the backend checks.** Run `npm run typecheck --workspace backend && npm test --workspace backend`. Expected: PASS. `src/booksWiring.test.ts` and `src/modules/works/app.test.ts` must still pass with the new deps.
- [ ] **Step 5: Commit.** Message: `Serve read-next rows at GET /read-next`.

### Task 7: Mobile read-next model

**Files:**
- Create: `mobile/src/features/search/readNextModel.ts`
- Test: `mobile/src/features/search/readNextModel.test.ts`
- Modify: `mobile/src/features/search/searchModel.ts`
- Modify: `mobile/src/features/search/searchModel.test.ts`
- Modify: `mobile/src/features/works/api.ts`

**Interfaces:**
- Consumes: Task 1's `ReadNext`, `ReadNextBook`, `readNextCaption`; `TopShelf` and `TopShelfBook` from `@scripta/shared`.
- Produces:
  ```ts
  export type ReadNextRow = {
    key: "series" | "authors" | "tierLists" | "prizes" | "genre";
    genre?: string;
    board?: "highestTier" | "tiered";
    books: Array<{ workId: string; title: string; coverUrl: string | null; caption: string | null }>;
  };
  export function readNextRows(readNext: ReadNext | undefined, tierBoards: { highestTier?: TopShelfBook[]; tiered?: TopShelfBook[] }, owned: ReadonlySet<string>, locale: Locale): ReadNextRow[];
  export function needsTieredBoard(highestTier: TopShelfBook[] | undefined, owned: ReadonlySet<string>): boolean;
  ```
  - The order is series, authors, tierLists, prizes, genre.
  - The tier row uses `highestTier` when it has any unowned book, else `tiered`. It is filtered by `owned`, capped at 10, and has a null caption. `needsTieredBoard` is true once `highestTier` has loaded and has no unowned book; Task 8 uses it to enable the second query.
  - The server rows map through `readNextCaption` and are filtered by `owned`.
  - Empty rows are dropped.
- `idleSections` returns `{ readers, newGames, readNext }`, where `readNext = scope === "books"`.
- `mobile/src/features/works/api.ts` also exports `fetchReadNext`.

- [ ] **Step 1: Write the failing tests.**
  - `test("rows follow series, authors, tier lists, prizes, genre")`
  - `test("tier row falls back to the tiered board when highest tier is all owned or empty")`
  - `test("tier row drops owned books and caps at ten")`
  - `test("server rows drop books the reader has since added")`
  - `test("needsTieredBoard only once highest tier loaded with nothing unowned")`
  - `test("empty rows are dropped")`
  - `test("prize captions are localized")` (`"pt-PT"` → `"Prémio Booker 2023"`)
  - In `searchModel.test.ts`: assert `idleSections("books").readNext === true` and that it is false for `all`, `people` and `games`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npm test --workspace mobile`. Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the tests and the typecheck.** Run `npm test --workspace mobile && npm run typecheck --workspace mobile`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `Add mobile read-next row model`.

### Task 8: Read-next rows on Search → Books

**Files:**
- Create: `mobile/src/features/search/ReadNextShelf.tsx`
- Modify: `mobile/src/features/search/SearchIdle.tsx`
- Modify: `mobile/src/features/search/SearchScreen.tsx`
- Modify: `mobile/src/features/topShelf/TopShelfScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/book.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/book.ts`

**Interfaces:**
- Consumes: Task 7's `readNextRows`, `ReadNextRow`, `idleSections(...).readNext` and `fetchReadNext`; `fetchTopShelf` from `mobile/src/features/topShelf/api.ts`; `BookCover` from `mobile/src/features/arena/BookCover.tsx`; `SectionTitle`; `workPath`.
- Produces: `export function topShelfHref(view: TopShelfView, period: TopShelfPeriod, genre: string | null)` (an existing function, now exported).
- Produces: `ReadNextShelf({ row, onOpen, onSeeAll }: { row: ReadNextRow; onOpen: (workId: string) => void; onSeeAll?: () => void })`.
  - It renders a `SectionTitle`, with the `book.seeAll` action when `onSeeAll` is set.
  - Below it, a horizontal `ScrollView` uses `contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg }}`.
  - Each `Pressable` card holds a `BookCover` (96×144), the title (2 lines) and the caption (1 line, `typography.caption`, `colors.textDim`).
  - Each card's accessibility label is the title plus the caption.
- i18n keys (exact copy in Global Constraints):
  - `book.readNextSeries`
  - `book.readNextAuthors`
  - `book.readNextTierLists`
  - `book.readNextPrizes`
  - `book.readNextGenre` (with `{genre}`, filled with the localized genre name the Top Shelf screen already uses)
  - `book.readNextLoadFailed`
- `SearchScreen` passes `owned: ReadonlySet<string>`, computed as `new Set(withWorkIds(books, library.data?.works).flatMap((b) => workIdOf(b) ?? []))`, to `SearchIdle`.
- `SearchScreen` passes the `active` flag from `SwipeableTabs`' `renderPage(pageScope, active)` (`mobile/src/ui/components.tsx:613,709`) into `SearchIdle`. `SearchIdle` latches it with `const [seen, setSeen] = useState(active)` plus an effect that sets `seen` once `active` turns true, and gates on `const wanted = show.readNext && seen`. This matters because every page mounts, so without the gate the Books queries would fire on every Search tab open.
- `SearchIdle`, when `wanted`:
  - `["readNext"]`: `useQuery({ queryKey: ["readNext"], queryFn: fetchReadNext, enabled: wanted, retry: false })`.
  - `["topShelf", "all", null, "highestTier"]`: `fetchTopShelf({ period: "all", genre: null, view: "highestTier" })`, `enabled: wanted`. This is the same key shape as `LeaderboardScreen.tsx:34`. Without `view`, the server cuts every board to 1 book (`BOARD_PREVIEW`, `backend/src/modules/community/topShelfService.ts:26`).
  - `["topShelf", "all", null, "tiered"]`: the same call with `view: "tiered"`, `enabled: wanted && needsTieredBoard(highest.data?.boards.highestTier, owned)`.
  - The rows render below the recent searches. The Books empty prompt is no longer shown.
  - While `readNext` loads, it shows a `Skeleton` of height 200. If `readNext` failed and there is no data, it shows `ErrorState` with `book.readNextLoadFailed` and Retry, in the server rows' place.
  - If a tier query failed and there is no data, it shows the same `ErrorState`, with Retry refetching that query, in the tier row's place.
  - The tier row's See all runs `router.push(topShelfHref(row.board!, "all", null))`.
  - A card tap runs `router.push(workPath(workId, segments) as never)`.

- [ ] **Step 1: Export `topShelfHref`. Add `ReadNextShelf`, the i18n keys, and the `SearchIdle` and `SearchScreen` wiring.**
- [ ] **Step 2: Run the mobile checks.** Run `npm run typecheck --workspace mobile && npm test --workspace mobile`. Expected: PASS. The pt-PT `CatalogOf` check catches a missing key.
- [ ] **Step 3: Device pass** (`device-checker`). Open Search → Books with an empty box on the fixture account and check:
  - rows appear in order
  - captions show
  - a cover tap opens the work page
  - tier "See all" opens Top Shelf in the Games tab
  - typing hides the rows
  - pt-PT copy fits
  - dark mode works
- [ ] **Step 4: Commit.** Message: `Show read-next rows on Search → Books`.

## Before merge

- Run the `security-review` skill: this adds an `authGuard` route that returns data derived from the caller's library.
- After deploy, time a cold `read-next:globals` build on production data (the `timeSync` log line), then check the OTA fingerprint before the mobile update.
