// Adapter-level tests against a real in-memory SQLite database — the SQL
// itself (the voter_user_id migration, the listVotedByUser join) is
// exactly what service.test.ts's in-memory fake cannot check.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratchDir = mkdtempSync(join(tmpdir(), "arena-repo-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH ??= join(scratchDir, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratchDir, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratchDir, "gallery.sqlite");
process.env.ARENA_DB_PATH = join(scratchDir, "arena.sqlite");

const { applyArenaMigrations } = await import("./connection.js");

function freshDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  applyArenaMigrations(db);
  return db;
}

function columnNames(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

test("a fresh database has the voter_user_id column and its partial index", () => {
  const db = freshDb();
  assert.ok(columnNames(db, "votes").includes("voter_user_id"));
  const indexes = db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='votes'`).all() as unknown as Array<{ name: string }>;
  assert.ok(indexes.some((i) => i.name === "idx_votes_voter_user"));
  assert.ok(indexes.some((i) => i.name === "idx_votes_duel_user"), "the one-vote-per-account unique index must exist");
});

test("applyArenaMigrations is idempotent", () => {
  const db = freshDb();
  applyArenaMigrations(db);
  applyArenaMigrations(db);
  assert.ok(columnNames(db, "votes").includes("voter_user_id"));
});

const E1_SCHEMA = `
  CREATE TABLE tournaments (id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT, bracket_size INTEGER NOT NULL, round_duration_minutes INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'seeding', current_round INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
  CREATE TABLE tournament_slots (tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, slot_index INTEGER NOT NULL, book_key TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, cover_url TEXT, work_id TEXT, PRIMARY KEY (tournament_id, slot_index));
  CREATE TABLE duels (id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, round_number INTEGER NOT NULL, duel_index INTEGER NOT NULL,
    book_a_key TEXT NOT NULL, book_a_title TEXT NOT NULL, book_a_author TEXT NOT NULL, book_a_cover TEXT, book_a_work_id TEXT,
    book_b_key TEXT NOT NULL, book_b_title TEXT NOT NULL, book_b_author TEXT NOT NULL, book_b_cover TEXT, book_b_work_id TEXT,
    winner_key TEXT, winner_work_id TEXT, status TEXT NOT NULL DEFAULT 'active', opens_at TEXT NOT NULL, closes_at TEXT NOT NULL, settled_at TEXT);
  CREATE TABLE votes (id TEXT PRIMARY KEY, duel_id TEXT NOT NULL REFERENCES duels(id) ON DELETE CASCADE, voter_token TEXT NOT NULL, voter_user_id TEXT, book_key TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', UNIQUE (duel_id, voter_token));
  CREATE INDEX idx_votes_duel_book ON votes(duel_id, book_key);
`;

test("an E1-shaped arena database is migrated on open", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(E1_SCHEMA);
  db.exec(`
    INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes, status) VALUES ('t1', 'u1', 'T', 2, 60, 'active');
    INSERT INTO tournament_slots VALUES ('t1', 0, 'isbn:1', 'Dune', 'Herbert', NULL, 'w-dune'), ('t1', 1, 'isbn:2', 'Emma', 'Austen', NULL, 'w-emma');
    INSERT INTO duels VALUES ('d1', 't1', 1, 0, 'isbn:1', 'Dune', 'Herbert', NULL, 'w-dune', 'isbn:2', 'Emma', 'Austen', NULL, 'w-emma', 'isbn:2', 'w-emma', 'settled', 'x', 'y', 'z');
    INSERT INTO votes (id, duel_id, voter_token, voter_user_id, book_key) VALUES ('v1', 'd1', 'a', 'u9', 'isbn:1'), ('v2', 'd1', 'b', 'u8', 'isbn:2'), ('v3', 'd1', 'c', NULL, 'isbn:2');
  `);

  applyArenaMigrations(db);

  assert.deepEqual(db.prepare("SELECT side, COUNT(*) AS n FROM votes GROUP BY side ORDER BY side").all().map((r) => ({ ...r })), [{ side: "a", n: 1 }, { side: "b", n: 2 }]);
  assert.equal((db.prepare("SELECT winner_side FROM duels WHERE id = 'd1'").get() as { winner_side: string }).winner_side, "b");
  assert.equal(columnNames(db, "tournament_slots").includes("book_key"), false);
  assert.equal(columnNames(db, "duels").includes("winner_work_id"), false);
  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>).map((i) => i.name);
  assert.ok(indexes.includes("idx_votes_duel_side"));
  assert.ok(indexes.includes("idx_votes_duel_user"));
  assert.equal(indexes.includes("idx_votes_duel_book"), false);

  applyArenaMigrations(db);
  assert.equal(columnNames(db, "duels").includes("winner_work_id"), false);
  assert.equal(columnNames(db, "tournament_slots").includes("book_key"), false);
});

const { createSqliteArenaRepository } = await import("./sqliteArenaRepository.js");
import type { DuelRow, TournamentRow, TournamentSlotRow, VoteRow } from "../../domain/types.js";

function seedTournament(db: DatabaseSync, id: string, owner: string, name: string) {
  db.prepare(
    `INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes, status, current_round, created_at, updated_at)
     VALUES (?, ?, ?, 2, 60, 'completed', 1, '2026-01-01', '2026-01-01')`
  ).run(id, owner, name);
  db.prepare(
    `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_a_cover,
       book_b_work_id, book_b_title, book_b_author, book_b_cover, winner_side, status, opens_at, closes_at, settled_at)
     VALUES (?, ?, 1, 0, 'w-a', 'A', 'x', NULL, 'w-b', 'B', 'y', NULL, 'a', 'settled', '2026-01-01', '2026-01-02', '2026-01-02')`
  ).run(`duel-${id}`, id);
}

function vote(id: string, duelId: string, token: string, user: string | null, createdAt: string): VoteRow {
  return { id, duel_id: duelId, voter_token: token, voter_user_id: user, side: "a", created_at: createdAt };
}

test("listVotedByUser returns others' tournaments with a stamped vote, latest vote first", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "Old vote");
  seedTournament(db, "t2", "u1", "New vote");
  seedTournament(db, "t3", "voter-1", "Own");
  const repo = createSqliteArenaRepository(db);
  const duelOf = (tournamentId: string): DuelRow["id"] => `duel-${tournamentId}`;

  repo.insertVote(vote("v1", duelOf("t1"), "tok-1", "voter-1", "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", duelOf("t2"), "tok-1", "voter-1", "2026-02-01T00:00:00.000Z"));
  repo.insertVote(vote("v3", duelOf("t3"), "tok-1", "voter-1", "2026-03-01T00:00:00.000Z"));
  // Anonymous votes never match the account filter.
  repo.insertVote(vote("v4", duelOf("t1"), "tok-2", null, "2026-04-01T00:00:00.000Z"));

  assert.deepEqual(repo.listVotedByUser("voter-1").map((t: TournamentRow) => t.name), ["New vote", "Old vote"]);
  assert.deepEqual(repo.listVotedByUser("nobody"), []);
});

test("getVoterCounts counts each person once, the owner included", () => {
  const db = freshDb();
  seedTournament(db, "t1", "owner", "Counted");
  seedTournament(db, "t2", "owner", "Silent");
  db.prepare(
    `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_a_cover,
       book_b_work_id, book_b_title, book_b_author, book_b_cover, winner_side, status, opens_at, closes_at, settled_at)
     VALUES ('duel-t1-b', 't1', 1, 1, 'w-c', 'C', 'x', NULL, 'w-d', 'D', 'y', NULL, 'a', 'settled', '2026-01-01', '2026-01-02', '2026-01-02')`
  ).run();
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "duel-t1", "t1", "u1", "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-t1-b", "t2", "u1", "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v3", "duel-t1", "t3", null, "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v4", "duel-t1-b", "t4", "owner", "2026-01-01T00:00:00.000Z"));

  assert.equal(repo.getVoterCounts(["t1", "t2"]).get("t1"), 3);
  assert.equal(repo.getVoterCounts(["t1", "t2"]).has("t2"), false);
  assert.equal(repo.getVoterCounts([]).size, 0);
});

test("listCompletedVotedSince keeps only recent settled finals the account voted in, excluding its own", () => {
  const db = freshDb();
  seedTournament(db, "old", "u1", "Old");
  seedTournament(db, "recent", "u1", "Recent");
  seedTournament(db, "own", "voter-1", "Own");
  seedTournament(db, "unvoted", "u1", "Unvoted");
  seedTournament(db, "tied", "u1", "Tied");
  seedTournament(db, "running", "u1", "Running");
  db.prepare(`UPDATE duels SET settled_at = '2026-01-02T00:00:00.000Z' WHERE id = 'duel-old'`).run();
  db.prepare(`UPDATE duels SET settled_at = '2026-09-20T00:00:00.000Z', winner_side = 'b' WHERE id = 'duel-recent'`).run();
  db.prepare(`UPDATE duels SET settled_at = '2026-09-20T00:00:00.000Z' WHERE id IN ('duel-own', 'duel-unvoted')`).run();
  db.prepare(`UPDATE duels SET settled_at = NULL, winner_side = NULL, status = 'tied_pending_tiebreak' WHERE id = 'duel-tied'`).run();
  db.prepare(`UPDATE tournaments SET status = 'active' WHERE id = 'running'`).run();
  const repo = createSqliteArenaRepository(db);
  for (const id of ["old", "recent", "own", "tied", "running"]) repo.insertVote(vote(`v-${id}`, `duel-${id}`, "tok-1", "voter-1", "2026-09-21T00:00:00.000Z"));
  repo.insertVote(vote("v-anon", "duel-unvoted", "tok-2", null, "2026-09-21T00:00:00.000Z"));

  const rows = repo.listCompletedVotedSince("voter-1", "2026-09-01T00:00:00.000Z");
  assert.deepEqual(rows.map((r) => r.id), ["recent"]);
  assert.equal(rows[0]?.settled_at, "2026-09-20T00:00:00.000Z");
  assert.equal(rows[0]?.winner_side, "b");
  assert.equal(rows[0]?.book_b_work_id, "w-b");
  assert.deepEqual(repo.listCompletedVotedSince("voter-1", "2026-01-01T00:00:00.000Z").map((r) => r.id).sort(), ["old", "recent"]);
  assert.deepEqual(repo.listCompletedVotedSince("nobody", "2026-01-01T00:00:00.000Z"), []);
});

test("settling a duel records the winning side and counting reads votes per side", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "Side winner");
  db.prepare(`UPDATE duels SET winner_side = NULL, status = 'active' WHERE id = 'duel-t1'`).run();
  const repo = createSqliteArenaRepository(db);
  repo.insertVote({ ...vote("v1", "duel-t1", "tok-1", null, "2026-01-01T00:00:00.000Z"), side: "b" });
  repo.insertVote({ ...vote("v2", "duel-t1", "tok-2", null, "2026-01-02T00:00:00.000Z"), side: "b" });
  repo.insertVote(vote("v3", "duel-t1", "tok-3", null, "2026-01-03T00:00:00.000Z"));
  assert.deepEqual(repo.countVotesBySide("duel-t1"), { a: 1, b: 2 });
  assert.deepEqual(repo.countVotesBySide("nothing"), { a: 0, b: 0 });
  assert.deepEqual(repo.countVotesBySide("duel-t1", true), { a: 0, b: 0 });
  repo.updateDuelSettlement("duel-t1", "settled", "b", "2026-10-04T00:00:00.000Z");
  assert.equal((db.prepare("SELECT winner_side FROM duels WHERE id = ?").get("duel-t1") as { winner_side: string | null }).winner_side, "b");
});

test("linkVotesToUser claims only the token's unclaimed votes and never steals claimed ones", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  seedTournament(db, "t2", "u1", "Two");
  const repo = createSqliteArenaRepository(db);

  repo.insertVote(vote("v1", "duel-t1", "tok-1", null, "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-t2", "tok-1", "voter-2", "2026-01-02T00:00:00.000Z"));
  repo.linkVotesToUser("tok-1", "voter-1");

  const claimed = (db.prepare(`SELECT id, voter_user_id FROM votes ORDER BY id`).all() as unknown as Array<{ id: string; voter_user_id: string | null }>).map(
    (row) => ({ ...row }) // node:sqlite rows have null prototypes
  );
  assert.deepEqual(claimed, [
    { id: "v1", voter_user_id: "voter-1" },
    { id: "v2", voter_user_id: "voter-2" }
  ]);
});

test("a signed-in voter's second token cannot vote a duel the account already voted", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  const repo = createSqliteArenaRepository(db);

  assert.equal(repo.insertVote(vote("v1", "duel-t1", "token-a", "voter-1", "2026-01-01T00:00:00.000Z")), true);
  assert.equal(repo.insertVote(vote("v2", "duel-t1", "token-b", "voter-1", "2026-01-02T00:00:00.000Z")), false);
  // Anonymous tokens are still one-vote-per-token, nothing stricter.
  assert.equal(repo.insertVote(vote("v3", "duel-t1", "token-c", null, "2026-01-03T00:00:00.000Z")), true);
  // A different account on the same fresh token votes normally.
  assert.equal(repo.insertVote(vote("v4", "duel-t1", "token-b", "voter-2", "2026-01-04T00:00:00.000Z")), true);
});

test("linkVotesToUser leaves a duel's anonymous vote alone when the account already voted it", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  seedTournament(db, "t2", "u1", "Two");
  const repo = createSqliteArenaRepository(db);

  // token-b's old anonymous vote on duel-t1, and the account's own vote
  // on the same duel from another device — the backfill must skip the
  // collision rather than violate idx_votes_duel_user.
  repo.insertVote(vote("v1", "duel-t1", "token-b", null, "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-t1", "token-a", "voter-1", "2026-01-02T00:00:00.000Z"));
  repo.insertVote(vote("v3", "duel-t2", "token-b", null, "2026-01-03T00:00:00.000Z"));
  repo.linkVotesToUser("token-b", "voter-1");

  const rows = db.prepare(`SELECT id, voter_user_id FROM votes ORDER BY id`).all() as unknown as Array<{ id: string; voter_user_id: string | null }>;
  assert.deepEqual(rows.map((row) => ({ ...row })), [
    { id: "v1", voter_user_id: null },
    { id: "v2", voter_user_id: "voter-1" },
    { id: "v3", voter_user_id: "voter-1" }
  ]);
});

test("hasVoted matches the account on any token, or the token alone when anonymous", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "duel-t1", "token-a", "voter-1", "2026-01-01T00:00:00.000Z"));

  assert.equal(repo.hasVoted("duel-t1", "token-a", null), true);
  assert.equal(repo.hasVoted("duel-t1", "token-b", "voter-1"), true);
  assert.equal(repo.hasVoted("duel-t1", "token-b", null), false);
  assert.equal(repo.hasVoted("duel-t1", null, "voter-1"), true);
  assert.equal(repo.hasVoted("duel-t1", null, null), false);
});

test("the boot migration dedupes pre-existing multi-votes before creating idx_votes_duel_user", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  db.exec(`DROP INDEX idx_votes_duel_user`);
  db.exec(`
    INSERT INTO votes (id, duel_id, voter_token, voter_user_id, side, created_at) VALUES
      ('keep',   'duel-t1', 'token-a', 'voter-1', 'a', '2026-01-01T00:00:00.000Z'),
      ('first',  'duel-t1', 'token-b', 'voter-1', 'b', '2026-01-02T00:00:00.000Z'),
      ('second', 'duel-t1', 'token-c', 'voter-1', 'a', '2026-01-03T00:00:00.000Z'),
      ('anon',   'duel-t1', 'token-d', NULL,      'a', '2026-01-04T00:00:00.000Z')
  `);

  applyArenaMigrations(db);

  const ids = (db.prepare(`SELECT id FROM votes ORDER BY id`).all() as unknown as Array<{ id: string }>).map((r) => r.id);
  assert.deepEqual(ids, ["anon", "keep"]);
  const index = db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_votes_duel_user'`).get() as unknown as { name: string } | undefined;
  assert.ok(index, "the unique index is recreated");
});


