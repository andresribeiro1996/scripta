import type { DatabaseSync } from "node:sqlite";
import type { SupportersRepository } from "../../domain/ports.js";

export function createSqliteSupportersRepository(db: DatabaseSync): SupportersRepository {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO gifts (id, user_id, source, external_id, amount_cents, currency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  const revoke = db.prepare("UPDATE gifts SET revoked_at = ? WHERE source = ? AND external_id = ? AND revoked_at IS NULL");
  const latest = db.prepare("SELECT MAX(created_at) AS at FROM gifts WHERE user_id = ? AND revoked_at IS NULL");
  const live = db.prepare("SELECT user_id, MAX(created_at) AS at FROM gifts WHERE revoked_at IS NULL AND created_at >= ? GROUP BY user_id");
  const erase = db.prepare("DELETE FROM gifts WHERE user_id = ?");

  return {
    insertGift: (g) => Number(insert.run(g.id, g.userId, g.source, g.externalId, g.amountCents, g.currency, g.createdAt).changes) > 0,
    revoke: (source, externalId, at) => {
      revoke.run(at, source, externalId);
    },
    latestLiveGiftAt: (userId) => (latest.get(userId) as { at: string | null }).at,
    latestGiftAtPerUser: (since) => (live.all(since) as Array<{ user_id: string; at: string }>).map((r) => ({ userId: r.user_id, at: r.at })),
    deleteUserData: (userId) => {
      erase.run(userId);
    }
  };
}
