import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import Fastify from "fastify";

const PARSE_TIMEOUT_MS = 30_000;
const scratch = mkdtempSync(join(tmpdir(), "library-import-test-"));
process.env.TMPDIR = scratch;
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);
process.env.IMPORT_MAX_UPLOAD_BYTES = "32768";
process.env.IMPORT_PARSE_TIMEOUT_MS = String(PARSE_TIMEOUT_MS);
process.env.LIBRARY_BODY_LIMIT_BYTES = "32768";
process.env.NODE_ENV = "test";

const { env } = await import("../../../config/env.js");
const { parseImport, InvalidImportError, ImportBusyError } = await import("./parseImport.js");
const { buildLibraryRoutes, rejectOversizedImport, sweepStaleImportDirs } = await import("../routes.js");
const { LibraryConflictError } = await import("../domain/errors.js");
const { signAccessToken, getAuthenticatedUserFromAccessToken } = await import("../../auth/tokens.js");

after(async () => rm(scratch, { recursive: true, force: true }));

function koboDb(name: string, bookmarkCount = 1): string {
  const path = join(scratch, name);
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE content (
      ContentID TEXT, Title TEXT, Attribution TEXT, ContentType TEXT, BookID TEXT,
      IsDownloaded TEXT, ___FileSize INTEGER
    );
    CREATE TABLE Bookmark (
      BookmarkID TEXT, VolumeID TEXT, Text TEXT, Annotation TEXT, Type TEXT,
      DateCreated TEXT, DateModified TEXT, ChapterProgress REAL
    );
    INSERT INTO content VALUES ('book-1', 'Stoner', 'John Williams', '6', NULL, 'true', 123);
  `);
  const insert = db.prepare("INSERT INTO Bookmark VALUES (?, 'book-1', ?, '', 'highlight', NULL, NULL, 0.5)");
  for (let i = 0; i < bookmarkCount; i += 1) insert.run(`mark-${i}`, `Passage ${i}`);
  db.close();
  return path;
}

function multipart(bytes: Buffer, filename = "library.dat") {
  const boundary = "----scripta-test-boundary";
  return {
    payload: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` }
  };
}

async function testApp() {
  let stored: unknown = null;
  let storedAt = "2026-01-01T00:00:00.000Z";
  const service = {
    getLibrary: () => stored ? { data: stored, updatedAt: storedAt, shareToken: null, shareUrl: null, works: {}, genres: {} } : null,
    getLibraryText: () => stored ? { data: JSON.stringify(stored), updatedAt: storedAt, shareToken: null, shareUrl: null, works: {}, genres: {} } : null,
    saveLibrary: (_userId: string, data: unknown, expectedUpdatedAt?: string) => {
      if (stored && expectedUpdatedAt !== storedAt) throw new LibraryConflictError();
      stored = data;
      storedAt = new Date(Date.parse(storedAt) + 1).toISOString();
      return { data: JSON.stringify(data), updatedAt: storedAt, shareToken: null, shareUrl: null, works: {}, genres: {} };
    },
    share: () => { throw new Error("not used"); },
    unshare: () => undefined,
    addBook: () => { throw new Error("not used"); },
    mergeBooks: () => { throw new Error("not used"); },
    applyChange: () => { throw new Error("not used"); },
    getPublicByToken: () => null,
    getShareOwner: () => undefined,
    getReaderCardStyle: () => { throw new Error("not used"); },
    patchReaderCardStyle: () => { throw new Error("not used"); }
  };
  const app = Fastify();
  app.decorate("authenticateAccessToken", (token: string) => getAuthenticatedUserFromAccessToken(token, (id) => id === "user-1" ? {
    id, email: "test@example.com", username: "tester", avatar_id: null, google_id: null, password_hash: null, created_at: ""
  } : undefined));
  app.get("/health", async () => ({ status: "ok" }));
  await app.register(buildLibraryRoutes(service, () => true));
  await app.ready();
  const token = signAccessToken({ id: "user-1", email: "test@example.com", username: "tester", avatar_id: null });
  return { app, authorization: `Bearer ${token}` };
}

test("PUT library rejects a stale version with the current document", async () => {
  const { app, authorization } = await testApp();
  const first = await app.inject({ method: "PUT", url: "/library", headers: { authorization }, payload: { data: { books: [{ Title: "First" }] } } });
  const stale = await app.inject({
    method: "PUT",
    url: "/library",
    headers: { authorization },
    payload: { data: { books: [] }, updatedAt: "2026-01-01T00:00:00.000Z" }
  });

  assert.equal(first.statusCode, 200);
  assert.equal(stale.statusCode, 409);
  assert.deepEqual(stale.json().current.data, { books: [{ Title: "First" }] });
  await app.close();
});

