import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const scratchDir = mkdtempSync(join(tmpdir(), "murals-routes-test-"));
process.env.AUTH_DB_PATH = join(scratchDir, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratchDir, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratchDir, "gallery.sqlite");
process.env.COVERS_DB_PATH = join(scratchDir, "covers.sqlite");
process.env.MURALS_DB_PATH = join(scratchDir, "murals.sqlite");
process.env.R2_IMAGES_BUCKET = "";
process.env.FILES_STORAGE_PATH = join(scratchDir, "files");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);

const { createSqliteMuralsRepository } = await import("./adapters/sqlite/sqliteMuralsRepository.js");
const { createMuralsService } = await import("./service.js");
const { buildMuralRoutes, buildPublicMuralRoutes } = await import("./routes.js");
const { openLibraryDb } = await import("../library/adapters/sqlite/connection.js");
const { applyBooksMigrations } = await import("../books/adapters/sqlite/connection.js");
const { openGalleryDb } = await import("../gallery/adapters/sqlite/connection.js");
const { createSqliteGalleryRepository } = await import("../gallery/adapters/sqlite/sqliteGalleryRepository.js");
const { adminDeleteGalleryImage } = await import("../gallery/index.js");
const { WorkResolutionError } = await import("../library/index.js");

type Resolver = NonNullable<Parameters<typeof buildMuralRoutes>[2]>;

const DUNE_KEY = "ta:dune|frank herbert";

async function muralApp(resolveWorks?: Resolver) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./adapters/sqlite/schema.sql", import.meta.url), "utf8"));
  const service = createMuralsService(createSqliteMuralsRepository(db), (token) => `https://app.test/shared/murals/${token}`, () => "dark", (userId, imageId) => (userId === "u1" && imageId === "img-1" ? "https://img.test/img-1.webp" : null));
  const app = Fastify();
  app.decorate("authenticateAccessToken", (token: string) => ({ id: token, email: `${token}@example.test`, username: token, avatarId: null }));
  await app.register(buildMuralRoutes(service, () => true, resolveWorks));
  await app.register(buildPublicMuralRoutes(service));
  const putBlocks = (muralId: string, user: string, blocks: unknown[]) =>
    app.inject({ method: "PUT", url: `/murals/${muralId}`, headers: { authorization: `Bearer ${user}` }, payload: { blocks } });
  return { app, db, service, putBlocks };
}

function addLibraryBook(userId: string, position: number, bookKey: string, title: string, author: string) {
  const library = openLibraryDb();
  library.prepare("INSERT INTO library_books (user_id, position, book_key, title, author, isbn, row_hash) VALUES (?, ?, ?, ?, ?, NULL, 'h')").run(userId, position, bookKey, title, author);
  library.close();
}

function catalogBookCount(): number {
  const catalog = new DatabaseSync(process.env.COVERS_DB_PATH!);
  applyBooksMigrations(catalog);
  const { count } = catalog.prepare("SELECT COUNT(*) AS count FROM books").get() as { count: number };
  catalog.close();
  return count;
}

function workRows(db: DatabaseSync, muralId: string) {
  const rows = db.prepare("SELECT key, work_id FROM mural_works WHERE mural_id = ? ORDER BY key").all(muralId) as Array<{ key: string; work_id: string | null }>;
  return rows.map((row) => ({ ...row }));
}

const layout = { x: 0, y: 0, w: 12, h: 5 };

test("saving blocks echoes them byte-for-byte and stores works for their keys", async () => {
  addLibraryBook("u1", 0, DUNE_KEY, "Dune", "Frank Herbert");
  const { app, db, service, putBlocks } = await muralApp();
  const mural = service.createMural("u1", "Shelf");
  const blocks = [
    { id: "b1", type: "spotlight", layout, bookKey: DUNE_KEY },
    { id: "b2", type: "quote", layout, mode: "rediscover", bookKey: "" }
  ];

  const res = await putBlocks(mural.id, "u1", blocks);
  assert.equal(res.statusCode, 200);
  assert.deepEqual((res.json() as { blocks: unknown[] }).blocks, blocks);
  const rows = workRows(db, mural.id);
  assert.deepEqual(rows.map((row) => row.key), [DUNE_KEY]);
  assert.ok(rows[0]!.work_id);
  await app.close();
});

