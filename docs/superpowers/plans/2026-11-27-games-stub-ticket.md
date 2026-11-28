# Games Stub Ticket Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the tall games "ticket" card on mobile and web with a compact, icon-first ticket (body | perforation | stub), and give every games list the people counts it lacks.

**Architecture:** The backend adds optional count and progress fields to the lists it already serves. One pure module in `@scripta/shared` (`arena/ticket.ts`) turns any game row into a `TicketModel`: stub state, icon stats, and the words a screen reader speaks. Mobile `GameRow` and web `GameTicket` both draw that model.

**Tech Stack:** Fastify + node:sqlite (backend), TypeScript shared package, Expo/React Native (mobile), React + Tailwind v4 (web), `node:test` via tsx everywhere.

**Spec:** `docs/superpowers/specs/2026-11-27-games-stub-ticket-design.md`

## Global Constraints

- Every API change is an added **optional** field. An older app ignores it, and a newer client facing an older server leaves the stat, dots or champion cover out (backend/CLAUDE.md, "Installed apps can't be updated from here"). A missing count is left out, never shown as 0.
- Consumers read `@scripta/shared` from `dist/`. Run `npm run build --workspace @scripta/shared` before any backend, mobile or web typecheck or test that uses a new export.
- No visible words on a row except the title, the author's username and numbers. That rules out "VS", A/B/C chips, status chips, dates and "N books" captions. Every word a row used to show moves into its accessibility label.
- Icons on a row are decorative and hidden from assistive tech (mobile: `importantForAccessibility="no-hide-descendants"` / `accessibilityElementsHidden`; web: `aria-hidden="true"`).
- Every tappable control is at least 44pt/44px (`minimumTouchTarget`).
- Stub backgrounds use the `-soft` tokens, never a filled `accent`. The design system allows one accent button per view (DESIGN.md).
- Colours, spacing and radii come only from theme tokens (DESIGN.md / `mobile/src/ui`, `frontend/src/themes.css`).
- Every new string has an `en` and a `pt-PT` entry.
- Tournament voters = `COUNT(DISTINCT COALESCE(v.voter_user_id, v.voter_token))` over the tournament's duels, excluding the owner's own votes. This is the definition in `shelfTournamentsStmt` (`backend/src/modules/arena/adapters/sqlite/sqliteArenaRepository.ts:31-38`).
- Drafts and seeding brackets show no people count, because nobody can take part in them yet.
- Before deleting a function, string key or component, check with `rg` that nothing outside tests still uses it.
- No code comments (AGENTS.md).

## Review Focus

