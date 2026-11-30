# Reader Suggestion Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One "Readers you might like" card on mobile and web. It shows the reader's real card and the books you share on a shelf, with the avatar, name, reason and Follow underneath.

**Architecture:**
- Every suggestion now carries each public reader's visitor `readerCard`, from the resolver the profile already uses.
- New clients stop requesting mural previews. The server keeps serving `mural` on `?previews=1` for installed bundles.
- A shared helper turns a suggestion into renderer input.
- Each client gets one `SuggestionCard`: mobile has narrow and wide layouts, web has wide only. Both draw with the client's existing `ReaderCardImage`.

**Tech Stack:** Fastify + zod (backend), `@scripta/shared`, Expo/React Native (mobile), React + Tailwind (web), node:test.

**Spec:** `docs/superpowers/specs/2026-11-29-reader-suggestion-cards-design.md`. Mockup: `docs/superpowers/specs/2026-11-29-reader-suggestion-cards-mockups/mockup.html`. Option "1 · Follow below" is the chosen narrow card; the People screen in it is the wide card.

## Global Constraints

- **Visitor data only.** A visitor never sees owner-only data. The suggestion's `readerCard` is exactly what `deps.readerCardFor(userId)` returns.
- **Private readers.** A private reader never gets a `readerCard`, and no client draws a card for one.
- **Old bundles.** `GET /community/people/suggested?previews=1` keeps returning `mural` exactly as today (`backend/AGENTS.md:21`). No new client code sends `previews`.
- **Covers.** At most 3 per card: `sharedBooks.slice(0, 3)`.
- **Text.** The username and the reason take one line each, with an ellipsis when they overflow.
- **Follow.**
  - Narrow card: full width under the name row.
  - Wide card: on the right of the name row.
  - Private readers get no Follow.
  - Follow is never nested inside the element that opens the profile.
- **No shared books.** The shelf shows the new string `shared.helpers.noBooksInCommon`: "No books in common yet" (en) / "Ainda sem livros em comum" (pt-PT), in muted italics.
- **Shelf band.** Existing surface and border tokens only. No blur, no mural thumbnail. Check `DESIGN.md` on web and `mobile/src/ui` on mobile.
- **Mobile release.** Ships over the air: no native modules, and no new props on shared UI primitives such as `Button`.
- **Comments.** No code comments.

## Review Focus

1. **Private reader with no shared books.** The shelf has neither a card nor covers, so it must show the "No books in common yet" line, not an empty band. Pinned in Task 3's web test; Task 2 renders the same branch.
2. **Old bundle sends `?previews=1`.** Expected: 200 with `mural` as today, plus the additive `readerCard`. Pinned in Task 1's service test.
3. **Screen-reader user on the Follow button.** It must be reachable on its own and say whose Follow it is. Covered in Task 2 by the label and the layout structure; checked on the device pass.
4. **A shared book with `coverUrl: null`.** Expected: a placeholder cover, not a broken image. Pinned in Task 3's web test. Mobile's `BookCover` already handles null.
5. **A long username.** Expected: one line ending in an ellipsis, with Follow still visible. Pinned in Task 3's web test (the `truncate` class). Mobile uses `numberOfLines={1}`, checked on the device pass.

---

### Task 1: Suggestions carry the reader card

**Files:**
- Modify: `packages/shared/src/community/types.ts`
- Modify: `packages/shared/src/community/helpers.ts`
- Test: `packages/shared/src/community/helpers.test.ts`
- Modify: `packages/shared/src/i18n/messages/en.ts`
- Modify: `packages/shared/src/i18n/messages/pt-PT.ts`
- Modify: `backend/src/modules/community/service.ts`
- Test: `backend/src/modules/community/service.test.ts`
- Modify: `backend/README.md`

**Interfaces:**
- Produces: `SuggestedReader.readerCard?: PublicReaderCard`, set only when `private` is false. `mural` stays on the type for old bundles.
- Produces: `suggestionCardInput(person: SuggestedReader, locale: Locale): ReaderCardBase | null` in `packages/shared/src/community/helpers.ts`, exported from `@scripta/shared/community`.
  - Returns `null` when `person.private` or `!person.readerCard`.
  - Otherwise returns `readerCardInputOf([], [], person.user.username, locale, person.readerCard)`.
