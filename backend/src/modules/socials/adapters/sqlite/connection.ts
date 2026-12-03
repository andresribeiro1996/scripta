import type { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../../../config/env.js";
import { openSqlite } from "../../../../db/openSqlite.js";

const adapterDir = dirname(fileURLToPath(import.meta.url));

export function openSocialsDb(): DatabaseSync {
  const db = openSqlite(env.SOCIALS_DB_PATH);

  const schema = readFileSync(`${adapterDir}/schema.sql`, "utf8");
  db.exec(schema);

  const columns = db.prepare("PRAGMA table_info(social_connections)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "needs_reconnect")) {
    db.exec("ALTER TABLE social_connections ADD COLUMN needs_reconnect INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE social_connections SET needs_reconnect = 1 WHERE provider IN ('instagram','threads','tiktok')");
  }

  return db;
}
