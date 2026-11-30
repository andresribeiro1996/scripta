import type { DatabaseSync } from "node:sqlite";
import type { ReportRow, ReportsRepository } from "../../domain/ports.js";

interface Row {
  id: string;
  user_id: string;
  username: string | null;
  email: string;
  message: string;
  kind: ReportRow["kind"];
  platform: ReportRow["platform"];
  os: string | null;
  runtime_version: string | null;
  update_id: string | null;
  web_commit: string | null;
  screenshot_key: string | null;
  created_at: string;
  done_at: string | null;
}

function toRow(row: Row): ReportRow {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    email: row.email,
    message: row.message,
    kind: row.kind,
    platform: row.platform,
    os: row.os,
    runtimeVersion: row.runtime_version,
    updateId: row.update_id,
    webCommit: row.web_commit,
    screenshotKey: row.screenshot_key,
    createdAt: row.created_at,
    doneAt: row.done_at
  };
}

export function createSqliteReportsRepository(db: DatabaseSync): ReportsRepository {
  const insertStmt = db.prepare(`
    INSERT INTO bug_reports (id, user_id, username, email, message, kind, platform, os, runtime_version, update_id, web_commit, screenshot_key, created_at, done_at)
    VALUES ($id, $user_id, $username, $email, $message, $kind, $platform, $os, $runtime_version, $update_id, $web_commit, $screenshot_key, $created_at, $done_at)
  `);
  const listStmt = db.prepare(`SELECT * FROM bug_reports ORDER BY created_at DESC, id DESC`);
  const findStmt = db.prepare(`SELECT * FROM bug_reports WHERE id = $id`);
  const setDoneStmt = db.prepare(`UPDATE bug_reports SET done_at = $done_at WHERE id = $id`);
  const keysStmt = db.prepare(`SELECT screenshot_key FROM bug_reports WHERE user_id = $user_id AND screenshot_key IS NOT NULL`);
  const deleteStmt = db.prepare(`DELETE FROM bug_reports WHERE user_id = $user_id`);

  function find(id: string): ReportRow | null {
    const row = findStmt.get({ $id: id }) as Row | undefined;
    return row ? toRow(row) : null;
  }

  return {
    insert(row) {
      insertStmt.run({
        $id: row.id,
        $user_id: row.userId,
        $username: row.username,
        $email: row.email,
        $message: row.message,
        $kind: row.kind,
        $platform: row.platform,
        $os: row.os,
        $runtime_version: row.runtimeVersion,
        $update_id: row.updateId,
        $web_commit: row.webCommit,
        $screenshot_key: row.screenshotKey,
        $created_at: row.createdAt,
        $done_at: row.doneAt
      });
    },
    list() {
      return (listStmt.all() as unknown as Row[]).map(toRow);
    },
    find,
    setDone(id, doneAt) {
      if (Number(setDoneStmt.run({ $id: id, $done_at: doneAt }).changes) === 0) return null;
      return find(id);
    },
    screenshotKeysFor(userId) {
      return (keysStmt.all({ $user_id: userId }) as { screenshot_key: string }[]).map((row) => row.screenshot_key);
    },
    deleteForUser(userId) {
      deleteStmt.run({ $user_id: userId });
    }
  };
}
