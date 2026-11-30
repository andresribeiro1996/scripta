import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSqliteSupportersRepository } from "./sqliteSupportersRepository.js";

test("deleteUserData removes only that user's gifts", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const repo = createSqliteSupportersRepository(db);
  for (const [id, userId] of [["g1", "u1"], ["g2", "u2"]] as const) {
    repo.insertGift({ id, userId, source: "stripe", externalId: `pi_${id}`, amountCents: 500, currency: "eur", createdAt: "2026-05-01T00:00:00Z" });
  }
  repo.deleteUserData("u1");
  assert.deepEqual((db.prepare("SELECT user_id FROM gifts").all() as Array<{ user_id: string }>).map((r) => r.user_id), ["u2"]);
});

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  return { db, repo: createSqliteSupportersRepository(db) };
}

const gift = { id: "g1", userId: "u1", source: "stripe", externalId: "pi_1", amountCents: 500, currency: "eur", createdAt: "2026-05-01T00:00:00Z" } as const;

test("a gift inserted after its revocation is stored revoked", () => {
  const { db, repo } = setup();
  repo.revoke("stripe", "pi_1", "2026-05-02T00:00:00Z");
  assert.equal(repo.insertGift(gift), true);
  assert.equal(repo.latestLiveGiftAt("u1"), null);
  assert.equal((db.prepare("SELECT revoked_at FROM gifts").get() as { revoked_at: string }).revoked_at, "2026-05-02T00:00:00Z");
});

test("revoking twice keeps the first time", () => {
  const { db, repo } = setup();
  repo.revoke("stripe", "pi_1", "2026-05-02T00:00:00Z");
  repo.revoke("stripe", "pi_1", "2026-05-09T00:00:00Z");
  assert.equal((db.prepare("SELECT revoked_at FROM revocations").get() as { revoked_at: string }).revoked_at, "2026-05-02T00:00:00Z");
});

test("deleteUserData removes that user's revocations", () => {
  const { db, repo } = setup();
  repo.insertGift(gift);
  repo.revoke("stripe", "pi_1", "2026-05-02T00:00:00Z");
  repo.revoke("stripe", "pi_other", "2026-05-02T00:00:00Z");
  repo.deleteUserData("u1");
  assert.deepEqual((db.prepare("SELECT external_id FROM revocations").all() as Array<{ external_id: string }>).map((r) => r.external_id), ["pi_other"]);
});

test("revoking an existing gift removes it from the live gifts", () => {
  const { repo } = setup();
  repo.insertGift(gift);
  repo.revoke("stripe", "pi_1", "2026-05-02T00:00:00Z");
  assert.equal(repo.latestLiveGiftAt("u1"), null);
});
