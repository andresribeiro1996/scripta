import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const scratch = mkdtempSync(join(tmpdir(), "socials-repo-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { env } = await import("../../../../config/env.js");
const { openSocialsDb } = await import("./connection.js");
const { createSqliteSocialsRepository } = await import("./sqliteSocialsRepository.js");
const { createSocialsService } = await import("../../service.js");

function freshRepo(name: string) {
  (env as { SOCIALS_DB_PATH: string }).SOCIALS_DB_PATH = join(scratch, `${name}.sqlite`);
  const db = openSocialsDb();
  return { db, repo: createSqliteSocialsRepository(db) };
}

const connection = {
  userId: "u1",
  provider: "x" as const,
  handle: "reader",
  providerAccountId: "acc",
  accessTokenEnc: "old-access",
  refreshTokenEnc: "old-refresh",
  expiresAt: "2026-01-01T00:00:00.000Z"
};

test("updateTokens replaces tokens and expiry, keeps handle and connected_at", () => {
  const { repo } = freshRepo("update");
  const before = repo.upsertConnection(connection);
  repo.updateTokens("u1", "x", { accessTokenEnc: "new-access", refreshTokenEnc: "new-refresh", expiresAt: "2027-01-01T00:00:00.000Z" }, before.connected_at);
  const after = repo.getConnection("u1", "x")!;
  assert.equal(after.access_token_enc, "new-access");
  assert.equal(after.refresh_token_enc, "new-refresh");
  assert.equal(after.expires_at, "2027-01-01T00:00:00.000Z");
  assert.equal(after.handle, "reader");
  assert.equal(after.connected_at, before.connected_at);
});

test("markNeedsReconnect sets the flag; upsertConnection clears it", () => {
  const { repo } = freshRepo("flag");
  repo.upsertConnection(connection);
  repo.markNeedsReconnect("u1", "x");
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 1);
  repo.upsertConnection(connection);
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 0);
});

test("updateTokens with a null refresh token keeps the old one", () => {
  const { repo } = freshRepo("keep");
  repo.upsertConnection(connection);
  repo.updateTokens("u1", "x", { accessTokenEnc: "new-access", refreshTokenEnc: null, expiresAt: null }, repo.getConnection("u1", "x")!.connected_at);
  assert.equal(repo.getConnection("u1", "x")!.refresh_token_enc, "old-refresh");
});

test("an existing database without the column gains it, and its instagram, threads and tiktok rows start as needs_reconnect = 1", () => {
  const path = join(scratch, "legacy.sqlite");
  const legacy = new DatabaseSync(path);
  legacy.exec(`CREATE TABLE social_connections (
    user_id TEXT NOT NULL, provider TEXT NOT NULL, handle TEXT, provider_account_id TEXT,
    access_token_enc TEXT NOT NULL, refresh_token_enc TEXT, expires_at TEXT,
    connected_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (user_id, provider))`);
  legacy.exec(`INSERT INTO social_connections (user_id, provider, access_token_enc) VALUES ('u1', 'x', 'a'), ('u1', 'instagram', 'b')`);
  legacy.close();
  (env as { SOCIALS_DB_PATH: string }).SOCIALS_DB_PATH = path;
  const repo = createSqliteSocialsRepository(openSocialsDb());
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 0);
  assert.equal(repo.getConnection("u1", "instagram")!.needs_reconnect, 1);
  const reopened = createSqliteSocialsRepository(openSocialsDb());
  reopened.upsertConnection({ ...connection, provider: "instagram" });
  assert.equal(createSqliteSocialsRepository(openSocialsDb()).getConnection("u1", "instagram")!.needs_reconnect, 0);
});

test("listStatuses reports needsReconnect for an Instagram row whose expires_at has passed", () => {
  const { repo } = freshRepo("statuses");
  repo.upsertConnection({ ...connection, provider: "instagram", expiresAt: "2026-01-01T00:00:00.000Z" });
  repo.upsertConnection({ ...connection, provider: "threads", expiresAt: "2099-01-01T00:00:00.000Z" });
  repo.upsertConnection({ ...connection, provider: "x", expiresAt: "2026-01-01T00:00:00.000Z" });
  repo.markNeedsReconnect("u1", "tiktok");
  const enabled = { x: true, instagram: true, threads: true, tiktok: true, bluesky: true };
  const statuses = createSocialsService(repo, "").listStatuses("u1", enabled, new Date("2026-06-01T00:00:00.000Z"));
  const flag = (p: string) => statuses.find((s) => s.provider === p)!.needsReconnect;
  assert.equal(flag("instagram"), true);
  assert.equal(flag("threads"), false);
  assert.equal(flag("x"), false);
  assert.equal(flag("tiktok"), false);
  assert.equal(flag("bluesky"), false);
});

test("clearNeedsReconnect resets the flag", () => {
  const { repo } = freshRepo("clear");
  repo.upsertConnection(connection);
  repo.markNeedsReconnect("u1", "x");
  repo.clearNeedsReconnect("u1", "x");
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 0);
});