- Produces: the i18n key `shared.helpers.noBooksInCommon`.
- `suggestPeople`'s signature is unchanged.

- [ ] **Step 1: Write the failing tests**

In `backend/src/modules/community/service.test.ts`, add `test("suggestions carry the visitor reader card for public readers and none for private ones")`.
- Setup:
  - Build it like the portrait-preview tests (line 2681): call `createRepoFake()` and `createDeps(repo)` directly. `suggestionFixture` doesn't return `deps`.
  - Set `deps.readerCardFor` to record its calls and return `blankCard`.
  - Add readers `"pub"` and `"priv"` with shared counts 2 and 1.
  - Upsert `"priv"`'s row with `published: 0`, and override `repo.listPublishedProfiles` to return both rows, as line 2716 does. The fake's own filter would drop `"priv"`, and the assertion would then pass for the wrong reason.
- Assert:
  - On `service.suggestPeople("viewer", 5, "en")`, `pub.readerCard` deep-equals `blankCard`, `"readerCard" in priv` is `false`, and the recorded calls are `["pub"]`.
  - On `service.suggestPeople("viewer", 5, "en", true)`, `pub` has both `readerCard` and the existing `mural` key.

In `packages/shared/src/community/helpers.test.ts`, add `test("suggestionCardInput draws public readers' cards and nothing for private or cardless ones")`:
- `suggestionCardInput({ ...base, private: false, readerCard: card }, "en")`: `.card` deep-equals `card`, and `.view` is `"visitor"`.
- `{ ...base, private: true, readerCard: card }` returns `null`.
- `{ ...base, private: false }` with no `readerCard` returns `null`.

- [ ] **Step 2: Run the tests to confirm they fail**

Run: `node scripts/gate.mjs`
Expected: the new service and helper tests FAIL. `readerCard` is missing and `suggestionCardInput` is not exported.

- [ ] **Step 3: Implement**

- **Types:** add `readerCard?: PublicReaderCard` to `SuggestedReader`.
- **Service:** in `suggestPeople`, set `readerCard: deps.readerCardFor(entry.id)` only when `!person.private`. Leave the `previews` block as it is.
- **Shared:** add `suggestionCardInput`, plus the en and pt-PT strings from Global Constraints.
- **Docs:** in `backend/README.md` (the "Reader portrait previews are opt-in" bullet, around line 858), say:
  - suggestions now carry `readerCard` for public readers, from the profile's visitor resolver, and none for private readers;
  - `previews=1` is kept only for installed bundles.

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `node scripts/gate.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src backend/src/modules/community backend/README.md
git commit -m "Send each suggested reader's visitor card with suggestions"
```

### Task 2: Mobile suggestion card on Search and People

**Files:**
- Create: `mobile/src/features/community/SuggestionCard.tsx`
- Modify: `mobile/src/features/search/SearchIdle.tsx`
- Delete: `mobile/src/features/search/ReaderPortraitCard.tsx`
- Modify: `mobile/src/features/community/PeoplePane.tsx`
- Modify: `mobile/src/features/community/PersonRow.tsx`
- Modify: `mobile/src/features/community/api.ts`
- Modify: `packages/shared/src/community/api.ts`
- Test: `packages/shared/src/community/api.test.ts`

**Interfaces:**
- Consumes:
  - from Task 1: `suggestionCardInput`, `shared.helpers.noBooksInCommon`;
  - existing helpers and components: `suggestionReason`, `readerGlyphLabel`, `ReaderCardImage` (`mobile/src/features/murals/ReaderCardImage.tsx`, `{ input, width }`), `BookCover`, `AuthorAvatar`, `openProfile`, `Button`, `useFollowToggle`.
- Produces: `SuggestionCard({ person, layout, width, busy, onToggleFollow }: { person: SuggestedReader; layout: "narrow" | "wide"; width?: number; busy: boolean; onToggleFollow: () => void })`.
  - `width` is required for `"narrow"`.
  - `"wide"` fills its parent.

- [ ] **Step 1: Stop requesting mural previews**

Delete `fetchSuggestedReaderPortraits` from three places:
- `packages/shared/src/community/api.ts`;
- its row in `packages/shared/src/community/api.test.ts:35`;
- the re-export in `mobile/src/features/community/api.ts`.

