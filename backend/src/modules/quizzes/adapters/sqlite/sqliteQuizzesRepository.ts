// The SQLite implementation of the QuizzesRepository port. Only file in
// this module that knows SQL — service.ts only ever sees the port.

import type { DatabaseSync } from "node:sqlite";
import { normalizeWords, type QuestionStat } from "@scripta/shared";
import type { QuizzesRepository } from "../../domain/ports.js";
import type { AnswerRow, PlayRow, QuizDiscoverRow, QuizGameRow, QuizRow, QuizShelfFacts } from "../../domain/types.js";

export function createSqliteQuizzesRepository(db: DatabaseSync): QuizzesRepository {
  const insertStmt = db.prepare(`
    INSERT INTO quizzes (id, owner_user_id, name, data, vote_code, play_open, created_at, updated_at)
    VALUES ($id, $owner_user_id, $name, $data, $vote_code, $play_open, $created_at, $updated_at)
  `);
  const listStmt = db.prepare(`SELECT * FROM quizzes WHERE owner_user_id = ? ORDER BY created_at DESC`);
  const getOwnedStmt = db.prepare(`SELECT * FROM quizzes WHERE id = ? AND owner_user_id = ?`);
  const getByIdStmt = db.prepare(`SELECT * FROM quizzes WHERE id = ?`);
  const updateStmt = db.prepare(`UPDATE quizzes SET name = $name, data = $data, updated_at = $updated_at WHERE id = $id AND owner_user_id = $owner_user_id`);
  const deleteAnyStmt = db.prepare(`DELETE FROM quizzes WHERE id = ?`);
  const deleteQuizStmt = db.prepare(`DELETE FROM quizzes WHERE id = ? AND owner_user_id = ?`);
  const deletePlaysStmt = db.prepare(`DELETE FROM quiz_plays WHERE quiz_id = ?`);
  const deleteWorksStmt = db.prepare(`DELETE FROM quiz_works WHERE quiz_id = ?`);
  const insertWorkStmt = db.prepare(`INSERT OR IGNORE INTO quiz_works (quiz_id, work_id) VALUES (?, ?)`);
  const deleteAnswersStmt = db.prepare(`DELETE FROM quiz_play_answers WHERE quiz_id = ?`);
  const shelfQuizzesStmt = db.prepare(`
    SELECT q.id, q.owner_user_id, q.created_at, q.play_open AS open,
      (SELECT COUNT(*) FROM quiz_plays p WHERE p.quiz_id = q.id AND (p.voter_user_id IS NULL OR p.voter_user_id != q.owner_user_id) AND ($until IS NULL OR p.created_at < $until)) AS voters,
      (SELECT COUNT(*) FROM quiz_plays p WHERE p.quiz_id = q.id AND (p.voter_user_id IS NULL OR p.voter_user_id != q.owner_user_id) AND ($since IS NULL OR p.created_at >= $since) AND ($until IS NULL OR p.created_at < $until)) AS votes_since,
      (SELECT COUNT(*) FROM quiz_plays p WHERE p.quiz_id = q.id AND p.voter_user_id IS NOT NULL AND p.voter_user_id NOT LIKE 'daily-guest:%' AND p.voter_user_id != q.owner_user_id AND ($since IS NULL OR p.created_at >= $since) AND ($until IS NULL OR p.created_at < $until)) AS signed_in_votes_since
    FROM quizzes q WHERE q.vote_code IS NOT NULL
  `);
  const shelfWorksStmt = db.prepare(`
    SELECT w.quiz_id, w.work_id FROM quiz_works w JOIN quizzes q ON q.id = w.quiz_id AND q.vote_code IS NOT NULL
  `);
  const listPublishedByWorksStmt = db.prepare(`
    SELECT DISTINCT q.id, q.name, q.vote_code, q.owner_user_id, q.created_at
    FROM quiz_works w JOIN quizzes q ON q.id = w.quiz_id
    WHERE w.work_id IN (SELECT value FROM json_each(?)) AND q.vote_code IS NOT NULL
    ORDER BY q.created_at DESC LIMIT ?
  `);
  const getPublicByIdStmt = db.prepare(`SELECT * FROM quizzes WHERE id = ? AND vote_code IS NOT NULL`);
  const listPublicByUserStmt = db.prepare(`SELECT * FROM quizzes WHERE owner_user_id = ? AND vote_code IS NOT NULL ORDER BY created_at DESC`);
  const listPublicByIdsStmt = db.prepare(`SELECT * FROM quizzes WHERE vote_code IS NOT NULL AND id IN (SELECT value FROM json_each(?))`);
  const discoverStmt = db.prepare(`SELECT id, name, created_at, owner_user_id FROM quizzes WHERE vote_code IS NOT NULL ORDER BY created_at DESC`);
  const playCountsForStmt = db.prepare(`SELECT quiz_id, COUNT(*) AS n FROM quiz_plays WHERE quiz_id IN (SELECT value FROM json_each(?)) GROUP BY quiz_id`);
  const votedAmongStmt = db.prepare(`
    SELECT q.id FROM quizzes q
    WHERE q.vote_code IS NOT NULL AND q.id IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM quiz_plays p WHERE p.quiz_id = q.id AND p.voter_user_id = ?)
  `);
  const getByVoteCodeStmt = db.prepare(`SELECT * FROM quizzes WHERE vote_code = ?`);
  const publishStmt = db.prepare(`UPDATE quizzes SET data = ?, vote_code = ?, play_open = 1, updated_at = ? WHERE id = ? AND owner_user_id = ? AND vote_code IS NULL`);
  const setPlayOpenStmt = db.prepare(`UPDATE quizzes SET play_open = $play_open, updated_at = $updated_at WHERE id = $id AND owner_user_id = $owner_user_id`);
  const insertPlayStmt = db.prepare(`
    INSERT INTO quiz_plays (id, quiz_id, voter_user_id, player_name, score, duration_ms, created_at, updated_at)
    VALUES ($id, $quiz_id, $voter_user_id, $player_name, $score, $duration_ms, $created_at, $updated_at)
  `);
  const insertAnswerStmt = db.prepare(`
    INSERT INTO quiz_play_answers (play_id, quiz_id, question_id, choice_index, correct)
    VALUES ($play_id, $quiz_id, $question_id, $choice_index, $correct)
  `);
  const insertStartStmt = db.prepare(`INSERT INTO quiz_play_starts (id, quiz_id, started_at) VALUES (?, ?, ?)`);
  const pruneStartsStmt = db.prepare(`DELETE FROM quiz_play_starts WHERE started_at < ?`);
  const takeStartStmt = db.prepare(`DELETE FROM quiz_play_starts WHERE id = ? AND quiz_id = ? RETURNING started_at`);
  const getPlayByIdStmt = db.prepare(`SELECT * FROM quiz_plays WHERE quiz_id = ? AND id = ?`);
  const getPlayByVoterStmt = db.prepare(`SELECT * FROM quiz_plays WHERE quiz_id = ? AND voter_user_id = ?`);
  const getAnswersStmt = db.prepare(`SELECT * FROM quiz_play_answers WHERE play_id = ? ORDER BY question_id ASC`);
  const listPlaysStmt = db.prepare(`SELECT * FROM quiz_plays WHERE quiz_id = ? ORDER BY (voter_user_id IS NULL OR voter_user_id LIKE 'daily-guest:%'), score DESC, duration_ms ASC, created_at ASC`);
  const playCountStmt = db.prepare(`SELECT COUNT(*) AS n FROM quiz_plays WHERE quiz_id = ?`);
  const statsStmt = db.prepare(`
    SELECT question_id, choice_index, COUNT(*) AS picks, SUM(correct) AS correct
    FROM quiz_play_answers WHERE quiz_id = ?
    GROUP BY question_id, choice_index ORDER BY question_id ASC, choice_index ASC
  `);
  const participationStmt = db.prepare(`
    SELECT q.id, q.name, COUNT(p.id) AS participants, MAX(p.created_at) AS latest_at
    FROM quizzes q JOIN quiz_plays p ON p.quiz_id = q.id
    WHERE q.owner_user_id = ? AND (p.voter_user_id IS NULL OR p.voter_user_id != q.owner_user_id)
    GROUP BY q.id
    HAVING MAX(p.created_at) >= ?
  `);
  const recentPlayersStmt = db.prepare(`
    SELECT voter_user_id AS user_id, created_at AS at FROM quiz_plays
    WHERE quiz_id = ? AND voter_user_id IS NOT NULL AND voter_user_id != ?
    ORDER BY created_at DESC LIMIT ?
  `);

  const now = (): string => new Date().toISOString();

  function setWorks(quizId: string, workIds: string[]): void {
    deleteWorksStmt.run(quizId);
    for (const workId of workIds) insertWorkStmt.run(quizId, workId);
  }

  function bookWorkIds(data: string): string[] {
    const books = (JSON.parse(data) as { books?: unknown }).books;
    if (!Array.isArray(books)) return [];
    return books.flatMap((book: { workId?: unknown } | null) => (typeof book?.workId === "string" ? [book.workId] : []));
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

  return {
    listByUser(userId) {
      return listStmt.all(userId) as unknown as QuizRow[];
    },

    getOwned(id, userId) {
      return getOwnedStmt.get(id, userId) as QuizRow | undefined;
    },

    getById(id) {
      return getByIdStmt.get(id) as QuizRow | undefined;
    },

    insert(row) {
      inTransaction(() => {
        insertStmt.run({
          $id: row.id,
          $owner_user_id: row.owner_user_id,
          $name: row.name,
          $data: row.data,
          $vote_code: row.vote_code,
          $play_open: row.play_open,
          $created_at: row.created_at,
          $updated_at: row.updated_at
        });
        setWorks(row.id, bookWorkIds(row.data));
      });
    },

    update(id, userId, patch) {
      return inTransaction(() => {
        const existing = getOwnedStmt.get(id, userId) as QuizRow | undefined;
        if (!existing || existing.vote_code !== null) return undefined;
        const merged: QuizRow = { ...existing, ...patch, updated_at: now() };
        updateStmt.run({ $id: id, $owner_user_id: userId, $name: merged.name, $data: merged.data, $updated_at: merged.updated_at });
        if (patch.data !== undefined) setWorks(id, bookWorkIds(merged.data));
        return merged;
      });
    },

    delete(id, userId) {
      if (!getOwnedStmt.get(id, userId)) return false;
      db.exec("BEGIN IMMEDIATE");
      try {
        deleteWorksStmt.run(id);
        deleteAnswersStmt.run(id);
        deletePlaysStmt.run(id);
        const result = deleteQuizStmt.run(id, userId);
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
        deleteWorksStmt.run(id);
        deleteAnswersStmt.run(id);
        deletePlaysStmt.run(id);
        const result = deleteAnyStmt.run(id);
        db.exec("COMMIT");
        return result.changes > 0;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    deleteUserData(userId) {
      // Own quizzes (with their plays and answers) go; the account's plays
      // on other people's quizzes are unlinked, not deleted — the
      // leaderboard keeps its rows, now attributed to nobody (tierlists'
      // same unlink-not-delete rule).
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("DELETE FROM quiz_works WHERE quiz_id IN (SELECT id FROM quizzes WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM quiz_play_answers WHERE quiz_id IN (SELECT id FROM quizzes WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM quiz_plays WHERE quiz_id IN (SELECT id FROM quizzes WHERE owner_user_id = ?)").run(userId);
        db.prepare("DELETE FROM quizzes WHERE owner_user_id = ?").run(userId);
        db.prepare("UPDATE quiz_plays SET voter_user_id = NULL WHERE voter_user_id = ?").run(userId);
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    getByVoteCode(code) {
      return getByVoteCodeStmt.get(code) as QuizRow | undefined;
    },

    publish(id, userId, data, code) {
      const result = publishStmt.run(data, code, now(), id, userId);
      if (!result.changes) return undefined;
      return getOwnedStmt.get(id, userId) as unknown as QuizRow;
    },

    setPlayOpen(id, userId, open) {
      const existing = getOwnedStmt.get(id, userId) as QuizRow | undefined;
      if (!existing) return undefined;
      const updatedAt = now();
      setPlayOpenStmt.run({ $id: id, $owner_user_id: userId, $play_open: open, $updated_at: updatedAt });
      return { ...existing, play_open: open, updated_at: updatedAt };
    },

    getPlayById(quizId, playId) {
      return getPlayByIdStmt.get(quizId, playId) as PlayRow | undefined;
    },

    getPlayByVoter(quizId, voterUserId) {
      return getPlayByVoterStmt.get(quizId, voterUserId) as PlayRow | undefined;
    },

    savePlayStart(id, quizId, startedAt, staleBefore) {
      pruneStartsStmt.run(staleBefore);
      insertStartStmt.run(id, quizId, startedAt);
    },

    takePlayStart(id, quizId) {
      return (takeStartStmt.get(id, quizId) as { started_at: string } | undefined)?.started_at;
    },

    savePlay(play, answers) {
      db.exec("BEGIN IMMEDIATE");
      try {
        insertPlayStmt.run({
          $id: play.id,
          $quiz_id: play.quiz_id,
          $voter_user_id: play.voter_user_id,
          $player_name: play.player_name,
          $score: play.score,
          $duration_ms: play.duration_ms,
          $created_at: play.created_at,
          $updated_at: play.updated_at
        });
        for (const answer of answers) {
          insertAnswerStmt.run({
            $play_id: answer.play_id,
            $quiz_id: answer.quiz_id,
            $question_id: answer.question_id,
            $choice_index: answer.choice_index,
            $correct: answer.correct
          });
        }
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },

    getAnswers(playId) {
      return getAnswersStmt.all(playId) as unknown as AnswerRow[];
    },

    listPlays(quizId) {
      return listPlaysStmt.all(quizId) as unknown as PlayRow[];
    },

    playCount(quizId) {
      return Number((playCountStmt.get(quizId) as { n: number }).n);
    },

    questionStats(quizId) {
      const rows = statsStmt.all(quizId) as unknown as Array<{ question_id: string; choice_index: number; picks: number; correct: number }>;
      const byQuestion = new Map<string, QuestionStat>();
      for (const row of rows) {
        let stat = byQuestion.get(row.question_id);
        if (!stat) {
          stat = { questionId: row.question_id, answerCount: 0, correctCount: 0, picks: [] };
          byQuestion.set(row.question_id, stat);
        }
        stat.answerCount += Number(row.picks);
        stat.correctCount += Number(row.correct);
        stat.picks.push({ choiceIndex: Number(row.choice_index), count: Number(row.picks) });
      }
      return [...byQuestion.values()];
    },

    topShelfFacts(since, until) {
      const works = new Map<string, string[]>();
      for (const row of shelfWorksStmt.all() as unknown as Array<{ quiz_id: string; work_id: string }>) {
        const ids = works.get(row.quiz_id);
        if (ids) ids.push(row.work_id);
        else works.set(row.quiz_id, [row.work_id]);
      }
      return (shelfQuizzesStmt.all({ since, until }) as unknown as Array<{ id: string; owner_user_id: string; created_at: string; open: number; voters: number; votes_since: number; signed_in_votes_since: number }>).map((row) => ({
        id: row.id,
        ownerUserId: row.owner_user_id,
        createdAt: row.created_at,
        open: row.open === 1,
        voters: Number(row.voters),
        votesSince: Number(row.votes_since),
        signedInVotesSince: Number(row.signed_in_votes_since),
        workIds: works.get(row.id) ?? []
      }));
    },

    listPublishedByWorks(workIds, limit) {
      if (workIds.length === 0) return [];
      return listPublishedByWorksStmt.all(JSON.stringify(workIds), limit) as unknown as QuizGameRow[];
    },

    getPublicById(id) {
      return getPublicByIdStmt.get(id) as QuizRow | undefined;
    },

    listPublicByUser(ownerUserId) {
      return listPublicByUserStmt.all(ownerUserId) as unknown as QuizRow[];
    },

    listPublicByIds(ids) {
      return listPublicByIdsStmt.all(JSON.stringify(ids)) as unknown as QuizRow[];
    },

    discoverWindow(needle, limit) {
      const rows = discoverStmt.all() as unknown as Array<QuizDiscoverRow & { name: string }>;
      return rows
        .filter((row) => normalizeWords(row.name).includes(needle))
        .slice(0, limit)
        .map(({ id, created_at, owner_user_id }) => ({ id, created_at, owner_user_id }));
    },

    playCountsFor(ids) {
      const rows = playCountsForStmt.all(JSON.stringify(ids)) as unknown as Array<{ quiz_id: string; n: number }>;
      return new Map(rows.map((r) => [r.quiz_id, Number(r.n)]));
    },

    votedAmong(viewerUserId, ids) {
      return (votedAmongStmt.all(JSON.stringify(ids), viewerUserId) as unknown as Array<{ id: string }>).map((r) => r.id);
    },

    listParticipation(ownerUserId, since) {
      const rows = participationStmt.all(ownerUserId, since) as unknown as Array<{ id: string; name: string; participants: number; latest_at: string }>;
      return rows.map((r) => ({ ...r, participants: Number(r.participants) }));
    },

    listRecentPlayers(quizId, ownerUserId, limit) {
      return recentPlayersStmt.all(quizId, ownerUserId, limit) as unknown as Array<{ user_id: string; at: string }>;
    }
  };
}