test("deleteUserData removes the user's tournaments and unlinks their votes on anyone else's", () => {
  const db = freshDb();
  const repo = createSqliteArenaRepository(db);
  const duel = (id: string, tournament: string) =>
    db.prepare(`INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, opens_at, closes_at)
      VALUES (?, ?, 1, 0, 'a', 'A', 'x', 'b', 'B', 'y', '2026-01-01', '2026-01-02')`).run(id, tournament);
  db.prepare(`INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes) VALUES ('mine', 'leaver', 'Mine', 4, 60), ('theirs', 'stayer', 'Theirs', 4, 60)`).run();
  duel("d-mine", "mine");
  duel("d-theirs", "theirs");
  db.prepare(`INSERT INTO votes (id, duel_id, voter_token, voter_user_id, side) VALUES ('v1', 'd-mine', 't1', 'stayer', 'a'), ('v2', 'd-theirs', 't2', 'leaver', 'b')`).run();
  repo.deleteUserData("leaver");
  assert.deepEqual(db.prepare(`SELECT id FROM tournaments`).all().map((r) => r.id), ["theirs"]);
  assert.deepEqual(db.prepare(`SELECT id, voter_user_id FROM votes`).all().map((r) => ({ ...r })), [{ id: "v2", voter_user_id: null }]);
});

