# Quiz Owner Results Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the owner's plain quiz Results view on mobile and web with layout B: summary tiles, the players' board, and per-question cards sorted hardest first with every choice and the right answer marked.

**Architecture:** One pure function in `@scripta/shared` (`quizzes/ownerResults.ts`) turns the owner's quiz document and the existing `GET /quizzes/:id/results` reply into a display model. Mobile and web each draw that model and share their board rows with the players' leaderboard. The backend's only change is an added `isYou` flag on the owner's plays. Prompt derivation moves into one shared function.

**Tech Stack:** Fastify + node:sqlite (backend), TypeScript shared package, Expo/React Native (mobile), React + Tailwind v4 (web), `node:test` via tsx everywhere.

**Spec:** `docs/superpowers/specs/2026-11-28-quiz-owner-results-design.md`

## Global Constraints

- **Link deps first.** Before any task, run `npm run dev:link-deps` in the worktree, then check that `readlink node_modules/@scripta/shared` prints `../../packages/shared`. Without this, every consumer test compiles against the main checkout's shared package, and the new exports look missing (docs/dev-workflow.md:57-59).
- **API changes are additive.** `ResultPlay.isYou` is optional (`isYou?: boolean`). An older app ignores it. A newer client facing an older server gets `undefined`, which means no highlight, never an error (backend/CLAUDE.md, "Installed apps can't be updated from here").
- **Rebuild shared first.** Consumers read `@scripta/shared` from `dist/`. Run `npm run build --workspace @scripta/shared` before any backend, mobile or web typecheck or test that uses a new export.
- **Players' prompts don't change.** The public play payload's prompts must stay byte-for-byte the same after the prompt move. Existing backend tests pin this.
- **Tokens only.** Colours, spacing and radii come only from theme tokens (DESIGN.md, `mobile/src/ui`, `frontend/src/themes.css`):
  - right answer: `success` text and bar;
  - other picks: `textDim` text, with a `textDim` bar at about 55% opacity;
  - low pill (fewer than half right): `dangerSoft` / `danger`;
  - other pill: `accentSoft` / `accent`;
  - tiles and cards: `surface` + `border`.
- **No new accent button.** The design system allows one accent button per view.
- **Both locales, same placeholders.** Every new string has an `en` and a `pt-PT` entry with identical `{placeholders}` and plural keys. `catalogMismatches` tests enforce this on both clients.
- **Check before deleting.** Before deleting a string key, function or style, check with `rg` that nothing outside tests still uses it.
- **No code comments** (AGENTS.md).
- **Web test patterns stay true.** The web source tests in `frontend/scripts/test-page-frame.mts:203-207`, `test-panels-and-cards.mts:136-146` and `test-states-and-dialogs.mts:34-38` read `QuizEditorPage` and `QuizResults` source. Keep them passing by fixing the code, not the assertion (frontend/CLAUDE.md).

## Review Focus

