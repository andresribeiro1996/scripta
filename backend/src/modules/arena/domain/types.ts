// Domain types for the arena module.
//
// Row shapes mirror the SQLite columns exactly (see adapters/sqlite/
// schema.sql) — same snake_case-row / camelCase-service split every
// other module uses. Both books on a duel are denormalized directly
// onto the DuelRow (title/author/cover for each side) rather than
// joined from TournamentSlotRow — a duel needs to keep showing its two
// books' details on its own, with no join, for as long as it exists.

export interface TournamentRow {
  id: string;
  owner_user_id: string;
  name: string;
  bracket_size: number;
  round_duration_minutes: number;
  status: "seeding" | "active" | "completed";
  current_round: number;
  subject: string | null;
  created_at: string;
  updated_at: string;
}

export type TournamentDiscoverRow = Pick<TournamentRow, "id" | "created_at" | "owner_user_id">;
export type TournamentGameRow = Pick<TournamentRow, "id" | "name" | "owner_user_id" | "created_at">;

/** The seeded pool, one row per bracket slot. title/author/cover_url are
 *  a SNAPSHOT copied in at seed time — there's no shared Book table
 *  anywhere in this app to reference instead (modules/library's own
 *  schema treats a library document as an opaque per-account blob). */
export interface TournamentSlotRow {
  tournament_id: string;
  slot_index: number;
  work_id: string | null;
  title: string;
  author: string;
  cover_url: string | null;
}

/** What a list card needs about a tournament's seeded pool: the first few
 *  cover URLs (slots seeded without art are skipped) and the number of
 *  slots actually filled, which the skipped ones still count toward. */
export interface SeedPreview {
  covers: string[];
  filledSlots: number;
}

export interface DuelRow {
  id: string;
  tournament_id: string;
  round_number: number;
  duel_index: number;
  book_a_title: string;
  book_a_author: string;
  book_a_cover: string | null;
  book_a_work_id: string | null;
  book_b_title: string;
  book_b_author: string;
  book_b_cover: string | null;
  book_b_work_id: string | null;
  winner_side: "a" | "b" | null;
  status: "active" | "tied_pending_tiebreak" | "settled";
  opens_at: string;
  closes_at: string;
  settled_at: string | null;
}

export type FinalWinnerFields = Pick<
  DuelRow,
  "book_a_title" | "book_a_author" | "book_a_cover" | "book_a_work_id" | "book_b_title" | "book_b_author" | "book_b_cover" | "book_b_work_id"
>;

export interface CompletedVotedRow extends TournamentRow, FinalWinnerFields {
  winner_side: "a" | "b";
  settled_at: string;
}

/** voter_token is a random UUID the frontend generates once per browser
 *  (see frontend/src/lib/arenaVoter.ts) — this is what makes "anyone can
 *  vote, no account needed" possible at all. voter_user_id is set when
 *  the same vote was cast signed-in (and backfilled onto the token's
 *  earlier votes), which is what powers "tournaments I voted in". */
export interface VoteRow {
  id: string;
  duel_id: string;
  voter_token: string;
  voter_user_id: string | null;
  side: "a" | "b";
  created_at: string;
}

/** A single seeded book — the shape both PUT /arenas/:id/slots and
 *  POST /arenas/:id/random-fill accept, and what tournament_slots and
 *  each side of a duel get built from. */
export interface SeedBookInput {
  workId: string;
  title: string;
  author: string;
  cover: string | null;
}

export interface TournamentShelfFacts {
  id: string;
  ownerUserId: string;
  open: boolean;
  createdAt: string;
  voters: number;
  votesSince: number;
  signedInVoters: number;
  signedInVotesSince: number;
  workIds: string[];
  champion: { workId: string; settledAt: string } | null;
}