test("participation counts each voter once per started tournament, at their first vote", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "Bracket");
  seedTournament(db, "t2", "u1", "Draft");
  seedTournament(db, "t3", "u9", "Theirs");
  const repo = createSqliteArenaRepository(db);
  repo.updateTournamentStatus("t2", "seeding", 0);
  db.prepare(
    `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, opens_at, closes_at)
     VALUES ('duel-t1-b', 't1', 1, 1, 'c', 'C', 'x', 'd', 'D', 'y', '2026-01-01', '2026-01-02')`
  ).run();

  repo.insertVote(vote("v1", "duel-t1", "tok-2a", "u2", "2026-01-02T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-t1", "tok-3", "u3", "2026-01-03T00:00:00.000Z"));
  repo.insertVote(vote("v3", "duel-t1", "tok-anon", null, "2026-01-04T00:00:00.000Z"));
  repo.insertVote(vote("v4", "duel-t1-b", "tok-anon-2", null, "2026-01-05T00:00:00.000Z"));
  repo.insertVote(vote("v5", "duel-t1-b", "tok-2b", "u2", "2026-01-06T00:00:00.000Z"));
  repo.insertVote(vote("v6", "duel-t1-b", "tok-anon", null, "2026-01-07T00:00:00.000Z"));
  repo.insertVote(vote("v7", "duel-t1", "tok-1", "u1", "2026-01-08T00:00:00.000Z"));
  repo.insertVote(vote("v8", "duel-t2", "tok-2a", "u2", "2026-01-09T00:00:00.000Z"));
  repo.insertVote(vote("v9", "duel-t3", "tok-2a", "u2", "2026-01-10T00:00:00.000Z"));

  assert.deepEqual(repo.listParticipation("u1", "2026-01-01T00:00:00.000Z").map((r) => ({ ...r })), [
    { id: "t1", name: "Bracket", subject: null, participants: 4, latest_at: "2026-01-05T00:00:00.000Z" }
  ]);
  assert.deepEqual(repo.listRecentVoters("t1", "u1", 10).map((r) => ({ ...r })), [
    { user_id: "u3", at: "2026-01-03T00:00:00.000Z" },
    { user_id: "u2", at: "2026-01-02T00:00:00.000Z" }
  ]);
  assert.deepEqual(repo.listRecentVoters("t1", "u1", 1).map((r) => r.user_id), ["u3"]);
});