1. **A question whose book is gone, or has no text.** `quizQuestionPrompt` returns `""`. The card shows its caption with no prompt, never an empty quote pair `“”` or a broken image. Test: Task 1, `ownerResultsModel gives no prompt when the book has no text`.
2. **Legacy plays with no answers.** `stats` is empty while plays exist. Tiles show players and the average, but no hardest tile. Every card keeps quiz order with no pill and empty bars. Test: Task 1, `ownerResultsModel with no stats keeps quiz order and has no hardest`.
3. **A stat for a question the quiz no longer has**, or a question with no stat. Orphans are ignored, and unanswered questions go last. Test: Task 1, `ownerResultsModel ignores orphan stats and puts unanswered questions last`.
4. **Newer client on an older server.** Owner plays have no `isYou`, so no row is highlighted and nothing throws. Both board components read `play.isYou` as falsy-safe. Test: Task 4, `owner results render without isYou`.
5. **The owner also played signed out.** That guest play is not highlighted. Only the signed-in play matching the owner's id is. Test: Task 2, `owner results mark only the owner's signed-in play as theirs`.

---

### Task 1: Shared owner results model and one prompt function

**Files:**
- Create: `packages/shared/src/quizzes/ownerResults.ts`
- Modify: `packages/shared/src/quizzes/draw.ts`
- Modify: `packages/shared/src/quizzes/preview.ts`
- Modify: `packages/shared/src/quizzes/labels.ts`
- Modify: `packages/shared/src/quizzes/types.ts`
- Modify: `packages/shared/src/quizzes/index.ts`
- Test: `packages/shared/src/quizzes/ownerResults.test.ts`
- Test: `packages/shared/src/quizzes/draw.test.ts`

**Interfaces:**
- Produces:
  - `quizQuestionPrompt(type: QuizQuestionType, book: QuizBookContent | undefined): string` in `draw.ts`.
    - Per type: `cover_title` → `coverUrl`, `title_cover` → `title`, `quote_title` → `quote`, `blurb_title` → `blurb`, `characters_title` → `characterPrompt(characters ?? [])`.
    - Returns `""` when the book or the field is missing. No trimming or slicing.
  - `quotedPrompt(type: QuizQuestionType, prompt: string): string` in `labels.ts`. It wraps `quote_title` and `blurb_title` prompts in `“…”` and returns any other prompt as is. `scoreRowPrompt` calls it.
  - `ResultPlay` (`types.ts:84-92`) gains `isYou?: boolean`. `PublicResultPlay` stays `Omit<ResultPlay, "playId"> & { isYou: boolean }`.
  - In `ownerResults.ts`, exported from the quizzes barrel:
    ```ts
    export type OwnerResultsPrompt = { kind: "cover"; url: string } | { kind: "text"; text: string; quoted: boolean };
    export interface OwnerResultsChoice { label: string; count: number; share: number; correct: boolean }
    export interface OwnerResultsCard { questionId: string; number: number; numberLabel: string; type: QuizQuestionType; prompt: OwnerResultsPrompt | null; correctCount: number; answerCount: number; low: boolean; choices: OwnerResultsChoice[] }
    export interface OwnerResultsModel { players: number; average: string; hardest: { number: number; label: string } | null; cards: OwnerResultsCard[] }
    export function ownerResultsModel(data: Pick<QuizData, "books" | "questions">, results: { plays: ReadonlyArray<{ score: number }>; stats: QuestionStat[] }, locale: Locale): OwnerResultsModel
    ```

**Rules the model implements** (the spec's "Layout" section, 1 and 3):
- **Summary.**
  - `players = plays.length`.
  - `average = decimalText(mean score, locale, 1)`, or `decimalText(0, locale, 1)` with no plays.
  - `hardest` is `{ number, label: numberLabel }` of the card with the lowest `correctCount / answerCount` among cards with `answerCount > 0`. `number` is 1-based quiz order. Ties go to the lower number. It is `null` when no card has answers.
- **Cards** are built from `data.questions`, not from `stats`. A stat with no matching question is ignored.
  - `number` = index + 1.
  - `numberLabel = sharedT(locale)("shared.labels.questionNumber", { number })`, so it reads "Q1" in en and "P1" in pt-PT.
  - `prompt` comes from `quizQuestionPrompt`. It is `null` when that returns `""`. Otherwise it is `{ kind: "cover", url }` for `cover_title`, and `{ kind: "text", text: quotedPrompt(type, raw), quoted: type is quote_title or blurb_title }` for every other type.
  - `low = correctCount * 2 < answerCount`.
- **Card order.** Cards with `answerCount > 0` come first, by share ascending, ties by `number`. Then cards with no answers, by `number`.
- **Choices.** Every option appears, each with:
  - `label = quizOptionLabel(type, option, data.books, locale)`;
  - `count` from the matching pick, or `0`;
  - `share = count / answerCount`, or `0` when `answerCount` is `0`;
  - `correct = index === answerIndex`.

  Order: the correct choice first, then by `count` descending, with ties in option order.

- [ ] **Step 1: Write the failing tests** in `ownerResults.test.ts`, using this fixture.

  **Books:**

  | id | title | content |
  |---|---|---|
  | `w1` | `Anna Karenina` | `coverUrl: "/ak.jpg"` |
  | `w2` | `Pride and Prejudice` | `quote: "It is a truth universally acknowledged"` |
  | `w3` | `1984` | `blurb: "Big Brother is watching"` |
  | `w4` | `Moby-Dick` | `characters: ["Ishmael", "Ahab", "Queequeg"]`, `coverUrl: "/md.jpg"` |

  Every book's `author` is `"A"`. Every other nullable field is `null`.

  **Questions:**

  | id | type | book | options | answerIndex |
  |---|---|---|---|---|
  | `q0` | `cover_title` | `w1` | `["Anna Karenina", "Moby-Dick", "Pride and Prejudice", "1984"]` | 0 |
  | `q1` | `quote_title` | `w2` | `["Moby-Dick", "Pride and Prejudice", "1984", "Anna Karenina"]` | 1 |
  | `q2` | `blurb_title` | `w3` | `["1984", "Moby-Dick", "Pride and Prejudice", "Anna Karenina"]` | 0 |
  | `q3` | `characters_title` | `w4` | `["Anna Karenina", "Moby-Dick", "1984", "Pride and Prejudice"]` | 1 |

  **Stats,** deliberately out of order:
  - `q3`: 3 answered, 2 right, picks `[{0,1},{1,2}]`
  - `q0`: 3 answered, 1 right, picks `[{0,1},{1,1},{2,1}]`
  - `q1`: 3 answered, 1 right, picks `[{0,1},{1,1},{2,1}]`
  - `q2`: 3 answered, 1 right, picks `[{0,1},{1,1},{2,1}]`

  **Plays:** scores `[4, 1, 0]`.

  The tests:
  - **`ownerResultsModel summarises and orders the quiz`.**
    - `players === 3`, `average === "1.7"`, and `hardest` deep-equals `{ number: 1, label: "Q1" }`.
    - With `"pt-PT"`: `average === "1,7"`, and `cards[0].numberLabel === "P1"`.
    - Card numbers are `[1, 2, 3, 4]`.
    - Card 1:
      - `prompt` deep-equals `{ kind: "cover", url: "/ak.jpg" }`, and `low === true`;
      - choice labels are `["Anna Karenina", "Moby-Dick", "Pride and Prejudice", "1984"]`;
      - counts are `[1, 1, 1, 0]`, and only the first is `correct`.
    - Card 2:
      - `prompt` deep-equals `{ kind: "text", text: "“It is a truth universally acknowledged”", quoted: true }`;
      - labels are `["Pride and Prejudice", "Moby-Dick", "1984", "Anna Karenina"]`.
    - Card 4:
      - `prompt` deep-equals `{ kind: "text", text: "Ishmael · Ahab · Queequeg", quoted: false }`, and `low === false`;
      - labels are `["Moby-Dick", "Anna Karenina", "1984", "Pride and Prejudice"]`;
      - counts are `[2, 1, 0, 0]`, and its first choice's `share` is `2 / 3`.
  - **`ownerResultsModel breaks hardest ties by quiz order`.** Change the stats so `q2` has 0 right of 3, with picks `[{1,2},{2,1}]`. Expect `hardest?.number === 3` and card numbers `[3, 1, 2, 4]`.
  - **`ownerResultsModel shows a whole average with one decimal`.** Plays `[2, 2]` give `average === "2.0"`.
  - **`ownerResultsModel with no stats keeps quiz order and has no hardest`.** `stats: []` gives:
    - `hardest === null` and card numbers `[1, 2, 3, 4]`;
    - every card has `answerCount === 0` and `low === false`;
    - every choice has `count === 0` and `share === 0`.
  - **`ownerResultsModel ignores orphan stats and puts unanswered questions last`.** Drop `q0`'s stat and add a stat for `"q9"`. Expect card numbers `[2, 3, 4, 1]`, and no card for `q9`.
  - **`ownerResultsModel gives no prompt when the book has no text`.** Set `w2.quote` to `null`, so card 2's `prompt === null`.
  - **`ownerResultsModel labels title-to-cover choices by title`.** Use a one-question quiz: a `title_cover` question on `w1` with options `["/ak.jpg", "/md.jpg", "/none.jpg"]`, `answerIndex: 0` and `stats: []`. Expect:
    - labels `["Anna Karenina", "Moby-Dick", <sharedT("en")("shared.labels.unknownBook")>]`;
    - `prompt` deep-equals `{ kind: "text", text: "Anna Karenina", quoted: false }`.

  In `draw.test.ts`, add **`quizQuestionPrompt returns the raw prompt for each type and "" without a book`**. Use one book per type, plus `quizQuestionPrompt("quote_title", undefined) === ""`.
- [ ] **Step 2: Run and confirm they fail.** Run `cd packages/shared && node --import tsx --test src/quizzes/ownerResults.test.ts src/quizzes/draw.test.ts`. Expected: FAIL, because the exports don't exist.
- [ ] **Step 3: Implement.**
  - Add `quizQuestionPrompt` and `quotedPrompt`, and route `scoreRowPrompt` through `quotedPrompt`.
  - Change `quizPreview` (`preview.ts:9`) to `quizQuestionPrompt(question.type, book).trim()`. Its skip and 180-character slice stay as they are.
  - Add `isYou?: boolean` to `ResultPlay`, write `ownerResults.ts`, and add `export * from "./ownerResults.js";` to `quizzes/index.ts`.
- [ ] **Step 4: Run the whole shared suite and build.** Run `npm test --workspace @scripta/shared && npm run build --workspace @scripta/shared`. Expected: PASS, including the existing `preview.test.ts` and `labels.test.ts`.
- [ ] **Step 5: Commit** with message `Add the shared owner quiz results model and one prompt function`.

### Task 2: Mark the owner's own play, and use the shared prompt on the server

**Files:**
- Modify: `backend/src/modules/quizzes/service.ts`
- Test: `backend/src/modules/quizzes/service.test.ts`

**Interfaces:**
- Consumes: `quizQuestionPrompt` and `ResultPlay.isYou?` (Task 1).
- Produces:
  - `GET /quizzes/:id/results` plays carry `isYou: boolean`, which is true only where `voter_user_id === userId` (the owner).
  - `toResultPlay(row, profiles, viewerId: string | null)` (`service.ts:78`) sets `isYou: row.voter_user_id !== null && row.voter_user_id === viewerId`.
  - `getPublicResults` passes `null` and keeps overriding `isYou` with its own rule (`:397`).

- [ ] **Step 1: Write the failing test** `owner results mark only the owner's signed-in play as theirs` in `service.test.ts`. Use `makeService()` and publish as `"u1"` (pattern at `:322`). Submit three plays:
  - `{ kind: "user", userId: "u1" }`;
  - `{ kind: "user", userId: "alice-id" }`;
  - `{ kind: "anonymous", playId: null }` with name `"u1"`.

  Then `getResults("u1", quizId)!.plays.filter((p) => p.isYou)` has length 1, and its `playId` is the `u1` play's id.
