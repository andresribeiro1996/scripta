import type { DatabaseSync } from "node:sqlite";
import { utcDay } from "./typesafe.js";

export const CATALOG_ROWS_PER_DAY = 10_000;
export const EXTERNAL_SEARCHES_PER_DAY = 100;
export const EXTERNAL_DETAILS_PER_DAY = 300;

export type UserQuotaKind = "catalog-rows" | "external-search" | "external-details";

export function createUserDailyQuota(db: DatabaseSync, kind: UserQuotaKind, limit: number, now: () => Date = () => new Date()): { take(userId: string): boolean } {
  const takeStmt = db.prepare(`
    INSERT INTO user_daily_quota (user_id, kind, day, used) VALUES (?, ?, ?, 1)
    ON CONFLICT (user_id, kind, day) DO UPDATE SET used = used + 1 WHERE used < ?
  `);
  return {
    take(userId) {
      return Number(takeStmt.run(userId, kind, utcDay(now().getTime()), limit).changes) > 0;
    }
  };
}