test("participation lists only the tournaments with a vote since the marker, counts every participant, and keeps one listed by a repeat vote", () => {
  const db = freshDb();
  seedTournament(db, "quiet", "u1", "Quiet");
  seedTournament(db, "busy", "u1", "Busy");
  seedTournament(db, "revisited", "u1", "Revisited");
  db.prepare(
    `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, opens_at, closes_at)
     VALUES ('duel-revisited-b', 'revisited', 2, 0, 'c', 'C', 'x', 'd', 'D', 'y', '2026-01-01', '2026-01-02')`
  ).run();
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "duel-quiet", "tok-1", "u2", "2026-01-02T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-busy", "tok-1", "u2", "2026-01-02T00:00:00.000Z"));
  repo.insertVote(vote("v3", "duel-busy", "tok-3", "u3", "2026-02-10T00:00:00.000Z"));
  repo.insertVote(vote("v4", "duel-revisited", "tok-1", "u2", "2026-01-03T00:00:00.000Z"));
  repo.insertVote(vote("v5", "duel-revisited-b", "tok-1", "u2", "2026-02-12T00:00:00.000Z"));
  const listed = (since: string) => repo.listParticipation("u1", since).map((r) => [r.id, r.participants, r.latest_at]).sort();

  assert.deepEqual(listed("2026-01-01T00:00:00.000Z"), [["busy", 2, "2026-02-10T00:00:00.000Z"], ["quiet", 1, "2026-01-02T00:00:00.000Z"], ["revisited", 1, "2026-01-03T00:00:00.000Z"]]);
  assert.deepEqual(listed("2026-02-01T00:00:00.000Z"), [["busy", 2, "2026-02-10T00:00:00.000Z"], ["revisited", 1, "2026-01-03T00:00:00.000Z"]]);
  assert.deepEqual(listed("2026-02-12T00:00:00.000Z"), [["revisited", 1, "2026-01-03T00:00:00.000Z"]]);
  assert.deepEqual(listed("2026-02-12T00:00:00.001Z"), []);
});

function tournament(overrides: Partial<TournamentRow> & { id: string }): TournamentRow {
  return {
    owner_user_id: "u1",
    name: "Bracket",
    bracket_size: 8,
    round_duration_minutes: 60,
    status: "seeding",
    current_round: 0,
    subject: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides
  };
}

function nameKey(db: DatabaseSync, id: string): string | null {
  return (db.prepare(`SELECT name_key FROM tournaments WHERE id = ?`).get(id) as { name_key: string | null }).name_key;
}

test("creating and renaming a tournament keep name_key in step, and starting leaves it alone", () => {
  const db = freshDb();
  const repo = createSqliteArenaRepository(db);
  repo.insertTournament(tournament({ id: "t1", name: "Melhores Livros: Ficção!" }));
  assert.equal(nameKey(db, "t1"), "melhores livros ficcao");

  repo.updateTournamentStatus("t1", "active", 1);
  assert.equal(nameKey(db, "t1"), "melhores livros ficcao");

  repo.renameTournament("t1", "Hábitos Atómicos");
  assert.equal(nameKey(db, "t1"), "habitos atomicos");
  assert.equal(repo.getTournament("t1")?.name, "Hábitos Atómicos");
});

test("opening a database fills name_key on rows that have none", () => {
  const db = freshDb();
  db.prepare(`INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes) VALUES ('old1', 'u1', 'Hábitos Atómicos', 4, 60), ('old2', 'u1', '!!!', 4, 60)`).run();
  db.prepare(`INSERT INTO tournaments (id, owner_user_id, name, name_key, bracket_size, round_duration_minutes) VALUES ('kept', 'u1', 'Kept', 'custom', 4, 60)`).run();
  assert.equal(nameKey(db, "old1"), null);

  applyArenaMigrations(db);

  assert.equal(nameKey(db, "old1"), "habitos atomicos");
  assert.equal(nameKey(db, "old2"), "");
  assert.equal(nameKey(db, "kept"), "custom");
});