- [ ] **Step 2: Run and confirm it fails.** Run `npm run build --workspace @scripta/shared && cd backend && npx tsx --test src/modules/quizzes/service.test.ts`. Expected: FAIL, because `isYou` is undefined on every play.
- [ ] **Step 3: Implement.** Add the `toResultPlay` viewer parameter, pass `userId` from `getResults`, and pass `null` from `getPublicResults`. Replace the prompt ternary in `toPublicQuestion` (`:93-104`) with `quizQuestionPrompt(question.type, book)`. Drop the `characterPrompt` import if it becomes unused.
- [ ] **Step 4: Verify.** Run `npm run typecheck --workspace backend && npm test --workspace backend`. Expected: PASS, including the public results `isYou` tests in `routes.test.ts:124-197` and every play-board prompt test.
- [ ] **Step 5: Commit** with message `Mark the owner's own play in their quiz results`.

### Task 3: Mobile owner Results tab

**Files:**
- Create: `mobile/src/features/quizzes/LeaderboardRows.tsx`
- Create: `mobile/src/features/quizzes/OwnerResults.tsx`
- Modify: `mobile/src/features/quizzes/QuizPlayScreen.tsx`
- Modify: `mobile/src/features/quizzes/QuizEditorScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/quizzes.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/quizzes.ts`

