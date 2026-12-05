// The gallery module's Fastify plugin and composition root — mirrors
// modules/library/plugin.ts's shape, plus modules/auth/plugin.ts's
// pattern of registering a plugin-scoped concern (there: rate-limit;
// here: rate-limit AND multipart) that only this module's routes need.

import type { UserDataOwner } from "../../userData.js";
import fastifyMultipart from "@fastify/multipart";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { createObjectStore } from "../../storage/createObjectStore.js";
import { createSqliteGalleryRepository } from "./adapters/sqlite/sqliteGalleryRepository.js";
import { openGalleryDb } from "./adapters/sqlite/connection.js";
import { buildGalleryRoutes } from "./routes.js";
import { createGalleryService, deleteAllGalleryImages, MAX_UPLOAD_BYTES } from "./service.js";
import type { ImageBlobStore } from "./domain/ports.js";

const keyFor = (id: string) => `gallery/${id}.webp`;
const galleryUrlFor = (id: string) => createObjectStore().urlFor(keyFor(id));

function imageBlobStore(): ImageBlobStore {
  return {
    save: (id, bytes) => createObjectStore().put(keyFor(id), bytes, "image/webp"),
    delete: (id) => createObjectStore().delete(keyFor(id))
  };
}

export async function galleryPlugin(app: FastifyInstance) {
  // --- composition: the repository and the blob store are the two swappable parts ---
  const db = openGalleryDb();
  const galleryRepository = createSqliteGalleryRepository(db);
  const blobStore = imageBlobStore();
  const galleryService = createGalleryService(galleryRepository, blobStore, galleryUrlFor);
  // -----------------------------------------------------------------------

  // Scoped to this plugin only, same reasoning as auth's own rate-limit
  // registration — a background auto-decode-and-resize pipeline is worth
  // protecting from being hammered even by a well-meaning buggy client;
  // other modules set their own limits independently, if any.
  await app.register(fastifyRateLimit, {
    max: 30,
    timeWindow: "1 minute"
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1
    }
  });

  await app.register(buildGalleryRoutes(galleryService, galleryUrlFor));
}

let galleryReads: ReturnType<typeof createSqliteGalleryRepository> | undefined;

export const galleryUserData: UserDataOwner = {
  erase: async (userId) => {
    galleryReads ??= createSqliteGalleryRepository(openGalleryDb());
    await deleteAllGalleryImages(galleryReads, imageBlobStore(), userId);
  }
};

function reads() {
  return (galleryReads ??= createSqliteGalleryRepository(openGalleryDb()));
}

export function galleryImageOwner(id: string): string | undefined {
  return reads().ownerOf(id);
}

export function existingGalleryImageIds(ids: readonly string[]): Set<string> {
  return reads().existingIds(ids);
}

export async function adminDeleteGalleryImage(id: string): Promise<string[] | undefined> {
  if (!reads().ownerOf(id)) return undefined;
  await imageBlobStore().delete(id);
  reads().deleteAnyImage(id);
  return [galleryUrlFor(id), `${env.PUBLIC_API_URL}/gallery/${id}/file`];
}

export function galleryImageUrl(userId: string, imageId: string): string | null {
  galleryReads ??= createSqliteGalleryRepository(openGalleryDb());
  return galleryReads.getOwnedImage(imageId, userId) ? galleryUrlFor(imageId) : null;
}