test("saving a mural that still holds a readerCard block succeeds and stores it without the block", async () => {
  const { app, service, putBlocks } = await muralApp();
  const mural = service.createMural("u1", "Old bundle");
  const profile = { id: "p", type: "profile", bio: "", favoriteGenres: [], layout: { x: 0, y: 0, w: 6, h: 4 } };
  const stats = { id: "s", type: "stats", metrics: ["totalBooks"], layout: { x: 6, y: 4, w: 6, h: 6 } };
  const res = await putBlocks(mural.id, "u1", [profile, { id: "c", type: "readerCard", layout: { x: 0, y: 4, w: 6, h: 6 } }, stats]);
  assert.equal(res.statusCode, 200);
  assert.deepEqual((res.json() as { blocks: unknown[] }).blocks, [profile, stats]);
  assert.deepEqual(service.getMural("u1", mural.id)!.blocks, [profile, stats]);
  await app.close();
});

test("GET /murals/shared/:token never returns a readerCard block", async () => {
  const { app, db, service } = await muralApp();
  const mural = service.createMural("u1", "Shared");
  const stats = { id: "s", type: "stats", metrics: ["totalBooks"], layout: { x: 6, y: 4, w: 6, h: 6 } };
  db.prepare("UPDATE murals SET blocks = ? WHERE id = ?").run(JSON.stringify([{ id: "c", type: "readerCard", layout: { x: 0, y: 4, w: 6, h: 6 } }, stats]), mural.id);
  const shared = service.share("u1", mural.id, true)!;
  const res = await app.inject({ method: "GET", url: `/murals/shared/${shared.shareToken}` });
  assert.equal(res.statusCode, 200);
  const body = res.json() as { mural: { blocks: unknown[] }; readerCard?: unknown };
  assert.deepEqual(body.mural.blocks, [stats]);
  assert.equal("readerCard" in body, false);
  await app.close();
});

test("an unreachable catalog is a 503, stores nothing and leaves the blocks unchanged", async () => {
  const failing: Resolver = () => { throw new WorkResolutionError(new Error("down")); };
  const { app, db, service, putBlocks } = await muralApp(failing);
  const mural = service.createMural("u1", "Down");
  const before = [{ id: "b1", type: "spotlight", layout, bookKey: "old" }];
  assert.equal((await putBlocks(mural.id, "u1", before)).statusCode, 503);
  assert.deepEqual(service.getMural("u1", mural.id)!.blocks, []);
  assert.deepEqual(workRows(db, mural.id), []);
  await app.close();
});

test("a non-owner's save resolves nothing and a missing mural stays a 404", async () => {
  addLibraryBook("u3", 0, "ta:neuromancer|william gibson", "Neuromancer", "William Gibson");
  const { app, db, service, putBlocks } = await muralApp();
  const mural = service.createMural("u2", "Theirs");
  const blocks = [{ id: "b1", type: "spotlight", layout, bookKey: "ta:neuromancer|william gibson" }];

  const before = catalogBookCount();
  assert.equal((await putBlocks(mural.id, "u3", blocks)).statusCode, 404);
  assert.equal((await putBlocks("00000000-0000-4000-8000-000000000000", "u3", blocks)).statusCode, 404);
  assert.equal(catalogBookCount(), before);
  assert.deepEqual(workRows(db, mural.id), []);
  await app.close();
});

test("a stale save is a 409 and writes no works", async () => {
  addLibraryBook("u4", 0, DUNE_KEY, "Dune", "Frank Herbert");
  const { app, db, service } = await muralApp();
  const mural = service.createMural("u4", "Stale");
  const res = await app.inject({
    method: "PUT",
    url: `/murals/${mural.id}`,
    headers: { authorization: "Bearer u4" },
    payload: { blocks: [{ id: "b1", type: "spotlight", layout, bookKey: DUNE_KEY }], updatedAt: "2020-01-01T00:00:00.000Z" }
  });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(workRows(db, mural.id), []);
  await app.close();
});