**Interfaces:**
- Consumes: `ownerResultsModel`, `OwnerResultsModel`, `ResultPlay`, `QuestionStat` and `QuizData` (Task 1), plus `isYou` from Task 2.
- Produces:
  - `LeaderboardRows({ plays, questionCount }: { plays: ReadonlyArray<Omit<ResultPlay, "playId">>; questionCount: number })`. It renders the rows only, with no scroll container and no "Just you so far".
  - `OwnerResults({ data, results, refreshing, onRefresh }: { data: QuizData; results: { plays: ResultPlay[]; stats: QuestionStat[]; questionCount: number }; refreshing: boolean; onRefresh: () => void })`.

**Copy.** Add these to the en `quizzes.ts`; pt-PT wording is the builder's call:

| Key | en |
|---|---|
| `quizzes.ownerPlayers` | `{ one: "player", other: "players" }` |
| `quizzes.ownerAverage` | `"avg of {total}"` |
| `quizzes.ownerHardest` | `"hardest"` |
| `quizzes.ownerPlayersHeading` | `"Players"` |
| `quizzes.ownerHardestFirst` | `"Hardest first"` |
| `quizzes.ownerQuestionCaption` | `"{number} · {type}"`, where `{number}` is the card's `numberLabel` and `{type}` is the client's own Questions-list label: mobile `quizTypeLabel(type, locale)` (`mobile/src/features/quizzes/quizTypeLabel.ts:13`), web `t(QUIZ_TYPE_LABEL_KEYS[type])`. The two clients' labels differ, as their Questions lists already do (spec: "as the Questions tab shows it"). |
| `quizzes.ownerRight` | `"{correct} of {answered}"` |
| `quizzes.ownerPlayersSpoken` | `{ one: "{count} player", other: "{count} players" }` |
| `quizzes.ownerAverageSpoken` | `"Average {average} out of {total}"` |
| `quizzes.ownerHardestSpoken` | `"Hardest question: question {number}"` |
| `quizzes.ownerCardSpoken` | `"Question {number}, {type}, {correct} of {answered} right"` |
| `quizzes.ownerChoiceRightSpoken` | `{ one: "{label}, right answer, {count} pick", other: "{label}, right answer, {count} picks" }` |
| `quizzes.ownerChoiceSpoken` | `{ one: "{label}, {count} pick", other: "{label}, {count} picks" }` |

