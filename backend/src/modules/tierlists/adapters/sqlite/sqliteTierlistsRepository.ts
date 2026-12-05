// The SQLite implementation of the TierlistsRepository port. Only file in
// this module that knows SQL — service.ts only ever sees the
// TierlistsRepository interface this fulfills.

import { normalizeWords } from "@scripta/shared";
import type { DatabaseSync } from "node:sqlite";
import { boardWorks } from "../../domain/boardKeys.js";
import type { TierlistsRepository } from "../../domain/ports.js";
import type { TierlistRow, BallotRow, BallotTotals, Placement, TierlistDiscoverRow, TierlistGameRow, TierPlacement, TierlistShelfFacts } from "../../domain/types.js";

export function createSqliteTierlistsRepository(db: DatabaseSync): TierlistsRepository {
  const insertStmt = db.prepare(`
    INSERT INTO tierlists (id, owner_user_id, origin_user_id, name, name_key, data, vote_code, vote_access, voting_open, source_tierlist_id, promoted_at, public_books, ranks_worst_first, subject, created_at, updated_at)
    VALUES ($id, $owner_user_id, $origin_user_id, $name, $name_key, $data, $vote_code, $vote_access, $voting_open, $source_tierlist_id, $promoted_at, $public_books, $ranks_worst_first, $subject, $created_at, $updated_at)
  `);
  const listStmt = db.prepare(`SELECT * FROM tierlists WHERE owner_user_id = ? AND promoted_at IS NULL AND subject IS NULL ORDER BY created_at DESC`);
  const listWithCharactersStmt = db.prepare(`SELECT * FROM tierlists WHERE owner_user_id = ? AND promoted_at IS NULL ORDER BY created_at DESC`);
  const getOwnedStmt = db.prepare(`SELECT * FROM tierlists WHERE id = ? AND owner_user_id = ? AND promoted_at IS NULL`);
  // Full-row SET rather than a dynamic per-field statement: update()
  // below always merges the patch onto a freshly-read row first, so every
  // column already has its final value by the time this runs.
  const updateStmt = db.prepare(`
    UPDATE tierlists
    SET name = $name, name_key = $name_key, data = $data, updated_at = $updated_at
    WHERE id = $id AND owner_user_id = $owner_user_id
  `);
  const deleteStmt = db.prepare(`DELETE FROM tierlists WHERE id = ? AND owner_user_id = ? AND promoted_at IS NULL`);
  const deleteAnyStmt = db.prepare(`DELETE FROM tierlists WHERE id = ?`);
  const deleteBallotsStmt = db.prepare(`DELETE FROM tierlist_ballots WHERE tierlist_id = ?`);
  const deletePlacementsForTierlistStmt = db.prepare(`DELETE FROM tierlist_ballot_placements WHERE tierlist_id = ?`);
  const getByVoteCodeStmt = db.prepare(`SELECT * FROM tierlists WHERE vote_code = ?`);
  const listPublicStmt = db.prepare(
    `SELECT * FROM tierlists WHERE vote_code IS NOT NULL ORDER BY created_at DESC LIMIT ? OFFSET ?`
  );
  const getPublicByIdStmt = db.prepare(`SELECT * FROM tierlists WHERE id = ? AND vote_code IS NOT NULL`);
  const discoverWindowStmt = db.prepare(
    `SELECT id, created_at, origin_user_id, promoted_at FROM tierlists WHERE vote_code IS NOT NULL ORDER BY created_at DESC LIMIT ?`
  );
  const discoverSearchStmt = db.prepare(
    `SELECT id, created_at, origin_user_id, promoted_at FROM tierlists WHERE vote_code IS NOT NULL AND name_key LIKE '%' || ? || '%' ORDER BY created_at DESC LIMIT ?`
  );
  const listPublicByIdsStmt = db.prepare(`SELECT * FROM tierlists WHERE vote_code IS NOT NULL AND id IN (SELECT value FROM json_each(?))`);
  const listPublishedByWorksStmt = db.prepare(`
    SELECT DISTINCT t.id, t.name, t.vote_code, t.owner_user_id, t.origin_user_id, t.promoted_at, t.created_at
    FROM tierlist_works w JOIN tierlists t ON t.id = w.tierlist_id
    WHERE w.work_id IN (SELECT value FROM json_each(?)) AND t.vote_code IS NOT NULL
    ORDER BY t.created_at DESC LIMIT ?
  `);
  const tierPlacementsStmt = db.prepare(`
    SELECT p.tierlist_id, p.tier_id, t.data, t.ranks_worst_first
    FROM tierlist_works w
    JOIN tierlists t ON t.id = w.tierlist_id AND t.vote_code IS NOT NULL
    JOIN tierlist_ballot_placements p ON p.tierlist_id = w.tierlist_id AND p.work_id = w.work_id
    JOIN tierlist_ballots b ON b.id = p.ballot_id AND b.voter_user_id IS NOT NULL
    WHERE w.work_id IN (SELECT value FROM json_each(?))
  `);
  const shelfListsStmt = db.prepare(`
    SELECT t.id, t.origin_user_id, t.promoted_at, t.created_at,
      (t.voting_open = 1 AND t.vote_access = 'anonymous' AND t.promoted_at IS NULL) AS open,
      (SELECT COUNT(*) FROM tierlist_ballots b WHERE b.tierlist_id = t.id AND (b.voter_user_id IS NULL OR b.voter_user_id != t.origin_user_id) AND ($until IS NULL OR b.created_at < $until)) AS voters,
      (SELECT COUNT(*) FROM tierlist_ballots b WHERE b.tierlist_id = t.id AND (b.voter_user_id IS NULL OR b.voter_user_id != t.origin_user_id) AND ($since IS NULL OR b.created_at >= $since) AND ($until IS NULL OR b.created_at < $until)) AS votes_since,
      (SELECT COUNT(*) FROM tierlist_ballots b WHERE b.tierlist_id = t.id AND b.voter_user_id IS NOT NULL AND b.voter_user_id != t.origin_user_id AND ($since IS NULL OR b.created_at >= $since) AND ($until IS NULL OR b.created_at < $until)) AS signed_in_votes_since
    FROM tierlists t WHERE t.vote_code IS NOT NULL AND t.subject IS NULL
  `);
  const shelfWorksStmt = db.prepare(`
    SELECT w.tierlist_id, w.work_id FROM tierlist_works w JOIN tierlists t ON t.id = w.tierlist_id AND t.vote_code IS NOT NULL
  `);
  const shelfPlacementsStmt = db.prepare(`
    SELECT p.tierlist_id, p.work_id, p.tier_id, b.created_at AS cast_at
    FROM tierlist_ballot_placements p
    JOIN tierlists t ON t.id = p.tierlist_id AND t.vote_code IS NOT NULL
    JOIN tierlist_works w ON w.tierlist_id = p.tierlist_id AND w.work_id = p.work_id
    JOIN tierlist_ballots b ON b.id = p.ballot_id AND b.voter_user_id IS NOT NULL
  `);
  const shelfBoardsStmt = db.prepare(`
    SELECT t.id, t.data, t.ranks_worst_first FROM tierlists t
    WHERE t.vote_code IS NOT NULL AND t.subject IS NULL AND EXISTS (SELECT 1 FROM tierlist_ballot_placements p WHERE p.tierlist_id = t.id)
  `);
  const ballotTotalsForStmt = db.prepare(`
    SELECT b.tierlist_id,
      COUNT(*) AS ballots,
      SUM(CASE WHEN b.voter_user_id IS NOT NULL AND b.voter_user_id != t.origin_user_id AND EXISTS (SELECT 1 FROM tierlist_ballot_placements WHERE ballot_id = b.id) THEN 1 ELSE 0 END) AS eligible
    FROM tierlist_ballots b
    JOIN tierlists t ON t.id = b.tierlist_id
    WHERE b.tierlist_id IN (SELECT value FROM json_each(?))
    GROUP BY b.tierlist_id
  `);
  const votedAmongStmt = db.prepare(`
    SELECT t.id FROM tierlists t
    WHERE t.id IN (SELECT value FROM json_each(?)) AND t.origin_user_id != ?
      AND EXISTS (SELECT 1 FROM tierlist_ballots b WHERE b.tierlist_id = t.id AND b.voter_user_id = ?)
  `);
  const listPublicByUserStmt = db.prepare(
    `SELECT * FROM tierlists WHERE origin_user_id = ? AND vote_code IS NOT NULL ORDER BY created_at DESC`
  );
  // Same MAX-aggregate ordering as arena's listVotedByUser: most recently
  // voted first. Own lists are excluded because the owner's seeded ballot
  // on their own poll is not participation.
  const listVotedByUserStmt = db.prepare(`
    SELECT t.*, MAX(b.updated_at) AS last_vote_at
    FROM tierlists t
    JOIN tierlist_ballots b ON b.tierlist_id = t.id
    WHERE b.voter_user_id = ? AND t.origin_user_id != ?
    GROUP BY t.id
    ORDER BY last_vote_at DESC
  `);
  const setVotingStmt = db.prepare(`
    UPDATE tierlists SET vote_access = $vote_access, voting_open = $voting_open, updated_at = $updated_at
    WHERE id = $id AND owner_user_id = $owner_user_id
  `);
  const insertBallotStmt = db.prepare(`
    INSERT INTO tierlist_ballots (id, tierlist_id, voter_user_id, created_at, updated_at)
    VALUES ($id, $tierlist_id, $voter_user_id, $created_at, $updated_at)
    ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at
  `);
  const deleteBallotStmt = db.prepare(`DELETE FROM tierlist_ballots WHERE id = ?`);
  const deletePlacementsStmt = db.prepare(`DELETE FROM tierlist_ballot_placements WHERE ballot_id = ?`);
  const insertPlacementStmt = db.prepare(`
    INSERT INTO tierlist_ballot_placements (ballot_id, tierlist_id, work_id, tier_id)
    VALUES ($ballot_id, $tierlist_id, $work_id, $tier_id)
  `);
  const deleteWorksStmt = db.prepare(`DELETE FROM tierlist_works WHERE tierlist_id = ?`);
  const insertWorkStmt = db.prepare(`INSERT OR IGNORE INTO tierlist_works (tierlist_id, work_id) VALUES (?, ?)`);
  const getBallotByIdStmt = db.prepare(`SELECT * FROM tierlist_ballots WHERE tierlist_id = ? AND id = ?`);
  const getBallotByVoterStmt = db.prepare(`SELECT * FROM tierlist_ballots WHERE tierlist_id = ? AND voter_user_id = ?`);
  const getPlacementsStmt = db.prepare(
    `SELECT work_id, tier_id FROM tierlist_ballot_placements WHERE ballot_id = ? ORDER BY work_id ASC`
  );
  const histogramStmt = db.prepare(`
    SELECT work_id, tier_id, COUNT(*) AS votes
    FROM tierlist_ballot_placements WHERE tierlist_id = ?
    GROUP BY work_id, tier_id
  `);
  const ballotCountStmt = db.prepare(`SELECT COUNT(*) AS n FROM tierlist_ballots WHERE tierlist_id = ?`);
  const ballotCountsStmt = db.prepare(`SELECT tierlist_id, COUNT(*) AS n FROM tierlist_ballots GROUP BY tierlist_id`);
  const publishStmt = db.prepare(`UPDATE tierlists SET data = ?, vote_access = ?, vote_code = ?, voting_open = 1, public_books = ?, updated_at = ? WHERE id = ? AND owner_user_id = ? AND vote_code IS NULL AND promoted_at IS NULL`);
  const promoteStmt = db.prepare(`UPDATE tierlists SET owner_user_id = '__app__', promoted_at = ?, voting_open = 0, updated_at = ? WHERE id = ? AND promoted_at IS NULL`);
  const eligibleCountStmt = db.prepare(`SELECT COUNT(*) AS n FROM tierlist_ballots AS ballot WHERE ballot.tierlist_id = ? AND ballot.voter_user_id IS NOT NULL AND ballot.voter_user_id != ? AND EXISTS (SELECT 1 FROM tierlist_ballot_placements WHERE ballot_id = ballot.id)`);
  const participationStmt = db.prepare(`
    SELECT t.id, t.name, t.public_books, t.subject, COUNT(b.id) AS participants, MAX(b.created_at) AS latest_at
    FROM tierlists t
    JOIN tierlist_ballots b ON b.tierlist_id = t.id
    WHERE t.origin_user_id = ? AND t.vote_code IS NOT NULL AND t.promoted_at IS NULL
      AND (b.voter_user_id IS NULL OR b.voter_user_id != t.origin_user_id)
    GROUP BY t.id
    HAVING MAX(b.created_at) >= ?
  `);
  const recentVotersStmt = db.prepare(`
    SELECT voter_user_id AS user_id, created_at AS at FROM tierlist_ballots
    WHERE tierlist_id = ? AND voter_user_id IS NOT NULL AND voter_user_id != ?
    ORDER BY created_at DESC LIMIT ?
  `);

  function setWorks(tierlistId: string, data: string, subject: string | null): void {
    deleteWorksStmt.run(tierlistId);
    if (subject) return;
    for (const workId of boardWorks(JSON.parse(data))) insertWorkStmt.run(tierlistId, workId);
  }

  function inTransaction<T>(write: () => T): T {
    if (db.isTransaction) return write();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  function saveBallotRow(ballot: BallotRow, placements: Placement[]): void {
    insertBallotStmt.run({
      $id: ballot.id,
      $tierlist_id: ballot.tierlist_id,
      $voter_user_id: ballot.voter_user_id,
      $created_at: ballot.created_at,
      $updated_at: ballot.updated_at
    });
    // Replace, never append: a re-vote that moves a book to another tier
    // must not leave its previous placement counted alongside the new one.
    deletePlacementsStmt.run(ballot.id);
    for (const placement of placements) {
      insertPlacementStmt.run({
        $ballot_id: ballot.id,
        $tierlist_id: ballot.tierlist_id,
        $work_id: placement.workId,
        $tier_id: placement.tierId
      });
    }
  }

  return {
    deleteUserData(userId) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("DELETE FROM tierlist_ballot_placements WHERE tierlist_id IN (SELECT id FROM tierlists WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM tierlist_works WHERE tierlist_id IN (SELECT id FROM tierlists WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM tierlist_ballots WHERE tierlist_id IN (SELECT id FROM tierlists WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM tierlists WHERE owner_user_id = ?").run(userId);
        db.prepare("UPDATE tierlist_ballots SET voter_user_id = NULL WHERE voter_user_id = ?").run(userId);
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
    listByUser(userId, includeCharacters) {
      return (includeCharacters ? listWithCharactersStmt : listStmt).all(userId) as unknown as TierlistRow[];
    },

    getOwned(id, userId) {
      return getOwnedStmt.get(id, userId) as TierlistRow | undefined;
    },

    insert(row) {
      inTransaction(() => {
        insertStmt.run({
          $id: row.id,
          $owner_user_id: row.owner_user_id,
          $origin_user_id: row.origin_user_id,
          $name: row.name,
          $name_key: normalizeWords(row.name),
          $data: row.data,
          $vote_code: row.vote_code,
          $vote_access: row.vote_access,
          $voting_open: row.voting_open,
          $source_tierlist_id: row.source_tierlist_id,
          $promoted_at: row.promoted_at,
          $public_books: row.public_books,
          $ranks_worst_first: row.ranks_worst_first,
          $subject: row.subject,
          $created_at: row.created_at,
          $updated_at: row.updated_at
        });
        setWorks(row.id, row.data, row.subject);
      });
    },

    update(id, userId, patch) {
      return inTransaction(() => {
        const existing = getOwnedStmt.get(id, userId) as TierlistRow | undefined;
        if (!existing) return undefined;

        const updatedAt = new Date().toISOString();
        const merged: TierlistRow = { ...existing, ...patch, updated_at: updatedAt };
        updateStmt.run({
          $id: id,
          $owner_user_id: userId,
          $name: merged.name,
          $name_key: normalizeWords(merged.name),
          $data: merged.data,
          $updated_at: updatedAt
        });
        setWorks(id, merged.data, merged.subject);
        return merged;
      });
    },

    delete(id, userId) {
      if (!getOwnedStmt.get(id, userId)) return false;
      db.exec("BEGIN IMMEDIATE");
      try {
        deletePlacementsForTierlistStmt.run(id);
        deleteWorksStmt.run(id);
        deleteBallotsStmt.run(id);
        const result = deleteStmt.run(id, userId);
        db.exec("COMMIT");
        return result.changes > 0;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    deleteAny(id) {
      db.exec("BEGIN IMMEDIATE");
      try {
        deletePlacementsForTierlistStmt.run(id);
        deleteWorksStmt.run(id);
        deleteBallotsStmt.run(id);
        const result = deleteAnyStmt.run(id);
        db.exec("COMMIT");
        return result.changes > 0;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    getByVoteCode(code) {
      return getByVoteCodeStmt.get(code) as TierlistRow | undefined;
    },

    publish(id, userId, data, access, code, publicBooks, ballot, placements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const changed = publishStmt.run(data, access, code, publicBooks, new Date().toISOString(), id, userId);
        if (!changed.changes) { if (db.isTransaction) db.exec("ROLLBACK"); return undefined; }
        saveBallotRow(ballot, placements);
        const published = getOwnedStmt.get(id, userId) as unknown as TierlistRow;
        setWorks(id, data, published.subject);
        db.exec("COMMIT");
        return published;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    promote(id, at) {
      promoteStmt.run(at, at, id);
    },

    eligibleVoteCount(id, originUserId) {
      return Number((eligibleCountStmt.get(id, originUserId) as { n: number }).n);
    },

    setVoting(id, userId, patch) {
      const existing = getOwnedStmt.get(id, userId) as TierlistRow | undefined;
      if (!existing) return undefined;
      const updatedAt = new Date().toISOString();
      const merged: TierlistRow = { ...existing, ...patch, updated_at: updatedAt };
      setVotingStmt.run({
        $id: id,
        $owner_user_id: userId,
        $vote_access: merged.vote_access,
        $voting_open: merged.voting_open,
        $updated_at: updatedAt
      });
      return merged;
    },

    listPublic(limit, offset) {
      return listPublicStmt.all(limit, offset) as unknown as TierlistRow[];
    },

    getPublicById(id) {
      return getPublicByIdStmt.get(id) as TierlistRow | undefined;
    },

    listPublicByUser(ownerUserId) {
      return listPublicByUserStmt.all(ownerUserId) as unknown as TierlistRow[];
    },

    listVotedByUser(voterUserId) {
      return listVotedByUserStmt.all(voterUserId, voterUserId) as unknown as TierlistRow[];
    },

    discoverWindow(needle, limit) {
      const rows = needle ? discoverSearchStmt.all(needle, limit) : discoverWindowStmt.all(limit);
      return rows as unknown as TierlistDiscoverRow[];
    },

    listPublishedByWorks(workIds, limit) {
      if (workIds.length === 0) return [];
      return listPublishedByWorksStmt.all(JSON.stringify(workIds), limit) as unknown as TierlistGameRow[];
    },

    tierPlacements(workIds) {
      if (workIds.length === 0) return [];
      const tiersOf = new Map<string, string[]>();
      return (tierPlacementsStmt.all(JSON.stringify(workIds)) as unknown as Array<{ tierlist_id: string; tier_id: string; data: string; ranks_worst_first: number }>).flatMap((row): TierPlacement[] => {
        let ids = tiersOf.get(row.tierlist_id);
        if (!ids) {
          ids = (JSON.parse(row.data) as { tiers: Array<{ id: string }> }).tiers.map((tier) => tier.id);
          tiersOf.set(row.tierlist_id, ids);
        }
        const tierIndex = ids.indexOf(row.tier_id);
        return tierIndex === -1 ? [] : [{ tierlistId: row.tierlist_id, tierIndex, tierCount: ids.length, ranksWorstFirst: row.ranks_worst_first === 1 }];
      });
    },

    topShelfFacts(since, until) {
      const works = new Map<string, string[]>();
      for (const row of shelfWorksStmt.all() as unknown as Array<{ tierlist_id: string; work_id: string }>) {
        const ids = works.get(row.tierlist_id);
        if (ids) ids.push(row.work_id);
        else works.set(row.tierlist_id, [row.work_id]);
      }
      const boards = new Map<string, { tierIds: string[]; ranksWorstFirst: boolean }>();
      for (const row of shelfBoardsStmt.all() as unknown as Array<{ id: string; data: string; ranks_worst_first: number }>) {
        boards.set(row.id, { tierIds: (JSON.parse(row.data) as { tiers: Array<{ id: string }> }).tiers.map((tier) => tier.id), ranksWorstFirst: row.ranks_worst_first === 1 });
      }
      const placements = new Map<string, TierlistShelfFacts["placements"]>();
      for (const row of shelfPlacementsStmt.all() as unknown as Array<{ tierlist_id: string; work_id: string; tier_id: string; cast_at: string }>) {
        const board = boards.get(row.tierlist_id);
        if (!board) continue;
        const tierIndex = board.tierIds.indexOf(row.tier_id);
        if (tierIndex === -1) continue;
        const entry = { workId: row.work_id, tierIndex, tierCount: board.tierIds.length, ranksWorstFirst: board.ranksWorstFirst, castAt: row.cast_at };
        const list = placements.get(row.tierlist_id);
        if (list) list.push(entry);
        else placements.set(row.tierlist_id, [entry]);
      }
      return (shelfListsStmt.all({ since, until }) as unknown as Array<{ id: string; origin_user_id: string; promoted_at: string | null; created_at: string; open: number; voters: number; votes_since: number; signed_in_votes_since: number }>).map((row) => ({
        id: row.id,
        ownerUserId: row.origin_user_id,
        promoted: row.promoted_at !== null,
        open: row.open === 1,
        createdAt: row.created_at,
        voters: Number(row.voters),
        votesSince: Number(row.votes_since),
        signedInVotesSince: Number(row.signed_in_votes_since),
        workIds: works.get(row.id) ?? [],
        placements: placements.get(row.id) ?? []
      }));
    },

    listPublicByIds(ids) {
      return listPublicByIdsStmt.all(JSON.stringify(ids)) as unknown as TierlistRow[];
    },

    ballotTotalsFor(ids) {
      const rows = ballotTotalsForStmt.all(JSON.stringify(ids)) as unknown as { tierlist_id: string; ballots: number; eligible: number }[];
      return new Map<string, BallotTotals>(rows.map((r) => [r.tierlist_id, { ballots: Number(r.ballots), eligible: Number(r.eligible) }]));
    },

    votedAmong(voterUserId, ids) {
      return (votedAmongStmt.all(JSON.stringify(ids), voterUserId, voterUserId) as unknown as { id: string }[]).map((r) => r.id);
    },

    getBallotById(tierlistId, ballotId) {
      return getBallotByIdStmt.get(tierlistId, ballotId) as BallotRow | undefined;
    },

    getBallotByVoter(tierlistId, voterUserId) {
      return getBallotByVoterStmt.get(tierlistId, voterUserId) as BallotRow | undefined;
    },

    saveBallot: saveBallotRow,
    deleteBallot(ballotId) {
      deletePlacementsStmt.run(ballotId);
      deleteBallotStmt.run(ballotId);
    },

    getPlacements(ballotId) {
      const rows = getPlacementsStmt.all(ballotId) as unknown as { work_id: string; tier_id: string }[];
      return rows.map((r) => ({ workId: r.work_id, tierId: r.tier_id }));
    },

    histogram(tierlistId) {
      const rows = histogramStmt.all(tierlistId) as unknown as { work_id: string; tier_id: string; votes: number }[];
      return rows.map((r) => ({ workId: r.work_id, tierId: r.tier_id, votes: Number(r.votes) }));
    },

    ballotCount(tierlistId) {
      return Number((ballotCountStmt.get(tierlistId) as { n: number }).n);
    },

    ballotCountsByTierlist() {
      const rows = ballotCountsStmt.all() as unknown as { tierlist_id: string; n: number }[];
      return new Map(rows.map((r) => [r.tierlist_id, Number(r.n)]));
    },

    listParticipation(ownerUserId, since) {
      const rows = participationStmt.all(ownerUserId, since) as unknown as { id: string; name: string; public_books: string | null; subject: string | null; participants: number; latest_at: string }[];
      return rows.map((r) => ({ ...r, participants: Number(r.participants) }));
    },

    listRecentVoters(tierlistId, ownerUserId, limit) {
      return recentVotersStmt.all(tierlistId, ownerUserId, limit) as unknown as { user_id: string; at: string }[];
    }
  };
}
