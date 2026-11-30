# Reader suggestion cards

Date: 2026-11-29. Scope: `backend/`, `@scripta/shared`, `mobile/`, `frontend/`.

## Why

"Readers you might like" appears in four places, and they use three different designs:

- **Mobile, Search → People.** A carousel of `ReaderPortraitCard` (`mobile/src/features/search/ReaderPortraitCard.tsx:16`). Its top band is a cropped thumbnail of the reader's mural, with text too small to read. When a reader has no mural, it falls back to a generic plate drawn from the glyph.
- **Mobile, Home → People.** A list of `PersonRow` (`mobile/src/features/community/PersonRow.tsx:11`): avatar, name, reason, up to 3 shared covers, and a filled Follow button.
- **Web, People page.** `PersonCards` (`frontend/src/pages/PeoplePage.tsx:131`).
- **Web, Home rail.** `SuggestedReaders` (`frontend/src/components/home/SuggestedReaders.tsx:13`).

The user wants these to be in tune, with one new card design.

When the user scrolls suggestions, two things should decide whether they follow someone or open their profile:

- the reader's **reader card**;
- the **books they share** with the user.

Since the reader-card prominence work, that card heads every profile, so the suggestion should show the same card the visitor will see after tapping through.

## Goals

### 1. One card: the reader card and shared books on a shelf

Mockup: `2026-11-29-reader-suggestion-cards-mockups/mockup.html`, option "1 · Follow below" plus the People screen. The reader cards in it are real `renderPlate` output.

- **Top: a shelf.**
  - The reader's card front and the shared covers stand upright on one shelf line, the whole group centred.
  - The covers are not tilted, overlap slightly, and number at most 3. That is what the backend already sends (`SHARED_BOOKS_SHOWN`, `backend/src/modules/community/service.ts:20`).
  - The shelf is a soft band in the page's own surface colours, with a thin shelf edge under it. It is not a mural thumbnail.
- **Under the shelf.**
  - The avatar (`AuthorAvatar`) sits on the left. Beside it are the username and, below the username, the reason: "You share N books" / "Recently active", from `suggestionReason` (`packages/shared/src/community/helpers.ts:297`).
  - The username and the reason each take one line. Anything longer ends in "…".
- **Follow.**
  - **Narrow layout:** a full-width Follow button under the name row.
  - **Wide layout:** a Follow pill on the right of the name row.
  - Following works as `useFollowToggle` does today. A followed reader drops out of suggestions on the next refetch, as today.
- **States.**
  - **Shared books:** the card stands next to up to 3 covers.
  - **No shared books** ("Recently active"): the card stands alone. Where the covers would be, the shelf says "No books in common yet" in muted italics. This needs a new i18n key in en and pt-PT.
  - **Private reader:** no card. Private profiles never show their card (`ProfileScreen.tsx:64`, `CommunityProfilePage.tsx:42`). The shelf shows the shared covers only, and there is no Follow, as today.
  - **Unwritten or Leaning:** whatever the reader's real card draws: the "NOT YET" blank, or the Leaning card.
- **Tap.** Tapping the card outside Follow opens the profile, as today (`openProfile`).

### 2. Where it goes

- **Mobile, Search → People** (and the All scope, which shows the same carousel, `searchModel.ts:48`): a horizontal carousel of the **narrow** card. It replaces `ReaderPortraitCard`.
- **Mobile, Home → People** (`PeoplePane`): a vertical list of the **wide** card for suggestions.
- **Web, People page:** a grid of the wide card. It replaces `PersonCards` for suggestions.
- **Web, Home rail:** two or three wide cards stacked, plus the existing "See all" link. They replace the rows in `SuggestedReaders`.
- **Not changed:** username search results stay compact rows (`PersonRow` on mobile, `PersonList` on web). A typed search is for finding a name, not browsing.

### 3. The suggestions carry each reader's card

- Each `SuggestedReader` (`packages/shared/src/community/types.ts:94`) gains `readerCard?: PublicReaderCard`.
  - It is set for every non-private reader, from the existing `deps.readerCardFor` (`resolveProfileReaderCard`, `backend/src/modules/library/publicResolver.ts:265`).
  - That is the same visitor-safe card the profile view gets (`service.ts:429`).
  - A reader with no stored card gets the blank Unwritten card. That is never an error.