Remove `quizzes.statLine` and `quizzes.guestLower` once nothing reads them.

- [ ] **Step 1: Extract `LeaderboardRows`.** Move the row JSX from `QuizPlayScreen.tsx:305-322` into `LeaderboardRows.tsx`. Move its styles too: `leaderRow`, `ownRow`, `avatarRing`, `rank` and `leaderScore`. Copy `strong` and `grow` rather than moving them, since the play screen still uses them (`:372-373`). `Leaderboard` (`:294`) renders `<LeaderboardRows plays={data.plays} questionCount={data.questionCount} />`. It keeps its `ScrollView`, `RefreshControl` and the `isLoneViewer` line.
- [ ] **Step 2: Build `OwnerResults.tsx`.** It is a `ScrollView` with `RefreshControl` and `contentContainerStyle` padding `spacing.lg`. It computes `ownerResultsModel(data, results, locale)` and renders, in order:
  - **Tiles:** three `flex: 1` panels. The number is `typography` display-sized in `accent`, the caption is `textDim`, and each panel is `accessible` with its `…Spoken` label. The hardest tile shows `hardest.label` and is omitted when `hardest === null`.
  - **Players:** the heading, then `<LeaderboardRows plays={results.plays} questionCount={results.questionCount} />`.
  - **Hardest first:** the heading, then one card per `model.cards`. Each card is `surface`, `border` and `radii.lg`.
    - The **header row** is `accessible`, with `ownerCardSpoken`. It holds the caption on every card, then:
      - a cover thumbnail of about 30×44 for `kind: "cover"`, loaded through `coverUrlForApi(url, API_URL)` as the editor's `uriFor` does (`QuizEditorScreen.tsx:21`);
      - or the text for `kind: "text"`, which is italic and `numberOfLines={2}` when `quoted`;
      - or nothing more when `prompt === null`.

      The pill sits at the right of the header and is hidden when `answerCount === 0`.
    - **Choice rows** are a label (with "✓ " when correct) | a bar | the count. Each row is its own `accessible` element with its spoken label. Don't make the whole card `accessible`: on iOS that merges the choices into one element. Bar fill width is `share * 100%`, with the colours from Global Constraints.

  Use `dynamicType`, `typography` and `spacing` as the neighbouring `Leaderboard` does.
