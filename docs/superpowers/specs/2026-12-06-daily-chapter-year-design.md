# Daily Chapter: a year with no empty days

## Why

Between 2026-11-13 and 2026-12-05 production served `board: null` every day. The launch fortnight had run out and nobody scheduled the next pack. The owner's goal is **no empty days**. Variety and themes come second.

The 21-day classics pack now covers 2026-12-06 → 2026-12-26. This design covers the year after it, **2026-12-27 → 2027-12-26 (365 days)**. It also covers every later year in which content runs short.

## Goals

- Every UTC day has a playable edition, even if content runs out or nobody schedules it.
- 365 new editions, reviewed and checked by tests, in the repo as monthly packs ready to import.
- Scheduling a pack takes one action, not one click per edition.

## Non-goals

- Mobile app changes. A rerun is an ordinary edition, so installed builds handle it unchanged.
- A content-management UI beyond the one new button.
- Importing a candidate bank into production. Packs carry their own books and questions.
- Portuguese-language editions.

## Anti-goals

- A rerun that leaks its answers to players before they play it today, or breaks a player's streak.
- Questions with wrong facts. The classics review found about 1 problem in 8 before fixes. At this volume the review has to be systematic, not a skim.
- Weakening any `publish` check (approved questions, five distinct books, theme fit, used questions) to fit content in.

## Approaches considered

- **A. Classic quotations only.** Fully source-verifiable, but 11 of 40 themes stay empty and the year is all 19th-century prose.
- **B. Quotations plus written clues about modern books.** Covers every theme and more familiar books. Clues have no source text to check, so they need their own fact check.
- **C. An archive safety net.** On a day with nothing scheduled, the server serves a past edition. This guarantees no empty day whatever happens to the content.

**Chosen: all three, plus a "schedule all drafts" action.** C removes empty days for good. A and B supply the year's content.

## Part 1: Archive rerun (backend)

When `today()` finds no published edition for the UTC date:

