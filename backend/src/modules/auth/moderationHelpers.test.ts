import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "moderation-helpers-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.R2_IMAGES_BUCKET = "";
process.env.ADMIN_USER_ID = "admin";

const { openAuthDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteAuthRepository } = await import("./adapters/sqlite/sqliteAuthRepository.js");
const { isAdminUser, getUserContact, adminRemoveAvatar, resolvePublicReaderProfile } = await import("./index.js");
const { setAvatarUrlFor } = await import("./publicProfile.js");

const repo = createSqliteAuthRepository(openAuthDb());
const pt = repo.createUser({ email: "pt@example.com", username: "leitora", passwordHash: null, googleId: null });
repo.setAppearance(pt.id, { locale: "pt-PT" });
const plain = repo.createUser({ email: "en@example.com", username: null, passwordHash: null, googleId: null });
const withAvatar = repo.createUser({ email: "av@example.com", username: "avatar", passwordHash: null, googleId: null });
repo.setAvatarId(withAvatar.id, "0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e");
setAvatarUrlFor((id) => `https://images.test/avatars/${id}.webp`);

test("isAdminUser matches only a non-empty ADMIN_USER_ID", () => {
  assert.equal(isAdminUser("admin"), true);
  assert.equal(isAdminUser("someone"), false);
});

test("getUserContact returns email, locale and username", () => {
  assert.deepEqual(getUserContact(pt.id), { email: "pt@example.com", locale: "pt-PT", username: "leitora" });
  assert.deepEqual(getUserContact(plain.id), { email: "en@example.com", locale: "en", username: null });
  assert.equal(getUserContact("missing"), undefined);
});

test("adminRemoveAvatar clears avatar_id and deletes the blob", async () => {
  assert.equal(resolvePublicReaderProfile(withAvatar.id)?.avatarUrl, "https://images.test/avatars/0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e.webp");
  const stale = await adminRemoveAvatar(withAvatar.id);
  assert.equal(stale?.length, 2);
  assert.ok(stale?.some((url) => url.endsWith("/auth/avatar/0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e/file")));
  assert.equal(resolvePublicReaderProfile(withAvatar.id)?.avatarUrl, null);
  assert.equal(await adminRemoveAvatar(withAvatar.id), undefined);
});
