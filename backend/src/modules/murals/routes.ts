// HTTP layer for the murals module: request validation and mapping
// service results to responses. No business logic here — see service.ts.
//
// Cross-module dependency in action, same as modules/library/routes.ts
// and modules/gallery/routes.ts: authGuard comes from auth's PUBLIC
// interface only.
//
// "Not found or not owned" is a plain undefined/boolean check here, same
// convention as modules/gallery/routes.ts's DELETE /gallery/:id and
// modules/library/routes.ts's GET /library — not a caught exception (see
// domain/errors.ts for why this module doesn't use one for that case).
//
// Two separate builder functions, not one — plugin.ts registers each in
// its OWN Fastify encapsulation scope specifically so they can carry
// DIFFERENT rate limits, same reasoning and same split as
// modules/books/routes.ts's buildResolveRoutes/buildCoverFileRoutes: the
// authenticated CRUD routes below back ordinary mural editing (one PUT
// per drag-end/resize-end/block-add/rename), which can easily fire well
// over 30 requests/minute during a normal editing session; the public
// GET /murals/shared/:token route is the one that actually needs a tight
// limit, same as it always did.

import type { FastifyInstance } from "fastify";
import { blockReferences, type ResolvedTierlist, type SharedMuralPayload } from "@scripta/shared";
import { THEME_IDS } from "@scripta/shared/themes";
import { z } from "zod";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { httpsUrlSchema } from "../../httpsUrl.js";
import { authGuard, getOptionalAuthenticatedUser } from "../auth/index.js";
import { resolveEntryWorks, workIdsByKey, WorkResolutionError } from "../library/index.js";
import { FolderCycleError, InvalidFolderReferenceError, MuralConflictError, MuralNameTooLongError } from "./domain/errors.js";
import { resolveMuralPublicPayload } from "./domain/publicPayload.js";
import type { MuralsService } from "./service.js";

const idParamSchema = z.object({ id: z.string().uuid() });

const createMuralSchema = z.object({
  name: z.string().min(1, "murals.nameRequired").max(200, "murals.nameTooLong"),
  folderId: z.string().uuid().nullable().optional(),
  theme: z.enum(THEME_IDS).optional()
});

// Deliberately light-touch, same treatment modules/library/routes.ts
// gives its own opaque `data` blob: this only checks blocks is an array —
// it doesn't otherwise care what a block looks like.
const updateMuralSchema = z
  .object({
    name: z.string().min(1).optional(),
    theme: z.enum(THEME_IDS).optional(),
    blocks: z.array(z.unknown()).max(1000).optional(),
    folderId: z.string().uuid().nullable().optional(),
    updatedAt: z.string().datetime().optional()
  })
  .refine((body) => body.name !== undefined || body.theme !== undefined || body.blocks !== undefined || body.folderId !== undefined, {
    message: "murals.updateNeedsField"
  });

const setCoverSchema = z.union([z.object({ imageId: z.string().min(1) }), z.object({ url: httpsUrlSchema })]);

const createFolderSchema = z.object({
  name: z.string().min(1, "murals.nameRequired").max(200, "murals.nameTooLong"),
  parentId: z.string().uuid().nullable().optional()
});

const updateFolderSchema = z
  .object({
    name: z.string().min(1).optional(),
    parentId: z.string().uuid().nullable().optional()
  })
  .refine((body) => body.name !== undefined || body.parentId !== undefined, {
    message: "murals.folderUpdateNeedsField"
  });

/** The authenticated CRUD + share/unshare surface — everything that needs
 *  a signed-in user, and that a normal editing session can call at real
 *  volume. Registered in plugin.ts either with no rate limit at all
 *  (matching modules/library's own CRUD routes) or a generous ceiling —
 *  see plugin.ts's own comment for which. */
