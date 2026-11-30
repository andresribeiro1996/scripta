import type { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../../../config/env.js";
import { openSqlite } from "../../../../db/openSqlite.js";

const adapterDir = dirname(fileURLToPath(import.meta.url));

export function openSupportersDb(): DatabaseSync {
  const db = openSqlite(env.SUPPORTERS_DB_PATH);
  db.exec(readFileSync(`${adapterDir}/schema.sql`, "utf8"));
  return db;
}
