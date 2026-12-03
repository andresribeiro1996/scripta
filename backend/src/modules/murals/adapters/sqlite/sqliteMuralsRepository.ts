// The SQLite implementation of the MuralsRepository port. Only file in
// this module that knows SQL — service.ts only ever sees the
// MuralsRepository interface this fulfills.

import type { DatabaseSync } from "node:sqlite";
import { blockReferences, rekeyBlocks } from "@scripta/shared";
import type { MuralsAdminRepository, MuralsRepository, MuralTarget } from "../../domain/ports.js";
import type { MuralFolderRow, MuralRow } from "../../domain/types.js";

function toTarget(row: MuralRow | undefined): MuralTarget | undefined {
  return row && { id: row.id, ownerId: row.user_id, name: row.name, shareToken: row.share_token };
}

export function createSqliteMuralsRepository(db: DatabaseSync): MuralsRepository & MuralsAdminRepository {
  const insertStmt = db.prepare(`
    INSERT INTO murals (id, user_id, name, theme, blocks, cover_image_id, cover_image_url, share_token, folder_id, created_at, updated_at)
    VALUES ($id, $user_id, $name, $theme, $blocks, $cover_image_id, $cover_image_url, $share_token, $folder_id, $created_at, $updated_at)
  `);
  const listStmt = db.prepare(`SELECT * FROM murals WHERE user_id = ? ORDER BY created_at DESC`);
  const getOwnedStmt = db.prepare(`SELECT * FROM murals WHERE id = ? AND user_id = ?`);
  // Full-row SET rather than a dynamic per-field statement: update()
  // below always merges the patch onto a freshly-read row first, so every
  // column already has its final value by the time this runs.
  const updateStmt = db.prepare(`
    UPDATE murals
    SET name = $name, theme = $theme, blocks = $blocks, cover_image_id = $cover_image_id, cover_image_url = $cover_image_url, folder_id = $folder_id, updated_at = $updated_at
    WHERE id = $id AND user_id = $user_id
      AND ($expected_updated_at IS NULL OR updated_at = $expected_updated_at)
  `);
  const deleteStmt = db.prepare(`DELETE FROM murals WHERE id = ? AND user_id = ?`);
  const deleteWorksStmt = db.prepare(`DELETE FROM mural_works WHERE mural_id = ?`);
  const insertWorkStmt = db.prepare(`INSERT INTO mural_works (mural_id, key, work_id) VALUES (?, ?, ?)`);
  const setShareTokenStmt = db.prepare(`UPDATE murals SET share_token = $share_token, updated_at = $updated_at WHERE id = $id AND user_id = $user_id`);
  const getByShareTokenStmt = db.prepare(`SELECT * FROM murals WHERE share_token = ?`);
  const insertFolderStmt = db.prepare(`
    INSERT INTO mural_folders (id, user_id, name, parent_id, created_at, updated_at)
    VALUES ($id, $user_id, $name, $parent_id, $created_at, $updated_at)
  `);
  const listFoldersStmt = db.prepare(`SELECT * FROM mural_folders WHERE user_id = ? ORDER BY created_at ASC`);
  const getOwnedFolderStmt = db.prepare(`SELECT * FROM mural_folders WHERE id = ? AND user_id = ?`);
  const updateFolderStmt = db.prepare(`
    UPDATE mural_folders
    SET name = $name, parent_id = $parent_id, updated_at = $updated_at
    WHERE id = $id AND user_id = $user_id
  `);
  const reparentChildFoldersStmt = db.prepare(`
    UPDATE mural_folders SET parent_id = $parent_id, updated_at = $updated_at
    WHERE parent_id = $folder_id AND user_id = $user_id
  `);
  const reparentChildMuralsStmt = db.prepare(`
    UPDATE murals SET folder_id = $folder_id, updated_at = $updated_at
    WHERE folder_id = $old_folder_id AND user_id = $user_id
  `);
  const deleteFolderStmt = db.prepare(`DELETE FROM mural_folders WHERE id = ? AND user_id = ?`);

  function setWorks(muralId: string, works: Map<string, string | null>): void {
    deleteWorksStmt.run(muralId);
    for (const [key, workId] of works) insertWorkStmt.run(muralId, key, workId);
  }

  function inTransaction<T>(write: () => T): T {
    if (db.isTransaction) return write();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = write();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    revokeShares(userId) {
      db.prepare("UPDATE murals SET share_token = NULL WHERE user_id = ?").run(userId);
    },

    deleteUserData(userId) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("DELETE FROM mural_works WHERE mural_id IN (SELECT id FROM murals WHERE user_id = ?)").run(userId);
        db.prepare("DELETE FROM murals WHERE user_id = ?").run(userId);
        db.prepare("DELETE FROM mural_folders WHERE user_id = ?").run(userId);
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
    rekeyBooks(userId, fromKeys, toKey, toWork) {
      const from = new Set(fromKeys);
      const now = new Date().toISOString();
      const update = db.prepare("UPDATE murals SET blocks = ?, updated_at = ? WHERE id = ?");
      const dropWorks = db.prepare("DELETE FROM mural_works WHERE mural_id = ? AND key IN (SELECT value FROM json_each(?))");
      const fromKeysJson = JSON.stringify(fromKeys);
      const hasWorks = db.prepare("SELECT 1 FROM mural_works WHERE mural_id = ? LIMIT 1");
      const keepWork = db.prepare(`
        INSERT INTO mural_works (mural_id, key, work_id) VALUES (?, ?, ?)
        ON CONFLICT (mural_id, key) DO UPDATE SET work_id = COALESCE(excluded.work_id, mural_works.work_id)
      `);
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of db.prepare("SELECT id, blocks FROM murals WHERE user_id = ?").all(userId) as Array<{ id: string; blocks: string }>) {
          const before = JSON.stringify(JSON.parse(row.blocks));
          const after = JSON.stringify(rekeyBlocks(JSON.parse(row.blocks), from, toKey));
          if (after === before) continue;
          update.run(after, now, row.id);
          if (!hasWorks.get(row.id)) continue;
          dropWorks.run(row.id, fromKeysJson);
          keepWork.run(row.id, toKey, toWork);
        }
        db.exec("COMMIT");
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
    listByUser(userId) {
      return listStmt.all(userId) as unknown as MuralRow[];
    },

    getOwned(id, userId) {
      return getOwnedStmt.get(id, userId) as MuralRow | undefined;
    },

    insert(row) {
      insertStmt.run({
        $id: row.id,
        $user_id: row.user_id,
        $name: row.name,
        $theme: row.theme,
        $blocks: row.blocks,
        $cover_image_id: row.cover_image_id,
        $cover_image_url: row.cover_image_url,
        $share_token: row.share_token,
        $folder_id: row.folder_id,
        $created_at: row.created_at,
        $updated_at: row.updated_at
      });
    },

    update(id, userId, patch, expectedUpdatedAt, works) {
      return inTransaction(() => {
        const existing = getOwnedStmt.get(id, userId) as MuralRow | undefined;
        if (!existing) return undefined;

        const updatedAt = new Date(Math.max(Date.now(), Date.parse(existing.updated_at) + 1)).toISOString();
        const merged: MuralRow = { ...existing, ...patch, updated_at: updatedAt };
        const result = updateStmt.run({
          $id: id,
          $user_id: userId,
          $name: merged.name,
          $theme: merged.theme,
          $blocks: merged.blocks,
          $cover_image_id: merged.cover_image_id,
          $cover_image_url: merged.cover_image_url,
          $folder_id: merged.folder_id,
          $updated_at: updatedAt,
          $expected_updated_at: expectedUpdatedAt ?? null
        });
        if (result.changes === 0) return undefined;
        if (works) setWorks(id, works);
        return merged;
      });
    },

    delete(id, userId) {
      return inTransaction(() => {
        if (!getOwnedStmt.get(id, userId)) return false;
        deleteWorksStmt.run(id);
        return deleteStmt.run(id, userId).changes > 0;
      });
    },

    setShareToken(id, userId, token) {
      const existing = getOwnedStmt.get(id, userId) as MuralRow | undefined;
      if (!existing) return undefined;

      const updatedAt = new Date().toISOString();
      setShareTokenStmt.run({ $id: id, $user_id: userId, $share_token: token, $updated_at: updatedAt });
      return { ...existing, share_token: token, updated_at: updatedAt };
    },

    getByShareToken(token) {
      return getByShareTokenStmt.get(token) as MuralRow | undefined;
    },

    findByShareToken(token) {
      return toTarget(getByShareTokenStmt.get(token) as MuralRow | undefined);
    },

    findById(id) {
      return toTarget(db.prepare("SELECT * FROM murals WHERE id = ?").get(id) as MuralRow | undefined);
    },

    adminUnshare(id) {
      db.prepare("UPDATE murals SET share_token = NULL WHERE id = ?").run(id);
    },

    galleryImageIds(id) {
      const row = db.prepare("SELECT blocks, cover_image_id FROM murals WHERE id = ?").get(id) as Pick<MuralRow, "blocks" | "cover_image_id"> | undefined;
      if (!row) return [];
      const ids = new Set(blockReferences(JSON.parse(row.blocks)).imageIds);
      if (row.cover_image_id) ids.add(row.cover_image_id);
      return [...ids];
    },

    clearCoverImage(imageId) {
      db.prepare("UPDATE murals SET cover_image_id = NULL, cover_image_url = NULL WHERE cover_image_id = ?").run(imageId);
    },

    listFoldersByUser(userId) {
      return listFoldersStmt.all(userId) as unknown as MuralFolderRow[];
    },

    getOwnedFolder(id, userId) {
      return getOwnedFolderStmt.get(id, userId) as MuralFolderRow | undefined;
    },

    insertFolder(row) {
      insertFolderStmt.run({
        $id: row.id,
        $user_id: row.user_id,
        $name: row.name,
        $parent_id: row.parent_id,
        $created_at: row.created_at,
        $updated_at: row.updated_at
      });
    },

    updateFolder(id, userId, patch) {
      const existing = getOwnedFolderStmt.get(id, userId) as MuralFolderRow | undefined;
      if (!existing) return undefined;
      const updatedAt = new Date().toISOString();
      const merged: MuralFolderRow = { ...existing, ...patch, updated_at: updatedAt };
      updateFolderStmt.run({
        $id: id,
        $user_id: userId,
        $name: merged.name,
        $parent_id: merged.parent_id,
        $updated_at: updatedAt
      });
      return merged;
    },

    reparentFolderChildren(folderId, userId, parentId) {
      const updatedAt = new Date().toISOString();
      reparentChildFoldersStmt.run({ $folder_id: folderId, $user_id: userId, $parent_id: parentId, $updated_at: updatedAt });
      reparentChildMuralsStmt.run({ $old_folder_id: folderId, $user_id: userId, $folder_id: parentId, $updated_at: updatedAt });
    },

    deleteFolder(id, userId) {
      const result = deleteFolderStmt.run(id, userId);
      return result.changes > 0;
    }
  };
}