export function buildMuralRoutes(service: MuralsService, isEmailVerified: (userId: string) => boolean, resolveWorks: typeof resolveEntryWorks = resolveEntryWorks) {
  return async function muralRoutes(app: FastifyInstance) {
    app.get("/murals", { preHandler: authGuard }, async (request, reply) => {
      return reply.send({ murals: service.listMurals(request.user.id) });
    });

    app.post("/murals", { preHandler: authGuard }, async (request, reply) => {
      const parsed = createMuralSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      }
      try {
        const mural = service.createMural(request.user.id, parsed.data.name, parsed.data.folderId ?? null, parsed.data.theme);
        return reply.code(201).send(mural);
      } catch (err) {
        if (err instanceof InvalidFolderReferenceError) return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.get("/murals/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const mural = service.getMural(request.user.id, params.data.id);
      if (!mural) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.send(mural);
    });

    app.put("/murals/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const body = updateMuralSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      }
      try {
        const mural = service.updateMural(request.user.id, params.data.id, body.data, (blocks) => {
          const keys = [...blockReferences(blocks).bookKeys];
          return workIdsByKey(keys, resolveWorks(request.user.id, keys.map((key) => ({ key }))));
        });
        if (!mural) {
          return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
        }
        return reply.send(mural);
      } catch (err) {
        if (err instanceof MuralConflictError) {
          return reply.code(409).send({ error: t(localeOf(request), err.key, err.vars), current: service.getMural(request.user.id, params.data.id) });
        }
        if (err instanceof InvalidFolderReferenceError || err instanceof MuralNameTooLongError) return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        if (err instanceof WorkResolutionError) return reply.code(503).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.delete("/murals/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const deleted = service.deleteMural(request.user.id, params.data.id);
      if (!deleted) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.code(204).send();
    });

    app.put("/murals/:id/cover", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const body = setCoverSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.expectedCover") });
      }
      const mural = service.setCover(request.user.id, params.data.id, "imageId" in body.data ? body.data.imageId : null, "url" in body.data ? body.data.url : null);
      if (!mural) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.send(mural);
    });

    app.delete("/murals/:id/cover", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const mural = service.clearCover(request.user.id, params.data.id);
      if (!mural) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.send(mural);
    });

    app.post("/murals/:id/share", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const mural = service.share(request.user.id, params.data.id, isEmailVerified(request.user.id));
      if (!mural) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.send(mural);
    });

    app.post("/murals/:id/unshare", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidId") });
      }
      const mural = service.unshare(request.user.id, params.data.id);
      if (!mural) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.notFound") });
      }
      return reply.send(mural);
    });

    app.get("/murals/folders", { preHandler: authGuard }, async (request, reply) => {
      return reply.send({ folders: service.listFolders(request.user.id) });
    });

    app.post("/murals/folders", { preHandler: authGuard }, async (request, reply) => {
      const parsed = createFolderSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), parsed.error) });
      }
      try {
        const folder = service.createFolder(request.user.id, parsed.data.name, parsed.data.parentId ?? null);
        return reply.code(201).send(folder);
      } catch (err) {
        if (err instanceof InvalidFolderReferenceError) return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        throw err;
      }
    });

    app.put("/murals/folders/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidFolderId") });
      }
      const body = updateFolderSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      }
      let folder;
      try {
        if (body.data.name !== undefined) {
          folder = service.renameFolder(request.user.id, params.data.id, body.data.name);
        }
        if (body.data.parentId !== undefined) {
          folder = service.moveFolder(request.user.id, params.data.id, body.data.parentId);
        }
      } catch (err) {
        if (err instanceof InvalidFolderReferenceError || err instanceof FolderCycleError || err instanceof MuralNameTooLongError) {
          return reply.code(400).send({ error: t(localeOf(request), err.key, err.vars) });
        }
        throw err;
      }
      if (!folder) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.folderNotFound") });
      }
      return reply.send(folder);
    });

    app.delete("/murals/folders/:id", { preHandler: authGuard }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: t(localeOf(request), "murals.invalidFolderId") });
      }
      const deleted = service.deleteFolder(request.user.id, params.data.id);
      if (!deleted) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.folderNotFound") });
      }
      return reply.code(204).send();
    });
  };
}

/** The public, unauthenticated surface — just GET /murals/shared/:token.
 *  Registered in plugin.ts in its OWN scope, carrying its own tight rate
 *  limit — see this module's own top comment and plugin.ts.
 *
 *  `getTierlistData` (optional, threaded from app.ts via plugin.ts)
 *  resolves tierlist blocks' references through the tierlists module's
 *  public API — the one cross-module read this route needs beyond
 *  library's publicResolver. Absent (tests, future compositions without
 *  tierlists), referenced blocks simply resolve to nothing and render
 *  their "unavailable" state client-side. */
export function buildPublicMuralRoutes(service: MuralsService, getTierlistData?: (ownerUserId: string, tierlistId: string) => ResolvedTierlist | undefined) {
  return async function publicMuralRoutes(app: FastifyInstance) {
    // Deliberately NOT behind authGuard — same trust model as
    // modules/library/routes.ts's own GET /library/shared/:token: the
    // token is an unguessable UUID, not a session check. A LIVE view of
    // whatever the owner's mural currently holds (and can be unshared at
    // any moment), so it must never be cached. Note this route has TWO
    // path segments ("/murals/shared/:token") vs. GET /murals/:id's ONE —
    // Fastify's router never confuses the two, "shared" is just a literal
    // segment there, not a mural id.
    app.get<{ Params: { token: string } }>("/murals/shared/:token", async (request, reply) => {
      const row = service.getRowByShareToken(request.params.token);
      if (!row) {
        return reply.code(404).send({ error: t(localeOf(request), "murals.noSharedMural") });
      }

      // A corrupted/malformed row (shouldn't happen via normal writes,
      // but defensive: this is public, unauthenticated input on the read
      // path) — treat exactly like "no such token" rather than 500ing.
      let blocks: unknown;
      try {
        blocks = JSON.parse(row.blocks);
      } catch {
        return reply.code(404).send({ error: t(localeOf(request), "murals.noSharedMural") });
      }

      // blockReferences (@scripta/shared) and resolvePublicLibraryData below
      // are the whole privacy boundary this route exists to enforce — see
      // resolvePublicLibraryData's top comment (modules/library/publicResolver.ts)
      // for exactly what is and isn't safe to include in the response built from them.
      const payload = resolveMuralPublicPayload(row, blocks, localeOf(request), getTierlistData);
      reply.header("Cache-Control", "no-store");
      return reply.send({
        mural: payload.mural,
        books: payload.library.books,
        highlights: payload.library.highlights,
        currentlyReading: payload.library.currentlyReading,
        stats: payload.library.stats,
        shelfTheme: payload.library.shelfTheme,
        profile: payload.profile,
        imageUrls: payload.imageUrls,
        tierlists: payload.tierlists,
        viewerIsOwner: getOptionalAuthenticatedUser(request)?.id === row.user_id
      } satisfies SharedMuralPayload);
    });
  };
}
