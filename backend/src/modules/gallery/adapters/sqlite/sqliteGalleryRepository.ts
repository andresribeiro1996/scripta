// The SQLite implementation of the GalleryRepository port. Only file in
// this module that knows SQL — service.ts only ever sees the
// GalleryRepository interface this fulfills.

import type { DatabaseSync } from "node:sqlite";
import type { GalleryRepository } from "../../domain/ports.js";
import type { GalleryImageRow } from "../../domain/types.js";

export function createSqliteGalleryRepository(db: DatabaseSync): GalleryRepository {
  const insertStmt = db.prepare(`
    INSERT INTO gallery_images (id, user_id, filename, mime_type, extension, width, height, byte_size, created_at)
    VALUES ($id, $user_id, $filename, $mime_type, $extension, $width, $height, $byte_size, $created_at)
  `);
  const listStmt = db.prepare(`SELECT * FROM gallery_images WHERE user_id = ? ORDER BY created_at DESC`);
  const getOwnedStmt = db.prepare(`SELECT * FROM gallery_images WHERE id = ? AND user_id = ?`);
  const deleteStmt = db.prepare(`DELETE FROM gallery_images WHERE id = ? AND user_id = ?`);
  const totalBytesStmt = db.prepare(`SELECT COALESCE(SUM(byte_size), 0) AS total FROM gallery_images WHERE user_id = ?`);

  return {
    deleteUserData(userId) {
      db.prepare("DELETE FROM gallery_images WHERE user_id = ?").run(userId);
    },
    listImages(userId) {
      return listStmt.all(userId) as unknown as GalleryImageRow[];
    },

    insertImage(row) {
      insertStmt.run({
        $id: row.id,
        $user_id: row.user_id,
        $filename: row.filename,
        $mime_type: row.mime_type,
        $extension: row.extension,
        $width: row.width,
        $height: row.height,
        $byte_size: row.byte_size,
        $created_at: row.created_at
      });
    },

    getOwnedImage(id, userId) {
      return getOwnedStmt.get(id, userId) as GalleryImageRow | undefined;
    },

    deleteImage(id, userId) {
      const result = deleteStmt.run(id, userId);
      return result.changes > 0;
    },

    ownerOf(id) {
      return (db.prepare("SELECT user_id FROM gallery_images WHERE id = ?").get(id) as { user_id: string } | undefined)?.user_id;
    },

    existingIds(ids) {
      if (ids.length === 0) return new Set();
      const rows = db.prepare("SELECT id FROM gallery_images WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) as Array<{ id: string }>;
      return new Set(rows.map((row) => row.id));
    },

    deleteAnyImage(id) {
      return db.prepare("DELETE FROM gallery_images WHERE id = ?").run(id).changes > 0;
    },

    totalBytesForUser(userId) {
      const row = totalBytesStmt.get(userId) as { total: number };
      return row.total;
    }
  };
}