- [ ] **Step 2: Build `SuggestionCard`**

- **Shelf:**
  - A band in surface tones with a thin edge in a border token at the bottom.
  - When `suggestionCardInput(person, locale)` is non-null, draw `ReaderCardImage` beside up to 3 `BookCover`s.
  - Card and covers stand upright, bottom-aligned on the shelf line and centred. Covers overlap by about a quarter of their width.
  - With no covers, show `sharedT(locale)("shared.helpers.noBooksInCommon")` in `textDim` italics in their place.
  - Sizes: narrow has a 72-wide card and 40-wide covers; wide has an 88-wide card and 48-wide covers. Covers are 1.5 times as tall as they are wide.
  - The shelf is its own `Pressable` calling `openProfile`, with `accessible={false}`, because the name row carries the label.
- **Name row:** a row with two children.
  1. A `Pressable` with `flex: 1` that calls `openProfile`. It holds `AuthorAvatar size={36}`, the username with `numberOfLines={1}`, and below it `suggestionReason` with `numberOfLines={1}`. Its `accessibilityLabel` is the one `PersonRow` builds: open profile, glyph label, caption.
  2. On the wide layout only, the Follow `Button`, as a sibling of the `Pressable`, never inside it.
- **Narrow layout:** the Follow `Button` sits under the name row, stretched by its container (`alignSelf: "stretch"` on a wrapping `View`).
- **Follow button:**
  - It is the standard `Button`. No new props and no pill shape.
  - Label: `book.follow` / `book.following`.
  - `accessibilityLabel`: `t(person.viewerFollows ? "book.unfollowUser" : "book.followUser", { username })`, as `ReaderPortraitCard` does today.
  - Variant: primary when not following, secondary when following.
  - Hidden when `person.private`.

- [ ] **Step 3: Use it**

- **`SearchIdle`:**
  - Use the query key `["community", "people", "suggested"]` with `fetchSuggestedPeople`.
  - Card width is `Math.min(220, (width - spacing.lg * 2) * 0.6)`.
  - Render `<SuggestionCard layout="narrow" … />`.
  - The loading `Skeleton` gets the same width, and a height that matches the rendered card.
  - Delete `ReaderPortraitCard.tsx`.
- **`PeoplePane`:** when `needle.length === 0`, render `<SuggestionCard layout="wide" … />`; otherwise render `PersonRow`.
- **`PersonRow`:**
  - It now shows `PersonResult` only.
  - Change the prop type, and remove the `suggestion` / shared-covers branch and the imports it no longer needs.

- [ ] **Step 4: Verify**

Run: `node scripts/gate.mjs`
Expected: PASS.

Then dispatch `device-checker` for Search → People (All and People scopes) and Home → People. Confirm:
- a reader with 3 shared books and a reader with none;
- a long username is cut off with an ellipsis, and Follow stays visible;
- Follow toggles;
- tapping the shelf or the name opens the profile;
- TalkBack reaches Follow separately, saying "Follow <username>";
- dark mode;
- no layout jump when the carousel loads.

- [ ] **Step 5: Commit**

```bash
git add mobile/src packages/shared/src/community
git commit -m "Draw suggested readers as card-and-books shelves on mobile"
```

### Task 3: Web suggestion card on the People page and Home rail

**Files:**
- Create: `frontend/src/components/SuggestionCard.tsx`
- Test: `frontend/scripts/test-suggestion-card.mts`
- Test: `frontend/scripts/test-dashboard-cards.mts`
- Modify: `mobile/src/features/community/SuggestionCard.tsx`
- Modify: `frontend/src/pages/PeoplePage.tsx`
- Modify: `frontend/src/components/home/SuggestedReaders.tsx`
- Modify: `frontend/src/i18n/messages/en/book.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/book.ts`
- Modify: `packages/shared/src/community/helpers.ts`
- Test: `packages/shared/src/community/helpers.test.ts`

**Interfaces:**
- Consumes:
  - from Task 1: `suggestionCardInput`, `shared.helpers.noBooksInCommon`;
  - existing pieces: `suggestionReason`, `ReaderCardImage` (`frontend/src/components/readerCard/ReaderCardImage.tsx`, `{ input, className }`), `AuthorAvatar` (`frontend/src/components/CommunityAuthorAvatar`), `PANEL`, `BUTTON_PRIMARY`, `BUTTON_SECONDARY`.
