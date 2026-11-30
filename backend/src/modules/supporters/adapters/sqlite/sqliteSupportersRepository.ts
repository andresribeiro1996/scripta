import type { DatabaseSync } from "node:sqlite";
import type { SupportersRepository } from "../../domain/ports.js";

export function createSqliteSupportersRepository(db: DatabaseSync): SupportersRepository {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO gifts (id, user_id, source, external_id, amount_cents, currency, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT revoked_at FROM revocations WHERE source = ? AND external_id = ?))"
  );
  const recordRevocation = db.prepare("INSERT OR IGNORE INTO revocations (source, external_id, revoked_at) VALUES (?, ?, ?)");
  const revoke = db.prepare("UPDATE gifts SET revoked_at = ? WHERE source = ? AND external_id = ? AND revoked_at IS NULL");
  const latest = db.prepare("SELECT MAX(created_at) AS at FROM gifts WHERE user_id = ? AND revoked_at IS NULL");
  const live = db.prepare("SELECT user_id, MAX(created_at) AS at FROM gifts WHERE revoked_at IS NULL AND created_at >= ? GROUP BY user_id");
  const eraseRevocations = db.prepare(
    "DELETE FROM revocations WHERE EXISTS (SELECT 1 FROM gifts WHERE gifts.user_id = ? AND gifts.source = revocations.source AND gifts.external_id = revocations.external_id)"
  );
  const erase = db.prepare("DELETE FROM gifts WHERE user_id = ?");

  return {
    insertGift: (g) => Number(insert.run(g.id, g.userId, g.source, g.externalId, g.amountCents, g.currency, g.createdAt, g.source, g.externalId).changes) > 0,
    revoke: (source, externalId, at) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        recordRevocation.run(source, externalId, at);
        revoke.run(at, source, externalId);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
    latestLiveGiftAt: (userId) => (latest.get(userId) as { at: string | null }).at,
    latestGiftAtPerUser: (since) => (live.all(since) as Array<{ user_id: string; at: string }>).map((r) => ({ userId: r.user_id, at: r.at })),
    deleteUserData: (userId) => {
      db.exec("BEGIN IMMEDIATE");
      try {
        eraseRevocations.run(userId);
        erase.run(userId);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }
  };
}
