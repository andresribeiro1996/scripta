import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSqliteSupportersRepository } from "./adapters/sqlite/sqliteSupportersRepository.js";
import { supporterUntil } from "./domain/supporterUntil.js";
import { createSupportersService } from "./service.js";

function setup(nowIso = "2026-11-29T12:00:00Z") {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./adapters/sqlite/schema.sql", import.meta.url), "utf8"));
  const state = { now: new Date(nowIso) };
  const service = createSupportersService(createSqliteSupportersRepository(db), () => state.now);
  const gift = (userId: string, externalId: string, at: string) => {
    state.now = new Date(at);
    const recorded = service.recordGift({ userId, source: "stripe", externalId, amountCents: 500, currency: "eur" });
    state.now = new Date(nowIso);
    return recorded;
  };
  return { db, service, gift };
}

test("supporterUntil adds a year and is null when absent or past", () => {
  assert.equal(supporterUntil("2026-11-29T10:00:00.000Z", new Date("2026-12-01T00:00:00Z")), "2027-11-29T10:00:00.000Z");
  assert.equal(supporterUntil(null, new Date("2026-12-01T00:00:00Z")), null);
});

test("a gift older than a year no longer counts", () => {
  const { service, gift } = setup();
  gift("u1", "pi_old", "2025-06-01T00:00:00Z");
  assert.equal(service.status("u1").supporterUntil, null);
});

test("recording the same external id twice stores one row", () => {
  const { db, service } = setup();
  const input = { userId: "u1", source: "stripe", externalId: "pi_1", amountCents: 300, currency: "eur" } as const;
  assert.equal(service.recordGift(input), true);
  assert.equal(service.recordGift(input), false);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM gifts").get() as { n: number }).n, 1);
});

test("revoking the latest gift falls back to the earlier one, revoking all gives null", () => {
  const { service, gift } = setup();
  gift("u1", "pi_jan", "2026-01-10T00:00:00Z");
  gift("u1", "pi_jun", "2026-06-10T00:00:00Z");
  assert.equal(service.status("u1").supporterUntil, "2027-06-10T00:00:00.000Z");
  service.revokeGift("stripe", "pi_jun");
  assert.equal(service.status("u1").supporterUntil, "2027-01-10T00:00:00.000Z");
  service.revokeGift("stripe", "pi_jan");
  assert.equal(service.status("u1").supporterUntil, null);
});

test("revoking the older gift keeps the later date", () => {
  const { service, gift } = setup();
  gift("u1", "pi_jan", "2026-01-10T00:00:00Z");
  gift("u1", "pi_jun", "2026-06-10T00:00:00Z");
  service.revokeGift("stripe", "pi_jan");
  assert.equal(service.status("u1").supporterUntil, "2027-06-10T00:00:00.000Z");
});

test("currentSupporterIds includes live gifts only", () => {
  const { service, gift } = setup();
  gift("in", "pi_in", "2025-12-01T00:00:00Z");
  gift("out", "pi_out", "2025-11-28T00:00:00Z");
  gift("revoked", "pi_rev", "2026-05-01T00:00:00Z");
  service.revokeGift("stripe", "pi_rev");
  assert.deepEqual([...service.currentSupporterIds()], ["in"]);
});

test("currentSupporterIds agrees with supporterUntil on a leap day", () => {
  const { service, gift } = setup("2028-02-29T12:00:00Z");
  gift("live", "pi_live", "2027-03-01T00:00:00Z");
  gift("dead", "pi_dead", "2027-02-28T23:00:00Z");
  assert.notEqual(service.status("live").supporterUntil, null);
  assert.deepEqual([...service.currentSupporterIds()], ["live"]);
});

test("recordGift keeps an explicit createdAt", () => {
  const { service } = setup();
  service.recordGift({ userId: "u1", source: "stripe", externalId: "pi_late", amountCents: 500, currency: "eur", createdAt: "2026-06-01T00:00:00.000Z" });
  assert.equal(service.status("u1").supporterUntil, "2027-06-01T00:00:00.000Z");
});
