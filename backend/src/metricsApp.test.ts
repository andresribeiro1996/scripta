import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "metrics-app-"));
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
  FILES_STORAGE_PATH: join(dir, "files"),
  R2_IMAGES_BUCKET: "",
  METRICS_TOKEN: "m".repeat(32)
});

const { buildApp } = await import("./app.js");

test("the real app answers a header-less scrape with 401", async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  assert.equal((await app.inject({ url: "/metrics" })).statusCode, 401);
});

test("the real app labels module routes by pattern", async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  await app.inject({ url: "/works/not-a-work" });
  const res = await app.inject({ url: "/metrics", headers: { authorization: `Bearer ${"m".repeat(32)}` } });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /route="\/works\/:id"/);
  assert.doesNotMatch(res.body, /not-a-work/);
});