test("a database from before name_key gets the column, the public index and filled keys", () => {
  const db = freshDb();
  db.prepare(`INSERT INTO tournaments (id, owner_user_id, name, name_key, bracket_size, round_duration_minutes) VALUES ('old', 'u1', 'Hábitos Atómicos', 'stale', 4, 60)`).run();
  db.exec(`ALTER TABLE tournaments DROP COLUMN name_key`);
  db.exec(`DROP INDEX idx_tournaments_public`);
  assert.ok(!columnNames(db, "tournaments").includes("name_key"));

  applyArenaMigrations(db);

  assert.ok(columnNames(db, "tournaments").includes("name_key"));
  assert.equal(nameKey(db, "old"), "habitos atomicos");
  const index = db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_tournaments_public'`).get();
  assert.ok(index, "the public listing index exists after migrating");
});

test("discoverWindow returns started tournaments whose name_key contains the needle, newest first, up to the limit", () => {
  const repo = createSqliteArenaRepository(freshDb());
  repo.insertTournament(tournament({ id: "habits", name: "Hábitos Atómicos", status: "active", created_at: "2026-01-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "fantasy", name: "Fantasy Cup", status: "active", owner_user_id: "u2", created_at: "2026-02-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "done", name: "Hábitos Concluídos", status: "completed", created_at: "2026-03-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "draft", name: "Hábitos rascunho", status: "seeding", created_at: "2026-04-01T00:00:00.000Z" }));
  const ids = (needle: string, limit = 10) => repo.discoverWindow(needle, limit).map((r) => r.id);

  assert.deepEqual(ids("habitos"), ["done", "habits"]);
  assert.deepEqual(ids("habitos", 1), ["done"]);
  assert.deepEqual(ids("habitos atom"), ["habits"]);
  assert.deepEqual(ids("fantasy"), ["fantasy"]);
  assert.deepEqual(ids("nothing like it"), []);
  assert.deepEqual(ids(""), ["done", "fantasy", "habits"]);
  assert.deepEqual(ids("", 2), ["done", "fantasy"]);
  assert.deepEqual(repo.discoverWindow("fantasy", 10).map((r) => ({ ...r })), [{ id: "fantasy", created_at: "2026-02-01T00:00:00.000Z", owner_user_id: "u2" }]);
});

test("a renamed tournament is found by its new name and no longer by the old one", () => {
  const repo = createSqliteArenaRepository(freshDb());
  repo.insertTournament(tournament({ id: "t1", name: "Old name", status: "active" }));
  repo.renameTournament("t1", "Novo Título");

  assert.deepEqual(repo.discoverWindow("novo titulo", 10).map((r) => r.id), ["t1"]);
  assert.deepEqual(repo.discoverWindow("old name", 10), []);
});

test("listPublicByIds returns the started tournaments among the ids and nothing else", () => {
  const repo = createSqliteArenaRepository(freshDb());
  repo.insertTournament(tournament({ id: "t1", status: "active" }));
  repo.insertTournament(tournament({ id: "t2", status: "completed" }));
  repo.insertTournament(tournament({ id: "t3", status: "active" }));
  repo.insertTournament(tournament({ id: "draft", status: "seeding" }));

  assert.deepEqual(repo.listPublicByIds(["t1", "draft", "ghost", "t3"]).map((r) => r.id).sort(), ["t1", "t3"]);
  assert.deepEqual(repo.listPublicByIds([]), []);
});

test("votedAmong returns the requested tournaments the account has voted in, never its own", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "One");
  seedTournament(db, "t2", "u1", "Two");
  seedTournament(db, "t3", "voter-1", "Own");
  seedTournament(db, "t4", "u1", "Anonymous only");
  seedTournament(db, "t5", "u1", "Other voter");
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "duel-t1", "tok-1", "voter-1", "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "duel-t2", "tok-1", "voter-1", "2026-01-02T00:00:00.000Z"));
  repo.insertVote(vote("v3", "duel-t3", "tok-1", "voter-1", "2026-01-03T00:00:00.000Z"));
  repo.insertVote(vote("v4", "duel-t4", "tok-2", null, "2026-01-04T00:00:00.000Z"));
  repo.insertVote(vote("v5", "duel-t5", "tok-3", "voter-2", "2026-01-05T00:00:00.000Z"));
  const sorted = (ids: string[]) => [...ids].sort();

  assert.deepEqual(sorted(repo.votedAmong("voter-1", ["t1", "t3", "t4", "t5", "ghost"])), ["t1"]);
  assert.deepEqual(sorted(repo.votedAmong("voter-1", ["t1", "t2"])), ["t1", "t2"]);
  assert.deepEqual(repo.votedAmong("voter-1", []), []);
  assert.deepEqual(repo.votedAmong("nobody", ["t1", "t2", "t3", "t4", "t5"]), []);
  assert.deepEqual(sorted(repo.votedAmong("voter-1", ["t1", "t2", "t3", "t4", "t5"])), sorted(repo.listVotedByUser("voter-1").map((t) => t.id)));
});

test("a trigger that rolls the transaction back surfaces its own error and keeps every row", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "Mine");
  seedTournament(db, "t2", "u2", "Theirs");
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "duel-t2", "tok-1", "u1", "2026-01-01T00:00:00.000Z"));
  db.exec("CREATE TRIGGER boom BEFORE UPDATE ON votes BEGIN SELECT RAISE(ROLLBACK, 'trigger boom'); END");
  assert.throws(() => repo.deleteUserData("u1"), /trigger boom/);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM tournaments WHERE owner_user_id = 'u1'").get() as { n: number }).n, 1);
  assert.equal(db.isTransaction, false);
});

