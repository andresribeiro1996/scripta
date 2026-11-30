import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "verify-to-share-"));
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

const { buildApp, revokePublicShares } = await import("./app.js");
const { openAuthDb } = await import("./modules/auth/adapters/sqlite/connection.js");
const { openSocialsDb } = await import("./modules/socials/adapters/sqlite/connection.js");
const { createSqliteSocialsRepository } = await import("./modules/socials/adapters/sqlite/sqliteSocialsRepository.js");

test("every share and connect route refuses an unverified account until its email is verified", async (t) => {
  const app = buildApp();
  t.after(() => app.close());

  const signup = await app.inject({
    method: "POST",
    url: "/auth/signup",
    payload: { email: "reader@example.test", username: "reader_one", password: "password-123" }
  });
  assert.equal(signup.statusCode, 201);
  const authorization = `Bearer ${signup.json().accessToken}`;
  const headers = { authorization };

  const mural = await app.inject({ method: "POST", url: "/murals", headers, payload: { name: "Mine" } });
  assert.equal(mural.statusCode, 201);
  const otherMural = await app.inject({ method: "POST", url: "/murals", headers, payload: { name: "Other" } });
  assert.equal(otherMural.statusCode, 201);
  const library = await app.inject({ method: "PUT", url: "/library", headers, payload: { data: { books: [{ Title: "First" }] } } });
  assert.equal(library.statusCode, 200);

  const refused = [
    await app.inject({ method: "POST", url: "/community/card/share", headers }),
    await app.inject({ method: "PUT", url: "/community/profile/publish", headers, payload: {} }),
    await app.inject({ method: "POST", url: "/socials/bluesky/connect", headers, payload: { handle: "a.bsky.social", appPassword: "x" } }),
    await app.inject({ method: "POST", url: `/murals/${mural.json().id}/share`, headers }),
    await app.inject({ method: "POST", url: "/library/share", headers }),
    await app.inject({ method: "PUT", url: "/community/profile/feed-settings", headers, payload: { publications: true, reading: true, votes: true, follows: true } })
  ];
  for (const response of refused) {
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().code, "email_unverified");
  }

  const unpublish = await app.inject({ method: "DELETE", url: "/community/profile/publish", headers });
  assert.notEqual(unpublish.statusCode, 403);

  const setVerified = (at: string | null) => {
    const db = openAuthDb();
    db.prepare("UPDATE users SET email_verified_at = ? WHERE email = ?").run(at, "reader@example.test");
    db.close();
  };
  setVerified(new Date().toISOString());

  const shared = await app.inject({ method: "POST", url: "/community/card/share", headers });
  assert.equal(shared.statusCode, 200);
  const published = await app.inject({ method: "PUT", url: "/community/profile/publish", headers, payload: { muralId: mural.json().id } });
  assert.equal(published.statusCode, 200);

  setVerified(null);
  const swapped = await app.inject({ method: "PUT", url: "/community/profile/mural", headers, payload: { muralId: otherMural.json().id } });
  assert.equal(swapped.statusCode, 403);
  assert.equal(swapped.json().code, "email_unverified");
});

test("revoking a claimed account's public shares also removes its social connections", async (t) => {
  const app = buildApp();
  t.after(() => app.close());
  await app.ready();
  const socials = createSqliteSocialsRepository(openSocialsDb());
  for (const userId of ["claimed", "other"]) {
    socials.upsertConnection({ userId, provider: "bluesky", handle: "h", providerAccountId: null, accessTokenEnc: "enc", refreshTokenEnc: null, expiresAt: null });
  }
  revokePublicShares("claimed");
  assert.deepEqual(socials.listConnections("claimed"), []);
  assert.equal(socials.listConnections("other").length, 1);
});
