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
