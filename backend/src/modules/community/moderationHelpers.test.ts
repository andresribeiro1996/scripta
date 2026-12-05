import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "moderation-helpers-"));
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratch, "gallery.sqlite");
process.env.COMMUNITY_DB_PATH = join(scratch, "community.sqlite");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);

const { openCommunityDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteCommunityRepository } = await import("./adapters/sqlite/sqliteCommunityRepository.js");
const { createSqliteEngagementRepository } = await import("./adapters/sqlite/sqliteEngagementRepository.js");
const { adminDeleteComment, adminUnpublishProfile, adminUnshareCard, cardShared, findCardShareOwner, findComment, profileMuralId } = await import("./plugin.js");

const at = "2026-12-03T10:00:00.000Z";

test("adminDeleteComment removes another user's comment", () => {
  const engagement = createSqliteEngagementRepository(openCommunityDb());
  engagement.insertComment({ id: "c1", event_id: "e1", user_id: "author", text: "hello", created_at: at });
  assert.deepEqual(findComment("c1"), { id: "c1", authorId: "author", text: "hello" });
  assert.equal(adminDeleteComment("c1"), true);
  assert.equal(findComment("c1"), undefined);
  assert.equal(adminDeleteComment("c1"), false);
});

test("adminUnpublishProfile hides a published profile", () => {
  const community = createSqliteCommunityRepository(openCommunityDb());
  community.upsertProfile({ user_id: "owner", published: 1, mural_id: "mural", published_at: at, updated_at: at, feed_settings: null });
  assert.equal(profileMuralId("owner"), "mural");
  adminUnpublishProfile("owner");
  assert.equal(community.getProfileRow("owner")?.published, 0);
  assert.equal(profileMuralId("owner"), null);
});

test("findCardShareOwner resolves a token, adminUnshareCard revokes it", () => {
  createSqliteCommunityRepository(openCommunityDb()).setCardShareToken("owner", "tok");
  assert.equal(findCardShareOwner("tok"), "owner");
  assert.equal(cardShared("owner"), true);
  adminUnshareCard("owner");
  assert.equal(cardShared("owner"), false);
  assert.equal(findCardShareOwner("tok"), undefined);
});