- Produces: `SuggestionCard({ person, busy, onToggleFollow }: { person: SuggestedReader; busy: boolean; onToggleFollow: () => void })`, wide layout only.
- Produces: `personCaption(person: PersonResult, locale: Locale): string`, narrowed from the union. Its `sharedCount` branch is removed, because only search rows call it now.

- [ ] **Step 1: Write the failing test**

Create `frontend/scripts/test-suggestion-card.mts`.
- Render with `renderToString`, wrapped in `MemoryRouter` as `frontend/scripts/test-game-ticket.mts:15` does, because the card renders `Link`s.
- Set up globals as `test-profile-card-hero.mts` does.

Tests:
- `test("a public reader shows their card beside up to three covers")`:
  - Use 4 `sharedBooks`.
  - The HTML contains `<svg`.
  - Exactly 3 elements carry `data-shelf-cover`.
  - The HTML has no "No books in common yet".
- `test("no shared books shows the empty-shelf line")`: with `sharedCount: 0`, the HTML contains "No books in common yet".
- `test("a private reader with no shared books shows no card, no Follow, and the empty-shelf line")`: no `<svg`, no `<button`, and it contains "No books in common yet".
- `test("username and reason truncate to one line")`: the username element and the reason element each carry `truncate`.
- `test("a missing cover renders a placeholder, not an img")`: one `sharedBooks` entry with `coverUrl: null` gives one `data-shelf-cover` element that is not an `<img`.
- `test("Follow is not inside a link")`: no `<button` appears between an `<a` and its `</a>`.

In `packages/shared/src/community/helpers.test.ts`, drop any `personCaption` assertion that passes a `SuggestedReader`.

- [ ] **Step 2: Run the test to confirm it fails**

Run: `npm test --workspace frontend`
Expected: FAIL. `SuggestionCard` doesn't exist yet.

- [ ] **Step 3: Build `SuggestionCard` and use it**

- **Card:** a `PANEL` with the shelf on top.
- **Shelf:**
  - Same rules as mobile at the wide sizes (88px card, 48px covers), using `--color-*` surface and border tokens.
  - It is wrapped in a `Link` to `/community/u/:username` with `tabIndex={-1}` and `aria-hidden="true"`, so the whole card opens the profile.
  - Covers carry `data-shelf-cover`. A null `coverUrl` renders as a `--color-border` span, as `SharedCover` does today.
- **Card input:** `useMemo(() => suggestionCardInput(person, locale), [person, locale])`, as `CommunityProfilePage.tsx:42` does. Web has no React Compiler, and `ReaderCardImage` memoizes on `input`.
- **Name row:**
  - A `Link` holding `AuthorAvatar size={40}`, the username and the reason below it. The username and the reason are each `truncate`.
  - The Follow `<button>` is its sibling on the right, never inside a link.
  - Follow uses `aria-label={t("community.followPerson", { label, username })}` and is hidden for private readers.
- **`PeoplePage`:**
  - Render suggestions as a `<ul>` grid with `[grid-template-columns:repeat(auto-fill,minmax(280px,1fr))] gap-4`, one `SuggestionCard` per reader.
  - Delete `PersonCards` and `SharedCover`.
  - `PersonList`, `PersonListProps` and `PersonName` now take `PersonResult` only.
- **`SuggestedReaders`:**
  - Show the first 2 suggestions as `SuggestionCard`s, stacked with `gap-3`, under the existing header with "See all".
  - Keep its follow-only handler: Home suggestions are never already followed.
- **Clean-up:**
  - Narrow `personCaption` as in Interfaces.
  - Delete `book.followAria` from both web message files; nothing uses it any more.

- [ ] **Step 4: Run the tests to confirm they pass**

Run: `node scripts/gate.mjs`
Expected: PASS.

Then open `/community/people` and `/` in the browser pane at 1280px and 360px, in light and dark.

- [ ] **Step 5: Commit**

```bash
git add frontend/src frontend/scripts/test-suggestion-card.mts packages/shared/src/community
git commit -m "Draw suggested readers as card-and-books shelves on web"
```
