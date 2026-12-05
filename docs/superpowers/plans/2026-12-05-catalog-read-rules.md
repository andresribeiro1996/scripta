# Catalog Read Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The award grouping, award order and series-name matching become pure functions in `books/domain`. The SQLite adapter only queries and resolves aliases. No behaviour change.

**Architecture:** The same move as the 11-16 `pickSeries`/`rankSeriesMatches` extraction: the adapter maps rows and calls a domain function. `works.ts` drops its duplicate sort.

**Tech Stack:** TypeScript, `node:sqlite`, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-catalog-read-rules-design.md`

**Base:** `main`. This lane touches only `backend/src/modules/books/` and `backend/package.json`.

A is `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`, and T is its test file. Line numbers are as of `7727e66b`. Find tests by their quoted titles; line numbers are only a hint.

## Global Constraints

- No behaviour change. Adapter tests that stay keep their assertions word for word.
- No comments in code. `domain/` files don't import `ports.ts`, so types flow from `domain/` to `ports.ts`.
- Every new `*.test.ts` goes into the explicit `test` list in `backend/package.json`.
- Verify each task with `node scripts/gate.mjs` before committing.

## Review Focus

- **Two prizes announced at the same instant** come out in `PRIZES` order, so Booker before Hugo, from the repository itself and not only from `works.ts`. Task 1 test.
- **A work with both a nomination row and a win row for the same `prize:year`**, in either row order, shows one award with `won: true`. Task 1 test.
- **A prize year with nominations only** is still dropped from recent awards (T "recentAwards ignores prize years with nominations only…"). Task 1 test.
- **A one- or two-character series query** still gets exact matches but no prefix matches. Task 2 test.
- **A series name that differs only in its leading article** ("The Expanse" vs "Expanse") still matches exactly. Task 2 test.

---

### Task 1: Award rules in `domain/awards.ts`

**Files:**
- Modify: `backend/src/modules/books/domain/awards.ts`
- Create: `backend/src/modules/books/domain/awards.test.ts`
- Modify: `backend/package.json`
- Modify: `backend/src/modules/books/domain/ports.ts`
- Modify: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`
- Modify: `backend/src/modules/books/works.ts`
- Test: `backend/src/modules/books/works.test.ts`

**Interfaces:**
- Produces, in `domain/awards.ts`:
  - `export interface RecentAward`, moved unchanged from `ports.ts:24-31`;
  - `export const PRIZE_ORDER = Object.keys(PRIZES)`;
  - `export type AwardYearRow = { prize: string; won: boolean; honoree: string | null; createdAt: string; workId: string }`;
  - `export function recentAwardsFrom(rows: AwardYearRow[], year: number, since: string): RecentAward[]`;
  - `export function rollUpAwards(rows: Array<{ root: string; prize: string; year: number; won: boolean }>): Map<string, WorkAward[]>`.

- [ ] **Step 1: Write `domain/awards.test.ts` and register it in `backend/package.json`**

  The `recentAwardsFrom` tests:
  - A prize dates from its first winning row (in row order), and a later win doesn't change the date.
  - The honoree is the first non-null honoree among the winning rows: a first win with `honoree: null` followed by a win with `"X"` gives `"X"`.
  - A prize whose `announcedAt < since` is dropped. A prize with only nomination rows is dropped.
  - Nominees exclude winners, and each list keeps first-seen order without duplicates.
  - The order is `announcedAt` descending. Equal `announcedAt` goes in `PRIZE_ORDER` order: `"booker"` before `"hugo-novel"` when both are at the same instant.

  The `rollUpAwards` tests:
  - A nomination row followed by a win row for the same root and `prize:year` gives one award with `won: true`, and so does the reverse row order.
  - Each root's list is ordered won first, then year descending, then prize ascending.
  - Rows of two roots stay apart.
- [ ] **Step 2: Run `cd backend && npx tsx --test src/modules/books/domain/awards.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement the functions and move the type and constant**

  - `ports.ts` imports `RecentAward` from `./awards.js`.
  - Delete `works.ts:178`. `PRIZES` stays imported there, because `works.ts:201` still uses it.
- [ ] **Step 4: Rewire the adapter and `works.ts`**

  - `recentAwards(year, since)` maps `yearAwardsStmt` rows (`won === 1`, `created_at`, `work_id`) and returns `recentAwardsFrom(rows, year, since)`.
  - `awardsOf` keeps its `rootOf` resolution and returns `rollUpAwards(rows)`.
  - `works.ts:196-197` drops `.sort(...)`.
  - Drop `RecentAward` from A:5's import from `../../domain/ports.js`; the adapter no longer names it.
  - Move `works.test.ts` "breaks announcedAt ties in prize-list order" (`:306-312`, which uses a real repository) word for word into T, as "recentAwards breaks announcedAt ties in prize-list order". It is the proof that the adapter applies the tie-break.
- [ ] **Step 5: Run the gate**

  Run: `cd backend && npx tsx --test src/modules/books/domain/awards.test.ts src/modules/books/works.test.ts src/modules/books/adapters/sqlite/sqliteBooksRepository.test.ts`, then `node scripts/gate.mjs`.
  Expected: PASS, with T's `recentAwards…` and `awardsOf…` tests unchanged.
- [ ] **Step 6: Commit**

  `git commit -m "Move award grouping and order into books/domain/awards"`

### Task 2: Series-name matching in `domain/series.ts`

**Files:**
- Modify: `backend/src/modules/books/domain/series.ts`
- Test: `backend/src/modules/books/domain/series.test.ts`
- Modify: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts`
- Test: `backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.test.ts`

**Interfaces:**
- Produces: `export function seriesQueryNames(query: string, hitNames: string[]): Map<string, { name: string; exact: boolean }>`, in `domain/series.ts`. `query` is already passed through `withoutArticle` (from `./searchRank.js`).

- [ ] **Step 1: Add the `seriesQueryNames` tests to `domain/series.test.ts`**
  - The query `"expanse"` (already article-free, as the adapter passes it) against `["The Expanse", "Expanse Origins"]` gives the `seriesNameKey("The Expanse")` key with `exact: true`, and the `seriesNameKey("Expanse Origins")` key with `exact: false`.
  - A two-character query keeps exact matches only.
  - The first hit with a given name key wins.
  - A hit with an empty name key is skipped.
  - A Portuguese name with a leading article ("O Senhor dos Anéis") matches its article-free query exactly.
- [ ] **Step 2: Run `cd backend && npx tsx --test src/modules/books/domain/series.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement the function and use it**

  Move A:1443-1449 into `seriesQueryNames`. `searchSeries` calls `seriesQueryNames(query, hits.map((row) => row.name))`.
- [ ] **Step 4: Prune the adapter tests**

  In T, delete "gives a two-character query no prefix matches" (T:3147) and "matches a Portuguese series exactly without its leading article" (T:3165); the domain tests cover them, and T:2554 still covers diacritics.

  Keep:
  - "matches whole words, ranks exact before prefix and ignores a leading article" (the end-to-end FTS proof);
  - "ignores a leading article in the query as well as in the name" (T:3171), because the query's article is stripped in the adapter (A:1439), where no domain test reaches;
  - "lists a merged work once under its canonical id…".
- [ ] **Step 5: `node scripts/gate.mjs`.** Expected: PASS. Then commit with `git commit -m "Move series-name matching into books/domain/series"`.
