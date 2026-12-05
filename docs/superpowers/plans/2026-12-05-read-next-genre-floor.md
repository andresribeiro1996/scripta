# Read-next genre floor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `GET /read-next?fill=1` adds "Popular in {genre}" rows until it returns at least 4 sections, so a reader with little history no longer sees a two-row Books page.

**Architecture:** The pure `buildReadNext` (backend works module) takes a `minSections` input; its genre loop keeps adding rows until the floor is met, over the reader's genres followed by every other ranked genre. The route passes the floor only when the client sends `fill=1`, which the shared `fetchReadNext` always does, so installed builds keep one genre row. The mobile shelf key gains the genre so several genre rows don't collide. No new queries, tables, routes or response fields.

**Tech Stack:** TypeScript, node:test (backend), React Native/Expo (mobile).

**Spec:** `docs/superpowers/specs/2026-12-05-read-next-genre-floor-design.md` (extends `docs/superpowers/specs/2026-11-29-search-read-next-design.md`)

## Global Constraints

- Floor: with `fill=1` the server returns at least **4** sections when enough genres have unowned works. Without `fill=1`, at most one genre row, as today.
- At least one genre row whenever any genre has an unowned qualifying work (today's behaviour).
- No book appears in two rows.
- Response shape unchanged: `{ sections: ReadNextSection[] }`, no new kind or field.
- Genre ranking rule (rating ≥ 3.8, ≥ 50 ratings, most-rated first) and the cache are untouched.
- Each row still holds at most `READ_NEXT_ROW` (10) books.

## Review Focus

- A book carried by two genres (Fantasy and Young Adult) shows in the first genre row only; the second row gets the next books, or is skipped if none are left.
- A reader with series, authors and prizes rows gets exactly one genre row, as today.
- A reader whose own genres have nothing unowned still gets catalog genres until the floor.
- The reader's genres come before bigger catalog genres they don't read.
- An older installed app (no `fill=1`) gets exactly one genre row, never several.

---

### Task 1: Genre rows fill to the floor

**Files:**
- Modify: `backend/src/modules/works/readNext.ts`
- Test: `backend/src/modules/works/readNext.test.ts`

**Interfaces:**
- Produces: `export const READ_NEXT_MIN_SECTIONS = 4` in `readNext.ts`. `ReadNextInput` gains `minSections: number`. `buildReadNext(input: ReadNextInput): ReadNextPicks` may now return several `{ kind: "genre" }` picks; with `minSections: 0` it returns at most one.

- [ ] **Step 1: Update the existing genre tests to the new behaviour**

In `readNext.test.ts`, the `input()` helper defaults `minSections: READ_NEXT_MIN_SECTIONS`. Then:
- "genre counts ignore want-to-read works": expect `[{ kind: "genre", genre: "Horror", workIds: ["h1"] }, { kind: "genre", genre: "Fantasy", workIds: ["f1"] }]`.
- "genre ties go to the genre with more qualifying works, then by name": first call expects Gamma `["g1","g2"]`, Alpha `["a1"]`, Beta `["b1"]`; after `ranking.delete("Gamma")` expects Alpha `["a1"]`, Beta `["b1"]`.
- Rename "empty library gets prizes and the catalog's biggest genre" to "empty library gets prizes, then catalog genres by size" and expect prizes, Big `["b1","b2"]`, Small `["s1"]`.

The other existing tests stay as they are and must still pass.

- [ ] **Step 2: Add the new tests**

```ts
const genres = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`G${i}`, [`g${i}`]]));

test("genre rows fill until the floor of sections", () => {
  const picks = buildReadNext(input({ winners: [{ workId: "p1", prize: "booker", year: 2024 }], genreRanking: genres(6) }));
  assert.equal(picks.length, READ_NEXT_MIN_SECTIONS);
  assert.deepEqual(picks.map((pick) => pick.kind), ["prizes", "genre", "genre", "genre"]);
});

test("a full page still gets exactly one genre row", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("s1", "A", 5)],
      series: [{ workId: "s1", name: "Saga", members: [{ workId: "s1", position: 1 }, { workId: "s2", position: 2 }] }],
      authorWorks: new Map([["a", ["x"]]]),
      winners: [{ workId: "p1", prize: "booker", year: 2024 }],
      genreRanking: genres(6),
    }),
  );
  assert.deepEqual(picks.map((pick) => pick.kind), ["series", "authors", "prizes", "genre"]);
});

test("a book in two genres shows only in the first genre row", () => {
  const picks = buildReadNext(
    input({
      genreRanking: new Map([
        ["Fantasy", ["shared", "f1"]],
        ["Young Adult", ["shared", "y1"]],
        ["Horror", ["shared"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [
    { kind: "genre", genre: "Fantasy", workIds: ["shared", "f1"] },
    { kind: "genre", genre: "Young Adult", workIds: ["y1"] },
  ]);
});

test("the reader's genres come first, then other catalog genres", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("r1")],
      genreRanking: new Map([
        ["Big", ["b1", "b2", "b3"]],
        ["Mine", ["m1"]],
        ["Mid", ["d1", "d2"]],
      ]),
      readerGenres: new Map([["r1", ["Mine"]]]),
    }),
  );
  assert.deepEqual(picks.map((pick) => (pick as { genre: string }).genre), ["Mine", "Big", "Mid"]);
});

test("without a floor only one genre row comes back", () => {
  const picks = buildReadNext(input({ minSections: 0, genreRanking: genres(6) }));
  assert.deepEqual(picks, [{ kind: "genre", genre: "G0", workIds: ["g0"] }]);
});

test("a reader whose genres are exhausted still gets catalog genres", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("m1")],
      genreRanking: new Map([
        ["Mine", ["m1"]],
        ["Other", ["o1"]],
      ]),
      readerGenres: new Map([["m1", ["Mine"]]]),
    }),
  );
  assert.deepEqual(picks, [{ kind: "genre", genre: "Other", workIds: ["o1"] }]);
});
```

Import `READ_NEXT_MIN_SECTIONS` alongside the existing imports.

- [ ] **Step 3: Run the tests to see them fail**

Run: `npm run build --workspace @scripta/shared && npm exec --workspace backend -- tsx --test src/modules/works/readNext.test.ts`
Expected: FAIL — `READ_NEXT_MIN_SECTIONS` is not exported, and the updated tests get one genre row.

- [ ] **Step 4: Implement in `buildReadNext`**

Replace the genre block (from `const genres = ...` to the `break`):
- Order: genres in `counts`, sorted as today (count desc, then `size` desc, then name); then every key of `input.genreRanking` not in `counts`, sorted by `size` desc, then name.
- Loop over that order. Before each genre, stop if at least one genre row exists and `picks.length >= input.minSections`. Take the genre's `free` works, sliced to `READ_NEXT_ROW`; skip the genre if none; add them to `taken`; push the row.

- [ ] **Step 5: Run the tests to see them pass**

Run: same command as Step 3.
Expected: all tests in the file PASS.

- [ ] **Step 6: Verify the package**

Run: `npm run typecheck --workspace backend` then `npm test --workspace backend`
Expected: both exit 0.

- [ ] **Step 7: Commit**

```bash
git add backend/src/modules/works/readNext.ts backend/src/modules/works/readNext.test.ts
git commit -m "Fill a short read-next page with more genre rows"
```

### Task 2: Opt-in `fill=1` on the route and the shared client

**Files:**
- Modify: `backend/src/modules/works/service.ts`
- Modify: `backend/src/modules/works/routes.ts`
- Modify: `packages/shared/src/works/api.ts`
- Test: `backend/src/modules/works/routes.test.ts`
- Test: `backend/src/modules/works/service.test.ts`

**Interfaces:**
- Consumes: `READ_NEXT_MIN_SECTIONS`, `ReadNextInput.minSections` from Task 1.
- Produces: `readNext(userId: string, fill: boolean): ReadNext` on the works service. `GET /read-next` accepts an optional query `fill`, only the value `"1"`. Shared `fetchReadNext()` (no new parameter) requests `/read-next?fill=1`.

- [ ] **Step 1: Write the failing tests**

In `routes.test.ts`, widen the `appWith` `readNext` stub to `(userId: string, fill: boolean) => unknown` and add:
- "GET /read-next passes fill only when the client sends fill=1": a stub recording `fill`; `/read-next` → `false`, `/read-next?fill=1` → `true` (both with `authorization: "Bearer good"`, both 200).
- "GET /read-next rejects any other fill value": `/read-next?fill=yes` → 400.

In `service.test.ts`, add "readNext fills genre rows only when asked": `readNextGlobals` returns no winners and three one-book genres; `readNextCards` returns a card for every id; `readNext("u1", false).sections` has length 1, `readNext("u1", true).sections` has length 3. Existing `readNext(...)` calls in the file pass `false`.

- [ ] **Step 2: Run them to see them fail**

Run: `npm exec --workspace backend -- tsx --test src/modules/works/routes.test.ts src/modules/works/service.test.ts`
Expected: FAIL — `fill` is not read by the route, and `readNext` ignores its second argument.

- [ ] **Step 3: Implement**

- `service.ts`: `readNext(userId: string, fill: boolean)` passes `minSections: fill ? READ_NEXT_MIN_SECTIONS : 0` to `buildReadNext`.
- `routes.ts`: parse the query with zod, `z.object({ fill: z.literal("1").optional() })`, using `safeParse` and the same 400 response the other query-parsing routes in the backend send (see `backend/src/modules/community/routes.ts`, the dashboard route with `kinds`). Call `service.readNext(request.user.id, parsed.data.fill === "1")`.
- `packages/shared/src/works/api.ts`: `fetchReadNext()` requests `"/read-next?fill=1"`.

- [ ] **Step 4: Run them to see them pass, then verify the packages**

Run: `npm run build --workspace @scripta/shared && npm test --workspace @scripta/shared && npm run typecheck --workspace backend && npm test --workspace backend`
Expected: all exit 0.

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/works/service.ts backend/src/modules/works/routes.ts backend/src/modules/works/routes.test.ts backend/src/modules/works/service.test.ts packages/shared/src/works/api.ts
git commit -m "Make the read-next genre floor opt-in with fill=1"
```

### Task 3: Unique shelf keys for several genre rows

**Files:**
- Modify: `mobile/src/features/search/SearchIdle.tsx`

**Interfaces:**
- Consumes: `ReadNextRow` from `mobile/src/features/search/readNextModel.ts` (`key`, optional `genre`), unchanged; shared `fetchReadNext` from Task 2.

- [ ] **Step 1: Key each `ReadNextShelf` by `${row.key}:${row.genre ?? ""}`**

In the `rows.flatMap` render (around line 97), replace `key={row.key}`.

- [ ] **Step 2: Verify**

Run: `npm run typecheck --workspace mobile` and `npm test --workspace mobile`
Expected: both exit 0.

- [ ] **Step 3: Commit**

```bash
git add mobile/src/features/search/SearchIdle.tsx
git commit -m "Key read-next shelves by genre so genre rows don't collide"
```

- [ ] **Step 4: Device pass (main session dispatches `device-checker`)**

Signed-in fixture account, Search → Books with an empty search box: at least 4 rows, several "Popular in …" rows with different genres, no repeated row or repeated cover across rows; pull to refresh or leave and return to Search, and the rows are unchanged (no duplicated shelves).

## Main-session check (no code): the empty tier-list row

- Ask the user which environment the test account is on (dev stack or production). Fetch the all-time Top Shelf boards there (`highestTier`, then `tiered`) the way `fetchTopShelf` calls them in `mobile/src/features/topShelf/api.ts`. For production, the user runs the read.
- Both boards empty → expected; note it in the PR description. A board with books → the row should have shown for an account that owns nothing: report it as a separate bug, don't fix it in this branch.