- New clients stop asking for mural previews:
  - `fetchSuggestedReaderPortraits` (`packages/shared/src/community/api.ts:52`) is deleted, and no client sends `previews=1`.
  - The server keeps answering `previews=1` with `mural`, exactly as today. Installed bundles still read it, and `backend/AGENTS.md:21` forbids removing a field an installed build uses.
  - Removing that branch is a later cleanup, once no installed build sends the flag.
- Both mobile screens use one query, `["community", "people", "suggested"]`, so `AFTER_FOLLOW` (`packages/shared/src/community/queryKeys.ts:1`) keeps invalidating it. Web already uses that key (`frontend/src/hooks/useCommunity.ts:57`).
- Each client turns a `readerCard` into renderer input the way the profile does: `readerCardInputOf([], [], username, locale, readerCard)`. It draws the card with its existing `ReaderCardImage` (mobile `mobile/src/features/murals/ReaderCardImage.tsx`, web `frontend/src/components/readerCard/ReaderCardImage.tsx`).

## Non-goals

- Changing who gets suggested or the ranking (`suggestPeople` scoring stays).
- Turning the card or opening the card viewer from a suggestion. The tap goes to the profile.
- The reader card in username search results, feeds, or follower lists.
- Changing the card artwork or `ProfileCardHero`.
- Any blur backdrop behind the card. The shelf is a plain band.

## Anti-goals

- **A visitor must never see owner-only data.** The suggestion's card is the visitor view only: no leaders, missing, annotations or progress line. That is exactly what `resolveProfileReaderCard` returns to profile visitors.
- **A private reader's card must never appear** in suggestions, on either client.
- **Older app bundles must not change.** Phones still on an older bundle call `/community/people/suggested?previews=1` and read `mural`. They keep getting it, so their carousel looks as it does today.
- **A card that doesn't match the profile.** The suggestion must draw from the same stored card and style as the profile, not from a guess based on the glyph.

## Constraints

- **Cost.** `resolveProfileReaderCard` does a few small reads per reader (summary, style, signature/highlight books). Suggestions are capped at `limit` (default 20, max 50). That is much less than today's per-reader mural payload. Watch for N+1 query patterns per the SQLite planner notes. A batched read is the builder's call if a simple loop shows up as slow.
- **One renderer.** The card is drawn by the shared renderer on both clients, at the card widths below. Mobile already renders it at small widths in the carousel fallback.
- **Design tokens.** Web uses the existing tokens and components in `DESIGN.md` (`PANEL`, buttons, `AuthorAvatar`). Mobile uses `mobile/src/ui` (`Button` primary, `spacing`, `radii`). No new colours beyond what the shelf band needs, and that band is taken from existing surface/border tokens.
- **Mobile release.** No native change, so it ships over the air.
- **Tests.**
  - **Backend:** suggestions carry `readerCard` for public readers and none for private readers. `previews=1` still returns `mural`, as today. A reader with no stored card getting the Unwritten card is already covered by `backend/src/modules/library/publicViews.test.ts`.
  - **Shared:** the api test for the removed function goes. If any pure helper is added (for example, shelf-state selection), it gets a test.
  - **Clients:** follow existing patterns. Web style tests live in `frontend/scripts/test-*.mts`.

## Approaches

- **1 · Add `readerCard` to each suggestion (picked).** One field from an existing resolver, and new clients stop requesting mural previews. Both clients get the real card, matching the profile. It costs a small backend change and a few reads per suggested reader.
- **2 · Draw the card from the glyph alone.** No backend change. Clients build a generic card from `user.readerGlyph`, as the carousel's fallback does today. Rejected: it misses the reader's print and style, and shows Leaning readers as Settled, so the card wouldn't match the profile.
- **3 · Fetch each suggested reader's profile separately.** N+1 requests from every client. Rejected.

For the layout, the user picked option C ("card and books on a shelf") over a portrait tile with a blurred backdrop (A) and a compact row (B). For the narrow card they picked "Follow below" over a round "+" button. They asked for an avatar to the left of the username.

## Left to the builder

- **Sizes:** exact card and cover sizes per layout. In the mockup, the narrow card is 200 wide (card 72, covers 40) and the wide one is full width (card 88, covers 48).
- **Shelf band:** its colours from existing tokens, in light and dark themes.
- **Web Home rail:** whether it shows 2 or 3 cards.
- **Component names and files:** one card component per client with a narrow/wide choice. Where the narrow and wide choice lives is the builder's call.
- **Leftover code:** whether `ReaderPortraitCard` and `PersonCards` are deleted or rewritten in place. Anything left unused is deleted.
- **Wording:** "No books in common yet" in en and pt-PT.
