# Games stub ticket

The games list item is too tall for what it says. Mobile `GameRow` (`mobile/src/features/community/DiscoverRow.tsx:80`) has a `minHeight: 216` row (:169), an 88pt art strip holding 34pt covers (:170, `GameTicketArt.tsx:39`), vertically centred details (:171), a separate dashed footer whose only button repeats the card's own tap (:136-144), and a quiz clue block under it (:129-132). About 1.5 games fit on a phone screen. Web `GameTicket` (`frontend/src/components/games/GameTicket.tsx`) has the same shape.

The user wants a denser item that keeps the ticket character, uses icons instead of words wherever an icon can carry the meaning, and shows how many people took part in every game: voters on tournaments, ballots on tier lists, plays on quizzes. That includes the user's own games, which lack those counts today.

(Line numbers as of `0541788d`.)

## Approaches

Looked at, in two rounds of mockups:

- Compact list row, cover-led card, two-column poster grid: denser, but drop the ticket character the games area is built around.
- Tight ticket (today's card compressed), cover strip, big-art row: keep more of today, but still spend space on words.
- **Ticket with a stub (picked).** Body on the left, a dashed perforation, a narrow coloured stub on the right holding the action. Every part has a job, so there's nowhere for empty space to collect.

What the stub holds: a headline number and a verb; **progress and a verb (picked)**, because the progress says something the body doesn't and changes as the game moves on; or a filled verb button, rejected because a filled accent on every row breaks "one accent button per view". The user then asked to replace text with icons wherever possible, so the verb became an icon.

The counts: designing around today's data would hide round progress and the champion on Browse and show no people count on tournaments or on the user's own tier lists and quizzes. The user wants the counts, so the backend gains additive fields.

## Goals

- 4–5 games per phone screen instead of ~1.5.
- One ticket design for every games list on both clients: mobile Arena tabs (yours and voted), Browse, Search, Top Shelf; web Arena tabs, Discover, Home's Discover tickets.
- No visible words on a row except the title, the author's username and numbers.
- Every row shows its people count.

## Non-goals

- Home's "New games" rows (`mobile/src/features/home/HomeNewGames.tsx`), which use their own model.
- A delete or ⋯ menu for web tournaments; they have none today and get none here.
- "See books" on web; web never had it.

## Anti-goals

- A screen reader user losing any word a sighted user used to read. The words move into accessibility labels; they don't disappear.
- An older installed app or open web tab breaking. Every API change is an added optional field.

## Layout

`[ body | perforation | stub ]`, one row, no fixed height: the taller of the art and the text sets it.

- **Body.** Art thumbnail on the left, then the title (up to 2 lines, `body-strong`) and one meta line.
  - Art, shrunk from today's `GameTicketArt`: a tournament shows its first two covers overlapping; a tier list its tier ladder; a quiz the blurred cover with "?" (cover-title quizzes) or the quote/book icon. A reference tier list gets a small `star` badge on the art's corner.
  - Meta line on Browse, Search and Top Shelf: author avatar and username (the existing profile link), then the stats. On the user's Arena tabs: stats only.
  - Stats are icon + number: tournament `book` (or `characters`) + bracket size, `community` + voters (people who took part, never votes cast: one person casts a vote per duel, up to 31 in a 32-book bracket); tier list `book`/`characters` + pool size, `community` + ballots; quiz `question` + questions, `community` + plays. A seeding tournament shows `book` + filled/size (9/16). A stat whose field is missing is left out.
  - ⋯ sits in the body's top-right corner when the row has actions: Delete on the user's own games, "See N books" on Browse tournaments (mobile only, replacing today's secondary button).
- **Perforation.** A dashed vertical hairline with a notch at the top and bottom, cut in the page background colour, like today's horizontal notches (`DiscoverRow.tsx:137-138`).
- **Stub.** Fixed width (~56pt), full row height, holding only an icon and, for tournaments, a progress mark. Tapping it does what tapping the row does; it's the same pressable.

## Stub states

The stub's colour is the game's kind colour when the game is waiting on the viewer, as `GameRow` colours kinds today (`DiscoverRow.tsx:86-87`): tournament `accent`, tier list `success`, quiz `reference`, each on its `-soft` background. It is neutral (`background` with `text`) when the owner has setup left, and "punched" (`background`, `textDim`, a dashed ring around a check) when the viewer has already played.

| Game | State | Stub |
|---|---|---|
| Tournament | seeding (own) | neutral, `add`, fill bar of filled slots / bracket size |
| Tournament | active, viewer's or Browse | accent, `tap` (own: `chevronRight`), round dots |
| Tournament | completed | success, champion's cover with a `champion` badge; `champion` icon if there's no cover |
| Tier list | draft (own, no vote code) | neutral, `edit` |
| Tier list | voting open, not voted | success, `tierlist` (own: `chevronRight`) |
| Tier list | voting open, voted | punched |
| Tier list | closed | neutral, `lock` |
| Tier list | reference | reference, `chevronRight`; star badge on the art |
| Quiz | draft (own, no vote code) | neutral, `edit` |
| Quiz | open, not played | reference, `play` (own: `chevronRight`) |
| Quiz | open, played | punched |
| Quiz | closed | neutral, `lock` |

Round dots: one dot per round (`tournamentProgress().totalRounds`, `mobile/src/features/arena/arenaHome.ts:154-170`), filled up to the current round. Brackets run to 5 rounds, so up to 5 dots.

A tournament never punches while it's active, our call: a new round opens new duels, so "already voted" doesn't mean "nothing to do" until it ends. The old separate "Voted" chip on Browse tournaments goes away with it.

Seeding only reaches the owner's own tab: Browse's `TournamentSummary.status` is `active | completed`, and nobody can vote in a tournament before it starts, so the voted tab never holds one. The state function is still exhaustive over every status, and a seeding tournament anywhere gets the same neutral `add` stub, without the fill bar when `filledSlots` is missing.

The mapping from a row to its stub state (tone, icon name, progress) lives in `@scripta/shared`, since both clients need the same answer. Icon names are the shared vocabulary; each client maps them to glyphs.

## Accessibility

- The icons are decorative and hidden from assistive tech.
- The row's label carries every word the row used to show: kind, name, status, stats, round progress and action, built from the strings the shared helpers already produce (`contentStatus`, `contentStats`, `gameActionLabel`, `tournamentProgress`, `ownedTierlistStatus`). E.g. "Tournament, Best fantasy of the decade, in progress, round 2 of 4, 16 books, 42 voters, vote in tournament".
- The author link and ⋯ stay separate controls with today's labels (`book.openProfile`, `community.moreActionsFor`), each with a 44pt hit area. The author link gets it from hit slop rather than row height; overlapping hit areas go to the later sibling, so the link must not overlap ⋯.
- Long-press to delete and the `delete` accessibility action stay on owned rows.
- **Large text.** Above 1.3× font scale on mobile, the stub moves under the body as a full-width bar with the same icon and progress, as the footer does today.

## Data

All new fields are optional, so an older client ignores them and a newer client facing an older server leaves the stat or progress out.

- **Tournament voters.** Votes are stored per duel (`votes`: `duel_id`, `voter_token`, `voter_user_id`, unique per duel and token), and no list response counts them. Top Shelf's ranking already does: `shelfTournamentsStmt` (`arena/adapters/sqlite/sqliteArenaRepository.ts:31-38`) counts voters as `COUNT(DISTINCT COALESCE(v.voter_user_id, v.voter_token))` across a tournament's duels, leaving out the owner's own votes. The ticket counts people the same way, so one account voting from two devices counts once (`linkVotesToUser` stamps the account on earlier votes, `backend/src/modules/arena/service.ts:504`), but it keeps the owner's own votes: an owner who votes in their own bracket sees themselves counted, as a tier list's owner sees their own first ballot. The ranking keeps leaving the owner out. One grouped query per page of cards, like `getSeedPreviews` and `getFinalDuels` (`arena/domain/ports.ts:45,54`). Added as `voterCount` to the owned and voted `Tournament` (`packages/shared/src/arena/types.ts:26-39`) and to the Browse `TournamentSummary` (`packages/shared/src/community/types.ts:34-44`).
- **Browse round and champion.** `toPublishedRef` (`arena/service.ts:584-595`) already receives a `Tournament` with `currentRound` and `winner`, and drops them; `toCard` (`arena/adapters/communityGameSource.ts:4-12`) passes the ref on. Both carry `currentRound` and `championCover` through to `TournamentSummary`.
- **Own tier list ballots and quiz plays.** The counts exist (`ballotCountsByTierlist`, `playCountsFor`) but only reach the public summaries; "Your games" lists return the editor documents (`Tierlist`, `Quiz`). The owner list endpoints add `ballotCount` and `playCount` from those same batched queries.

## Web

`GameTicket` takes the same layout and states. The quiz clue `<section>` and the dashed footer go. The owned tier list's "Preview" link (`ArenaListPage.tsx:230`) moves into its existing `OptionsMenu`. Web lacks most of the icons: `PlusIcon`, `PencilIcon`, `ChevronRightIcon`, `MoreIcon` (`frontend/src/components/Toolbar.tsx`), `ArenaIcon` (trophy) and `CommunityIcon` (people) (`NavIcons.tsx`) exist; tap, numbered list, play, check, lock, star, book and question are new inline SVGs in the house style (24 viewBox, stroke `currentColor`, round caps).

## Mobile icons

`mobile/src/ui/icon.tsx` gains `tap` (`hand.tap` / `touch_app`), `play` (`play.fill` / `play_arrow`) and `question` (`questionmark.circle` / `help`). `vote` stays for other screens: its iOS glyph is a checkmark circle, which would read as "done" beside the punched check.

## Dropped from the row

- The quiz clue block. It was the row's biggest source of height and all words; the quiz shows its clues when played. Our call.
- Status chips, kind labels, stat words and action words. They survive in accessibility labels.
- Top Shelf's custom stats (likes, votes, comments, `mobile/src/features/topShelf/TopShelfScreen.tsx:101`) keep working as icon + number with `like`, `community` and `comment`. On a tournament row the middle stat is the tournament's `voterCount` instead of `TopShelfGame.votes`, which counts votes cast in the period. Tier lists and quizzes keep `votes`, since a person casts one ballot or play. Only the display changes; the ranking still uses votes cast. Top Shelf rows add no fourth stat, our call: a fourth would wrap the meta line.

## Left to the builder

- Exact sizes: art thumbnail, stub width, dot size, notch size, within the design tokens.
- Whether the web grid's `minmax(24rem, 1fr)` (`frontend/src/index.css:260-265`) should narrow now that tickets are shorter.
- Test updates: the shared stub-state function and label composition get unit tests; `arenaHome.test.ts`, `communityHome.test.ts`, `helpers.test.ts`, `arena.i18n.test.ts`, `frontend/scripts/test-game-ticket.mts` and `test-panels-and-cards.mts` change where they assert on removed visible badges or footer markup; backend count queries get repository tests.
