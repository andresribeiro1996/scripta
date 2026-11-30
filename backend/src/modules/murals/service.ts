// Business logic for the murals module. Depends only on the
// MuralsRepository port, not on SQLite — same reasoning as every other
// module's service.ts.

import { randomUUID } from "node:crypto";
import { dropRetiredBlocks, muralThemeId } from "@scripta/shared";
import type { Mural as WireMural, MuralBlock } from "@scripta/shared";
import { EmailUnverifiedError } from "../../emailUnverified.js";
import { FolderCycleError, InvalidFolderReferenceError, MuralConflictError, MuralNameTooLongError } from "./domain/errors.js";
import type { ThemeId } from "@scripta/shared/themes";
import type { MuralsRepository } from "./domain/ports.js";
import type { MuralFolder, MuralFolderRow, MuralRow } from "./domain/types.js";

const MAX_NAME_LENGTH = 200;

function toMural(row: MuralRow, publicUrlFor: (token: string) => string): WireMural {
  return {
    id: row.id,
    name: row.name,
    theme: muralThemeId(row.theme),
    blocks: dropRetiredBlocks(JSON.parse(row.blocks) as MuralBlock[]),
    coverImageId: row.cover_image_id,
    coverImageUrl: row.cover_image_url,
    shareToken: row.share_token,
    shareUrl: row.share_token ? publicUrlFor(row.share_token) : null,
    folderId: row.folder_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toFolder(row: MuralFolderRow): MuralFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export interface MuralsService {
  listMurals(userId: string): WireMural[];
  /** `theme` omitted (older clients) falls back to the owner's account theme. */
  createMural(userId: string, name: string, folderId?: string | null, theme?: ThemeId): WireMural;
  /** undefined if no mural with that id is owned by userId — a
   *  caller-facing 404, not a server error. */
  getMural(userId: string, id: string): WireMural | undefined;
  /** Partial merge onto the existing row — only the keys present in
   *  `patch` change. undefined if not owned. */
  updateMural(userId: string, id: string, patch: { name?: string; theme?: ThemeId; blocks?: unknown[]; folderId?: string | null; updatedAt?: string }, resolveWorks?: (blocks: unknown[]) => Map<string, string | null>): WireMural | undefined;
  /** Returns false if no mural with that id was owned by userId — same
   *  convention as modules/gallery/service.ts's deleteImage. */
  deleteMural(userId: string, id: string): boolean;
  /** undefined if not owned. */
  setCover(userId: string, id: string, imageId: string | null, url: string | null): WireMural | undefined;
  /** undefined if not owned. */
  clearCover(userId: string, id: string): WireMural | undefined;
  /** Idempotent: a mural that's already shared keeps its existing token
   *  rather than minting a new one, so a re-opened share modal (or a
   *  retried request) never invalidates a link someone already has.
   *  undefined if not owned. */
  share(userId: string, id: string, emailVerified: boolean): WireMural | undefined;
  /** undefined if not owned. */
  unshare(userId: string, id: string): WireMural | undefined;
  listFolders(userId: string): MuralFolder[];
  createFolder(userId: string, name: string, parentId?: string | null): MuralFolder;
  renameFolder(userId: string, id: string, name: string): MuralFolder | undefined;
  moveFolder(userId: string, id: string, parentId: string | null): MuralFolder | undefined;
  deleteFolder(userId: string, id: string): boolean;
  /** Backs the public GET /murals/shared/:token route. Returns the RAW
   *  row (with `user_id` and the raw `blocks` string) — deliberately NOT
   *  the owner-scoped `Mural` DTO the rest of this service returns, since
   *  routes.ts needs `user_id` (to resolve library data) and unparsed
   *  `blocks` (to feed blockReferences) that every other method here
   *  intentionally hides from callers. Used only by that one route. */
  getRowByShareToken(token: string): MuralRow | undefined;
}

export function createMuralsService(
  repo: MuralsRepository,
  publicUrlFor: (token: string) => string,
  resolveOwnerTheme: (userId: string) => ThemeId,
  imageUrlFor: (userId: string, imageId: string) => string | null
): MuralsService {
  return {
    listMurals(userId) {
      return repo.listByUser(userId).map((row) => toMural(row, publicUrlFor));
    },

    createMural(userId, name, folderId = null, theme) {
      if (folderId !== null && !repo.getOwnedFolder(folderId, userId)) throw new InvalidFolderReferenceError();
      const now = new Date().toISOString();
      const row: MuralRow = {
        id: randomUUID(),
        user_id: userId,
        name,
        theme: theme ?? resolveOwnerTheme(userId),
        blocks: "[]",
        cover_image_id: null,
        cover_image_url: null,
        share_token: null,
        folder_id: folderId,
        created_at: now,
        updated_at: now
      };
      repo.insert(row);
      return toMural(row, publicUrlFor);
    },

    getMural(userId, id) {
      const row = repo.getOwned(id, userId);
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    updateMural(userId, id, patch, resolveWorks) {
      if (patch.folderId !== undefined && patch.folderId !== null && !repo.getOwnedFolder(patch.folderId, userId)) {
        throw new InvalidFolderReferenceError();
      }
      const existing = repo.getOwned(id, userId);
      if (!existing) return undefined;
      if (patch.name !== undefined && patch.name.length > MAX_NAME_LENGTH && patch.name !== existing.name) throw new MuralNameTooLongError();
      const blocks = patch.blocks === undefined ? undefined : dropRetiredBlocks(patch.blocks as Array<{ type: string }>);
      const works = blocks !== undefined && resolveWorks ? resolveWorks(blocks) : undefined;
      const row = repo.update(id, userId, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(blocks !== undefined ? { blocks: JSON.stringify(blocks) } : {}),
        ...(patch.folderId !== undefined ? { folder_id: patch.folderId } : {})
      }, patch.updatedAt, works);
      if (!row && patch.updatedAt !== undefined && repo.getOwned(id, userId)) throw new MuralConflictError();
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    deleteMural(userId, id) {
      return repo.delete(id, userId);
    },

    setCover(userId, id, imageId, url) {
      const coverUrl = imageId === null ? url : imageUrlFor(userId, imageId);
      if (coverUrl === null) return undefined;
      const row = repo.update(id, userId, { cover_image_id: imageId, cover_image_url: coverUrl });
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    clearCover(userId, id) {
      const row = repo.update(id, userId, { cover_image_id: null, cover_image_url: null });
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    share(userId, id, emailVerified) {
      const existing = repo.getOwned(id, userId);
      if (!existing) return undefined;
      if (existing.share_token) return toMural(existing, publicUrlFor);
      if (!emailVerified) throw new EmailUnverifiedError();

      const row = repo.setShareToken(id, userId, randomUUID());
      // Can only be undefined if the row vanished between the getOwned
      // above and here — nothing in this module deletes murals out from
      // under a concurrent request in practice, but keeps the return
      // type honest rather than asserting non-null (same reasoning as
      // modules/library/service.ts's own share()).
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    unshare(userId, id) {
      const row = repo.setShareToken(id, userId, null);
      return row ? toMural(row, publicUrlFor) : undefined;
    },

    listFolders(userId) {
      return repo.listFoldersByUser(userId).map(toFolder);
    },

    createFolder(userId, name, parentId = null) {
      if (parentId !== null && !repo.getOwnedFolder(parentId, userId)) throw new InvalidFolderReferenceError();
      const now = new Date().toISOString();
      const row: MuralFolderRow = {
        id: randomUUID(),
        user_id: userId,
        name,
        parent_id: parentId,
        created_at: now,
        updated_at: now
      };
      repo.insertFolder(row);
      return toFolder(row);
    },

    renameFolder(userId, id, name) {
      const existing = repo.getOwnedFolder(id, userId);
      if (!existing) return undefined;
      if (name.length > MAX_NAME_LENGTH && name !== existing.name) throw new MuralNameTooLongError();
      const row = repo.updateFolder(id, userId, { name });
      return row ? toFolder(row) : undefined;
    },

    moveFolder(userId, id, parentId) {
      const existing = repo.getOwnedFolder(id, userId);
      if (!existing) return undefined;
      if (parentId !== null) {
        if (parentId === id) throw new FolderCycleError();
        if (!repo.getOwnedFolder(parentId, userId)) throw new InvalidFolderReferenceError();
        const all = repo.listFoldersByUser(userId);
        const byId = new Map(all.map((f) => [f.id, f]));
        let current: string | null = byId.get(parentId)?.parent_id ?? null;
        while (current !== null) {
          if (current === id) throw new FolderCycleError();
          current = byId.get(current)?.parent_id ?? null;
        }
      }
      const row = repo.updateFolder(id, userId, { parent_id: parentId });
      return row ? toFolder(row) : undefined;
    },

    deleteFolder(userId, id) {
      const existing = repo.getOwnedFolder(id, userId);
      if (!existing) return false;
      repo.reparentFolderChildren(id, userId, existing.parent_id);
      return repo.deleteFolder(id, userId);
    },

    getRowByShareToken(token) {
      return repo.getByShareToken(token);
    }
  };
}