test("Kobo SQLite returns books and highlights", async () => {
  const preview = await parseImport(koboDb("happy.sqlite"), PARSE_TIMEOUT_MS, 32768, "en");
  assert.equal(preview.data.book_count, 1);
  assert.equal(preview.data.books[0]?.Title, "Stoner");
  assert.equal((preview.data.books[0]?.highlights as unknown[]).length, 1);
});

test("Goodreads CSV uses the shared parser", async () => {
  const path = join(scratch, "goodreads.csv");
  await writeFile(path, "Book Id,Title,Author,Exclusive Shelf,ISBN,ISBN13,My Rating,My Review\n1,Stoner,John Williams,read,=\"0394729684\",,5,Excellent\n");
  const preview = await parseImport(path, PARSE_TIMEOUT_MS, 32768, "en");
  assert.equal(preview.data.source, "goodreads-export (browser)");
  assert.equal(preview.data.books[0]?.ReadStatus, 2);
});

test("StoryGraph CSV uses the shared parser", async () => {
  const path = join(scratch, "storygraph.csv");
  await writeFile(path, "Title,Authors,Read Status,ISBN/UID,Star Rating,Review\nStoner,John Williams,read,9780394729685,5,Excellent\n");
  const preview = await parseImport(path, PARSE_TIMEOUT_MS, 32768, "en");
  assert.equal(preview.data.source, "storygraph-export (browser)");
  assert.equal(preview.data.books[0]?.ISBN, "9780394729685");
});

test("library JSON only requires a books array", async () => {
  const path = join(scratch, "library.json");
  await writeFile(path, JSON.stringify({ books: [{ Title: "Stoner" }], custom: true }));
  const preview = await parseImport(path, PARSE_TIMEOUT_MS, 32768, "en");
  assert.equal(preview.data.custom, true);
});

test("Calibre and spreadsheet uploads use the shared parser and return safe validation errors", async () => {
  const { app, authorization } = await testApp();
  try {
    for (const [csv, source] of [
      ['\uFEFFid,title,authors,rating,series,series_index\n"1","Stoner","John Williams","5","Series","1"\n', "calibre-export"],
      ["Title,Author,Status,Rating\nStoner,John Williams,read,4.5\n", "spreadsheet-export"]
    ] as const) {
      const upload = multipart(Buffer.from(csv));
      const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().data.source, source);
      assert.equal(response.json().data.books[0].Title, "Stoner");
    }
    const invalid = multipart(Buffer.from("Title,Author,Rating\nStoner,John Williams,6\n"));
    const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...invalid.headers, authorization }, payload: invalid.payload });
    assert.equal(response.statusCode, 422);
    assert.equal(response.json().error, "CSV ratings must be numbers from 0 to 5.");
    const library = await app.inject({ method: "GET", url: "/library", headers: { authorization } });
    assert.equal(library.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("non-SQLite rows and results are capped", async () => {
  const tooManyRows = join(scratch, "too-many-rows.json");
  await writeFile(tooManyRows, JSON.stringify({ books: Array.from({ length: 100_001 }, () => null) }));
  await assert.rejects(parseImport(tooManyRows, PARSE_TIMEOUT_MS, 32 * 1024 * 1024, "en"), /too many rows/);

  const tooLarge = join(scratch, "too-large.csv");
  await writeFile(tooLarge, `Book Id,Title,Author,Exclusive Shelf\n1,${"x".repeat(1024 * 1024)},Author,read\n`);
  await assert.rejects(parseImport(tooLarge, PARSE_TIMEOUT_MS, 1024 * 1024, "en"), (error: Error) => {
    assert.ok(error instanceof InvalidImportError);
    assert.equal(error.message, "This import is over 1 MB, the most Atmyshelf can store. Import fewer books or highlights.");
    return true;
  });
});

test("LibraryThing legacy TSV and BookWyrm CSV uploads are recognized by content", async () => {
  const { app, authorization } = await testApp();
  try {
    for (const [bytes, source, title] of [
      [Buffer.from("Book Id\tTitle\tPrimary Author\tISBN\tDate Read\n1\tCafé\tAndré\t[0394729684]\t[2024-02-29]\n", "latin1"), "librarything-export", "Café"],
      [Buffer.from("title,author_text,remote_id,isbn_13,shelf\n我穿我自己,琅俨,https://example.com/book/1,,to-read\n"), "bookwyrm-export", "我穿我自己"]
    ] as const) {
      const upload = multipart(bytes);
      const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().data.source, source);
      assert.equal(response.json().data.books[0].Title, title);
    }
    const invalid = multipart(Buffer.from("Book Id\tTitle\tPrimary Author\tDate Started\n1\tBook\tAuthor\t[2024-02-30]\n"));
    const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...invalid.headers, authorization }, payload: invalid.payload });
    assert.equal(response.statusCode, 422);
    assert.equal(response.json().error, "CSV dates must be valid YYYY-MM-DD dates.");
  } finally {
    await app.close();
  }
});