test("started tournaments seeding any of the given works, newest first; seeding brackets never", async () => {
  const { createArenaService, createArenaPublicApi } = await import("../../service.js");
  const { arenaWorks } = await import("../../plugin.js");
  const repo = createSqliteArenaRepository(freshDb());
  const slot = (tournamentId: string, index: number, workId: string): TournamentSlotRow => ({ tournament_id: tournamentId, slot_index: index, work_id: workId, title: "T", author: "A", cover_url: null });
  repo.insertTournament(tournament({ id: "old", name: "Old", status: "completed", created_at: "2026-01-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "both", name: "Both", status: "active", owner_user_id: "u2", created_at: "2026-02-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "other", name: "Other", status: "active", created_at: "2026-03-01T00:00:00.000Z" }));
  repo.insertTournament(tournament({ id: "draft", name: "Draft", status: "seeding", created_at: "2026-04-01T00:00:00.000Z" }));
  repo.replaceSlots("old", [slot("old", 0, "w-old"), slot("old", 1, "w-x")]);
  repo.replaceSlots("both", [slot("both", 0, "w-old"), slot("both", 1, "w-new")]);
  repo.replaceSlots("other", [slot("other", 0, "w-other")]);
  repo.replaceSlots("draft", [slot("draft", 0, "w-old"), slot("draft", 1, "w-new")]);

  assert.deepEqual(repo.listPublishedByWorks(["w-new", "w-old"], 20).map((r) => r.id), ["both", "old"]);
  assert.deepEqual(repo.listPublishedByWorks(["w-new", "w-old"], 1).map((r) => r.id), ["both"]);
  assert.equal(repo.listPublishedByWorks([], 20).length, 0);

  const api = createArenaPublicApi(createArenaService(repo, arenaWorks));
  assert.deepEqual(api.publishedByWorks(["w-new", "w-old"], 20), [
    { id: "both", name: "Both", path: "/arena/both", ownerUserId: "u2" },
    { id: "old", name: "Old", path: "/arena/old", ownerUserId: "u1" }
  ]);
  assert.deepEqual(api.discoverByWorks(["w-new", "w-old"], 20), [
    { id: "both", createdAt: "2026-02-01T00:00:00.000Z", ownerUserId: "u2" },
    { id: "old", createdAt: "2026-01-01T00:00:00.000Z", ownerUserId: "u1" }
  ]);
});

test("tournament record: started brackets only, wins, losses, titles and the furthest round", () => {
  const db = freshDb();
  const repo = createSqliteArenaRepository(db);
  const slot = (tournamentId: string, index: number, workId: string): TournamentSlotRow => ({ tournament_id: tournamentId, slot_index: index, work_id: workId, title: "T", author: "A", cover_url: null });
  const duel = db.prepare(`INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, winner_side, status, opens_at, closes_at)
    VALUES (?, ?, ?, 0, ?, 'A', 'x', ?, 'B', 'y', ?, ?, '2026-01-01', '2026-01-02')`);
  repo.insertTournament(tournament({ id: "won", status: "completed", bracket_size: 4 }));
  repo.insertTournament(tournament({ id: "live", status: "active", bracket_size: 8 }));
  repo.insertTournament(tournament({ id: "draft", status: "seeding", bracket_size: 4 }));
  repo.replaceSlots("won", [slot("won", 0, "w-old"), slot("won", 1, "w-x")]);
  repo.replaceSlots("live", [slot("live", 0, "w-new"), slot("live", 1, "w-y")]);
  repo.replaceSlots("draft", [slot("draft", 0, "w-new")]);
  duel.run("d1", "won", 1, "w-old", "w-x", "a", "settled");
  duel.run("d2", "won", 2, "w-z", "w-old", "b", "settled");
  duel.run("d3", "live", 1, "w-new", "w-y", "b", "settled");
  duel.run("d4", "draft", 1, "w-new", "w-q", "a", "settled");
  assert.deepEqual(repo.tournamentRecord(["w-new", "w-old"]), { entered: 2, titles: 1, wins: 2, losses: 1, best: { round: 2, duels: 1 } });
  assert.deepEqual(repo.tournamentRecord(["w-none"]), { entered: 0, titles: 0, wins: 0, losses: 0, best: null });
});

test("an entered book whose first duel is still open has a best round but no result", () => {
  const db = freshDb();
  const repo = createSqliteArenaRepository(db);
  repo.insertTournament(tournament({ id: "live", status: "active", bracket_size: 8 }));
  repo.replaceSlots("live", [{ tournament_id: "live", slot_index: 0, work_id: "w", title: "T", author: "A", cover_url: null }]);
  db.prepare(`INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, winner_side, status, opens_at, closes_at)
    VALUES ('d', 'live', 1, 0, 'w', 'A', 'x', 'o', 'B', 'y', NULL, 'active', '2026-01-01', '2026-01-02')`).run();
  assert.deepEqual(repo.tournamentRecord(["w"]), { entered: 1, titles: 0, wins: 0, losses: 0, best: { round: 1, duels: 4 } });
});

test("worksShareATournament finds two works in one tournament, through any of their ids", async () => {
  const { createSqliteArenaRepository } = await import("./sqliteArenaRepository.js");
  const db = freshDb();
  db.exec(`INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes) VALUES ('t1', 'u', 'One', 4, 60), ('t2', 'u', 'Two', 4, 60)`);
  db.exec(`INSERT INTO tournament_slots (tournament_id, slot_index, work_id, title, author) VALUES ('t1', 0, 'w-pt', 'Passeio', 'X'), ('t1', 1, 'w-en', 'Walk', 'X'), ('t2', 0, 'w-other', 'Other', 'Y')`);
  const repo = createSqliteArenaRepository(db);
  assert.equal(repo.worksShareATournament(["w-pt"], ["w-en"]), true);
  assert.equal(repo.worksShareATournament(["w-pt-alias", "w-pt"], ["w-en"]), true);
  assert.equal(repo.worksShareATournament(["w-pt"], ["w-other"]), false);
  assert.equal(repo.worksShareATournament([], ["w-en"]), false);
});

