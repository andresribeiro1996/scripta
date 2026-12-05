import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { ModerationRepository, ReportRow } from "../../domain/ports.js";

const COLUMNS = [
  "id", "target_type", "target_key", "target_id", "owner_id", "owner_username", "target_title", "reason", "note",
  "reporter_id", "reporter_email", "reporter_key_hash", "reporter_locale", "status", "action", "action_reason",
  "removed_images", "owner_notified", "created_at", "resolved_at"
] as const;

export function createSqliteModerationRepository(db: DatabaseSync): ModerationRepository {
  const insertStmt = db.prepare(
    `INSERT INTO content_reports (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map((c) => `$${c}`).join(", ")})
     ON CONFLICT(reporter_key_hash, target_type, target_id) WHERE status = 'open' DO NOTHING`
  );
  const listOpenStmt = db.prepare(`SELECT * FROM content_reports WHERE status = 'open' ORDER BY created_at DESC, id DESC`);
  const findStmt = db.prepare(`SELECT * FROM content_reports WHERE id = $id`);
  const openForTargetStmt = db.prepare(
    `SELECT * FROM content_reports WHERE status = 'open' AND target_type = $type AND target_id = $target_id ORDER BY created_at DESC, id DESC`
  );
  const resolveStmt = db.prepare(`
    UPDATE content_reports
    SET status = $status, action = $action, action_reason = $action_reason, removed_images = $removed_images,
        owner_notified = $owner_notified, resolved_at = $resolved_at, reporter_key_hash = NULL
    WHERE id = $id
  `);
  const ownerNotifiedStmt = db.prepare(`UPDATE content_reports SET owner_notified = $owner_notified WHERE id = $id`);
  const forgetStmt = db.prepare(`UPDATE content_reports SET reporter_id = NULL WHERE reporter_id = $user_id`);

  return {
    insertIfNew(row) {
      const params: Record<string, SQLInputValue> = {};
      for (const column of COLUMNS) params[`$${column}`] = row[column];
      return Number(insertStmt.run(params).changes) > 0;
    },
    listOpen() {
      return listOpenStmt.all() as unknown as ReportRow[];
    },
    find(id) {
      return findStmt.get({ $id: id }) as unknown as ReportRow | undefined;
    },
    openForTarget(type, targetId) {
      return openForTargetStmt.all({ $type: type, $target_id: targetId }) as unknown as ReportRow[];
    },
    resolve(ids, fields) {
      db.exec("BEGIN");
      try {
        for (const id of ids) {
          resolveStmt.run({
            $id: id,
            $status: fields.status,
            $action: fields.action,
            $action_reason: fields.action_reason,
            $removed_images: fields.removed_images,
            $owner_notified: fields.owner_notified,
            $resolved_at: fields.resolved_at
          });
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    setOwnerNotified(ids, notified) {
      for (const id of ids) ownerNotifiedStmt.run({ $id: id, $owner_notified: notified });
    },
    forgetReporter(userId) {
      forgetStmt.run({ $user_id: userId });
    }
  };
}
