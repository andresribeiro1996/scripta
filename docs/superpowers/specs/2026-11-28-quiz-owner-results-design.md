# Quiz owner results: summary, board, hardest first

Agreed with the user on 2026-11-28 from a phone screenshot and two rounds of mockups (layout "B"). Applies to the owner's view of their own published quiz: mobile `QuizEditorScreen` (Results tab) and web `QuizEditorPage` (`PublishedSection`'s results).

## Why

The owner's Results screen is the plain list it was before the 2026-11-03 player results redesign (`docs/superpowers/specs/2026-11-03-quiz-results-design.md`). The user said it "needs care". Specifically, the per-question part can't answer the question it's there for:

- Every pick bar is the same accent brown, so you can't see which choice was right.
- Choices nobody picked are missing, so a question shows two or three bars instead of four.
- The heading is "Q1 · Anna Karenina": the answer's title, which reads like the question. The cover, quote, blurb or characters the players actually saw aren't shown.
- The board has no avatars, no times on mobile, no first-place accent and no pull-to-refresh, unlike the board players see.

## Goals

- At a glance, the owner sees how the quiz is doing: how many played, the average score, the hardest question.
- The board looks and reads exactly like the players' leaderboard, with the owner's own play highlighted if they played.
- Each question shows what was asked, which choice was right, and how every choice was picked. Hardest questions come first.
- Web and mobile show the same thing, built from one shared model.

## Non-goals

- Tapping a player to see their answers.
- Names linking to profiles (still deferred, see the 2026-11-03 spec).
- Paging the board, or a server-built summary.
- Changes to the Questions tab, the players' results, or the empty, loading and error states of the owner's Results.

## Anti-goals

- The owner's board drifting from the players' board. They share one row component per client, not two lookalikes.
- A question card whose heading gives the answer.

## Approaches

1. **Clients build the screen from data they already have (picked).** The owner's quiz already holds every question (`options`, `answerIndex`, `workId`) and every book's cover, title, quote, blurb and characters. `GET /quizzes/:id/results` already returns plays (score, time, avatar) and per-question pick counts. One pure function in `@scripta/shared` turns those into the screen's model, and both clients draw it. The server adds one field, `isYou`.
2. **Server builds the summary and cards.** Rejected: the client already has every piece, and a new reply shape has to keep being sent to installed apps that read the old one.
3. **Mobile only, logic in the screen.** Rejected: web has the same plain table, and logic both clients need belongs in `@scripta/shared`.

## Layout (top to bottom)

Mockup: `.superpowers/brainstorm/24745-1795878666/shots/B-v2-real-fonts.png` (not committed; `.superpowers/` is git-ignored).

1. **Summary tiles**, three in a row, each a `surface` panel with a `border`. Each has a large `accent` number over a `textDim` caption:
   - `3` / "players": the number of plays on the board.
   - `1.7` / "avg of 4": the mean score to one decimal, written with the locale's decimal mark (`decimalText`), over `questionCount`. A whole mean still shows one decimal (`2.0`).
   - `Q1` / "hardest": the question with the lowest share right (`correctCount / answerCount`). Ties go to the earlier question in quiz order. The tile is left out when no question has any answers, for example on legacy plays.
