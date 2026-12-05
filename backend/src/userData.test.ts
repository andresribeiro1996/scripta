import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "user-data-"));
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
  R2_IMAGES_BUCKET: ""
});

const { USER_DATA } = await import("./app.js");

const NO_USER_DATA = ["auth", "waitlist", "works"];

test("every backend module with per-user rows is in USER_DATA, in erase order", () => {
  assert.deepEqual(Object.keys(USER_DATA), ["gallery", "library", "socials", "supporters", "murals", "arena", "tierlists", "quizzes", "community", "reports", "moderation", "books"]);
  const modules = readdirSync(new URL("./modules/", import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !NO_USER_DATA.includes(name))
    .sort();
  assert.deepEqual(Object.keys(USER_DATA).sort(), modules);
});

test("takeover recovery revokes exactly library, socials, murals and community", () => {
  assert.deepEqual(Object.entries(USER_DATA).filter(([, owner]) => owner.revokePublic).map(([name]) => name), ["library", "socials", "murals", "community"]);
});
