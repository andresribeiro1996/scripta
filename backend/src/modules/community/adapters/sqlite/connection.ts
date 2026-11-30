import type { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeFeedSettings, type FeedSettings } from "@scripta/shared/community";
import { env } from "../../../../config/env.js";
import { openSqlite } from "../../../../db/openSqlite.js";
import { FEED_EVENT_TYPES, FEED_WINDOW_MS } from "../../domain/feed.js";

const adapterDir = dirname(fileURLToPath(import.meta.url));

export function openCommunityDb(): DatabaseSync {
  const db = openSqlite(env.COMMUNITY_DB_PATH);
  db.exec("PRAGMA foreign_keys = ON");

  const schema = readFileSync(`${adapterDir}/schema.sql`, "utf8");
  if (tableExists(db, "feed_inbox")) db.exec(schema);
  else applySchemaAndFillInbox(db, schema);
  migrateSchema(db, schema);
  if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version < 1) {
    inTransaction(db, () => {
      db.prepare(`INSERT OR IGNORE INTO feed_inbox (viewer_id, created_at, event_id, author_id)
        SELECT f.follower_id, e.created_at, e.id, e.user_id FROM events e
        JOIN follows f ON f.followee_id = e.user_id JOIN profiles p ON p.user_id = e.user_id
        WHERE e.type = 'mural_published' AND e.ref_id = p.mural_id AND p.published = 1 AND p.show_publications = 1 AND e.created_at >= ?
      `).run(new Date(Date.now() - FEED_WINDOW_MS).toISOString());
      db.exec("PRAGMA user_version = 1");
    });
  }

  return db;
}

function tableExists(db: DatabaseSync, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

function tableColumns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function applySchemaAndFillInbox(db: DatabaseSync, schema: string): void {
  inTransaction(db, () => {
    db.exec(schema);
    db.prepare(`
      INSERT INTO feed_inbox (viewer_id, created_at, event_id, author_id)
      SELECT f.follower_id, e.created_at, e.id, e.user_id
      FROM events e JOIN follows f ON f.followee_id = e.user_id
      WHERE e.type IN (SELECT value FROM json_each(?)) AND e.created_at >= ?
    `).run(JSON.stringify(FEED_EVENT_TYPES), new Date(Date.now() - FEED_WINDOW_MS).toISOString());
  });
}

const ALL_OFF: FeedSettings = { publications: false, reading: false, votes: false, follows: false, readerGlyph: false, supporterMark: false };

export function feedSettingColumns(settings: FeedSettings) {
  return {
    $show_publications: Number(settings.publications),
    $show_reading: Number(settings.reading),
    $show_votes: Number(settings.votes),
    $show_follows: Number(settings.follows),
    $show_reader_glyph: Number(settings.readerGlyph ?? false),
    $show_supporter_mark: Number(settings.supporterMark ?? false)
  };
}

function parseFeedSettings(raw: string): FeedSettings | null {
  try {
    return normalizeFeedSettings(JSON.parse(raw));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function syncFeedSettingColumns(db: DatabaseSync): void {
  inTransaction(db, () => {
    if (!tableColumns(db, "profiles").includes("show_publications")) {
      db.exec(`
        ALTER TABLE profiles ADD COLUMN show_publications INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE profiles ADD COLUMN show_reading INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE profiles ADD COLUMN show_votes INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE profiles ADD COLUMN show_follows INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE profiles ADD COLUMN show_reader_glyph INTEGER NOT NULL DEFAULT 0;
      `);
    }
    if (!tableColumns(db, "profiles").includes("show_supporter_mark")) {
      db.exec("ALTER TABLE profiles ADD COLUMN show_supporter_mark INTEGER NOT NULL DEFAULT 0");
    }
    const reconcile = db.prepare(`
      UPDATE profiles SET
        show_publications = $show_publications,
        show_reading = $show_reading,
        show_votes = $show_votes,
        show_follows = $show_follows,
        show_reader_glyph = $show_reader_glyph,
        show_supporter_mark = $show_supporter_mark
      WHERE user_id = $user_id
        AND (show_publications, show_reading, show_votes, show_follows, show_reader_glyph, show_supporter_mark)
          IS NOT ($show_publications, $show_reading, $show_votes, $show_follows, $show_reader_glyph, $show_supporter_mark)
    `);
    for (const row of db.prepare("SELECT user_id, feed_settings FROM profiles WHERE feed_settings IS NOT NULL").all() as Array<{ user_id: string; feed_settings: string }>) {
      const parsed = parseFeedSettings(row.feed_settings);
      const changed = reconcile.run({ $user_id: row.user_id, ...feedSettingColumns(parsed ?? ALL_OFF) }).changes > 0;
      if (changed && !parsed) console.warn(`[community] feed settings of user ${row.user_id} are unreadable; all of its feed categories are switched off`);
    }
  });
}

function migrateSchema(db: DatabaseSync, schema: string): void {
  db.exec("DROP INDEX IF EXISTS idx_events_publication_ref");
  if (!tableColumns(db, "events").includes("payload")) {
    db.exec(`
      CREATE TABLE events_new (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
        ref_type TEXT NOT NULL, ref_id TEXT NOT NULL, payload TEXT, created_at TEXT NOT NULL
      );
      INSERT INTO events_new (id, user_id, type, ref_type, ref_id, payload, created_at)
        SELECT id, user_id, type, ref_type, ref_id, NULL, created_at FROM events;
      DROP TABLE events;
      ALTER TABLE events_new RENAME TO events;
    `);
    db.exec(schema);
  }
  if (!tableColumns(db, "profiles").includes("feed_settings")) {
    db.exec("ALTER TABLE profiles ADD COLUMN feed_settings TEXT");
  }
  syncFeedSettingColumns(db);
  const eventColumns = tableColumns(db, "events");
  if (!eventColumns.includes("trace_id")) db.exec("ALTER TABLE events ADD COLUMN trace_id TEXT");
  if (!eventColumns.includes("source")) db.exec("ALTER TABLE events ADD COLUMN source TEXT");
}
