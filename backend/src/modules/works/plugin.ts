import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { WorkResolutionError } from "../library/index.js";
import { timeSync } from "../../stallLog.js";
import { buildReadNextGlobals, createStaleCache, READ_NEXT_CACHE_MS, type ReadNextGlobals } from "./readNext.js";
import { buildWorkRoutes, buildWorkStatsRoutes } from "./routes.js";
import { createWorksService, type WorksDeps } from "./service.js";
import { createBookStatsService, type BookStatsDeps } from "./stats.js";

type WorksPluginDeps = Omit<WorksDeps, "readNextGlobals"> & Omit<BookStatsDeps, "getWorkPage"> & {
  awardWinners(): ReadNextGlobals["winners"];
  ratedGenreWorks(): Array<{ workId: string; genres: string[]; ratingCount: number }>;
};

function wrapped<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      throw new WorkResolutionError(error);
    }
  };
}

export async function worksPlugin(app: FastifyInstance, deps: WorksPluginDeps) {
  const getWorkPage: WorksDeps["getWorkPage"] = (id) => {
    try {
      return deps.getWorkPage(id);
    } catch (error) {
      throw new WorkResolutionError(error);
    }
  };
  const getRecentAwards: WorksDeps["getRecentAwards"] = () => {
    try {
      return deps.getRecentAwards();
    } catch (error) {
      throw new WorkResolutionError(error);
    }
  };
  const charactersOf: WorksDeps["charactersOf"] = (workIds) => {
    try {
      return deps.charactersOf(workIds);
    } catch (error) {
      throw new WorkResolutionError(error);
    }
  };
  const getWorkCast: WorksDeps["getWorkCast"] = (id) => {
    try {
      return deps.getWorkCast(id);
    } catch (error) {
      throw new WorkResolutionError(error);
    }
  };
  const awardWinners = wrapped(deps.awardWinners);
  const ratedGenreWorks = wrapped(deps.ratedGenreWorks);
  const readNextGlobals = createStaleCache(
    () => timeSync(app.log, "read-next:globals", () => buildReadNextGlobals(awardWinners(), ratedGenreWorks())),
    { ttlMs: READ_NEXT_CACHE_MS, now: Date.now, defer: setImmediate, onError: (error) => app.log.error({ err: error }, "read-next globals rebuild failed") }
  );
  const service = createWorksService({
    ...deps,
    getWorkPage,
    getRecentAwards,
    charactersOf,
    getWorkCast,
    canonicalWorks: wrapped(deps.canonicalWorks),
    seriesOfWorks: wrapped(deps.seriesOfWorks),
    worksByAuthor: wrapped(deps.worksByAuthor),
    catalogGenres: wrapped(deps.catalogGenres),
    readNextCards: wrapped(deps.readNextCards),
    readNextGlobals
  });
  const stats = createBookStatsService({ getWorkPage, communityRatings: deps.communityRatings, tierPlacements: deps.tierPlacements, tournamentRecord: deps.tournamentRecord });
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
    await scoped.register(buildWorkRoutes(service));
  });
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
    await scoped.register(buildWorkStatsRoutes(stats));
  });
}