1. **A draft dated today goes live (owner's decision).** `today()` calls the existing `publish(id)` on it, with every check unchanged. A draft dated today is no longer private: to hold one back, the editor moves it to a later date first.
2. **A draft that fails `publish` moves out of the way (my call).** Its date changes to the first free date after the latest edition of any kind. It stays a draft, and the failure is logged, so the editor can find it in the calendar and fix it. Today's date is then free for step 3.
3. **Otherwise a rerun is created and returned**, as described below.

- **A rerun is a new edition row.** It copies an earlier published edition into a new edition: new id `rerun-<YYYY-MM-DD>`, date today, published now. The theme, the five question ids and the snapshot are copied from the original.
- **Old clients and stats need no change.** Plays, streaks, the calendar, recaps, `review` and `people` all key on edition id and date, so they treat the rerun as that day's edition. The today-only gates apply: `play()` accepts it, and `review` returns 403 until the player plays. Playing it does not touch the original edition's stats or recap.
- **Label (my call):** the title is kept. The intro becomes `From the archive, first played on <D Month YYYY>. ` followed by the original intro, cut to the 500-character limit.
- **Which edition (my call):** the oldest published, non-rerun edition with `date < today` that has never been the source of a rerun. If every edition has been rerun, use the one whose latest rerun is oldest. The rerun's stored data records its source id as `rerunOf`, so this choice can be computed.
- **Races:** `date` is `UNIQUE`. The repository inserts with `ON CONFLICT(date) DO NOTHING` and then reads the row back, so two concurrent requests return the same rerun. Publishing today's draft is already atomic (`published_at IS NULL` guard). Steps 1–3 run once per day, on the first `today()` call that finds no published edition.
- **Imports later:** after a rerun exists for a date, that date is taken. Importing a pack that covers it gets the usual 409. Packs are only ever imported for future dates, so this matters only for today.
- **Scheduling still matters.** "Schedule all drafts" is still worth running after an import: it runs the checks ahead of time, so a failing draft shows up days early instead of being moved on its day.
- **Known leak, accepted:** a player can open the original edition's `review` (past editions are open to signed-in users) and read the answers. This is the same exposure as a player who played the original. The rerun's purpose is to avoid an empty day, not to be a fresh puzzle.
- **First-run case:** if no published edition exists yet (tests, fresh dev DB), `today()` returns `board: null` as it does now.

## Part 2: Schedule all drafts (backend + web admin)

- `POST /daily-chapter/admin/schedule-drafts`, admin only. It calls the existing `publish(id)` for every unpublished edition with `date >= today`, in date order. A failure on one edition does not stop the rest (my call). The rerun covers any gap that results.
- Response: `{ scheduled: string[], failed: { id, date, message }[] }`.
- In `/admin/daily-chapter`, a **Schedule all drafts** button under the edition calendar shows the counts and lists any failures.

## Part 3: The year's content (repo only)

### Calendar and files

There are twelve packs, aligned to calendar months:

| Pack | Days |
|---|---|
| `2027-01` | 2026-12-27 → 2027-01-31 (36) |
| `2027-02` to `2027-11` | each calendar month |
| `2027-12` | 2027-12-01 → 2027-12-26 (26) |

Each pack is `docs/daily-chapter/packs/<YYYY-MM>.json` plus a `.md` in the format of `classics-three-weeks.md` (queue table, import steps, review notes). The JSON uses the existing editorial pack format with `status: editorial-reviewed`. It must stay under the 1 MB import limit and 100 editions.

### Mix (my call)

Two written-clue days a week, Wednesday and Saturday: 104 editions, 520 clues. The other 261 days are quotation editions: 1,305 quotations. A clue day's theme comes first from the themes classics can't cover, such as Cozy mysteries, Japanese fiction and Books about books.

### Quotation supply

The existing bank has about 395 unused passages from 100 books, and the classics pack already took the best ones. A year needs about 1,305, so the source list grows.

- A new manifest, `docs/daily-chapter/sources-2027.json`, adds Standard Ebooks books with draft theme tags. Aim for about 250 new books, so the quotation pool, old and new, reaches at least 2,500 candidates. That allows for review rejects.
- `scripts/daily-chapter-sources.py` takes passages from the **first half of each book's body chapters**, up to **10 per book**, spread across chapters. This keeps spoilers down. Today's behaviour (first three chapters, 5 per book) stays the default, so the existing bank still rebuilds byte-for-byte.
- The new bank output is `docs/daily-chapter/candidate-bank-2027.json`. It is a repo artifact for building packs and is not imported in production.

### Written clues

- Each clue is an original description of a book's premise: no quotation, `rights.basis: original`, `sourceUrl` set to the publisher's or another authoritative page for that book.
- A clue reveals nothing past the back-cover premise. It must not contain the title, the author or a unique proper noun that gives the answer away, unless guessing from it is the point and the difficulty label says so.
- Each clue is fact-checked against the cited page and one more independent source, and the review notes record both.

### Rules every pack must pass

These are checked by `scripts/daily-chapter-bank.test.mjs` across launch, classics and all packs together:

- No question id or normalized prompt is used twice across all packs.
- A book appears at most once in any 7 days, across pack boundaries.
- Quotation proofs match the bank (file hash, paragraph index, text hash) and point to Standard Ebooks.
- Each edition has five different books, with difficulty easy, easy, medium, medium, stretch.
- The correct answer is spread across all four positions within each pack.
- The theme fits every book in the edition.

The backend test imports each pack in date order, on top of the earlier packs, and publishes every edition. That exercises the server's own checks.

### Review

Every pack goes through the classics process:

1. Draft against the bank.
2. An independent review pass. Quotations are checked against the pinned source text. Clues are checked against their cited pages. The pass also looks for wrong explanations, passages that don't pin down one book, distractors that are companion books or another answer in the same edition, and the same scene reused across days.
3. Fixes.
4. The tests above.

The review findings go in the pack's `.md`.

## Rollout

1. Parts 1 and 2 merge first. The owner deploys the backend and web, as with any batch deploy. Mobile needs nothing.
2. Packs land as they pass review. `2027-01` must be imported and scheduled before 2026-12-27. Until then, the rerun covers any gap.
3. Import and scheduling happen in `/admin/daily-chapter` with the owner.

## Left to the builder

- Where the rerun creation sits (service or repository helper) and its test cases.
- The exact format of the intro's date (en).
- How the book list for `sources-2027.json` is chosen, as long as it serves the theme spread above.
- Whether pack generation runs one month per agent or in batches.