test("a Kobo SQLite whose rows exceed the cap names the limit in whole MB", async () => {
  const path = join(scratch, "too-large-kobo.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE content (ContentID TEXT, ContentType TEXT);
    CREATE TABLE Bookmark (BookmarkID TEXT, VolumeID TEXT, Text TEXT);
    INSERT INTO content VALUES ('book-1', '6');
    WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < 3000)
      INSERT INTO Bookmark SELECT n, 'book-1', hex(zeroblob(200)) FROM rows;
  `);
  db.close();
  await assert.rejects(parseImport(path, PARSE_TIMEOUT_MS, 1024 * 1024, "en"), (error: Error) => {
    assert.ok(error instanceof InvalidImportError);
    assert.equal(error.message, "This import is over 1 MB, the most Atmyshelf can store. Import fewer books or highlights.");
    return true;
  });
});

test("an import over the cap answers 422 INVALID_IMPORT with the plain-words message", async () => {
  const { app, authorization } = await testApp();
  const upload = multipart(await readFile(koboDb("too-large-preview.sqlite", 250)));
  const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
  assert.equal(response.statusCode, 422);
  assert.equal(response.json().code, "INVALID_IMPORT");
  assert.match(response.json().error, /^This import is over \d+ MB, the most Atmyshelf can store\. Import fewer books or highlights\.$/);
  await app.close();
});

test("malformed files are rejected", async () => {
  const path = join(scratch, "bad.dat");
  await writeFile(path, "not an export");
  await assert.rejects(parseImport(path, PARSE_TIMEOUT_MS, 32768, "en"), InvalidImportError);
});

test("oversized multipart uploads return a client-usable 413", async () => {
  const { app, authorization } = await testApp();
  const upload = multipart(Buffer.alloc(32769));
  const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
  assert.equal(response.statusCode, 413);
  assert.equal(response.json().code, "IMPORT_TOO_LARGE");
  await app.close();
});

test("multipart truncation replies 413 before destroying the request", () => {
  const events: string[] = [];
  rejectOversizedImport(
    { raw: { destroy: () => { events.push("destroy"); } } },
    { code: (statusCode) => ({ send: (body) => { events.push(`send:${statusCode}:${String((body as { code: string }).code)}`); } }) },
    "en"
  );
  assert.deepEqual(events, ["send:413:IMPORT_TOO_LARGE", "destroy"]);
});

test("startup sweep removes only stale import directories", async () => {
  const stale = mkdtempSync(join(tmpdir(), "scripta-import-stale-"));
  const fresh = mkdtempSync(join(tmpdir(), "scripta-import-fresh-"));
  await utimes(stale, new Date(0), new Date(0));
  await sweepStaleImportDirs();
  assert.equal(readdirSync(tmpdir()).includes(stale.split("/").at(-1)!), false);
  assert.equal(readdirSync(tmpdir()).includes(fresh.split("/").at(-1)!), true);
  await rm(fresh, { recursive: true, force: true });
});

test("temporary uploads are removed after parser failure", async () => {
  const before = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("scripta-import-")));
  const { app, authorization } = await testApp();
  const upload = multipart(Buffer.from("not an export"));
  const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
  assert.equal(response.statusCode, 422);
  const after = readdirSync(tmpdir()).filter((name) => name.startsWith("scripta-import-") && !before.has(name));
  assert.deepEqual(after, []);
  await app.close();
});

test("timed-out parser is SIGKILLed before its temporary upload is removed", async (t) => {
  t.mock.property(env, "IMPORT_PARSE_TIMEOUT_MS", 1000);
  const before = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("scripta-import-")));
  process.env.IMPORT_PARSE_TEST_DELAY_MS = "10000";
  const started = Date.now();
  try {
    const { app, authorization } = await testApp();
    const upload = multipart(Buffer.from("not an export"));
    const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
    assert.equal(response.statusCode, 422);
    assert.equal(response.json().error, "The import file took too long to parse.");
    assert.ok(Date.now() - started < 3000);
    const after = readdirSync(tmpdir()).filter((name) => name.startsWith("scripta-import-") && !before.has(name));
    assert.deepEqual(after, []);
    await app.close();
  } finally {
    delete process.env.IMPORT_PARSE_TEST_DELAY_MS;
  }
});

test("the parser delay hook is ignored outside test mode", async () => {
  const path = join(scratch, "production-delay.json");
  await writeFile(path, JSON.stringify({ books: [] }));
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  process.env.IMPORT_PARSE_TEST_DELAY_MS = String(2 * PARSE_TIMEOUT_MS);
  try {
    await assert.doesNotReject(parseImport(path, PARSE_TIMEOUT_MS, 32768, "en"));
  } finally {
    process.env.NODE_ENV = previousNodeEnv;
    delete process.env.IMPORT_PARSE_TEST_DELAY_MS;
  }
});

test("content as a recursive view is rejected and the server remains responsive", async () => {
  const path = join(scratch, "view.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE VIEW content AS WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows) SELECT n AS ContentID, '6' AS ContentType FROM rows;
    CREATE TABLE Bookmark (VolumeID TEXT);
  `);
  db.close();
  const { app, authorization } = await testApp();
  const upload = multipart(await readFile(path));
  const response = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
  assert.equal(response.statusCode, 422);
  assert.equal((await app.inject({ method: "GET", url: "/health" })).statusCode, 200);
  await app.close();
});