1. **Older server, newer client.** A Browse tournament without `currentRound`, `voterCount` or `championCover` renders with no dots, no people stat and a trophy icon, never "undefined", "NaN" or a fake 0. Test: Task 3, `contentTicket tolerates a server without the new fields`.
2. **Finished tournament with no cover.** Character tournaments often have no cover, so the stub falls back to the `champion` icon. Test: Task 3, `completed tournament without a cover shows the trophy icon`.
3. **Odd round numbers.** `currentRound` is 0 or above the total, or the bracket is 2 books. Dots stay within `1..total`. Test: Task 3, `round progress clamps to the bracket`.
4. **Signed-out viewer on Browse.** `viewerVoted` is `undefined`, so nothing punches. Test: Task 3, `undefined viewerVoted never punches`.
5. **Counting people, not votes.** One account voting from two devices counts once, the owner's own votes don't count, and anonymous tokens count separately. This must hold on the single-card path (web Home's followed tickets) as well as on lists. Tests: Task 1, `getVoterCounts counts each person once and skips the owner` and `single published card carries voters`.

---

### Task 1: Tournament voters, and round and champion on Browse

**Files:**
- Modify: `packages/shared/src/arena/types.ts`
- Modify: `packages/shared/src/community/types.ts`
- Modify: `backend/src/modules/arena/domain/ports.ts`
- Modify: `backend/src/modules/arena/adapters/sqlite/sqliteArenaRepository.ts`
- Modify: `backend/src/modules/arena/service.ts`
- Modify: `backend/src/modules/arena/adapters/communityGameSource.ts`
- Test: `backend/src/modules/arena/adapters/sqlite/sqliteArenaRepository.test.ts`
- Test: `backend/src/modules/arena/service.test.ts`
- Test: `backend/src/modules/arena/adapters/communityGameSource.test.ts`

**Interfaces:**
- Produces:
  - `Tournament.voterCount?: number` (`packages/shared/src/arena/types.ts:26-39`).
  - `TournamentSummary` (`packages/shared/src/community/types.ts:34-44`) gains `currentRound?: number; championCover?: string; voterCount?: number`.
  - Port `getVoterCounts(tournamentIds: string[]): Map<string, number>` on `ArenaRepository`. Ids with no voters are absent from the map, and empty input returns an empty map.
  - `PublishedTournamentRef` (`arena/service.ts:553-562`) gains optional `currentRound?: number; championCover?: string; voterCount?: number`. They're optional so `completedForParticipant` (`:352-368`) still type-checks without them.

- [ ] **Step 1: Write the failing repository test** `getVoterCounts counts each person once and skips the owner` in `sqliteArenaRepository.test.ts`. Use a started tournament owned by `owner`. Then add these votes:
  - token `t1` as user `u1` in duel A, and token `t2` as `u1` in duel B (one person on two devices);
  - anonymous token `t3` in duel A;
  - token `t4` as `owner` in duel B.

  Assert `repo.getVoterCounts([id]).get(id) === 2`, `repo.getVoterCounts([other]).has(other) === false` for a tournament with no votes, and `repo.getVoterCounts([]).size === 0`.
- [ ] **Step 2: Run it and confirm it fails.** Run `npm run build --workspace @scripta/shared && cd backend && npx tsx --test src/modules/arena/adapters/sqlite/sqliteArenaRepository.test.ts`. Expected: FAIL, `repo.getVoterCounts is not a function`.
- [ ] **Step 3: Implement `getVoterCounts` in three places.**
  - **The port.**
  - **The sqlite adapter.** One grouped statement over `json_each(?)`, like `votedAmong` (`sqliteArenaRepository.ts:167-171`), using the voters expression and owner exclusion from `shelfTournamentsStmt` (:33-34) without the `$until` clause, plus `GROUP BY d.tournament_id`.
  - **`createInMemoryArenaRepository`** (`service.test.ts:38`). It must dedupe on `voter_user_id ?? voter_token` and skip the owner's votes the same way, or the backend typecheck breaks.

  Then run `EXPLAIN QUERY PLAN` on the new statement against the test database. Confirm it drives from `json_each` into the duels index on `tournament_id` and then the votes index on `duel_id`, with no full scan of `votes`. Put the plan's one-line summary in the commit message. Production has no `ANALYZE` stats.
- [ ] **Step 4: Write the failing service and game-source tests.** Each test casts its own votes through `service.vote(tournamentId, duelId, token, workId, userId)`, using the token/user mix from Step 1.
  - `service.test.ts`, `listMine reports voters`: `service.listMine(owner, false)[0].voterCount === 2`.
  - `service.test.ts`: a tournament with no votes reports `voterCount === 0`.
  - `service.test.ts`, `getPublicSummary reports voters`: `service.getPublicSummary(id)!.voterCount === 2`.
  - `communityGameSource.test.ts`, `Browse cards carry round, voters and champion`: `getMany([activeId])[0].content` has `currentRound === 1`, `voterCount === 2` and no `championCover`. A completed tournament's card has `championCover === <final winner's cover>`.
  - `communityGameSource.test.ts`, `single published card carries voters`: `source.get(activeId)!.content.voterCount === 2`.
- [ ] **Step 5: Implement.**
  - `summariesWithPreviews` (`service.ts:148`) calls `repo.getVoterCounts(ids)` once and sets `voterCount: counts.get(row.id) ?? 0`.
  - `getPublicSummary` (`:418-423`) sets `voterCount` from `repo.getVoterCounts([tournament.id]).get(tournament.id) ?? 0`.
  - `toPublishedRef` (`:584`) copies `currentRound`, `voterCount` and `championCover: summary.winner?.cover`, each only when defined.
  - `toCard` (`communityGameSource.ts:4-12`) spreads each of the three onto `content` only when defined.
- [ ] **Step 6: Run the backend gates.** Run `npm run build --workspace @scripta/shared && npm run typecheck --workspace backend && npm test --workspace backend`. Expected: all pass.
- [ ] **Step 7: Commit.** `git add` the files above, then `git commit -m "Count tournament voters and send round and champion to Browse"`.

### Task 2: Ballots and plays on the owner's own lists

**Files:**
- Modify: `packages/shared/src/tierlists/types.ts`
- Modify: `packages/shared/src/quizzes/types.ts`
- Modify: `backend/src/modules/tierlists/service.ts`
- Modify: `backend/src/modules/quizzes/service.ts`
- Test: `backend/src/modules/tierlists/routes.test.ts`
- Test: `backend/src/modules/quizzes/routes.test.ts`

**Interfaces:**
- Produces:
  - `Tierlist.ballotCount?: number` (`packages/shared/src/tierlists/types.ts:17-31`).
  - `Quiz.playCount?: number` (`packages/shared/src/quizzes/types.ts:94-102`).
  - `TierlistsService.listTierlists(userId: string, includeCharacters: boolean): Array<Tierlist & { ballotCount: number }>`.
  - `QuizzesService.listQuizzes(userId: string): Array<Quiz & { playCount: number }>`.

  The route mappers `answer` (`tierlists/routes.ts:66`) and `quizToWorks` (`quizzes/wire.ts:10`) spread the row, so the new fields reach the wire unchanged.

- [ ] **Step 1: Write the failing route tests.**
  - `tierlists/routes.test.ts`, `GET /tierlists reports each list's ballots`: open voting on one list and cast one more ballot. That list's `ballotCount` equals `service.getVotingBoard(code)!.ballotCount`, which is the number Browse shows. A draft list reports `0`.
  - `quizzes/routes.test.ts`, `GET /quizzes reports each quiz's plays`: after one play by `u9` (reuse `publishedQuiz()`), the published quiz reports `playCount === 1`. A draft quiz reports `0`.
- [ ] **Step 2: Run them and confirm they fail.** Run `cd backend && npx tsx --test src/modules/tierlists/routes.test.ts src/modules/quizzes/routes.test.ts`. Expected: FAIL, `ballotCount`/`playCount` undefined.
- [ ] **Step 3: Implement.**
  - `listTierlists` (`tierlists/service.ts:278`) attaches counts from one `repo.ballotCountsByTierlist()` call (`?? 0`).
  - `listQuizzes` (`quizzes/service.ts:196`) attaches counts from one `repo.playCountsFor(ids)` call (`?? 0`).
- [ ] **Step 4: Run the backend gates.** Run `npm run build --workspace @scripta/shared && npm run typecheck --workspace backend && npm test --workspace backend`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Send ballot and play counts with the owner's game lists"`.

### Task 3: The shared ticket model

**Files:**
- Create: `packages/shared/src/arena/ticket.ts`
- Modify: `packages/shared/src/arena/index.ts`
- Modify: `packages/shared/src/i18n/messages/en.ts`
- Modify: `packages/shared/src/i18n/messages/pt-PT.ts`
- Test: `packages/shared/src/arena/ticket.test.ts`

**Interfaces:**
- Consumes:
  - Task 1's `Tournament.voterCount` and `TournamentSummary.{currentRound, championCover, voterCount}`.
  - Task 2's `Tierlist.ballotCount` and `Quiz.playCount`.
  - Existing helpers: `contentStatus`, `contentStatusBadge`, `gameActionLabel` and `ownedTierlistStatus` (`community/helpers.ts`); `gameStage` and `votedTierlistBadges` (`arena/gamesList.ts`); `itemNoun` (`characters/index.ts:50`); `tierlistBookCount` (`tierlists/tierlist.ts:22`).
- Produces (exported from `.` via `arena/index.ts`):

```ts
export type TicketTone = "accent" | "success" | "reference" | "neutral" | "punched";
export type TicketIcon = "tap" | "rank" | "play" | "open" | "edit" | "add" | "lock" | "done" | "champion";
export type TicketProgress = { kind: "rounds"; current: number; total: number } | { kind: "slots"; filled: number; total: number };
export type TicketStub = { tone: TicketTone; icon: TicketIcon; progress?: TicketProgress; championCover?: string };
export type TicketStatIcon = "book" | "characters" | "people" | "question";
export type TicketStat = { icon: TicketStatIcon; value: string; label: string };
export type TicketModel = { stub: TicketStub; stats: TicketStat[]; reference: boolean; status: string; progress?: string; action: string };
export function roundCount(bracketSize: number): number;
export function spokenTicket(ticket: Pick<TicketModel, "status" | "progress" | "action">, stats: ReadonlyArray<{ label: string }>): string;
export function contentTicket(content: PublishedContent, locale: Locale): TicketModel;
export function tournamentTicket(tournament: Tournament, own: boolean, locale: Locale): TicketModel;
export function tierlistTicket(tierlist: Tierlist, locale: Locale): TicketModel;
export function votedTierlistTicket(tierlist: VotedTierlist, locale: Locale): TicketModel;
export function quizTicket(quiz: Quiz, locale: Locale): TicketModel;
```

`spokenTicket` joins the non-empty values of `[status, progress, ...stats.map(label), action]` with `", "`. Clients pass `ticket.stats`, or their own stats when they override them (Top Shelf), so overridden numbers are spoken too.

The rules the tests pin:
- **Stub.** States follow the spec's table.
  - Tones: `accent` for tournaments, `success` for tier lists and completed tournaments, and `reference` for quizzes and promoted tier lists. Draft, seeding and closed games are `neutral`.
  - Viewer-voted open tier lists and played open quizzes are `punched`, with the `done` icon. An active tournament never punches.
  - A promoted tier list is `reference`/`open` with `reference: true` on every list, the voted list included. Promotion wins over closed.
- **Owned vs not.** `own` is `true` for the owner's tab and `false` for voted lists. It swaps the action icon (`tap`/`rank`/`play`) for `open`.
- **Champion.** A completed tournament's `championCover` comes from `TournamentSummary.championCover` (Browse) or `tournament.winner?.cover` (owned and voted lists). It's absent when neither has one.
- **Rounds.**
  - `roundCount(n) = max(1, round(log2(n)))`.
  - Rounds progress is `{ current: min(total, max(1, currentRound)), total }`, present only for active tournaments that have a `currentRound`.
  - Seeding gives `{ kind: "slots", filled: filledSlots, total: bracketSize }`.
- **Stats.**
  - First stat: `book` + count, or `characters` when there's a subject. Quizzes lead with `question` + question count instead. A seeding tournament's value is `"9/16"`, labelled with `shared.ticket.slotsFilled`.
  - Second stat: `people` with `voterCount` (tournaments), `ballotCount` (tier lists) or `playCount` (quizzes). It's omitted when the field is missing, and on drafts and seeding brackets.
  - Labels are `"<count> <noun>"`, with nouns from `itemNoun`, the existing `shared.helpers.questionNoun`, `ballotNoun` and `playNoun`, and the new `shared.helpers.voterNoun`.
- **Status.**
  - Browse uses `contentStatus` labels, joined with `", "` to the "Voted" badge label when `votedBadge` is set.
  - Owned tournaments are "Seeding" (`shared.gamesList.seeding`), "In progress" or "Completed" (`contentStatusBadge`). Don't use `tournamentBadge`, which would repeat the round.
  - Voted tournaments add ", Voted".
  - Owned tier lists use `ownedTierlistStatus`, voted tier lists `votedTierlistBadges` labels joined, and owned quizzes `contentStatusBadge(gameStage(...))`.
- **Progress label.** `shared.ticket.roundOf`, only when there's rounds progress.
- **Action.**
  - Browse rows use `gameActionLabel`.
  - Owned rows use `shared.ticket.edit` for drafts, `shared.ticket.seed` for seeding, and `shared.ticket.open` otherwise.
  - Voted tournaments use `voteInTournament`/`viewResults`.
  - Voted tier lists use `editRanking` while open and `viewRankings` otherwise.

New strings (en / pt-PT):
- `shared.helpers.voterNoun`: `{ one: "voter", other: "voters" }` / `{ one: "votante", other: "votantes" }`
- `shared.ticket.roundOf`: `"Round {round} of {total}"` / `"Ronda {round} de {total}"`
- `shared.ticket.slotsFilled`: `"{filled} of {size} slots filled"` / `"{filled} de {size} posições preenchidas"`
- `shared.ticket.open`: `"Open"` / `"Abrir"`
- `shared.ticket.edit`: `"Edit"` / `"Editar"`
- `shared.ticket.seed`: `"Continue seeding"` / `"Continuar a preencher"`

- [ ] **Step 1: Write the failing tests** in `ticket.test.ts`. Each test builds a fixture and asserts with `deepEqual`. Spoken text is asserted through `spokenTicket(model, model.stats)`.
  - `browse tournament in progress`: `{ kind: "tournament", status: "active", bracketSize: 16, currentRound: 2, voterCount: 42, viewerVoted: false }` →
    - stub `{ tone: "accent", icon: "tap", progress: { kind: "rounds", current: 2, total: 4 } }`;
    - stats `[{ icon: "book", value: "16", label: "16 books" }, { icon: "people", value: "42", label: "42 voters" }]`;
    - spoken `"In progress, Round 2 of 4, 16 books, 42 voters, Vote in tournament"`.
  - `voting in a running tournament doesn't punch`: the same fixture with `viewerVoted: true` → tone `accent`, and spoken starts `"In progress, Voted, Round 2 of 4"`.
  - `completed tournament shows the champion`: `status: "completed", championCover: "c.jpg"` → stub `{ tone: "success", icon: "champion", championCover: "c.jpg" }`.
  - `completed tournament without a cover shows the trophy icon`: no `championCover` → stub `{ tone: "success", icon: "champion" }`.
  - `own completed tournament shows its champion`: `tournamentTicket` with `status: "completed", winner: { ..., cover: "w.jpg" }` → `stub.championCover === "w.jpg"`.
  - `contentTicket tolerates a server without the new fields`: active, with no `currentRound` and no `voterCount` → stub has no `progress`, stats has one entry, and spoken contains no `"undefined"`, `"NaN"` or `" 0 "`.
  - `round progress clamps to the bracket`:
    - `roundCount(2) === 1`, `roundCount(16) === 4`, `roundCount(32) === 5`;
    - `currentRound: 0` gives `current: 1`;
    - `currentRound: 9` on 16 books gives `current: 4`.
  - `character tournament counts characters`: with a `subject` → first stat `{ icon: "characters", value: "16", label: "16 characters" }`.
  - `undefined viewerVoted never punches`: an open tier list and an open quiz with `viewerVoted` undefined → tones `success` and `reference`.
  - `tier list states`:
    - open, not voted → `{ tone: "success", icon: "rank" }`;
    - open, voted → `{ tone: "punched", icon: "done" }`;
    - closed → `{ tone: "neutral", icon: "lock" }`;
    - promoted → `{ tone: "reference", icon: "open" }` with `reference: true`.
  - `quiz states`: open → `{ tone: "reference", icon: "play" }`, played → `punched`/`done`, closed → `neutral`/`lock`. Stats are `[{ icon: "question", value: "10", label: "10 questions" }, { icon: "people", value: "23", label: "23 plays" }]`.
  - `own tournament states`:
    - seeding with 9 of 16 → stub `{ tone: "neutral", icon: "add", progress: { kind: "slots", filled: 9, total: 16 } }`, stats `[{ icon: "book", value: "9/16", label: "9 of 16 slots filled" }]`, spoken `"Seeding, 9 of 16 slots filled, Continue seeding"`;
    - active and own → icon `open` with action "Open";
    - active and not own → icon `tap` with action "Vote in tournament", and spoken includes "Voted".
  - `own tier list and quiz states`:
    - a draft (`voteCode: null`) → `{ tone: "neutral", icon: "edit" }`, no people stat, action "Edit";
    - a published list with `ballotCount: 3` → people stat `"3 ballots"`;
    - a published quiz with `playCount: 5` → `"5 plays"`.
  - `voted tier list states`:
    - open → `punched` with action "Edit ranking";
    - closed → `neutral`/`lock` with action "View rankings";
    - promoted → `{ tone: "reference", icon: "open" }` with `reference: true`.
  - `overridden stats are spoken`: `spokenTicket(model, [{ label: "12 likes" }])` contains `"12 likes"` and not `"16 books"`.
  - `pt-PT spoken summary`: the browse tournament fixture in `"pt-PT"` → spoken contains `"Ronda 2 de 4"` and `"42 votantes"`.
- [ ] **Step 2: Run them and confirm they fail.** Run `npm test --workspace @scripta/shared`. Expected: FAIL, `Cannot find module './ticket.js'`.
- [ ] **Step 3: Implement** `ticket.ts`, the `export * from "./ticket.js"` line in `arena/index.ts`, and the strings.
- [ ] **Step 4: Run the shared gates.** Run `npm run build --workspace @scripta/shared && npm test --workspace @scripta/shared`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Add the shared game ticket model"`.

### Task 4: Mobile stub ticket

**Files:**
- Create: `mobile/src/features/community/ticketGlyphs.ts`
- Modify: `mobile/src/ui/icon.tsx`
- Modify: `mobile/src/features/arena/arenaHome.ts`
- Modify: `mobile/src/features/community/DiscoverRow.tsx`
- Modify: `mobile/src/features/community/GameTicketArt.tsx`
- Modify: `mobile/src/features/arena/ArenaHomeScreen.tsx`
- Modify: `mobile/src/features/topShelf/TopShelfScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/sharing.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/sharing.ts`
- Modify: `mobile/src/i18n/messages/en/arena.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/arena.ts`
- Test: `mobile/src/features/community/ticketGlyphs.test.ts`
- Test: `mobile/src/features/arena/arenaHome.test.ts`
- Test: `mobile/src/features/arena/arena.i18n.test.ts`
- Test: `mobile/src/i18n/i18n.test.ts`
- Modify: `mobile/src/i18n/messages/en/community.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/community.ts`

**Interfaces:**
- Consumes: Task 3's model types, `spokenTicket`, `contentTicket` and the four owned/voted `*Ticket` functions.
- Produces:
  - `icon.tsx` gains three `GLYPHS` entries: `tap: { ios: "hand.tap", android: "touch_app" }`, `play: { ios: "play.fill", android: "play_arrow" }` and `question: { ios: "questionmark.circle", android: "help" }`.
  - `ticketGlyphs.ts`:
    - `ticketIconName(icon: TicketIcon): IconName`. The mapping is tap→`tap`, rank→`tierlist`, play→`play`, open→`chevronRight`, edit→`edit`, add→`add`, lock→`lock`, done→`confirm`, champion→`champion`.
    - `statIconName(icon: TicketStatIcon): IconName`. The mapping is book→`book`, characters→`characters`, people→`community`, question→`question`.
    - `stubPalette(tone: TicketTone, colors: ThemeColors): { background: string; foreground: string }`, where `ThemeColors` is the type of `useTheme().colors` (import it as a type only). The mapping is accent→`accentSoft`/`accent`, success→`successSoft`/`success`, reference→`referenceSoft`/`reference`, neutral→`background`/`text`, punched→`background`/`textDim`.
  - `GameRowModel` (`arenaHome.ts:192`) becomes `{ kind: OwnedItem["kind"]; name: string; ticket: TicketModel; covers: string[]; ladder?: string[]; preview?: QuizPreview }`. `meta`, `badges` and `caption` go.
  - `gameRow(row, locale)` builds `ticket`:
    - `tournamentTicket(item.source, true, locale)` for owned tournaments;
    - `tournamentTicket(row.tournament, false, locale)` for `votedTournament`;
    - `tierlistTicket(item.source, locale)`, `votedTierlistTicket(row.tierlist, locale)` and `quizTicket(item.source, locale)` for the rest.
  - `GameRow` props:

```ts
export type RowStat = { icon: IconName; value: string; label: string };
export type GameRowProps = {
  kind: PublishedContent["kind"];
  name: string;
  author?: ReactNode;
  ticket: TicketModel;
  stats?: RowStat[];
  covers: RowCover[];
  ladder?: string[];
  preview?: QuizPreview;
  seeBooks?: { text: string; label: string; onPress: () => void };
  accessibilityRole?: "link" | "button";
  onPress: () => void;
  onDelete?: () => void;
};
```

`StatusBadge` stays exported: `SearchResultRow.tsx` and `works/BookScreen.tsx` use it.

- [ ] **Step 1: Write the failing tests.**
  - `ticketGlyphs.test.ts` covers every mapping above, plus `stubPalette("punched", colors).foreground === colors.textDim`. Use a plain object for `colors`.
  - In `arenaHome.test.ts`, replace the `badges`/`caption` assertions (:225-229, 236-240, 267-269, 276-285) with `row.ticket.stub` and `spokenTicket(row.ticket, row.ticket.stats)` assertions for the same fixtures. For example, the seeding tournament gives `{ tone: "neutral", icon: "add", progress: { kind: "slots", ... } }`, and the open voted tier list gives a `punched` stub.
  - In `arena.i18n.test.ts:43-66`, assert the pt-PT spoken text contains `"Ronda"` for an active owned tournament.
- [ ] **Step 2: Run them and confirm they fail.** Run `npm run build --workspace @scripta/shared && npm test --workspace mobile`. Expected: FAIL in the three files.
- [ ] **Step 3: Implement the glyphs, `ticketGlyphs.ts` and the `gameRow` change.**
- [ ] **Step 4: Rewrite `GameRow`** to the spec's layout, with no `minHeight`.
  - **Row pressable.** One `Pressable` covers body and stub, labelled `` `${t("community.labelWithName", { label: kindLabel, name })}, ${spokenTicket(ticket, stats ?? ticket.stats)}` ``. Long-press to delete and the `delete` accessibility action stay.
  - **Body.** The art thumbnail is on the left, with a `star` badge on its corner when `ticket.reference` is true. Next to it are the title (2 lines, `body` 600) and a meta row. The meta row holds a spacer the size of `author` when there is one, then `stats ?? ticket.stats` as icon + number, with `statIconName` mapping the shared stat icons.
  - **Author and ⋯.** Both are siblings rendered *after* the row `Pressable`, positioned absolutely over the body, so VoiceOver and TalkBack reach them and hit areas resolve to them.
    - The author link keeps today's label, with `hitSlop` up to 44pt.
    - ⋯ is an `IconButton` (`more`) at the body's top-right. It opens an `ActionSheet` holding `seeBooks` (icon `book`) when set, and a destructive Delete when `onDelete` is set.
    - The author link must not overlap ⋯.
  - **Perforation.** A vertical dashed hairline with top and bottom notches in `colors.background`.
  - **Stub.** About 56pt wide, coloured by `stubPalette`, with the `ticketIconName` icon at 22pt.
    - Under the icon: round dots (one per round, the first `current` filled) or a slots fill bar.
    - `punched` draws the `confirm` icon inside a dashed `textDim` ring.
    - When `championCover` is set, the stub shows that cover with a `champion` badge instead of the icon.
  - **Large text.** When `fontScale > 1.3`, the stub renders under the body as a full-width bar, with a horizontal perforation.
  - **Removed.** The footer, its action buttons and the quiz clue block.
- [ ] **Step 5: Shrink `GameTicketArt` to a thumbnail with no words.**
  - A tournament shows its first two covers overlapping, without "VS".
  - A tier list shows its tier ladder, without the cover fan.
  - A quiz shows the blurred cover with "?" (cover-title quizzes) or the `quote`/`book` icon, without the A/B/C chips.
- [ ] **Step 6: Update the callers.**
  - `DiscoverRow` passes `ticket={contentTicket(content, locale)}`, the author block (avatar shrunk to 20) as `author`, and `seeBooks` as today.
  - `ArenaHomeScreen` passes `{...row}` as now.
  - `TopShelfScreen.tsx:101` passes `stats` with full labels:
    - `like` + likes, labelled `` `${likes} ${t("sharing.statLikes")}` ``;
    - `community` + the tournament's `content.voterCount` labelled with the new `sharing.statVoters`, or `game.votes` with `sharing.statVotes` for other games. The stat is omitted when a tournament has no `voterCount`;
    - `comment` + comments.
  - Add `"sharing.statVoters"`: en `"voters"`, pt-PT `"votantes"`.
  - Delete what no longer has a caller, after checking with `rg`: `tournamentProgress`, `votedTierlistDetail`, `QUIZ_STATUS`, `OwnedItem.detail`, and the `arena.slotsFilled`, `arena.bracketMeta*`, `arena.tierlistDetail` and `arena.votedTierlistDetail` keys (en and pt-PT). Delete their tests along with them. Keep `tierlistCovers`, since `tierlistRowCovers` uses it.
- [ ] **Step 7: Run the mobile gates.** Run `npm run build --workspace @scripta/shared && npm run typecheck --workspace mobile && npm test --workspace mobile`. Expected: all pass.
- [ ] **Step 8: Device pass.** Dispatch `device-checker` on the worktree to check:
  - Arena "Tournaments", "Tier lists" and "Quizzes" tabs, with own and voted rows;
  - Browse, Search and Top Shelf;
  - one row at font scale 1.5;
  - the Dark theme;
  - with TalkBack, one Browse tournament row, its author link and its ⋯.

  Correct means: about 4 rows per screen; no visible words except titles, usernames and numbers; the stub states match the spec's table; notches cut in the page colour; ⋯ opens with Delete or See books; TalkBack reads the row's full sentence and reaches the author link and ⋯ separately.
- [ ] **Step 9: Commit.** `git commit -m "Draw mobile games rows as stub tickets"`.

### Task 5: Web stub ticket

**Files:**
- Create: `frontend/src/components/games/TicketGlyph.tsx`
- Modify: `frontend/src/components/games/GameTicket.tsx`
- Modify: `frontend/src/components/games/GameTicketArt.tsx`
- Modify: `frontend/src/components/games/DiscoverTicket.tsx`
- Modify: `frontend/src/pages/ArenaListPage.tsx`
- Modify: `frontend/src/i18n/messages/en/arena.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/arena.ts`
- Test: `frontend/scripts/test-game-ticket.mts`
- Test: `frontend/scripts/test-i18n-arena.mts`
- Test: `frontend/scripts/test-panels-and-cards.mts`
- Test: `frontend/scripts/test-arena-list.mts`
- Delete: `frontend/src/components/quizzes/QuizStatusBadge.tsx`
- Test: `frontend/scripts/test-i18n-quizzes.mts`

**Interfaces:**
- Consumes: Task 3's model types, `spokenTicket` and the ticket functions.
- Produces:

```ts
export function TicketGlyph({ name, size = 20 }: { name: TicketIcon | TicketStatIcon | "star"; size?: number }): JSX.Element;
export function GameTicket(props: {
  kind: PublishedContent["kind"];
  name: string;
  to: string;
  meta?: ReactNode;
  ticket: TicketModel;
  covers: string[];
  ladder?: string[];
  preview?: QuizPreview;
  menu?: ReactNode;
}): JSX.Element;
```

`badges`, `stats`, `actionLabel` and `play` go. `StatusBadge` stays exported (`components/arena/TournamentStatusBadge.tsx` uses it). `meta` is only the Discover author block: owned and voted cards on `ArenaListPage` pass none.

- [ ] **Step 1: Write and update the tests.**
  - **`test-game-ticket.mts`.** Remove the tests for the quiz clue section (:21), the footer link (:39), the A/B/C chips (:43), the sr-only prefix (:48) and the play link (:52). Add these, rendering with `renderToString`:
    - `browse tournament ticket`:
      - the root has `data-stub-tone="accent"` and `data-stub-icon="tap"`;
      - there are 4 `data-round-dot` elements, 2 of them `data-filled`;
      - the link's `aria-label` is `` `Tournament: Best fantasy, ${spokenTicket(ticket, ticket.stats)}` ``;
      - there's no `border-dashed` footer and no visible "Vote" text.
    - `completed tournament ticket shows the champion`: an `<img` with the champion cover inside the stub.
    - `punched quiz ticket`: `data-stub-tone="punched"`.
    - `reference tier list ticket`: a `data-reference-badge` element.
    - `stats are icon and number only`: the `data-stats` text content is `"1642"` for 16 books and 42 voters, with the icons `aria-hidden`.
    - `quiz art has no words`: no `>A<` / `>B<` / `>C<` and no `vs`.
  - **`test-i18n-arena.mts`.** Drop the `play` prop (:33-34). Move these visible-text assertions into the pt-PT `aria-label`:
    - `>Votado<` (:121) becomes the label containing `"Votado"`;
    - `>Ronda 2<` becomes the label containing `"Ronda 2 de"`;
    - `aria-label="Abrir jogo: Cup"` becomes the new label, which starts `"Torneio: Cup, "` (or the pt-PT `arena.prefixTournament`);
    - `1 livro<` (:212-213) becomes the label containing `"1 livro"`.

    Delete `Criado em 3 out 2026` and the `1 books` assertion, since dates and captions are no longer shown.
  - **`test-arena-list.mts`.** `>Voted<` (:53) becomes a link `aria-label` containing `"Voted"`.
  - **`test-panels-and-cards.mts:171-175`.** The source regexes become `ticket={tierlistTicket(tl, locale)}` and `ticket={quizTicket(quiz, locale)}`.
- [ ] **Step 2: Run them and confirm they fail.** Run `npm run build --workspace @scripta/shared && npm test --workspace frontend`. Expected: FAIL in those four scripts.
- [ ] **Step 3: Implement.**
  - **`TicketGlyph`.** It reuses `PlusIcon` (add), `PencilIcon` (edit), `ChevronRightIcon` (open) from `components/Toolbar.tsx`, and `ArenaIcon` (champion) and `CommunityIcon` (people) from `components/NavIcons.tsx`. It draws the rest as inline SVGs in the house style: tap, rank, play, lock, done, star, book, characters and question, with `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth` 2 and round caps and joins. Everything is `aria-hidden="true"`.
  - **`GameTicket`.** Same layout and states as Task 4.
    - The stub is coloured with `--color-{accent,success,reference}-soft` and the matching text colour, or `--color-bg` with `--color-text`/`--color-text-dim` for neutral and punched. Punched draws the `done` glyph inside a dashed `--color-text-dim` ring.
    - The title is line-clamped to 2, and the stretched link stays.
    - The link's `aria-label` is the kind prefix (`arena.prefix*`) + name + `", "` + `spokenTicket(ticket, ticket.stats)`.
    - The quiz clue `<section>`, the footer and its notches go.
  - **`GameTicketArt`.** Same word-free thumbnails as Task 4 Step 5.
  - **`DiscoverTicket`.** Passes `ticket={contentTicket(content, locale)}`, with the author block as `meta`.
  - **`ArenaListPage`.**
    - `TournamentCard` gains `own: boolean`: `true` at :158, `false` at :167.
    - Owned tier lists pass `tierlistTicket`, voted tier lists `votedTierlistTicket`, and owned quizzes `quizTicket`. No card passes `meta`.
    - The owned tier list's Preview link (:230) becomes an `OptionsMenu` item `{ label: <its current label>, onClick: () => navigate(<its current to>) }`.
    - The skeleton tiles' `min-h-[260px]` (:137, :189, :286) shrinks to the new ticket's height.
  - **Cleanup.** Delete what no longer has a caller, after checking with `rg`: `QuizStatusBadge`, and the `arena.quizBooks`, `arena.created`, `arena.ticketLink` and `arena.openGame` keys (en and pt-PT).
- [ ] **Step 4: Run the web gates.** Run `npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend`. Expected: all pass.
- [ ] **Step 5: Check in the browser.**
  - Read `docs/dev-workflow.md`, claim a port slot with `npm run dev:claim`, and start the web dev server with the preview tools.
  - Screenshot Arena (each tab), Discover and Home at 1280px and 360px wide, in Light and Dark.
  - Correct means the same as Task 4's device pass, with no horizontal overflow at 360px.
  - Free the slot afterwards.
- [ ] **Step 6: Commit.** `git commit -m "Draw web games tickets as stub tickets"`.
