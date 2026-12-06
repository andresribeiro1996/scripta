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
const { setAvatarUrlFor, rememberRequestLocale, findSavedLocale } = await import("./publicProfile.js");
const { createObjectStore } = await import("../../storage/createObjectStore.js");

const repo = createSqliteAuthRepository(openAuthDb());
const pt = repo.createUser({ email: "pt@example.com", username: "leitora", passwordHash: null, googleId: null });
repo.setAppearance(pt.id, { locale: "pt-PT" });
const plain = repo.createUser({ email: "en@example.com", username: null, passwordHash: null, googleId: null });
const withAvatar = repo.createUser({ email: "av@example.com", username: "avatar", passwordHash: null, googleId: null });
const AVATAR = "0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e";
repo.setAvatarId(withAvatar.id, AVATAR);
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

test("the last request locale fills in for an unset pick and never overrides one", () => {
  assert.equal(findSavedLocale(plain.id), null);
  rememberRequestLocale(plain.id, "pt-PT");
  assert.equal(getUserContact(plain.id)?.locale, "pt-PT");
  rememberRequestLocale(plain.id, "en");
  assert.equal(getUserContact(plain.id)?.locale, "en");
  rememberRequestLocale(pt.id, "en");
  assert.equal(getUserContact(pt.id)?.locale, "pt-PT");
});

test("adminRemoveAvatar clears avatar_id and deletes the blob", async () => {
  assert.equal(resolvePublicReaderProfile(withAvatar.id)?.avatarUrl, "https://images.test/avatars/0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e.webp");
  const stale = await adminRemoveAvatar(withAvatar.id, AVATAR);
  assert.equal(stale?.length, 2);
  assert.ok(stale?.some((url) => url.endsWith("/auth/avatar/0b6f2a0e-5c1d-4a52-9d57-3f0a1c2b4d5e/file")));
  assert.equal(resolvePublicReaderProfile(withAvatar.id)?.avatarUrl, null);
  assert.equal(await adminRemoveAvatar(withAvatar.id, AVATAR), undefined);
});

test("adminRemoveAvatar keeps avatar_id when the blob delete fails, so it can be retried", async () => {
  const keep = repo.createUser({ email: "keep@example.com", username: "keeper", passwordHash: null, googleId: null });
  const id = "1c7f3b1e-6d2e-4b63-8e68-4a1b2c3d4e5f";
  repo.setAvatarId(keep.id, id);
  const store = createObjectStore();
  const original = store.delete;
  store.delete = async () => {
    throw new Error("r2 down");
  };
  try {
    await assert.rejects(adminRemoveAvatar(keep.id, id), /r2 down/);
  } finally {
    store.delete = original;
  }
  assert.equal(repo.findUserById(keep.id)?.avatar_id, id);
  assert.ok(await adminRemoveAvatar(keep.id, id));
});

test("adminRemoveAvatar does nothing when the current avatar is not the expected one", async () => {
  const other = repo.createUser({ email: "other@example.com", username: "other", passwordHash: null, googleId: null });
  repo.setAvatarId(other.id, "2d8f4c2f-7e3f-4c74-9f79-5b2c3d4e5f60");
  assert.equal(await adminRemoveAvatar(other.id, "3e9f5d30-8f40-4d85-8f8a-6c3d4e5f6071"), undefined);
  assert.equal(repo.findUserById(other.id)?.avatar_id, "2d8f4c2f-7e3f-4c74-9f79-5b2c3d4e5f60");
});

test("adminRemoveAvatar does not clear an avatar uploaded while the blob delete was pending", async () => {
  const racer = repo.createUser({ email: "race@example.com", username: "racer", passwordHash: null, googleId: null });
  const oldId = "4f0a6e41-9a51-4e96-9a9b-7d4e5f607182";
  const newId = "5a1b7f52-ab62-4fa7-8bab-8e5f60718293";
  repo.setAvatarId(racer.id, oldId);
  const store = createObjectStore();
  const original = store.delete;
  store.delete = async () => {
    repo.setAvatarId(racer.id, newId);
  };
  try {
    await adminRemoveAvatar(racer.id, oldId);
  } finally {
    store.delete = original;
  }
  assert.equal(repo.findUserById(racer.id)?.avatar_id, newId);
});
