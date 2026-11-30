import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "library-works-sweep-test-"));
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratch, "gallery.sqlite");
process.env.COVERS_DB_PATH = join(scratch, "covers.sqlite");
process.env.FILES_STORAGE_PATH = join(scratch, "files");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);

const { applyLibrarySchema } = await import("./adapters/sqlite/connection.js");
const { createLibraryWorksStep, sweepWorks } = await import("./worksSweep.js");
const { applyBooksMigrations } = await import("../books/adapters/sqlite/connection.js");
const { createSqliteBooksRepository } = await import("../books/adapters/sqlite/sqliteBooksRepository.js");
const { resolveWorksWith } = await import("../books/works.js");
const { createUserDailyQuota } = await import("../books/userQuota.js");

function libraryDb() {
  const db = new DatabaseSync(":memory:");
  applyLibrarySchema(db);
  const insert = db.prepare("INSERT INTO library_books (user_id, position, book_key, title, author, isbn, row_hash, work_id) VALUES (?, ?, ?, ?, ?, ?, 'h', ?)");
  return { db, insert };
}

test("the library step fills NULL work ids and skips rows with no identity", () => {
  const { db, insert } = libraryDb();
  insert.run("u1", 0, "ta:dune|frank herbert", "Dune", "Frank Herbert", null, null);
  insert.run("u1", 1, "ta:|", null, null, null, null);
  insert.run("u2", 0, "isbn:9780441013593", "Dune", "Frank Herbert", "9780441013593", "w-kept");
  const step = createLibraryWorksStep(db, (lookups) => lookups.map((lookup) => `w-${lookup.title}`));
  const batch = step(0, 250);
  assert.equal(batch.visited, 1);
  assert.equal(batch.resolved, 1);
  const works = db.prepare("SELECT work_id FROM library_books ORDER BY user_id, position").all() as Array<{ work_id: string | null }>;
  assert.deepEqual(works.map((row) => row.work_id), ["w-Dune", null, "w-kept"]);
});

test("the library step pages by rowid so unresolvable rows can't loop", () => {
  const { db, insert } = libraryDb();
  for (let i = 0; i < 3; i++) insert.run("u1", i, `ta:book ${i}|a`, `Book ${i}`, "A", null, null);
  const step = createLibraryWorksStep(db, (lookups) => lookups.map(() => null));
  const first = step(0, 2);
  const second = step(first.lastRowid, 2);
  assert.equal(first.visited, 2);
  assert.equal(second.visited, 1);
  assert.equal(step(second.lastRowid, 2).visited, 0);
});

test("a front insert during a catalog outage is refilled by the next sweep", () => {
  const { db, insert } = libraryDb();
  insert.run("u1", 0, "ta:new|a", "New", "A", null, null);
  insert.run("u1", 1, "ta:dune|frank herbert", "Dune", "Frank Herbert", null, null);
  const nullCount = () => (db.prepare("SELECT COUNT(*) AS n FROM library_books WHERE work_id IS NULL").get() as { n: number }).n;
  const outage = createLibraryWorksStep(db, (lookups) => lookups.map(() => null));
  assert.equal(outage(0, 250).resolved, 0);
  assert.equal(nullCount(), 2);
  const recovered = createLibraryWorksStep(db, (lookups) => lookups.map((lookup) => `w-${lookup.title}`));
  assert.equal(recovered(0, 250).resolved, 2);
  assert.equal(nullCount(), 0);
});

test("a failing resolver leaves the rows NULL and no transaction open", () => {
  const { db, insert } = libraryDb();
  insert.run("u1", 0, "ta:dune|frank herbert", "Dune", "Frank Herbert", null, null);
  const step = createLibraryWorksStep(db, () => {
    throw new Error("catalog down");
  });
  assert.throws(() => step(0, 250), /catalog down/);
  assert.equal(db.isTransaction, false);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM library_books WHERE work_id IS NULL").get() as { n: number }).n, 1);
});

test("sweepWorks runs every step to the end and logs what it resolved", async () => {
  const seen: Array<[string, number]> = [];
  const infos: object[] = [];
  const pages = (name: string, total: number) => (after: number, limit: number) => {
    seen.push([name, after]);
    const visited = Math.max(0, Math.min(limit, total - after));
    return { lastRowid: after + visited, visited, resolved: visited };
  };
  await sweepWorks([pages("a", 3), pages("b", 1)], { info: (details) => infos.push(details) }, 2)(new AbortController().signal);
  assert.deepEqual(seen, [["a", 0], ["a", 2], ["b", 0]]);
  assert.deepEqual(infos, [{ resolved: 4 }]);
});

test("a failing step rejects the sweep", async () => {
  const step = () => {
    throw new Error("boom");
  };
  await assert.rejects(sweepWorks([step], { info: () => undefined }, 2)(new AbortController().signal), /boom/);
});

test("an aborted signal stops the sweep before the next page", async () => {
  const controller = new AbortController();
  let calls = 0;
  const step = (after: number, limit: number) => {
    calls++;
    controller.abort();
    return { lastRowid: after + limit, visited: limit, resolved: 1 };
  };
  const infos: object[] = [];
  await sweepWorks([step], { info: (details) => infos.push(details) }, 2)(controller.signal);
  assert.equal(calls, 1);
  assert.deepEqual(infos, []);
});

test("the library step creates no rows for an owner over quota and resolves them once it resets", () => {
  const { db, insert } = libraryDb();
  insert.run("u1", 0, "ta:one|a", "One", "A", null, null);
  insert.run("u1", 1, "ta:two|a", "Two", "A", null, null);
  insert.run("u2", 0, "ta:three|a", "Three", "A", null, null);
  const booksDb = new DatabaseSync(":memory:");
  applyBooksMigrations(booksDb);
  const base = createSqliteBooksRepository(booksDb);
  let at = new Date("2026-10-01T10:00:00.000Z");
  const repo = { ...base, takeCatalogRow: createUserDailyQuota(booksDb, "catalog-rows", 1, () => at).take };
  const step = createLibraryWorksStep(db, (lookups, owner) => resolveWorksWith(repo, lookups, owner));
  assert.equal(step(0, 250).resolved, 2);
  const pending = () => (db.prepare("SELECT title FROM library_books WHERE work_id IS NULL").all() as Array<{ title: string }>).map((row) => row.title);
  assert.deepEqual(pending(), ["Two"]);
  assert.equal((booksDb.prepare("SELECT COUNT(*) AS n FROM books").get() as { n: number }).n, 2);
  at = new Date("2026-10-02T10:00:00.000Z");
  assert.equal(step(0, 250).resolved, 1);
  assert.deepEqual(pending(), []);
});