2. **"Players"** heading, then the board: the same rows as the players' leaderboard (rank, with first place in `accent`; avatar; name with the guest caption; score over time). The owner's own play gets the `accentSoft` background and the accent ring on its avatar, with no visible "you" text. Assistive tech hears "You", as on the players' board. There is no "Just you so far" line: that copy is aimed at a player.
3. **"Hardest first"** heading, then one card per question (`surface`, `border`, `radius-lg`).
   - **Header:** on the left, the prompt. Under the caption "Q1 · Cover" (question number in quiz order, then the type's short label as the Questions tab shows it):
     - cover questions show the cover thumbnail;
     - quote and blurb prompts sit in curly quotes, in italics, clamped to two lines (`scoreRowPrompt`'s quoting);
     - character questions show the plain names;
     - title-to-cover questions show the title.
     
     On the right, a pill reads "1 of 3" (`correctCount` of `answerCount`). It is `dangerSoft`/`danger` when fewer than half got it right, `accentSoft`/`accent` otherwise.
   - **Choices:** all of the question's options, including ones nobody picked. Each row has a label, a bar (fill = count / `answerCount` on a `border` track) and the count.
     - The right answer is first, with "✓", `success` text and a `success` bar.
     - The others follow by count, most first, with ties in option order. They have `textDim` text and a `textDim` bar at about 55% opacity.
     - A choice with no picks has an empty track and "0".
     - Labels use `quizOptionLabel`, so title-to-cover choices read as titles.
   - **Order:** the lowest share right comes first, with ties in quiz order. A question with no answers at all goes last, with no pill and every bar empty. This also replaces the server's text sort of question ids (`q0, q1, q10, q2`), which the clients no longer rely on.

Web uses the same order and pieces inside `PublishedSection`, replacing its results table and per-question stats. The Questions list above it stays as it is. Mobile's Results page scrolls with pull-to-refresh, which refetches the owner results query.

## Shared model

Add a pure function to `packages/shared/src/quizzes/` that takes the owner's `Quiz` and the owner results (`plays`, `stats`, `questionCount`) and returns:

- the summary: player count, mean score and the hardest question's number, if there is one;
- the cards, in display order, each with: question number, type, prompt (kind plus value), the right/answered counts, a "low" flag, and the choices in display order (label, count, share, `correct`).

Labels and copy stay with each client's i18n; the model returns values, not strings.

- Both editors already hold the full published document: `current.data` on mobile, `quiz.data` on web. That includes `books` with cover, title, quote, blurb and characters, since the draft editor edits those fields. No extra fetch is needed.
- Cards come from the quiz's `questions`. A `stats` entry whose `questionId` matches no question is ignored. *(Call made while writing this up.)*

Deriving the prompt from a question and its book is currently written twice: `toPublicQuestion` in `backend/src/modules/quizzes/service.ts:93` and `quizPreview` in `packages/shared/src/quizzes/preview.ts:9`. Move it into one shared function and use it in both places and in the new model, so there's no third copy. *(Call made while writing this up:)* the shared function returns the raw prompt from the book, `""` when there is no book or text, with no trimming or slicing. That is the backend's current behaviour, so players see no change. `quizPreview` keeps its own skip, trim and 180-character slice on top of it.

## Data

- `GET /quizzes/:id/results` plays gain `isYou: boolean`, true for the play whose `voter_user_id` is the owner's id. This is additive: an older client ignores it, and a newer client on an older backend sees `undefined` and shows no highlight.
- A play the owner made while signed out is a guest play with no link to them, so it is never highlighted. *(Call made while writing this up.)*
- In `@scripta/shared`, `ResultPlay` gains an optional `isYou?: boolean`, since an older server doesn't send it. `PublicResultPlay` stays `Omit<ResultPlay, "playId"> & { isYou: boolean }`.
- No new route or query parameter, and no schema change.

## Components

- **Mobile:** move the board rows out of `Leaderboard` in `QuizPlayScreen.tsx` into a component both the play screen and `QuizEditorScreen` render. It takes `plays` (each with `isYou`) and `questionCount`. The play screen keeps its "Just you so far" line outside the shared rows.
- **Web:** the same split for `QuizLeaderboard`'s `<ol>` in `frontend/src/components/quiz/QuizResults.tsx`.
- Strings in en and pt-PT for "players", "avg of {total}", "hardest", "Players", "Hardest first", "{correct} of {answered}", and the spoken labels below. The spoken "You" reuses the players' board's `quizzes.you`. Remove the strings the old view used once nothing reads them (`quizzes.statLine`, `quizzes.questionCorrect`, the table headers if unused).

## Accessibility

- Each tile is read as one phrase: "3 players", "Average 1.7 out of 4", "Hardest question: question 1".
- Each card is a group read as "Question 1, cover, 1 of 3 right".
- Each choice is read as "Anna Karenina, right answer, 1 pick" or "Moby-Dick, 1 pick". Colour is never the only signal: the ✓ and the spoken "right answer" carry it.

## Left to the builder

- pt-PT wording, following the existing quiz strings.
- Thumbnail sizes, spacing and the tile font size, within the design tokens and the mockup.
- Whether the web tiles and cards sit in one column or widen on large screens, within `PublishedSection`'s existing width.
- Test placement, following each package's existing quiz tests.

## Verification

- Shared unit tests for the model: hardest-first order with ties, a hardest-tile tie, zero-pick choices, a question with no stats, a whole-number mean, an empty `stats`, and title-to-cover labels.
- A backend test that the owner's results mark their own play `isYou`, and only that one.
- A mobile device pass (`device-checker`) on the owner's Results tab with several players, including the owner, before merge.