- [ ] **Step 3: Wire it into the editor.** Replace the results `ScrollView` in `QuizEditorScreen.tsx:168-183` with `<OwnerResults data={current.data} results={results.data!} refreshing={results.isRefetching} onRefresh={() => void results.refetch()} />`. The error, empty and skeleton branches before it stay unchanged. Delete the now-unused styles (`leaderRow`, `stat`, `pick`, `pickLabel`, `pickTrack`, `pickFill`) and imports, after an `rg` check.
- [ ] **Step 4: Add and remove strings** in both locales, per the Copy table.
- [ ] **Step 5: Verify.** Run `npm run build --workspace @scripta/shared && npm run typecheck --workspace mobile && npm test --workspace mobile`. Expected: PASS, including `mobile/src/i18n/i18n.test.ts` parity.
- [ ] **Step 6: Commit** with message `Draw the owner's quiz results as summary, board and hardest-first cards on mobile`.
- [ ] **Step 7: Device pass** via `device-checker`, after `node scripts/dev-status.mjs --json` shows the emulator is free; skip it if another worktree holds it. Setup:
  - Seed with `node scripts/dev-community.mjs`, which gives the dev account a 4-question, blurb-only quiz with one fixture play.
  - As the dev account, open that quiz's play link in the app and finish it, so the owner has a row and the board has two players.
  - For mixed cards, create a second quiz in the app with all question types, publish it, and play it once through its link.

  Everything is done through the UI; no direct DB writes. The web render test (Task 4) covers more than two players.

  Check the owner's Results tab against the spec's "Layout":
  - the tiles;
  - the owner's row highlighted, with first place in accent;
  - hardest-first cards with ✓ on the right choice and 0-pick rows;
  - pull-to-refresh.

  Also check the players' Leaderboard on the play screen still looks as before. This gates merge, not the PR.

### Task 4: Web owner results

**Files:**
- Create: `frontend/src/components/quiz/QuizBoardRows.tsx`
- Create: `frontend/src/components/quiz/OwnerResults.tsx`
- Modify: `frontend/src/components/quiz/QuizResults.tsx`
- Modify: `frontend/src/pages/QuizEditorPage.tsx`
- Modify: `frontend/src/i18n/messages/en/quizzes.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/quizzes.ts`
- Modify: `packages/shared/src/quizzes/labels.ts`
- Modify: `packages/shared/src/quizzes/labels.test.ts`
- Modify: `packages/shared/src/i18n/messages/en.ts`
- Modify: `packages/shared/src/i18n/messages/pt-PT.ts`
- Test: `frontend/scripts/test-quiz-owner-results.mts`

**Interfaces:**
- Consumes: the same pieces as Task 3, plus web `AuthorAvatar` (`components/CommunityAuthorAvatar.tsx:3`, props `{ author, size }`) and `QUIZ_TYPE_LABEL_KEYS` (`lib/quizTypeLabels.ts:4`).
- Produces:
  - `QuizBoardRows({ plays, questionCount }: { plays: ReadonlyArray<Omit<ResultPlay, "playId">>; questionCount: number })`, which renders the `<ol>`.
  - `OwnerResults({ data, results }: { data: QuizData; results: { plays: ResultPlay[]; stats: QuestionStat[]; questionCount: number } })`.

