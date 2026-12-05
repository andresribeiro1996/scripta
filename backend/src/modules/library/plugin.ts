// The library module's Fastify plugin and composition root — mirrors
// modules/auth/plugin.ts's shape exactly. This is the one place that
// knows SQLite backs the LibraryRepository port.

import type { UserDataOwner } from "../../userData.js";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { createSqliteLibraryRepository } from "./adapters/sqlite/sqliteLibraryRepository.js";
import { openLibraryDb } from "./adapters/sqlite/connection.js";
import { buildLibraryRoutes, buildPublicLibraryRoutes } from "./routes.js";
import type { EmitBookEvents, EnqueueCovers, RekeyBooks } from "./service.js";
import { createLibraryService } from "./service.js";

export interface LibraryPluginOptions {
  emitBookEvents?: EmitBookEvents;
  enqueueCovers?: EnqueueCovers;
  rekeyBooks: RekeyBooks;
  isEmailVerified: (userId: string) => boolean;
}

export async function libraryPlugin(app: FastifyInstance, opts: LibraryPluginOptions) {
  // --- composition: swap this one block to change storage technology ---
  const db = openLibraryDb();
  const libraryRepository = createSqliteLibraryRepository(db);
  // Same publicUrlFor pattern as modules/gallery/plugin.ts, but pointed at
  // the FRONTEND's own share-viewer page (not this API) — the token lands
  // in a link a person opens in their browser, not an <img src>.
  const publicUrlFor = (token: string) => `${env.FRONTEND_URL}/shared/library/${token}`;
  const libraryService = createLibraryService(libraryRepository, publicUrlFor, env.LIBRARY_BODY_LIMIT_BYTES, opts.emitBookEvents, opts.enqueueCovers, opts.rekeyBooks, (err, message) => app.log.error({ err }, message));
  // -----------------------------------------------------------------------

  await app.register(buildLibraryRoutes(libraryService, opts.isEmailVerified));

  // The public GET /library/shared/:token route gets its own scope and
  // its own rate limit — same numbers as murals' public share route
  // (modules/murals/plugin.ts) for consistency; this route previously had
  // no rate limit at all, despite being unauthenticated and hitting the
  // DB on every request.
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
    await scoped.register(buildPublicLibraryRoutes(libraryService));
  });
}

let erasingLibrary: ReturnType<typeof createSqliteLibraryRepository> | undefined;

export function revokeLibraryShares(userId: string) {
  (erasingLibrary ??= createSqliteLibraryRepository(openLibraryDb())).setShareToken(userId, null);
}

export const libraryUserData: UserDataOwner = {
  erase: (userId) => (erasingLibrary ??= createSqliteLibraryRepository(openLibraryDb())).deleteUserData(userId),
  revokePublic: revokeLibraryShares
};

export function findLibraryShareOwner(token: string): string | undefined {
  return (erasingLibrary ??= createSqliteLibraryRepository(openLibraryDb())).getShareOwner(token);
}

export function libraryShared(ownerId: string): boolean {
  return Boolean((erasingLibrary ??= createSqliteLibraryRepository(openLibraryDb())).getDocument(ownerId)?.share_token);
}
