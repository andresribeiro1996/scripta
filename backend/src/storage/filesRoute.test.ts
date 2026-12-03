import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "files-route-"));
Object.assign(process.env, {
  JWT_ACCESS_SECRET: "a".repeat(64),
  JWT_REFRESH_SECRET: "b".repeat(64),
  AUTH_DB_PATH: join(dir, "auth.sqlite"),
  LIBRARY_DB_PATH: join(dir, "library.sqlite"),
  GALLERY_DB_PATH: join(dir, "gallery.sqlite"),
  COVERS_DB_PATH: join(dir, "covers.sqlite"),
  MURALS_DB_PATH: join(dir, "murals.sqlite"),
  SOCIALS_DB_PATH: join(dir, "socials.sqlite"),
  ARENA_DB_PATH: join(dir, "arena.sqlite"),
  TIERLISTS_DB_PATH: join(dir, "tierlists.sqlite"),
  QUIZZES_DB_PATH: join(dir, "quizzes.sqlite"),
  COMMUNITY_DB_PATH: join(dir, "community.sqlite"),
  WAITLIST_DB_PATH: join(dir, "waitlist.sqlite"),
  REPORTS_DB_PATH: join(dir, "reports.sqlite"),
  R2_REPORTS_BUCKET: "",
  FILES_STORAGE_PATH: join(dir, "files"),
  R2_IMAGES_BUCKET: ""
});

const { buildApp } = await import("../app.js");
const { createObjectStore } = await import("./createObjectStore.js");

const id = "0b6f9c1e-3a4d-4e5f-8a7b-1c2d3e4f5a6b";
const app = buildApp();
app.get("/probe/ip", async (request) => request.ip);
after(() => app.close());

test("a path-traversal key is rejected with 400", async () => {
  const res = await app.inject({ url: "/files/..%2Fx.webp" });
  assert.equal(res.statusCode, 400);
});

test("a key outside the known prefixes is rejected with 400", async () => {
  const res = await app.inject({ url: `/files/other/${id}.webp` });
  assert.equal(res.statusCode, 400);
});

test("a valid key that isn't stored answers 404", async () => {
  const res = await app.inject({ url: `/files/gallery/${id}.webp` });
  assert.equal(res.statusCode, 404);
});

test("a stored key answers 200 with the image and the immutable cache header", async () => {
  await createObjectStore().put(`covers/${id}.webp`, Buffer.from("img"), "image/webp");
  const res = await app.inject({ url: `/files/covers/${id}.webp` });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "image/webp");
  assert.equal(res.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.deepEqual(res.rawPayload, Buffer.from("img"));
});

test("social jpg and mp4 keys are served with their own content types", async () => {
  const store = createObjectStore();
  await store.put(`social/${id}-0.jpg`, Buffer.from("jpg"), "image/jpeg");
  await store.put(`social/${id}.mp4`, Buffer.from("mp4"), "video/mp4");
  assert.equal((await app.inject({ url: `/files/social/${id}-0.jpg` })).headers["content-type"], "image/jpeg");
  assert.equal((await app.inject({ url: `/files/social/${id}.mp4` })).headers["content-type"], "video/mp4");
});

test("a reports key is never served by /files", async () => {
  mkdirSync(join(dir, "report-screenshots", "reports"), { recursive: true });
  writeFileSync(join(dir, "report-screenshots", "reports", `${id}.webp`), Buffer.from("secret"));
  const res = await app.inject({ url: `/files/reports/${id}.webp` });
  assert.equal(res.statusCode, 404);
});

test("the app trusts only known proxies, so a forwarded address the client wrote is ignored", async () => {
  const res = await app.inject({ url: "/probe/ip", remoteAddress: "100.64.0.7", headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } });
  assert.equal(res.payload, "203.0.113.9");
});
