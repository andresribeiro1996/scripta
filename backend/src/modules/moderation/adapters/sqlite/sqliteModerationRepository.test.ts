import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "moderation-repo-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.MODERATION_DB_PATH = join(scratch, "moderation.sqlite");

const { applyModerationMigrations } = await import("./connection.js");
const { createSqliteModerationRepository } = await import("./sqliteModerationRepository.js");
type ReportRow = import("../../domain/ports.js").ReportRow;

function repo() {
  const db = new DatabaseSync(":memory:");
  applyModerationMigrations(db);
  return createSqliteModerationRepository(db);
}

function row(overrides: Partial<ReportRow> = {}): ReportRow {
  return {
    id: "r1",
    target_type: "mural",
    target_key: "slug",
    target_id: "m1",
    owner_id: "owner",
    owner_username: "ana",
    target_title: "Mural",
    reason: "sexual",
    note: null,
    reporter_id: "u1",
    reporter_email: null,
    reporter_key_hash: "hash1",
    reporter_locale: "en",
    status: "open",
    action: null,
    action_reason: null,
    removed_images: null,
    owner_notified: null,
    created_at: "2026-12-01T00:00:00.000Z",
    resolved_at: null,
    ...overrides
  };
}

const resolution = {
  status: "actioned",
  action: "page_removed",
  action_reason: "sexual",
  removed_images: null,
  owner_notified: 1,
  resolved_at: "2026-12-02T00:00:00.000Z"
} as const;

test("insertIfNew rejects a second open report from the same key on the same target, accepts it after resolve", () => {
  const r = repo();
  assert.equal(r.insertIfNew(row()), true);
  assert.equal(r.insertIfNew(row({ id: "r2" })), false);
  assert.equal(r.insertIfNew(row({ id: "r3", reporter_key_hash: "hash2" })), true);
  r.resolve(["r1"], resolution);
  assert.equal(r.find("r1")?.reporter_key_hash, null);
  assert.equal(r.insertIfNew(row({ id: "r4" })), true);
});

test("forgetReporter nulls reporter_id and keeps owner_username", () => {
  const r = repo();
  r.insertIfNew(row());
  r.forgetReporter("u1");
  const found = r.find("r1");
  assert.equal(found?.reporter_id, null);
  assert.equal(found?.owner_username, "ana");
});

test("listOpen excludes resolved rows, newest first", () => {
  const r = repo();
  r.insertIfNew(row({ id: "a", reporter_key_hash: "h1", created_at: "2026-12-01T00:00:00.000Z" }));
  r.insertIfNew(row({ id: "b", reporter_key_hash: "h2", created_at: "2026-12-02T00:00:00.000Z" }));
  r.insertIfNew(row({ id: "c", reporter_key_hash: "h3", created_at: "2026-12-03T00:00:00.000Z" }));
  r.resolve(["c"], resolution);
  assert.deepEqual(r.listOpen().map((x) => x.id), ["b", "a"]);
  assert.deepEqual(r.openForTarget("mural", "m1").map((x) => x.id), ["b", "a"]);
});

test("insertIfNew throws on an invalid reason instead of reporting a duplicate", () => {
  const r = repo();
  assert.throws(() => r.insertIfNew(row({ reason: "spam" as ReportRow["reason"] })), /CHECK/);
  assert.throws(() => r.insertIfNew(row({ target_title: null as unknown as string })), /NOT NULL/);
  r.insertIfNew(row());
  assert.throws(() => r.insertIfNew(row({ reporter_key_hash: "other" })), /UNIQUE|PRIMARY/);
});
