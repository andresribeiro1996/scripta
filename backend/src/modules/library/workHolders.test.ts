import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const scratch = mkdtempSync(join(tmpdir(), "library-holders-test-"));
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratch, "gallery.sqlite");
process.env.COVERS_DB_PATH = join(scratch, "covers.sqlite");
process.env.FILES_STORAGE_PATH = join(scratch, "files");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);

const { applyLibrarySchema } = await import("./adapters/sqlite/connection.js");
const { createWorkHolders, READER_ROWS_SQL } = await import("./workHolders.js");

function seeded() {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const row = db.prepare("INSERT INTO library_books (user_id, position, book_key, title, author, isbn, read_status, cover_url, row_hash, work_id) VALUES (?, ?, ?, 'T', 'A', ?, ?, ?, 'h', ?)");
  row.run("ana", 0, "isbn:111", "111", 2, "https://c/ana.webp", "w-old");
  row.run("ana", 1, "ta:t|a", null, 1, null, "w-new");
  row.run("bo", 0, "isbn:222", "222", null, null, "w-new");
  row.run("cy", 0, "isbn:333", "333", 1, null, "w-other");
  db.prepare("INSERT INTO library_documents (user_id, data) VALUES (?, ?)").run("ana", JSON.stringify({ books: [
    { Title: "T", Attribution: "A", ISBN: "111", Rating: 4, highlights: [{ BookmarkID: "h1", Text: "x" }, { BookmarkID: "note:1", Type: "review", Text: "y" }] },
    { Title: "T", Attribution: "A" }
  ] }));
  return db;
}

test("holders are one per user, from the first copy, across merged ids", () => {
  const { holdersOfWorks } = createWorkHolders(seeded());
  assert.deepEqual(holdersOfWorks(["w-new", "w-old"]), [{ userId: "ana", readStatus: 2 }, { userId: "bo", readStatus: 0 }]);
  assert.deepEqual(holdersOfWorks([]), []);
});

test("the viewer's copy carries feeling and highlights without notes", () => {
  const { copyOfWork } = createWorkHolders(seeded());
  assert.deepEqual(copyOfWork("ana", ["w-new", "w-old"]), { bookKey: "isbn:111", readStatus: 2, rating: 4, highlightCount: 1, isbn: "111", coverUrl: "https://c/ana.webp" });
  assert.equal(copyOfWork("cy", ["w-new"]), undefined);
});

test("community ratings: finished and rated only, one per user from their first such copy", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const row = db.prepare("INSERT INTO library_books (user_id, position, book_key, read_status, rating, row_hash, work_id) VALUES (?, ?, ?, ?, ?, 'h', ?)");
  row.run("ana", 3, "isbn:1", 2, 5, "w-old");
  row.run("ana", 1, "isbn:2", 2, 3, "w-new");
  row.run("bo", 0, "isbn:3", 1, 4, "w-new");
  row.run("cy", 0, "isbn:4", 2, null, "w-new");
  row.run("di", 0, "isbn:5", 2, 1, "w-other");
  row.run("ed", 2, "isbn:6", 2, 2, "w-old");
  const { communityRatings } = createWorkHolders(db);
  assert.deepEqual(communityRatings(["w-new", "w-old"]), [{ userId: "ana", rating: 3 }, { userId: "ed", rating: 2 }]);
  assert.deepEqual(communityRatings([]), []);
});

test("held works count each work's holders and whether anyone finished it", () => {
  const { heldWorks } = createWorkHolders(seeded());
  assert.deepEqual(heldWorks().sort((a, b) => a.workId.localeCompare(b.workId)), [
    { workId: "w-new", holders: 2, finished: false },
    { workId: "w-old", holders: 1, finished: true },
    { workId: "w-other", holders: 1, finished: false }
  ]);
});

test("Kobo cover lookups are one per distinct book, with real image ids only", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const row = db.prepare("INSERT INTO library_books (user_id, position, book_key, title, author, isbn, image_id, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, 'h')");
  const id = "0f2b6c3e-5d1a-4b7e-9c40-1a2b3c4d5e6f";
  const other = "1a2b6c3e-5d1a-4b7e-9c40-1a2b3c4d5e6f";
  row.run("ana", 0, "isbn:111", "Stoner", "John Williams", "111", id);
  row.run("bo", 3, "isbn:111", "Stoner", "John Williams", "111", id);
  row.run("ana", 1, "ta:side|a", "Side", "A", null, "file____mnt_onboard_side.epub");
  row.run("ana", 2, "ta:none|a", "None", "A", null, null);
  row.run("cy", 0, "ta:other|b", "Other", "B", null, ` ${other} `);
  const { koboCoverLookups } = createWorkHolders(db);
  assert.deepEqual(koboCoverLookups().sort((a, b) => a.imageId.localeCompare(b.imageId)), [
    { isbn: "111", title: "Stoner", author: "John Williams", imageId: id, ownerId: "ana" },
    { isbn: "111", title: "Stoner", author: "John Williams", imageId: id, ownerId: "bo" },
    { isbn: null, title: "Other", author: "B", imageId: other, ownerId: "cy" }
  ]);
});

test("readerRows lists a user's rows newest first with status and rating", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const row = db.prepare("INSERT INTO library_books (user_id, position, book_key, author, read_status, rating, row_hash, work_id) VALUES (?, ?, ?, ?, ?, ?, 'h', ?)");
  row.run("ana", 0, "isbn:1", null, 0, null, null);
  row.run("ana", 1, "isbn:2", "Ann Leckie", 2, 5, "w2");
  row.run("bo", 0, "isbn:3", "Other", 2, 4, "w3");
  const { readerRows } = createWorkHolders(db);
  assert.deepEqual(readerRows("ana"), [
    { workId: "w2", author: "Ann Leckie", readStatus: 2, rating: 5 },
    { workId: null, author: "", readStatus: 0, rating: null }
  ]);
});

test("readerRows seeks the primary key", () => {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${READER_ROWS_SQL}`).all("ana").map((r) => String((r as { detail: string }).detail)).join("\n");
  assert.match(plan, /SEARCH library_books USING (INDEX sqlite_autoindex_library_books_1|PRIMARY KEY)/);
});
