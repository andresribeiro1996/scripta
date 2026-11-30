import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const scratchDir = mkdtempSync(join(tmpdir(), "library-repo-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH ??= join(scratchDir, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratchDir, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratchDir, "gallery.sqlite");

const { applyLibrarySchema } = await import("./connection.js");
const { createSqliteLibraryRepository } = await import("./sqliteLibraryRepository.js");
const { deriveLibraryRows } = await import("../../service.js");

test("a trigger that rolls the transaction back surfaces its own error and keeps every row", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const repo = createSqliteLibraryRepository(db);
  db.exec("CREATE TRIGGER boom BEFORE INSERT ON library_match_keys BEGIN SELECT RAISE(ROLLBACK, 'trigger boom'); END");
  const derived = { glyph: null, keys: [{ key: "k", book_ref: 0, title: "T", author: "A", isbn: null, cover: null }] };
  assert.throws(() => repo.upsertDocument("u1", "{}", derived, deriveLibraryRows({ books: [] }, () => undefined)), /trigger boom/);
  assert.equal(repo.getDocument("u1"), undefined);
  assert.equal(db.isTransaction, false);
});

test("a reader card style is stored per user, replaced on write and erased with the user", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const repo = createSqliteLibraryRepository(db);
  assert.equal(repo.getReaderCardStyle("u1"), undefined);
  repo.setReaderCardStyle("u1", `{"counter":"shelf"}`);
  repo.setReaderCardStyle("u1", `{"counter":"ring"}`);
  repo.setReaderCardStyle("u2", `{"counter":"dial"}`);
  assert.equal(repo.getReaderCardStyle("u1"), `{"counter":"ring"}`);
  repo.deleteUserData("u1");
  assert.equal(repo.getReaderCardStyle("u1"), undefined);
  assert.equal(repo.getReaderCardStyle("u2"), `{"counter":"dial"}`);
});

test("clearing a share token leaves other users' tokens alone", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const repo = createSqliteLibraryRepository(db);
  const empty = deriveLibraryRows({ books: [] }, () => undefined);
  repo.upsertDocument("u1", "{}", { glyph: null, keys: [] }, empty);
  repo.upsertDocument("u2", "{}", { glyph: null, keys: [] }, empty);
  repo.setShareToken("u1", "t1");
  repo.setShareToken("u2", "t2");
  repo.setShareToken("u1", null);
  assert.equal(repo.getShareOwner("t1"), undefined);
  assert.equal(repo.getShareOwner("t2"), "u2");
});