test("a save with an unknown folder is a 400 that resolves nothing, even with the catalog down", async () => {
  addLibraryBook("u5", 0, "ta:hyperion|dan simmons", "Hyperion", "Dan Simmons");
  const { app, db, service } = await muralApp();
  const mural = service.createMural("u5", "Folder");
  const payload = { blocks: [{ id: "b1", type: "spotlight", layout, bookKey: "ta:hyperion|dan simmons" }], folderId: "00000000-0000-4000-8000-000000000000" };

  const before = catalogBookCount();
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers: { authorization: "Bearer u5" }, payload });
  assert.equal(res.statusCode, 400);
  assert.equal(catalogBookCount(), before);
  assert.deepEqual(workRows(db, mural.id), []);
  await app.close();

  const failing: Resolver = () => { throw new WorkResolutionError(new Error("down")); };
  const down = await muralApp(failing);
  const other = down.service.createMural("u5", "Folder");
  const resUnknownFolder = await down.app.inject({ method: "PUT", url: `/murals/${other.id}`, headers: { authorization: "Bearer u5" }, payload });
  assert.equal(resUnknownFolder.statusCode, 400);
  await down.app.close();
});

test("a save without blocks leaves the stored works alone", async () => {
  addLibraryBook("u6", 0, DUNE_KEY, "Dune", "Frank Herbert");
  const { app, db, service, putBlocks } = await muralApp();
  const mural = service.createMural("u6", "Rename");
  assert.equal((await putBlocks(mural.id, "u6", [{ id: "b1", type: "spotlight", layout, bookKey: DUNE_KEY }])).statusCode, 200);
  const stored = workRows(db, mural.id);
  assert.equal(stored.length, 1);

  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers: { authorization: "Bearer u6" }, payload: { name: "Renamed" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(workRows(db, mural.id), stored);
  await app.close();
});

test("mural and folder create reject names over 200 characters and accept 200", async () => {
  const { app } = await muralApp();
  const headers = { authorization: "Bearer u7" };
  for (const url of ["/murals", "/murals/folders"]) {
    const tooLong = await app.inject({ method: "POST", url, headers, payload: { name: "a".repeat(201) } });
    assert.equal(tooLong.statusCode, 400);
    const ok = await app.inject({ method: "POST", url, headers, payload: { name: "a".repeat(200) } });
    assert.equal(ok.statusCode, 201);
  }
  await app.close();
});

test("update and folder rename reject a new name over 200 characters", async () => {
  const { app, service } = await muralApp();
  const headers = { authorization: "Bearer u8" };
  const mural = service.createMural("u8", "Short");
  const folder = service.createFolder("u8", "Short");
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers, payload: { name: "a".repeat(201) } });
  assert.equal(res.statusCode, 400);
  const resFolder = await app.inject({ method: "PUT", url: `/murals/folders/${folder.id}`, headers, payload: { name: "a".repeat(201) } });
  assert.equal(resFolder.statusCode, 400);
  await app.close();
});

test("a mural with an old 300-character name keeps saving when the name is resent unchanged", async () => {
  const { app, db, service, putBlocks } = await muralApp();
  const headers = { authorization: "Bearer u9" };
  const mural = service.createMural("u9", "Short");
  const longName = "b".repeat(300);
  db.prepare("UPDATE murals SET name = ? WHERE id = ?").run(longName, mural.id);
  const blocks = [{ id: "b1", type: "spotlight", layout, bookKey: DUNE_KEY }];
  const resent = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers, payload: { name: longName, blocks } });
  assert.equal(resent.statusCode, 200);
  assert.equal((await putBlocks(mural.id, "u9", [])).statusCode, 200);
  const changed = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers, payload: { name: "c".repeat(301) } });
  assert.equal(changed.statusCode, 400);
  await app.close();
});

test("mural errors come back in Portuguese for a Portuguese request and stay English otherwise", async () => {
  const { app, service } = await muralApp();
  const headers = { authorization: "Bearer u-pt" };
  const portuguese = { ...headers, "accept-language": "pt-PT" };
  const missing = await app.inject({ method: "GET", url: "/murals/6b0c2c3a-6f0a-4c3e-9d1c-3a7a4e2b9f11", headers: portuguese });
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.json(), { error: "Não existe nenhum mural com esse identificador." });
  assert.deepEqual((await app.inject({ method: "GET", url: "/murals/6b0c2c3a-6f0a-4c3e-9d1c-3a7a4e2b9f11", headers })).json(), { error: "No mural with that id." });
  const unnamed = await app.inject({ method: "POST", url: "/murals", headers: portuguese, payload: { name: "" } });
  assert.deepEqual(unnamed.json(), { error: "O nome é obrigatório e não pode estar vazio." });
  const mural = service.createMural("u-pt", "Short");
  const tooLong = await app.inject({ method: "PUT", url: `/murals/${mural.id}`, headers: portuguese, payload: { name: "x".repeat(201) } });
  assert.deepEqual(tooLong.json(), { error: "Os nomes podem ter, no máximo, 200 caracteres." });
  const badFolder = await app.inject({ method: "POST", url: "/murals", headers: portuguese, payload: { name: "A", folderId: "6b0c2c3a-6f0a-4c3e-9d1c-3a7a4e2b9f11" } });
  assert.deepEqual(badFolder.json(), { error: "Essa pasta não existe." });
  await app.close();
});