**Copy:** the same keys and en values as Task 3, added to the web catalogs. Remove `quizzes.player`, `quizzes.score`, `quizzes.time`, `quizzes.guestLower`, `quizzes.perQuestionStats` and `quizzes.questionCorrect` once nothing reads them.

- [ ] **Step 1: Write the failing render test** in `test-quiz-owner-results.mts`. Follow `test-quiz-results.mts:1-9` (`renderToStaticMarkup`, `MemoryRouter`, `QueryClientProvider`) and use Task 1's books, questions and stats, with these plays:

  | playId | playerName | anonymous | score | durationMs | isYou |
  |---|---|---|---|---|---|
  | `p1` | `testuser9823` | `false` | 4 | 48000 | `false` |
  | `p2` | `andre` | `false` | 1 | 92000 | `true` |
  | `p3` | `null` | `true` | 0 | 125000 | `false` |

  Every play has `avatarUrl: null` and `createdAt: "2026-11-28T00:00:00Z"`.
  - **`owner results show tiles, board and hardest-first cards`.** The markup:
    - contains `testuser9823` before `andre`, and `>1.7<`;
    - has the `quizzes.ownerHardestFirst` text before the first `Q1 · `;
    - shows a `✓ Anna Karenina` row;
    - has a choice count of `0` for `1984` in card 1.
  - **`owner results render without isYou`.** With plays that have no `isYou` field, rendering doesn't throw and no `<li` carries `bg-(--color-accent-soft)` (`assert.doesNotMatch(html, /<li[^>]*bg-\(--color-accent-soft\)/)`; the pills may use that colour).
- [ ] **Step 2: Run and confirm it fails.** Run `cd frontend && npx tsx --tsconfig tsconfig.app.json --test scripts/test-quiz-owner-results.mts`. Expected: FAIL, because the module doesn't exist.
- [ ] **Step 3: Extract `QuizBoardRows`** from `QuizResults.tsx:200-224`. `QuizLeaderboard` renders it and keeps its heading, its empty text and the `isLoneViewer` line.
- [ ] **Step 4: Build `OwnerResults.tsx`** with the same pieces and spoken labels as Task 3 Step 2, in Tailwind:
  - tiles: `PANEL`-style `rounded-xl border border-(--color-border) bg-(--color-surface)`, in a 3-column grid;
  - section headings: the page's `text-lg font-bold`;
  - cards: `rounded-xl` panels, with choices in a `grid-cols-[1fr_6rem_auto]` row;
  - the cover thumbnail as an `<img>` with empty `alt` (the card's label carries the meaning);
  - card groups as `role="group"` with `aria-label`.

  Keep to the width `PublishedSection` already has.
- [ ] **Step 5: Wire it into the editor.** In `QuizEditorPage.tsx`, replace the table and per-question stats (`:282-335`) with `{results.data && results.data.plays.length > 0 && <OwnerResults data={quiz.data} results={results.data} />}`. The `quizzes.results` heading and the `noOnePlayed` line stay. Remove the unused imports.
- [ ] **Step 6: Add and remove strings** in both locales. Then delete shared `quizQuestionLabel` (`labels.ts:18-22`), its test (`labels.test.ts:9-13`, plus its import), and `shared.labels.questionWithBook` in both shared catalogs. Check first with `rg quizQuestionLabel` and `rg questionWithBook` that nothing else reads them; both clients stopped by this step. `shared.labels.questionNumber` stays, since the model uses it.
- [ ] **Step 7: Verify.** Run `npm test --workspace @scripta/shared && npm run build --workspace @scripta/shared && npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend && npm run typecheck --workspace mobile`. Expected: PASS, including the new test, `test-i18n.mts` parity, the shared i18n parity, and the page-frame and panel source tests.
- [ ] **Step 8: Commit** with message `Draw the owner's quiz results as summary, board and hardest-first cards on web`.
