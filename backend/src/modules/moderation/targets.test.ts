import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ReportTargetType } from "@scripta/shared/moderation";

const scratch = mkdtempSync(join(tmpdir(), "moderation-targets-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
for (const name of ["AUTH", "LIBRARY", "GALLERY", "MURALS", "ARENA", "TIERLISTS", "QUIZZES", "COMMUNITY", "MODERATION"]) process.env[`${name}_DB_PATH`] = join(scratch, `${name.toLowerCase()}.sqlite`);
process.env.R2_IMAGES_BUCKET = "";
process.env.FRONTEND_URL = "https://app.test";

const { openAuthDb } = await import("../auth/adapters/sqlite/connection.js");
const { createSqliteAuthRepository } = await import("../auth/adapters/sqlite/sqliteAuthRepository.js");
const { openMuralsDb } = await import("../murals/adapters/sqlite/connection.js");
const { openTierlistsDb } = await import("../tierlists/adapters/sqlite/connection.js");
const { createSqliteTierlistsRepository } = await import("../tierlists/adapters/sqlite/sqliteTierlistsRepository.js");
const { openQuizzesDb } = await import("../quizzes/adapters/sqlite/connection.js");
const { createSqliteQuizzesRepository } = await import("../quizzes/adapters/sqlite/sqliteQuizzesRepository.js");
const { openArenaDb } = await import("../arena/adapters/sqlite/connection.js");
const { createSqliteArenaRepository } = await import("../arena/adapters/sqlite/sqliteArenaRepository.js");
const { openCommunityDb } = await import("../community/adapters/sqlite/connection.js");
const { createSqliteCommunityRepository } = await import("../community/adapters/sqlite/sqliteCommunityRepository.js");
const { createSqliteEngagementRepository } = await import("../community/adapters/sqlite/sqliteEngagementRepository.js");
const { openLibraryDb } = await import("../library/adapters/sqlite/connection.js");
const { createSqliteLibraryRepository } = await import("../library/adapters/sqlite/sqliteLibraryRepository.js");
const { createModerationTargets } = await import("./targets.js");

const targets = createModerationTargets();
const at = "2026-12-03T10:00:00.000Z";
const types: ReportTargetType[] = ["mural", "profile", "tierlist", "quiz", "tournament", "card", "library", "comment"];

interface Seeded {
  ownerId: string;
  username: string;
  keys: Record<ReportTargetType, string>;
  ids: Record<ReportTargetType, string>;
  titles: Record<ReportTargetType, string>;
  ownerDeletes: Record<ReportTargetType, () => void>;
}

function seed(tag: string): Seeded {
  const username = `owner${tag}`;
  const owner = createSqliteAuthRepository(openAuthDb()).createUser({ email: `${tag}@example.com`, username, passwordHash: null, googleId: null });
  const ownerId = owner.id;
  const commentText = `c${tag} ${"x".repeat(300)}`;

  openMuralsDb().prepare("INSERT INTO murals (id, user_id, name, share_token) VALUES (?, ?, ?, ?)").run(`mural-${tag}`, ownerId, `Mural ${tag}`, `mtok-${tag}`);

  createSqliteTierlistsRepository(openTierlistsDb()).insert({
    id: `tl-${tag}`, owner_user_id: ownerId, origin_user_id: ownerId, name: `Tierlist ${tag}`, data: "{}", vote_code: `vote-${tag}`, vote_access: "anonymous",
    voting_open: 1, source_tierlist_id: null, promoted_at: null, public_books: null, ranks_worst_first: 0, subject: null, created_at: at, updated_at: at
  });

  createSqliteQuizzesRepository(openQuizzesDb()).insert({ id: `quiz-${tag}`, owner_user_id: ownerId, name: `Quiz ${tag}`, data: "{}", vote_code: `play-${tag}`, play_open: 1, created_at: at, updated_at: at });

  createSqliteArenaRepository(openArenaDb()).insertTournament({
    id: `arena-${tag}`, owner_user_id: ownerId, name: `Arena ${tag}`, bracket_size: 8, round_duration_minutes: 60, status: "seeding", current_round: 0, subject: null, created_at: at, updated_at: at
  });

  createSqliteCommunityRepository(openCommunityDb()).setCardShareToken(ownerId, `ctok-${tag}`);
  createSqliteEngagementRepository(openCommunityDb()).insertComment({ id: `comment-${tag}`, event_id: "e1", user_id: ownerId, text: commentText, created_at: at });

  openLibraryDb().prepare("INSERT INTO library_documents (user_id, data) VALUES (?, '{}')").run(ownerId);
  createSqliteLibraryRepository(openLibraryDb()).setShareToken(ownerId, `ltok-${tag}`);

  const run = (db: ReturnType<typeof openAuthDb>, sql: string, id: string) => () => void db.prepare(sql).run(id);
  return {
    ownerId,
    username,
    keys: { mural: `mtok-${tag}`, profile: username, tierlist: `vote-${tag}`, quiz: `play-${tag}`, tournament: `arena-${tag}`, card: `ctok-${tag}`, library: `ltok-${tag}`, comment: `comment-${tag}` },
    ids: { mural: `mural-${tag}`, profile: ownerId, tierlist: `tl-${tag}`, quiz: `quiz-${tag}`, tournament: `arena-${tag}`, card: ownerId, library: ownerId, comment: `comment-${tag}` },
    titles: { mural: `Mural ${tag}`, profile: `@${username}`, tierlist: `Tierlist ${tag}`, quiz: `Quiz ${tag}`, tournament: `Arena ${tag}`, card: `@${username}`, library: `@${username}`, comment: commentText.slice(0, 200) },
    ownerDeletes: {
      mural: run(openMuralsDb(), "DELETE FROM murals WHERE id = ?", `mural-${tag}`),
      profile: run(openAuthDb(), "DELETE FROM users WHERE id = ?", ownerId),
      tierlist: run(openTierlistsDb(), "DELETE FROM tierlists WHERE id = ?", `tl-${tag}`),
      quiz: run(openQuizzesDb(), "DELETE FROM quizzes WHERE id = ?", `quiz-${tag}`),
      tournament: run(openArenaDb(), "DELETE FROM tournaments WHERE id = ?", `arena-${tag}`),
      card: run(openCommunityDb(), "DELETE FROM card_shares WHERE user_id = ?", ownerId),
      library: run(openLibraryDb(), "UPDATE library_documents SET share_token = NULL WHERE user_id = ?", ownerId),
      comment: run(openCommunityDb(), "DELETE FROM activity_comments WHERE id = ?", `comment-${tag}`)
    }
  };
}

test("resolve maps each target type to id, owner and title", () => {
  const s = seed("a");
  for (const type of types) {
    assert.deepEqual(targets.resolve(type, s.keys[type]), { type, id: s.ids[type], ownerId: s.ownerId, ownerUsername: s.username, title: s.titles[type] }, type);
    assert.equal(targets.resolve(type, "gone"), undefined, type);
  }
});

test("url builds each page link", () => {
  const expected: Record<ReportTargetType, string | null> = {
    mural: "https://app.test/shared/murals/k", profile: "https://app.test/community/u/k", tierlist: "https://app.test/vote/k", quiz: "https://app.test/play/k",
    tournament: "https://app.test/arena/k", card: "https://app.test/shared/cards/k", library: "https://app.test/shared/library/k", comment: null
  };
  for (const type of types) assert.equal(targets.url(type, "k"), expected[type], type);
});

test("exists is true for a live target and false after the owner deletes it", () => {
  const s = seed("b");
  for (const type of types) assert.equal(targets.exists(type, s.ids[type]), true, `${type} live`);
  for (const type of types) {
    s.ownerDeletes[type]();
    assert.equal(targets.exists(type, s.ids[type]), false, `${type} deleted`);
  }
});

test("takeDownPage makes resolve or exists reflect the takedown", () => {
  const s = seed("c");
  for (const type of types) {
    const target = targets.resolve(type, s.keys[type]);
    assert.ok(target, type);
    targets.takeDownPage(target);
    const survives = type === "mural" || type === "profile";
    assert.equal(targets.exists(type, s.ids[type]), survives, `${type} exists`);
    if (type !== "profile") assert.equal(targets.resolve(type, s.keys[type]), undefined, `${type} resolve`);
  }
});