test("mural setCover with another user's gallery imageId returns 404", async () => {
  const { app, service } = await muralApp();
  const mural = service.createMural("u2", "Theirs");
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}/cover`, headers: { authorization: "Bearer u2" }, payload: { imageId: "img-1", url: "https://evil.test/x.png" } });
  assert.equal(res.statusCode, 404);
  assert.equal(service.getMural("u2", mural.id)!.coverImageId, null);
  await app.close();
});

test("mural setCover stores the gallery's own url and ignores the client's", async () => {
  const { app, service } = await muralApp();
  const mural = service.createMural("u1", "Mine");
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}/cover`, headers: { authorization: "Bearer u1" }, payload: { imageId: "img-1", url: "http://evil.test/x.png" } });
  assert.equal(res.statusCode, 200);
  assert.equal(service.getMural("u1", mural.id)!.coverImageUrl, "https://img.test/img-1.webp");
  await app.close();
});

test("mural setCover with an http url returns 400", async () => {
  const { app, service } = await muralApp();
  const mural = service.createMural("u1", "Mine");
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}/cover`, headers: { authorization: "Bearer u1" }, payload: { url: "http://evil.test/x.png" } });
  assert.equal(res.statusCode, 400);
  await app.close();
});

test("mural setCover with an https url and no imageId is stored", async () => {
  const { app, service } = await muralApp();
  const mural = service.createMural("u1", "Mine");
  const res = await app.inject({ method: "PUT", url: `/murals/${mural.id}/cover`, headers: { authorization: "Bearer u1" }, payload: { url: "https://cdn.test/x.png" } });
  assert.equal(res.statusCode, 200);
  assert.equal(service.getMural("u1", mural.id)!.coverImageUrl, "https://cdn.test/x.png");
  await app.close();
});

test("shared mural payload nulls images that no longer exist", async () => {
  const imageId = "22222222-2222-4222-8222-222222222222";
  createSqliteGalleryRepository(openGalleryDb()).insertImage({ id: imageId, user_id: "u1", filename: "a.png", mime_type: "image/webp", extension: "webp", width: 1, height: 1, byte_size: 1, created_at: "2020-01-01T00:00:00.000Z" });
  const { app, db, service, putBlocks } = await muralApp();
  const mural = service.createMural("u1", "Shared");
  await putBlocks(mural.id, "u1", [{ id: "b1", type: "image", imageId, layout }]);
  db.prepare("UPDATE murals SET cover_image_id = ? WHERE id = ?").run(imageId, mural.id);
  const token = service.share("u1", mural.id, true)!.shareToken;

  const before = (await app.inject({ url: `/murals/shared/${token}` })).json();
  assert.ok(before.imageUrls[imageId]);
  assert.ok(before.mural.coverImageUrl);

  await adminDeleteGalleryImage(imageId);
  const body = (await app.inject({ url: `/murals/shared/${token}` })).json();
  assert.equal(body.imageUrls[imageId], null);
  assert.equal(body.mural.coverImageUrl, null);
  await app.close();
});

test("GET /murals/shared/:token tells only the owner they own it", async () => {
  const { app, service } = await muralApp();
  const mural = service.createMural("u1", "Shared");
  const shared = service.share("u1", mural.id, true)!;
  const url = `/murals/shared/${shared.shareToken}`;
  const viewerIsOwner = async (token?: string) => (await app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} })).json().viewerIsOwner;
  assert.equal(await viewerIsOwner("u1"), true);
  assert.equal(await viewerIsOwner("u2"), false);
  assert.equal(await viewerIsOwner(), false);
  await app.close();
});
