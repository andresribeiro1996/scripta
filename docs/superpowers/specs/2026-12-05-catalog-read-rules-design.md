# Award and series-search rules out of the books adapter

From the 2026-12-05 architecture review (candidate 4). A = `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`. Line numbers are as of `7727e66b`.

## Problem

The SQLite adapter still makes catalog decisions in TypeScript after its queries:

- **`recentAwards`** (A:1518-1546) groups a year's award rows by prize and splits winners from nominees. It dates each prize by its first winning row and drops prizes announced before `since`. Then it sorts by `announcedAt`, newest first. Its one caller, `books/works.ts:196-197`, re-sorts with a prize-list tie-break (`PRIZE_ORDER`, `works.ts:178`). So the order rule is written twice, and the tie-break is tested only through `works.ts` (`works.test.ts:306`).
- **`awardsOf`** (A:1484-1497) rolls alias works up to their canonical work and collapses duplicate `prize:year` rows. Winning over a nomination depends on the statement's `ORDER BY won DESC` (A:539).
- **`searchSeries`** (A:1437-1456) decides which matched names count, and how: a name matches exactly when it equals the query without its leading article, and by prefix only for queries of 3+ characters. Only the ranking moved to `domain/series.ts:80` (`rankSeriesMatches`) in the 11-16 review. The matching rules are tested only through SQLite and FTS (T:3134-3171).

## Decision

No behaviour change.

- `domain/awards.ts` (it exists and holds `PRIZE_ITEMS`) gains:
  - `RecentAward`, moved from `domain/ports.ts:24-31`; `ports.ts` imports it from here;
  - `PRIZE_ORDER = Object.keys(PRIZES)`, moved from `works.ts:178`;
  - `recentAwardsFrom(rows: AwardYearRow[], year: number, since: string): RecentAward[]`, with `AwardYearRow = { prize: string; won: boolean; honoree: string | null; createdAt: string; workId: string }`. It holds today's grouping, dating (first winning row), honoree (first non-null honoree among the winning rows) and `since` filter, and the full order: `announcedAt` descending, then `PRIZE_ORDER` index. Rows arrive in the statement's order (prize, `created_at`, rowid), and "first winning row" keeps meaning first in that order;
  - `rollUpAwards(rows: Array<{ root: string; prize: string; year: number; won: boolean }>): Map<string, WorkAward[]>`. It keeps one award per root and `prize:year`, preferring a win whatever the row order. Each root's list is ordered won first, then year descending, then prize ascending: today's SQL order, now stated rather than inherited.
- `domain/series.ts` gains `seriesQueryNames(query: string, hitNames: string[]): Map<string, { name: string; exact: boolean }>`. It holds today's loop at A:1443-1449. `query` is already stripped of its article, as the adapter does at A:1439.
- The adapter keeps the SQL and the alias and canonical resolution, and calls these functions. `works.ts` drops its own sort.
- Tests:
  - New `domain/awards.test.ts`, in `backend/package.json`'s list, tests the rules on plain arrays. The real-repository tie-break test moves from `works.test.ts:306` into the adapter test.
  - The adapter keeps its tests for what needs SQLite: alias roll-up, canonical ids, the upgrade date and the FTS match.
  - The pure matching cases in T:3134-3171 (exact before prefix, two-character queries, leading articles) get domain tests. Adapter tests that only re-assert those rules are deleted. The end-to-end match test stays, and so does the query-article test, because the query's article is stripped in the adapter.

## Considered and dropped

- **Series membership** (`seriesMembers` A:1381-1388, `castRows` A:1406-1427) and **the character choice** (`charactersOfIds` A:653-675, "own list, else the longest alias list"). Each rule is a one-line expression inside SQL-driven alias resolution. A domain function would be as wide as what it hides (deletion test).
- **Deleting `removeSeriesNames` and `setWikipediaSites`.** They are not dead: `backend/scripts/fill-hardcover.mjs:65` and `backend/scripts/fill-wikipedia-counts.mjs:59` call them.
