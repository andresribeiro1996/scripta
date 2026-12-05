// The tierlists module's Fastify plugin and composition root — mirrors
// modules/murals/plugin.ts's shape: two route builders, each registered in
// its OWN Fastify encapsulation scope so each carries its own rate limit.

import type { UserDataOwner } from "../../userData.js";
import fastifyMultipart from "@fastify/multipart";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { getWorkCast, peekCachedCoverUrls } from "../books/index.js";
import { canonicalByKey, knownWorkIds, resolvePublicBooksByWork } from "../library/index.js";
import { openTierlistsDb } from "./adapters/sqlite/connection.js";
import { createSqliteTierlistsRepository } from "./adapters/sqlite/sqliteTierlistsRepository.js";
import type { TierlistWorks } from "./domain/ports.js";
import { buildPublicTierlistRoutes, buildTierlistRoutes, buildTierlistShareVideoRoutes } from "./routes.js";
import type { EmitPublished, EmitVotedOn, TierlistsPublicApi } from "./service.js";
import { createTierlistsPublicApi, createTierlistsService } from "./service.js";
import { MAX_SHARE_IMAGE_BYTES } from "./shareVideo.js";

export interface TierlistsPluginOptions {
  emitPublished?: EmitPublished;
  emitVotedOn?: EmitVotedOn;
}

export const tierlistWorks: TierlistWorks = { knownWorkIds, canonicalByKey, publicBooksByWork: resolvePublicBooksByWork, castOf: getWorkCast };

export async function tierlistsPlugin(app: FastifyInstance, opts: TierlistsPluginOptions = {}) {
  // --- composition: swap this one block to change storage technology ---
  const db = openTierlistsDb();
  const tierlistsRepository = createSqliteTierlistsRepository(db);
  const tierlistsService = createTierlistsService(tierlistsRepository, tierlistWorks, opts.emitPublished, opts.emitVotedOn, peekCachedCoverUrls);
  // -----------------------------------------------------------------------

  // No rate limit on the authenticated CRUD surface — ordinary tier-list
  // editing (one PUT per drag/tier-change/rename) shouldn't be throttled,
  // same posture as modules/murals' own authenticated routes (see that
  // module's plugin.ts).
  await app.register(buildTierlistRoutes(tierlistsService));

  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 3, timeWindow: "1 minute" });
    await scoped.register(fastifyMultipart, { limits: { fileSize: MAX_SHARE_IMAGE_BYTES, files: 1 } });
    await scoped.register(buildTierlistShareVideoRoutes(tierlistsService));
  });

  // The public surface is the one that needs a tight limit: it is
  // unauthenticated, it WRITES (a ballot), and a community tier list is
  // publicly listed, so its link is meant to be found. Same 30/minute as
  // the public shared-mural route.
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
    await scoped.register(buildPublicTierlistRoutes(tierlistsService));
  });
}

let cachedApi: TierlistsPublicApi | null = null;

/** app.ts's handle on tierlists' cross-module public surface — what it
 *  hands to registerMuralsModule so GET /murals/shared/:token can resolve
 *  a mural's `tierlist` block references server-side. Opens its own lazy
 *  connection to TIERLISTS_DB_PATH rather than reaching for the service
 *  instance tierlistsPlugin closes over — same idiom as
 *  modules/books/publicCoverLookup.ts: app.ts wires modules together at
 *  register() time, BEFORE Fastify has booted any plugin (plugins only
 *  run at ready()/listen() time), so the plugin's own composition result
 *  doesn't exist yet. SQLite in WAL mode supports multiple connections to
 *  one file just fine, and getTierlistData only ever reads. */
export function getTierlistsPublicApi(): TierlistsPublicApi {
  if (!cachedApi) {
    const service = createTierlistsService(createSqliteTierlistsRepository(openTierlistsDb()), tierlistWorks, undefined, undefined, peekCachedCoverUrls);
    cachedApi = createTierlistsPublicApi(service, tierlistWorks);
  }
  return cachedApi;
}

let erasingTierlists: ReturnType<typeof createSqliteTierlistsRepository> | undefined;

export const tierlistsUserData: UserDataOwner = {
  erase: (userId) => (erasingTierlists ??= createSqliteTierlistsRepository(openTierlistsDb())).deleteUserData(userId)
};

export type GameTarget = { id: string; ownerId: string; name: string; code: string };

let moderatedTierlists: ReturnType<typeof createSqliteTierlistsRepository> | undefined;

function moderatedTierlistRepo() {
  return (moderatedTierlists ??= createSqliteTierlistsRepository(openTierlistsDb()));
}

function toTierlistTarget(row: { id: string; owner_user_id: string; name: string; vote_code: string | null } | undefined): GameTarget | undefined {
  return row && { id: row.id, ownerId: row.owner_user_id, name: row.name, code: row.vote_code ?? "" };
}

export function findTierlistByVoteCode(code: string): GameTarget | undefined {
  return toTierlistTarget(moderatedTierlistRepo().getByVoteCode(code));
}

export function findTierlist(id: string): GameTarget | undefined {
  return toTierlistTarget(moderatedTierlistRepo().getPublicById(id));
}

export function adminDeleteTierlist(id: string): boolean {
  return moderatedTierlistRepo().deleteAny(id);
}
