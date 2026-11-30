// Domain types for the tierlists module.

import type { CharacterSubject } from "@scripta/shared";
import type { TierPlacementFact } from "../../community/index.js";

/** Who may cast a ballot on a community tier list. */
export type VoteAccess = "anonymous" | "members";

/** Row shape as stored — `data` is the tier list's document ({tiers,
 *  pool}) as raw JSON text, kept opaque all the way down (same treatment
 *  as `blocks` in modules/murals/domain/types.ts's MuralRow): parsed
 *  only at the edges (service.ts parses on read, stringifies on write).
 *  This module doesn't validate the document's shape beyond "is it an
 *  object."
 *
 *  The voting columns are the one exception to that opacity, and only
 *  for public tier lists: see service.ts's openVoting and validatePlacements. */
export interface TierlistRow {
  id: string;
  owner_user_id: string;
  origin_user_id: string;
  name: string;
  data: string;
  /** NULL on a private tier list; a short code once published. */
  vote_code: string | null;
  vote_access: VoteAccess;
  /** SQLite has no BOOLEAN — 0 or 1. */
  voting_open: number;
  /** Legacy link from public copies created before single-row publication. */
  source_tierlist_id: string | null;
  promoted_at: string | null;
  public_books: string | null;
  ranks_worst_first: number;
  subject: string | null;
  created_at: string;
  updated_at: string;
}

export type TierlistDiscoverRow = Pick<TierlistRow, "id" | "created_at" | "origin_user_id" | "promoted_at">;
export type TierlistGameRow = Pick<TierlistRow, "id" | "name" | "vote_code" | "owner_user_id" | "origin_user_id" | "promoted_at" | "created_at">;

export interface TierPlacement {
  tierlistId: string;
  tierIndex: number;
  tierCount: number;
  ranksWorstFirst: boolean;
}

export interface BallotTotals {
  ballots: number;
  eligible: number;
}

/** What the service hands back to routes.ts — `data` here is the parsed
 *  JSON value, not the raw text. */
export interface Tierlist {
  id: string;
  name: string;
  data: unknown;
  voteCode: string | null;
  voteAccess: VoteAccess;
  votingOpen: boolean;
  sourceTierlistId: string | null;
  promotedAt: string | null;
  originCreatorId: string;
  ranksWorstFirst: boolean;
  subject: CharacterSubject | null;
  createdAt: string;
  updatedAt: string;
}

/** One person's submission on a community tier list. `voter_user_id` is
 *  NULL for an anonymous ballot, in which case `id` (handed back once, on
 *  first submission) is the only handle the voter has to edit it. */
export interface BallotRow {
  id: string;
  tierlist_id: string;
  voter_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export type { HistogramCell, Placement } from "@scripta/shared";

export interface TierlistShelfFacts {
  id: string;
  ownerUserId: string;
  open: boolean;
  promoted: boolean;
  createdAt: string;
  voters: number;
  votesSince: number;
  signedInVoters: number;
  signedInVotesSince: number;
  workIds: string[];
  placements: TierPlacementFact[];
}