function shelfTournament(db: DatabaseSync, id: string, status: string, slots: Array<string | null>, final?: { winner: "a" | "b" | null; settledAt: string | null }) {
  db.prepare(
    `INSERT INTO tournaments (id, owner_user_id, name, bracket_size, round_duration_minutes, status, current_round, created_at, updated_at)
     VALUES (?, 'owner', ?, 2, 60, ?, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  ).run(id, id, status);
  slots.forEach((workId, index) => {
    db.prepare(`INSERT INTO tournament_slots (tournament_id, slot_index, work_id, title, author, cover_url) VALUES (?, ?, ?, 'T', 'A', NULL)`).run(id, index, workId);
  });
  if (final) {
    db.prepare(
      `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_a_cover,
         book_b_work_id, book_b_title, book_b_author, book_b_cover, winner_side, status, opens_at, closes_at, settled_at)
       VALUES (?, ?, 1, 0, 'w-a', 'A', 'x', NULL, 'w-b', 'B', 'y', NULL, ?, ?, 'x', 'y', ?)`
    ).run(`duel-${id}`, id, final.winner, final.winner ? "settled" : "active", final.settledAt);
  }
}

test("topShelfFacts skips seeding tournaments", () => {
  const db = freshDb();
  shelfTournament(db, "seed", "seeding", ["w1"]);
  shelfTournament(db, "live", "active", ["w1", "w2"]);
  const facts = createSqliteArenaRepository(db).topShelfFacts(null, null);
  assert.deepEqual(facts.map((f) => f.id), ["live"]);
  assert.equal(facts[0]!.ownerUserId, "owner");
  assert.deepEqual([...facts[0]!.workIds].sort(), ["w1", "w2"]);
});

test("topShelfFacts counts distinct voters by user or token without the owner", () => {
  const db = freshDb();
  shelfTournament(db, "t", "active", ["w-a", "w-b"]);
  for (const n of [1, 2, 3]) {
    db.prepare(
      `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, status, opens_at, closes_at)
       VALUES (?, 't', 1, ?, 'w-a', 'A', 'x', 'w-b', 'B', 'y', 'active', 'x', 'y')`
    ).run(`d${n}`, n);
  }
  const repo = createSqliteArenaRepository(db);
  for (const n of [1, 2, 3]) repo.insertVote(vote(`tok-${n}`, `d${n}`, "tok", null, `2026-02-0${n}T00:00:00.000Z`));
  repo.insertVote(vote("u-1", "d1", "ta", "user-1", "2026-02-01T00:00:00.000Z"));
  repo.insertVote(vote("o-1", "d1", "tb", "owner", "2026-02-01T00:00:00.000Z"));
  const all = repo.topShelfFacts(null, null)[0]!;
  assert.equal(all.voters, 2);
  assert.equal(all.votesSince, 4);
  const since = repo.topShelfFacts("2026-02-02T00:00:00.000Z", null)[0]!;
  assert.equal(since.voters, 2);
  assert.equal(since.votesSince, 2);
});

test("shelf facts count signed-in voters separately", () => {
  const db = freshDb();
  shelfTournament(db, "t", "active", ["w-a", "w-b"]);
  db.prepare(
    `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, status, opens_at, closes_at)
     VALUES ('d1', 't', 1, 1, 'w-a', 'A', 'x', 'w-b', 'B', 'y', 'active', 'x', 'y')`
  ).run();
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "d1", "tok-1", null, "2026-02-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "d1", "tok-2", "user-1", "2026-02-02T00:00:00.000Z"));
  repo.insertVote(vote("v3", "d1", "tok-3", "owner", "2026-02-03T00:00:00.000Z"));
  const fact = repo.topShelfFacts(null, null)[0]!;
  assert.equal(fact.voters, 2);
  assert.equal(fact.signedInVotesSince, 1);
  assert.equal(repo.topShelfFacts("2026-02-02T12:00:00.000Z", null)[0]!.signedInVotesSince, 0);
});

test("topShelfFacts champion is the final winner with its settled_at", () => {
  const db = freshDb();
  shelfTournament(db, "done", "completed", ["w-a", "w-b"], { winner: "b", settledAt: "2026-01-03T00:00:00.000Z" });
  assert.deepEqual(createSqliteArenaRepository(db).topShelfFacts(null, null)[0]!.champion, { workId: "w-b", settledAt: "2026-01-03T00:00:00.000Z" });
});

test("topShelfFacts skips null slots and undecided finals", () => {
  const db = freshDb();
  shelfTournament(db, "open", "completed", ["w-a", null], { winner: null, settledAt: null });
  const fact = createSqliteArenaRepository(db).topShelfFacts(null, null)[0]!;
  assert.deepEqual(fact.workIds, ["w-a"]);
  assert.equal(fact.champion, null);
});

test("topShelfFacts bounds voters and votesSince by until", () => {
  const db = freshDb();
  shelfTournament(db, "t", "active", ["w-a", "w-b"]);
  for (const n of [1, 2, 3, 4]) {
    db.prepare(
      `INSERT INTO duels (id, tournament_id, round_number, duel_index, book_a_work_id, book_a_title, book_a_author, book_b_work_id, book_b_title, book_b_author, status, opens_at, closes_at)
       VALUES (?, 't', 1, ?, 'w-a', 'A', 'x', 'w-b', 'B', 'y', 'active', 'x', 'y')`
    ).run(`d${n}`, n);
  }
  const repo = createSqliteArenaRepository(db);
  repo.insertVote(vote("v1", "d1", "tok-1", null, "2026-01-01T00:00:00.000Z"));
  repo.insertVote(vote("v2", "d2", "tok-2", null, "2026-02-01T00:00:00.000Z"));
  repo.insertVote(vote("v3", "d3", "tok-3", null, "2026-03-01T00:00:00.000Z"));
  repo.insertVote(vote("v4", "d4", "tok-4", null, "2026-04-01T00:00:00.000Z"));
  const fact = repo.topShelfFacts("2026-01-15T00:00:00.000Z", "2026-03-01T00:00:00.000Z")[0]!;
  assert.equal(fact.voters, 2);
  assert.equal(fact.votesSince, 1);
});

test("topShelfFacts open is true only while active", () => {
  const db = freshDb();
  shelfTournament(db, "live", "active", ["w1"]);
  shelfTournament(db, "done", "completed", ["w1"]);
  const byId = new Map(createSqliteArenaRepository(db).topShelfFacts(null, null).map((f) => [f.id, f.open]));
  assert.deepEqual([byId.get("live"), byId.get("done")], [true, false]);
});

const characterSubject = JSON.stringify({ kind: "characters", scope: { kind: "work", key: "w", label: "Dune", coverUrl: null }, characters: [] });

test("the subject column is added to an existing database and read back", () => {
  const db = freshDb();
  db.exec(`ALTER TABLE tournaments DROP COLUMN subject`);
  assert.ok(!columnNames(db, "tournaments").includes("subject"));
  applyArenaMigrations(db);
  assert.ok(columnNames(db, "tournaments").includes("subject"));
  const repo = createSqliteArenaRepository(db);
  repo.insertTournament(tournament({ id: "c", subject: characterSubject }));
  assert.equal(repo.getTournament("c")?.subject, characterSubject);
});

test("transaction commits on return and rolls back everything when the body throws", () => {
  const repo = createSqliteArenaRepository(freshDb());
  assert.equal(repo.transaction(() => { repo.insertTournament(tournament({ id: "kept" })); return 7; }), 7);
  assert.throws(() => repo.transaction(() => { repo.insertTournament(tournament({ id: "lost" })); throw new Error("boom"); }), /boom/);
  assert.ok(repo.getTournament("kept"));
  assert.equal(repo.getTournament("lost"), undefined);
});

test("listTournamentsByOwner hides character tournaments unless asked", () => {
  const repo = createSqliteArenaRepository(freshDb());
  repo.insertTournament(tournament({ id: "plain" }));
  repo.insertTournament(tournament({ id: "chars", subject: characterSubject }));
  assert.deepEqual(repo.listTournamentsByOwner("u1", false).map((t) => t.id), ["plain"]);
  assert.deepEqual(repo.listTournamentsByOwner("u1", true).map((t) => t.id).sort(), ["chars", "plain"]);
});

test("topShelfFacts leaves out a tournament with a subject", () => {
  const db = freshDb();
  shelfTournament(db, "plain", "active", ["w1"]);
  shelfTournament(db, "chars", "completed", ["ch:a", "ch:b"], { winner: "a", settledAt: "2026-01-03T00:00:00.000Z" });
  db.prepare(`UPDATE tournaments SET subject = ? WHERE id = 'chars'`).run(characterSubject);
  assert.deepEqual(createSqliteArenaRepository(db).topShelfFacts(null, null).map((f) => f.id), ["plain"]);
});

test("discoverByWorks never returns a character tournament for a real work id", async () => {
  const { createArenaService, createArenaPublicApi } = await import("../../service.js");
  const { arenaWorks } = await import("../../plugin.js");
  const db = freshDb();
  const repo = createSqliteArenaRepository(db);
  repo.insertTournament(tournament({ id: "chars", status: "active", subject: characterSubject }));
  repo.replaceSlots("chars", [{ tournament_id: "chars", slot_index: 0, work_id: "ch:dune|paul", title: "Paul", author: "Dune", cover_url: null }]);
  const api = createArenaPublicApi(createArenaService(repo, arenaWorks));
  assert.deepEqual(api.discoverByWorks(["real-work-id"], 20), []);
});

test("listPublishedByOwner includes started character tournaments with their card subject and cover", async () => {
  const { createArenaService, createArenaPublicApi } = await import("../../service.js");
  const { arenaWorks } = await import("../../plugin.js");
  const repo = createSqliteArenaRepository(freshDb());
  const subject = JSON.stringify({ kind: "characters", scope: { kind: "work", key: "w", label: "Dune", coverUrl: "https://covers.test/dune.jpg" }, characters: [] });
  repo.insertTournament(tournament({ id: "chars", status: "active", subject }));
  repo.insertTournament(tournament({ id: "draft", status: "seeding" }));
  const api = createArenaPublicApi(createArenaService(repo, arenaWorks));
  const [ref, ...rest] = api.listPublishedByOwner("u1");
  assert.equal(rest.length, 0);
  assert.equal(ref?.id, "chars");
  assert.deepEqual(ref?.subject, { kind: "characters", label: "Dune" });
  assert.deepEqual(ref?.covers, ["https://covers.test/dune.jpg"]);
});

test("tournament admin delete cascades slots and duels", () => {
  const db = freshDb();
  seedTournament(db, "t1", "u1", "T");
  db.prepare(`INSERT INTO tournament_slots (tournament_id, slot_index, work_id, title, author) VALUES ('t1', 0, 'w-a', 'A', 'x')`).run();
  const repo = createSqliteArenaRepository(db);
  repo.deleteTournament("t1");
  assert.equal(repo.getTournament("t1"), undefined);
  for (const table of ["tournament_slots", "duels"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n, 0, table);
  }
});

test("adminDeleteTournament deletes any tournament by id and findTournament stops finding it", async () => {
  const { openArenaDb } = await import("./connection.js");
  const { findTournament, adminDeleteTournament } = await import("../../plugin.js");
  seedTournament(openArenaDb(), "t-admin", "u1", "Named");
  assert.deepEqual(findTournament("t-admin"), { id: "t-admin", ownerId: "u1", name: "Named", code: "t-admin" });
  assert.equal(adminDeleteTournament("t-admin"), true);
  assert.equal(findTournament("t-admin"), undefined);
  assert.equal(adminDeleteTournament("t-admin"), false);
});
