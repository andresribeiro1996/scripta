import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";

const tempRoot = mkdtempSync(join(tmpdir(), "public-profile-"));
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);
process.env.AUTH_DB_PATH = join(tempRoot, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(tempRoot, "library.sqlite");
process.env.GALLERY_DB_PATH = join(tempRoot, "gallery.sqlite");

const { openAuthDb } = await import("./adapters/sqlite/connection.js");
const db = openAuthDb();
const insertUser = db.prepare(
  `INSERT INTO users (id, email, username, auth_version, created_at) VALUES (?, ?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
);
insertUser.run("u1", "alice@test.dev", "alice");
insertUser.run("u2", "noname@test.dev", null);
insertUser.run("u3", "bob@test.dev", "bobby");
insertUser.run("u4", "alina@test.dev", "alina");
db.prepare(`INSERT INTO users (id, email, username, auth_version, created_at) VALUES (?, ?, ?, 0, ?)`).run("u0", "first@test.dev", "first", "2020-01-01T00:00:00.000Z");

const { setAvatarUrlFor, getUserTheme, resolvePublicReaderProfile, resolvePublicReaderProfiles, userHasUsername, findUserIdByUsername, searchUsernameOwners, readerNumberOf, isEmailVerified } = await import("./publicProfile.js");

test("resolvePublicReaderProfile keeps its existing shape", () => {
  assert.deepEqual(resolvePublicReaderProfile("u1"), { username: "alice", avatarUrl: null });
  assert.equal(resolvePublicReaderProfile("u2"), undefined);
  assert.equal(resolvePublicReaderProfile("missing"), undefined);
});

test("batch resolution skips username-less and missing users", () => {
  const map = resolvePublicReaderProfiles(["u1", "u2", "u3", "missing"]);
  assert.equal(map.size, 2);
  assert.equal(map.get("u3")?.username, "bobby");
});

test("username existence and lookup by name", () => {
  assert.equal(userHasUsername("u1"), true);
  assert.equal(userHasUsername("u2"), false);
  assert.equal(findUserIdByUsername("alice"), "u1");
  assert.equal(findUserIdByUsername("nobody"), undefined);
});

test("username search matches substrings and escapes LIKE wildcards", () => {
  assert.deepEqual(searchUsernameOwners("ali", 10).sort(), ["u1", "u4"]);
  assert.deepEqual(searchUsernameOwners("%", 10), []);
  assert.deepEqual(searchUsernameOwners("bobby", 10), ["u3"]);
});

test("dashboard seen marker round-trips and defaults to null", async () => {
  insertUser.run("seen-user", "seen@test.dev", "seen");
  const { getDashboardSeenAt, setDashboardSeenAt } = await import("./publicProfile.js");
  assert.equal(getDashboardSeenAt("seen-user"), null);
  setDashboardSeenAt("seen-user", "2026-09-18T10:00:00.000Z");
  assert.equal(getDashboardSeenAt("seen-user"), "2026-09-18T10:00:00.000Z");
  setDashboardSeenAt("seen-user", "2026-09-18T11:00:00.000Z");
  assert.equal(getDashboardSeenAt("seen-user"), "2026-09-18T11:00:00.000Z");
  assert.equal(getDashboardSeenAt("stranger"), null);
});

test("getUserTheme resolves a concrete theme and treats system or unset as light", () => {
  const setTheme = db.prepare("UPDATE users SET theme = ? WHERE id = ?");
  setTheme.run("sepia", "u1");
  setTheme.run("system", "u3");
  assert.equal(getUserTheme("u1"), "sepia");
  assert.equal(getUserTheme("u3"), "light");
  assert.equal(getUserTheme("u2"), "light");
  assert.equal(getUserTheme("missing"), "light");
});

test("avatarUrl comes from the injected avatarUrlFor", () => {
  db.prepare("UPDATE users SET avatar_id = ? WHERE id = ?").run("av-1", "u3");
  setAvatarUrlFor((id) => `https://images.test/avatars/${id}.webp`);
  assert.equal(resolvePublicReaderProfile("u3")?.avatarUrl, "https://images.test/avatars/av-1.webp");
  assert.equal(resolvePublicReaderProfiles(["u3"]).get("u3")?.avatarUrl, "https://images.test/avatars/av-1.webp");
});

test("readerNumberOf ranks accounts by creation, ties by insertion, and knows no stranger", () => {
  assert.equal(readerNumberOf("u0"), 1);
  assert.deepEqual(["u1", "u2", "u3", "u4"].map(readerNumberOf), [2, 3, 4, 5]);
  assert.equal(readerNumberOf("missing"), undefined);
});

test("isEmailVerified reads the stored verification stamp", () => {
  insertUser.run("ev-no", "ev-no@test.dev", "evno");
  insertUser.run("ev-yes", "ev-yes@test.dev", "evyes");
  db.prepare("UPDATE users SET email_verified_at = ? WHERE id = ?").run("2026-11-30T00:00:00.000Z", "ev-yes");
  assert.equal(isEmailVerified("ev-no"), false);
  assert.equal(isEmailVerified("ev-yes"), true);
  assert.equal(isEmailVerified("missing"), false);
});