test("Bookmark rows are capped", async () => {
  const path = join(scratch, "many-bookmarks.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE content (ContentID TEXT, ContentType TEXT);
    CREATE TABLE Bookmark (BookmarkID TEXT, VolumeID TEXT);
    INSERT INTO content VALUES ('book-1', '6');
    WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n <= 100000)
      INSERT INTO Bookmark SELECT n, 'book-1' FROM rows;
  `);
  db.close();
  await assert.rejects(parseImport(path, PARSE_TIMEOUT_MS, 32 * 1024 * 1024, "en"), /too many rows/);
});

test("preview then PUT preserves highlights", async () => {
  const { app, authorization } = await testApp();
  const upload = multipart(await readFile(koboDb("round-trip.sqlite")));
  const previewResponse = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...upload.headers, authorization }, payload: upload.payload });
  assert.equal(previewResponse.statusCode, 200);
  const preview = previewResponse.json();
  const put = await app.inject({ method: "PUT", url: "/library", headers: { authorization }, payload: { data: preview.data } });
  assert.equal(put.statusCode, 200);
  assert.equal(put.json().data.books[0].highlights[0].Text, "Passage 0");
  await app.close();
});

test("PUT library returns a distinct oversized-body error", async () => {
  const { app, authorization } = await testApp();
  const response = await app.inject({
    method: "PUT",
    url: "/library",
    headers: { authorization, "content-type": "application/json" },
    payload: JSON.stringify({ data: { books: [], padding: "x".repeat(32768) } })
  });
  assert.equal(response.statusCode, 413);
  assert.equal(response.json().code, "LIBRARY_BODY_TOO_LARGE");
  assert.match(response.json().error, /^Your library is over \d+ MB, the most Atmyshelf can store\. Remove some books or highlights and try again\.$/);
  await app.close();
});

test("import error sanitization: only allowlisted messages pass through", async () => {
  const { sanitizeImportError } = await import("./parseImport.js");
  const limit = 10 * 1024 * 1024;
  assert.equal(sanitizeImportError("/var/private/secret-path is not a table", limit, "en"), "Couldn't parse that import file.");
  assert.equal(sanitizeImportError("Unexpected token < at position 0 of /tmp/upload", limit, "en"), "Couldn't parse that import file.");
  assert.equal(sanitizeImportError(undefined, limit, "en"), "Couldn't parse that import file.");
  assert.equal(sanitizeImportError("The import contains too many rows.", limit, "en"), "The import contains too many rows.");
  assert.equal(sanitizeImportError("`Bookmark` must be a real SQLite table.", limit, "en"), "`Bookmark` must be a real SQLite table.");
  assert.equal(sanitizeImportError("`content` must be a real SQLite table.", limit, "en"), "`content` must be a real SQLite table.");
  const tooLarge = "This import is over 10 MB, the most Atmyshelf can store. Import fewer books or highlights.";
  assert.equal(sanitizeImportError(tooLarge, limit, "en"), tooLarge);
  assert.equal(sanitizeImportError(tooLarge, 5 * 1024 * 1024, "en"), "Couldn't parse that import file.");
  assert.equal(sanitizeImportError(tooLarge.replace("10", "/var/private/secret-path"), limit, "en"), "Couldn't parse that import file.");
});

test("concurrent imports beyond the cap are rejected busy, and the slot frees after", async () => {
  const { ImportBusyError } = await import("./parseImport.js");
  const slow = mkdtempSync(join(tmpdir(), "scripta-import-slow-"));
  const path = join(slow, "upload");
  await writeFile(path, Buffer.from("not a database at all"));
  const first = parseImport(path, 10_000, 32 * 1024 * 1024, "en").catch(() => "settled");
  const second = parseImport(path, 10_000, 32 * 1024 * 1024, "en").catch(() => "settled");
  const third = parseImport(path, 10_000, 32 * 1024 * 1024, "en");
  await assert.rejects(third, (error: Error) => error instanceof ImportBusyError);
  await Promise.all([first, second]);
  const after = parseImport(path, 2000, 32 * 1024 * 1024, "en");
  await assert.rejects(after, (error: Error) => !(error instanceof ImportBusyError));
});

test("a successful parse releases its concurrency slot", async () => {
  const path = koboDb("slot-success.sqlite");
  const preview = await parseImport(path, PARSE_TIMEOUT_MS, 32 * 1024 * 1024, "en");
  assert.ok(preview.data.books.length > 0);
  const again = parseImport(path, PARSE_TIMEOUT_MS, 32 * 1024 * 1024, "en");
  await assert.doesNotReject(again, (error: Error) => error instanceof ImportBusyError);
});

test("a timed-out parse releases its concurrency slot", async () => {
  const path = koboDb("slot-timeout.sqlite");
  await assert.rejects(parseImport(path, 1, 32 * 1024 * 1024, "en"), (error: Error) => error instanceof InvalidImportError);
  const after = await parseImport(path, PARSE_TIMEOUT_MS, 32 * 1024 * 1024, "en");
  assert.ok(after.data.books.length > 0);
});

test("a Portuguese import of a bad CSV returns the Portuguese shared error and English stays", async () => {
  const { app, authorization } = await testApp();
  try {
    const invalid = multipart(Buffer.from("Book Id\tTitle\tPrimary Author\tDate Started\n1\tBook\tAuthor\t[2024-02-30]\n"));
    const send = (language?: string) => app.inject({ method: "POST", url: "/library/import/preview", headers: { ...invalid.headers, authorization, ...(language ? { "accept-language": language } : {}) }, payload: invalid.payload });
    const portuguese = await send("pt-PT");
    assert.equal(portuguese.statusCode, 422);
    assert.equal(portuguese.json().error, "As datas do CSV têm de ser datas válidas no formato AAAA-MM-DD.");
    assert.equal((await send()).json().error, "CSV dates must be valid YYYY-MM-DD dates.");
    const garbage = multipart(Buffer.from([0xff, 0xfe, 0x00, 0x41]));
    const unreadable = await app.inject({ method: "POST", url: "/library/import/preview", headers: { ...garbage.headers, authorization, "accept-language": "pt-PT" }, payload: garbage.payload });
    assert.equal(unreadable.json().error, "Não foi possível ler esse ficheiro como texto e também não é uma base de dados SQLite.");
    const none = await app.inject({ method: "POST", url: "/library/import/preview", headers: { authorization, "accept-language": "pt-PT", "content-type": "multipart/form-data; boundary=x" }, payload: "--x--\r\n" });
    assert.equal(none.json().error, "Envie um ficheiro de importação no campo multipart \"file\".");
  } finally {
    await app.close();
  }
});

test("sanitizeImportError translates every known safe error and keeps unknown ones generic", async () => {
  const { sanitizeImportError } = await import("./parseImport.js");
  const limit = 10 * 1024 * 1024;
  assert.equal(sanitizeImportError("The import contains too many rows.", limit, "pt-PT"), "A importação contém demasiadas linhas.");
  assert.equal(sanitizeImportError("`Bookmark` must be a real SQLite table.", limit, "pt-PT"), "`Bookmark` tem de ser uma tabela SQLite real.");
  assert.equal(sanitizeImportError("This import is over 10 MB, the most Atmyshelf can store. Import fewer books or highlights.", limit, "pt-PT"), "Esta importação tem mais de 10 MB, o máximo que o Atmyshelf consegue guardar. Importe menos livros ou destaques.");
  assert.equal(sanitizeImportError("/var/private/secret-path is not a table", limit, "pt-PT"), "Não foi possível analisar esse ficheiro de importação.");
});
