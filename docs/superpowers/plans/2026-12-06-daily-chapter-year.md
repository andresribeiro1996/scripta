# Daily Chapter Year Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No UTC day without a Daily Chapter edition. The server falls back to today's draft, then to an archive rerun. A one-click "schedule all drafts" action. Twelve reviewed monthly packs for 2026-12-27 → 2027-12-26.

**Architecture:** `today()` in `dailyChapterService.ts` gains a fill step: publish today's draft; if that fails, move the draft to the first free date; otherwise insert a rerun row cloned from an old edition. A new admin route loops the existing `publish`. Content is repo-only: a deeper extractor run over a new source manifest builds `candidate-bank-2027.json`, and packs in `docs/daily-chapter/packs/` are checked by `scripts/daily-chapter-bank.test.mjs` and imported end-to-end by the backend test.

**Tech Stack:** Fastify + `node:sqlite` (backend), React + TanStack Query (web admin), `@scripta/shared` API client, Python 3 stdlib extractor, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-06-daily-chapter-year-design.md`

## Global Constraints

- Every existing `publish` check stays unchanged: approved questions, theme fit, answer = book title, unused questions, five distinct books.
- API changes are additive. Mobile is not touched. The `/today` response shape is unchanged.
- Rerun id: `rerun-<YYYY-MM-DD>`. Rerun intro: `From the archive, first played on <D Month YYYY>. ` + original intro, cut to 500 characters.
- Packs: `docs/daily-chapter/packs/<YYYY-MM>.json` + `.md`, `status: "editorial-reviewed"`, top-level `startDate`, ≤100 editions, file < 1,048,576 bytes.
- Pack days: `2027-01` = 2026-12-27 → 2027-01-31 (36); `2027-02`…`2027-11` = calendar months; `2027-12` = 2027-12-01 → 2027-12-26 (26). 365 in total.
- Wednesdays and Saturdays (UTC) are written-clue (`blurb_title`) editions; all other days are `quote_title`.
- Difficulty per edition: `easy, easy, medium, medium, stretch`. All four answer positions are used in every edition.
- A book appears at most once in any 7 days, across the classics pack and every year pack.
- No question id and no normalized prompt appears twice across launch, classics and every pack.
- No code comments (repo rule). A failed `publish` is `DailyChapterError` or `ZodError`. Catch exactly those two and let anything else propagate; never a bare catch.

## Review Focus

- The first `today()` call of a day must fill the day exactly once. Two calls must return the same edition id, not two reruns (Task 1 test `fills a day once`).
- A rerun must not reveal answers before the player plays: `review("rerun-…")` returns 403 on its day (Task 1 test).
- A draft for today that fails `publish` must not leave the day empty, and the draft must survive (Task 1 test `moves a failing draft`).
- "Schedule all drafts" must not touch past-dated drafts or already-scheduled editions, and one bad draft must not stop the rest (Task 2 test).
- A clue must not contain its own title or the author's surname (Task 6 test).
- A draft whose question no longer passes the schema (`ZodError`) must not turn `/today` into a 400 for the whole day, or stop "Schedule all drafts" (Tasks 1 and 2 tests).

---

## Phase 1: Safety net (one PR)

### Task 1: Fill today with a draft or a rerun

**Files:**
- Modify: `backend/src/modules/quizzes/domain/dailyChapter.ts`
- Modify: `backend/src/modules/quizzes/adapters/sqlite/sqliteDailyChapterRepository.ts`
- Modify: `backend/src/modules/quizzes/dailyChapterService.ts`
- Test: `backend/src/modules/quizzes/dailyChapter.test.ts`

**Interfaces:**
- Produces: `StoredDailyChapter` gains `rerunOf?: string`. `DailyChapterRepository.insertRerun(edition: StoredDailyChapter): boolean` (INSERT … `ON CONFLICT DO NOTHING`, with `snapshot` and `published_at` set; returns `changes > 0`). The service's `today()` keeps its return type.

- [ ] **Step 1: Write the failing tests** in `dailyChapter.test.ts`, using `setup()`/`seed()`. A rerun only needs a past published edition.
  - `today publishes a draft dated today`: seed `"d1"` on `2030-01-01` (unpublished). `service.today().board.id === "d1"` and `repo.edition("d1").publishedAt` is set.
  - `moves a failing draft and reruns the oldest past edition`: on `2030-01-01` seed and publish `"old"`. Move to `2030-01-03`. Seed `"bad"` on `2030-01-03` with `approve = false`. `today().board.id === "rerun-2030-01-03"`. `repo.edition("bad").date === "2030-01-04"` and it is still unpublished. The board intro starts with `"From the archive, first played on 1 January 2030. "`.
  - `fills a day once`: two `today()` calls on an empty day return the same board id. `repo.editions().filter(e => e.date === today).length === 1`.
  - `insertRerun ignores a taken date`: the second `repo.insertRerun` for the same date returns `false` and does not throw.
  - `a draft that fails the schema still leaves the day filled`: save a question, then overwrite its stored row (`repo.saveQuestion` with an invalid `sourceUrl` such as `"http://x"`) and attach it to today's draft. `today()` returns a rerun and does not throw. The draft has moved.
  - `reruns pick never-rerun editions first, then the least recently rerun`: publish `"a"` (2030-01-01) and `"b"` (2030-01-02). The empty days 01-03, 01-04 and 01-05 produce `rerunOf` = `a`, `b`, `a`.
  - `a rerun plays and hides its answers until played`: on the rerun day, `review("rerun-…")` rejects with 403. `play("rerun-…", guest, answers)` succeeds. History counts the rerun as that day's edition.
  - `no published edition leaves the day empty`: a fresh DB gives `today().board === null`.
- [ ] **Step 2: Run** `npm run build --workspace @scripta/shared && npm test --workspace backend -- --test-name-pattern="rerun|draft dated today|fills a day once|failing draft|no published edition"`. Expected: the new tests fail.
- [ ] **Step 3: Implement** `insertRerun` in the repository. In the service, add a private `fillToday(date: string): void`, called first in `today()` when no published edition has `date === today`:
  1. A draft on `date` → `try { publish(id) } catch (DailyChapterError | ZodError) { move it }`. To move it, use `repo.saveEdition({ ...draft, date: firstFreeAfterLatest })`, where `firstFreeAfterLatest` = the latest date of any edition + 1 day. The service has no logger; the moved draft in the admin calendar is the signal.
  2. If the date is still empty, pick the source edition: published, `date < date`, no `rerunOf`. Prefer editions no rerun has used as a source, oldest date first; otherwise the one whose latest rerun date is oldest. Then `insertRerun({ ...source, id: "rerun-" + date, date, rerunOf: source.id, intro, snapshot: source.snapshot, publishedAt: now })`. Format the date with `toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })`.
- [ ] **Step 4: Update the two existing tests whose day now fills.** Their intent ("yesterday's edition closes") still holds; only the `board: null` assertion changes:
  - `dailyChapter.test.ts` "daily submissions respect UTC boundaries…" (around line 171). On 2030-01-02, assert `service.today().board?.id === "rerun-2030-01-02"` and `repo.edition("rerun-2030-01-02")?.rerunOf === "edition-1"`. Keep the `/closed/` assertion for `edition-1`.
  - The launch-fortnight test (around line 310). On 2030-01-16, assert that the board id is `"rerun-2030-01-16"`.
  - Note: the bank and launch test around line 203 now moves draft `chapter-01` on its day. It still passes; leave it.
- [ ] **Step 5: Run** the same command, then the full `npm test --workspace backend`. Expected: PASS. Change no other test; if another one breaks, stop and report it.
- [ ] **Step 6: Commit** `git add` the four files, with the message "Fill an empty Daily Chapter day with today's draft or an archive rerun".

### Task 2: Schedule all drafts (backend route + shared client)

**Files:**
- Modify: `backend/src/modules/quizzes/dailyChapterService.ts`
- Modify: `backend/src/modules/quizzes/dailyChapterRoutes.ts`
- Modify: `packages/shared/src/quizzes/dailyChapter.ts`
- Modify: `packages/shared/src/quizzes/dailyChapterApi.ts`
- Test: `backend/src/modules/quizzes/dailyChapter.test.ts`
- Test: `packages/shared/src/quizzes/dailyChapterApi.test.ts`

**Interfaces:**
- Consumes: `publish(id)` (existing).
- Produces: shared type `DailyChapterScheduleResult { scheduled: string[]; failed: Array<{ id: string; date: string; message: string }> }`, next to `DailyChapterEditorial`. Service `scheduleDrafts(): DailyChapterScheduleResult`. Route `POST /daily-chapter/admin/schedule-drafts` (admin preHandler, `no-store`). Client `scheduleDrafts: () => request<DailyChapterScheduleResult>("/daily-chapter/admin/schedule-drafts", { method: "POST", auth: "required" })`.

- [ ] **Step 1: Write the failing tests:**
  - `schedule all drafts publishes every future draft in date order and reports failures`: seed `"a"` (01-02), `"bad"` (01-03, unapproved) and `"c"` (01-04) at `2030-01-01`. The result is `{ scheduled: ["a","c"], failed: [{ id: "bad", date: "2030-01-03", message: "Review and approve all five questions before scheduling." }] }`.
  - It skips already published editions, and a draft dated before today (set via `repo.saveEdition` directly) is not attempted.
  - The route gives 401 without a token and 403 for `reader`. For `editor` it returns 200 with the same body.
  - A draft whose question fails the schema (`ZodError`) lands in `failed`, and later drafts are still scheduled.
  - In `dailyChapterApi.test.ts`, following the existing per-method pattern: `scheduleDrafts` POSTs `/daily-chapter/admin/schedule-drafts` with `auth: "required"`.
- [ ] **Step 2: Run** `npm run build --workspace @scripta/shared && npm test --workspace backend -- --test-name-pattern="schedule all drafts"`. Expected: FAIL.
- [ ] **Step 3: Implement** `scheduleDrafts`: unpublished editions with `date >= today()`, sorted ascending. `publish` each one and catch `DailyChapterError` or `ZodError` into `failed`; for a `ZodError` the message is its first issue's message. Let anything else propagate. Add the route and the client method.
- [ ] **Step 4: Run** the same command, then `npm test --workspace backend`, `npm run typecheck --workspace backend`, `npm run build --workspace @scripta/shared` and `npm test --workspace @scripta/shared`. Expected: PASS.
- [ ] **Step 5: Commit** "Add a schedule-all-drafts action to the Daily Chapter admin API".

### Task 3: Schedule all drafts button (web admin)

**Files:**
- Modify: `frontend/src/pages/AdminDailyChapterPage.tsx`

**Interfaces:**
- Consumes: `dailyChapterApi.scheduleDrafts()` from Task 2.

- [ ] **Step 1: Let `act()` take the notice from the action.** Change it to `act(action: () => Promise<unknown>, notice: (result: unknown) => string = () => "Saved.")`, so existing callers keep "Saved.".
- [ ] **Step 2: Add** a `BUTTON_SECONDARY` "Schedule all drafts" button in the Edition calendar section, below "Schedule saved edition", disabled while `busy`. Its notice is `Scheduled N editions.` When there are failures, the notice adds ` N failed:` and renders the failures as a `<ul>` with one `<li>` per failure: `<date> · <id>: <message>`. The notice region keeps `role="status"`.
- [ ] **Step 3: Run** `npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend`. Expected: PASS.
- [ ] **Step 4: Verify in the browser** against a dev backend (`docs/dev-workflow.md`), on a dev DB where classics is not yet imported. As the dev editor, import `docs/daily-chapter/classics-three-weeks.json` with a future start date that has no drafts after it, click the button, and check that the notice reads "Scheduled 21 editions."
- [ ] **Step 5: Commit** "Add a Schedule all drafts button to the Daily Chapter admin".

After Task 3: run the `security-review` skill, because an unauthenticated `GET /daily-chapter/today` now publishes a draft. Then open the Phase 1 PR via the `land` skill. The backend and web deploy is the owner's, and it must happen before 2026-12-27.

---

## Phase 2: Quotation supply and year checks (one PR)

### Task 4: Deep passage extraction

**Files:**
- Modify: `scripts/daily-chapter-sources.py`
- Create: `scripts/build-daily-chapter-bank-2027.mjs`
- Test: `scripts/daily-chapter-bank.test.mjs`

**Interfaces:**
- Produces: `python3 scripts/daily-chapter-sources.py <sources> <cache> <out> [deep]`. Without `deep`, behaviour is byte-identical to today. With `deep`, the script reads the first half of the spine's passage-bearing chapters (`ceil(n/2)`, at least 3) and picks up to 10 distinct passages round-robin. Fewer than 5 is still an error. `node scripts/build-daily-chapter-bank-2027.mjs <passages.json>` imports `buildBank` and writes `docs/daily-chapter/candidate-bank-2027.json`, with no count assertions and no coverage report.

- [ ] **Step 1: Write the failing tests**, driving the Python the way the existing parser test does, with a synthetic 8-chapter EPUB fixture of 4 passages per chapter in a local cache directory:
  - `default extraction keeps five passages from the first three chapters`: 5 passages, all from chapters 1–3. This pins today's behaviour.
  - `deep extraction reads the first half and keeps up to ten passages`: 10 passages, all from chapters 1–4 and distinct, with at least one from chapter 4. That proves the early stop no longer cuts deep mode at 3 chapters.
- [ ] **Step 2: Run** `node --test scripts/daily-chapter-bank.test.mjs`. Expected: the deep test fails; the default test and the existing tests pass.
- [ ] **Step 3: Implement.** The early stop at `daily-chapter-sources.py:78-79` applies only in default mode. Deep mode reads the whole spine, then keeps the first `ceil(n/2)` passage-bearing chapters (at least 3). Factor the selection into `select(chapters, deep)`. A re-run resumes from the download cache, which matters because one HTTP error stops the build.
- [ ] **Step 4: Run** the same command. Expected: all pass.
- [ ] **Step 5: Commit** "Let the Daily Chapter extractor read deeper into each book".

### Task 5: Source manifest and 2027 candidate bank

**Files:**
- Create: `docs/daily-chapter/sources-2027.json`
- Create: `docs/daily-chapter/candidate-bank-2027.json`
- Modify: `docs/daily-chapter/README.md`
- Test: `scripts/daily-chapter-bank.test.mjs`

- [ ] **Step 1: Build the manifest.** Copy all 100 records of `sources.json` unchanged, with the same `revision`. A question id is `sha256(repo + text)`, so a re-pinned revision would give one id two different proofs across the banks. Then add about 250 Standard Ebooks repositories that are not in `sources.json`, each as `{ repository, themeIds, revision }`, with `revision` pinned from `gh api repos/standardebooks/<repo>/commits/master --jq .sha`. Draft theme tags come from the 40 `DAILY_CHAPTER_THEMES`. Prefer well-known novels and story collections across the themes.
- [ ] **Step 2: Extract and build:** `python3 scripts/daily-chapter-sources.py docs/daily-chapter/sources-2027.json /tmp/atmyshelf-daily-source-cache /tmp/atmyshelf-daily-passages-2027.json deep && node scripts/build-daily-chapter-bank-2027.mjs /tmp/atmyshelf-daily-passages-2027.json`. Drop and re-pin any repository that fails, and record the drop in the README. Target: at least 2,500 candidates in total.
- [ ] **Step 3: Write the test** `2027 bank has unique, source-proofed candidates`: at least 2,500 questions, unique ids, every proof's `textSha256` equal to the sha256 of its prompt, every `sourceUrl` pinned to its revision. Every id that also appears in `candidate-bank.json` has the same prompt, `sourceUrl` and proof `fileSha256`.
- [ ] **Step 4: Run** `node --test scripts/daily-chapter-bank.test.mjs`. Expected: PASS.
- [ ] **Step 5: Document** in `README.md`, in two short paragraphs: what the 2027 bank is (about 5 MB), how to rebuild it, and that it is never imported in production.
- [ ] **Step 6: Commit** "Add the 2027 Daily Chapter source manifest and candidate bank".

### Task 6: Year-wide pack checks

**Files:**
- Modify: `scripts/daily-chapter-bank.test.mjs`
- Modify: `backend/src/modules/quizzes/dailyChapter.test.ts`

**Interfaces:**
- Produces: the test `year packs` in the bank test, and the test `every year pack imports and schedules on its dates` in the backend test. Both read every `docs/daily-chapter/packs/*.json` in name order and treat a missing `packs/` folder as zero packs (`existsSync` first). Zero packs pass, so the tests can land before content. `assertReviewedEditions` gains an optional `proofs` argument (the banks' `sources[].passages`, by question id).

- [ ] **Step 1: Write `year packs`.** For each pack, check:
  - its name matches `\d{4}-\d{2}`;
  - `startDate` follows the previous pack's last day; the first pack starts on `2026-12-27`;
  - its days run `1..n` with no gaps;
  - `status === "editorial-reviewed"`, the file size is under 1,048,576 bytes, and `n <= 100`;
  - `assertReviewedEditions(pack, bank, proofs)`, with the lookup across `candidate-bank.json` and `candidate-bank-2027.json`. For every quote, its `quoteProof.fileSha256`, `paragraph` and `path` equal the bank proof for that id;
  - theme fit: every quote's book has the edition's `themeId` among its draft tags in the bank's `books` (match on title and author). Clue books are checked by the reviewer and recorded in the `.md`;
  - Wednesday and Saturday editions are all `blurb_title` and other days are all `quote_title`;
  - every clue has `rights.basis === "original"`, and its prompt, lowercased, contains neither the lowercased title nor the author's last word as a whole word. Build the pattern from regex-escaped text (`s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")`) wrapped in `\b`, and only check titles and surnames of 4 or more letters. A question listed in the pack's top-level `titleCluesAllowed: string[]` is exempt; the `.md` must say why;
  - no question id or normalized prompt repeats across launch, classics and all packs;
  - a book is ≥ 7 days apart from its last use, with absolute dates computed from classics (start `2026-12-06`) and each pack's `startDate`.

  When 12 packs exist, also assert the total is 365 days and the last date is `2027-12-26`.
- [ ] **Step 2: Write the backend test**, reproducing production as the classics test does (around lines 352-356). Clock at `2026-10-30T00:00:00Z`. Import `candidate-bank.json`, `launch-fortnight.json` (start `2026-10-30`) and `classics-three-weeks.json` (start `2026-12-06`), each scheduled. Then import every year pack with its `startDate`, editor `"editor"`, and assert `service.scheduleDrafts().failed` deep-equals `[]`. For each pack's first and last date, set the clock and check that `today().board.id` equals that day's edition id.
- [ ] **Step 3: Run** `node --test scripts/daily-chapter-bank.test.mjs && npm test --workspace backend`. Expected: PASS with zero packs.
- [ ] **Step 4: Commit** "Check Daily Chapter year packs across pack boundaries".

After Task 6: open the Phase 2 PR via `land`.

---

## Phase 3: Monthly packs (one PR per pack, in order)

### Pack procedure (used by Tasks 7–18)

Each pack task follows these steps for its own month. Packs depend on the earlier ones for reuse and spacing, so they run strictly in order.

- [ ] **Step 1: Draft.**
  - **Quote days:** take candidates from `candidate-bank-2027.json`, plus unused `candidate-bank.json` candidates. Copy each candidate's id, prompt, options and proof into the classics format (`quoteProof`). The edition's theme must be one of each book's bank tags.
  - **Clue days:** write original clues about well-known modern books. Set `rights: { basis: "original", evidence: … }` and `book.sourceUrl` to the publisher's or an authoritative page. Put both checked sources, and the theme fit, in `reviewNotes`. Lead with themes that classics can't cover.
  - **Every edition:** a title, and an intro of at most 500 characters.
- [ ] **Step 2: Independent review.** A separate reviewer agent checks quotes against the pinned source files and clues against both cited pages. It looks for:
  - wrong explanations;
  - passages or clues that don't pin down one book;
  - distractors that are companion books, or another answer in the same edition;
  - the same scene reused on another day;
  - spoilers past the premise;
  - clue books that don't fit their theme.

  Fix every finding.
- [ ] **Step 3: Write `<month>.md`** in the format of `classics-three-weeks.md`: queue table, review findings, and import steps with this pack's `startDate`. The steps say: before importing, check the edition calendar for a stray draft on any of this pack's dates (a draft that failed on its day is moved to the day after the latest edition, which is this pack's first day); move or fix it first, or the import returns 409. Then import, then click **Schedule all drafts**.
- [ ] **Step 4: Run** `node --test scripts/daily-chapter-bank.test.mjs && npm test --workspace backend`. Expected: PASS.
- [ ] **Step 5: Commit** "Add the <Month YYYY> Daily Chapter pack", and land it via `land`.

### Task 7: Pack 2027-01

**Files:**
- Create: `docs/daily-chapter/packs/2027-01.json`
- Create: `docs/daily-chapter/packs/2027-01.md`

Follow the pack procedure. `startDate` is `2026-12-27`, the last day is `2027-01-31`, and there are 36 editions.

### Task 8: Pack 2027-02

**Files:**
- Create: `docs/daily-chapter/packs/2027-02.json`
- Create: `docs/daily-chapter/packs/2027-02.md`

Follow the pack procedure. `startDate` is `2027-02-01`, the last day is `2027-02-28`, and there are 28 editions.

### Task 9: Pack 2027-03

**Files:**
- Create: `docs/daily-chapter/packs/2027-03.json`
- Create: `docs/daily-chapter/packs/2027-03.md`

Follow the pack procedure. `startDate` is `2027-03-01`, the last day is `2027-03-31`, and there are 31 editions.

### Task 10: Pack 2027-04

**Files:**
- Create: `docs/daily-chapter/packs/2027-04.json`
- Create: `docs/daily-chapter/packs/2027-04.md`

Follow the pack procedure. `startDate` is `2027-04-01`, the last day is `2027-04-30`, and there are 30 editions.

### Task 11: Pack 2027-05

**Files:**
- Create: `docs/daily-chapter/packs/2027-05.json`
- Create: `docs/daily-chapter/packs/2027-05.md`

Follow the pack procedure. `startDate` is `2027-05-01`, the last day is `2027-05-31`, and there are 31 editions.

### Task 12: Pack 2027-06

**Files:**
- Create: `docs/daily-chapter/packs/2027-06.json`
- Create: `docs/daily-chapter/packs/2027-06.md`

Follow the pack procedure. `startDate` is `2027-06-01`, the last day is `2027-06-30`, and there are 30 editions.

### Task 13: Pack 2027-07

**Files:**
- Create: `docs/daily-chapter/packs/2027-07.json`
- Create: `docs/daily-chapter/packs/2027-07.md`

Follow the pack procedure. `startDate` is `2027-07-01`, the last day is `2027-07-31`, and there are 31 editions.

### Task 14: Pack 2027-08

**Files:**
- Create: `docs/daily-chapter/packs/2027-08.json`
- Create: `docs/daily-chapter/packs/2027-08.md`

Follow the pack procedure. `startDate` is `2027-08-01`, the last day is `2027-08-31`, and there are 31 editions.

### Task 15: Pack 2027-09

**Files:**
- Create: `docs/daily-chapter/packs/2027-09.json`
- Create: `docs/daily-chapter/packs/2027-09.md`

Follow the pack procedure. `startDate` is `2027-09-01`, the last day is `2027-09-30`, and there are 30 editions.

### Task 16: Pack 2027-10

**Files:**
- Create: `docs/daily-chapter/packs/2027-10.json`
- Create: `docs/daily-chapter/packs/2027-10.md`

Follow the pack procedure. `startDate` is `2027-10-01`, the last day is `2027-10-31`, and there are 31 editions.

### Task 17: Pack 2027-11

**Files:**
- Create: `docs/daily-chapter/packs/2027-11.json`
- Create: `docs/daily-chapter/packs/2027-11.md`

Follow the pack procedure. `startDate` is `2027-11-01`, the last day is `2027-11-30`, and there are 30 editions.

### Task 18: Pack 2027-12

**Files:**
- Create: `docs/daily-chapter/packs/2027-12.json`
- Create: `docs/daily-chapter/packs/2027-12.md`

Follow the pack procedure. `startDate` is `2027-12-01`, the last day is `2027-12-26`, and there are 26 editions. Task 6's 365-day assertion now applies.

`2027-01` should be merged by 2026-12-20, so the owner has a week to import it before 2026-12-27. That needs Phase 2 and a 36-edition pack with its review in 14 days. If it slips, the safety net reruns archive editions until it lands, and the pack's `startDate` moves to its import day: shorten pack `2027-01`, never overlap `2027-02`.
