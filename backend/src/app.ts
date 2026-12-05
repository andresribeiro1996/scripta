// Composes the Fastify app from independent modules. This file is the
// ONLY place that imports a module's public index.ts purely to REGISTER
// it into the app. Modules may also import each other's public index.ts
// directly when they genuinely depend on one another — e.g.
// modules/library/routes.ts imports `authGuard` from modules/auth/index.js,
// since a library document belongs to a signed-in user. What's off-limits
// either way is reaching past a module's index.ts into its internals
// (domain/, adapters/, service.ts) — that's the actual boundary, not "no
// imports between modules at all."

import type { UserDataOwner } from "./userData.js";
import fastifyCors from "@fastify/cors";
import { EMAIL_UNVERIFIED, type CoverLookupParams } from "@scripta/shared";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";
import { dirname } from "node:path";
import { isAllowedOrigin } from "./config/corsOrigin.js";
import { env } from "./config/env.js";
import { devHttps } from "./config/devCerts.js";
import { TRUSTED_PROXIES } from "./config/trustedProxies.js";
import { EmailUnverifiedError } from "./emailUnverified.js";
import { localeOf, t } from "./i18n/index.js";
import { createCdnPurge } from "./storage/cdnPurge.js";
import { assertObjectKey } from "./storage/objectStore.js";
import { blockUnsafeImageLoaders } from "./storage/uploadFormats.js";
import { createObjectStore } from "./storage/createObjectStore.js";
import { IMMUTABLE_CACHE_CONTROL } from "./storage/r2ObjectStore.js";
import { runStartupMigrations } from "./migrations/runStartupMigrations.js";
import { createJobs, type Jobs } from "./jobs.js";
import { registerStallLog, timeSync } from "./stallLog.js";
import { registerMetrics } from "./metrics.js";
import { registerTrace } from "./trace.js";
import {
  emailEnabled,
  findUserIdByUsername,
  getDashboardSeenAt,
  getUserTheme,
  isEmailVerified,
  registerAuthModule,
  renderEmail,
  resolvePublicReaderProfile,
  resolvePublicReaderProfiles,
  usernameTaken,
  searchUsernameOwners,
  sendAccountEmail,
  setDashboardSeenAt,
  userExists,
  userHasUsername
} from "./modules/auth/index.js";
import { arenaUserData, getArenaPublicApi, getCompletedTournaments, getTournamentGameSource, registerArenaModule } from "./modules/arena/index.js";
import { createBestEffortRecorder, communityUserData, getCommunityPublicApi, registerCommunityModule } from "./modules/community/index.js";
import type { RankingTierPreview } from "@scripta/shared/community";
import { awardWinners, canonicalWorks, catalogGenres, booksUserData, enqueueBookCovers, getRecentAwards, getWorkCast, getWorkCharacters, getWorkPage, ISBNDB_DAILY_BUDGET, isbndbBudgetUsedToday, matchWorks, ratedGenreWorks, readNextCards, registerBooksModule, seriesOfWorks, worksByAuthor } from "./modules/books/index.js";
import { galleryUserData, galleryImageUrl, registerGalleryModule } from "./modules/gallery/index.js";
import { communityRatings, copyOfWork, libraryUserData, heldWorks, holdersOfWorks, koboCoverLookups, readerRows, registerLibraryModule, resolvePublicLibrary, resolveProfileReaderCard, readerGlyphFor, resolveEntryWorks, WorkResolutionError, sharedBookCounts, sharedBooks, sweepLibraryWorks, sweepWorks, WORKS_SWEEP_INTERVAL_MS, type BookEvent } from "./modules/library/index.js";
import { muralsUserData, getMuralsPublicApi, registerMuralsModule, rekeyMuralsBooks, sweepMuralsWorks } from "./modules/murals/index.js";
import { quizzesUserData, getDailyChapterPublicApi, getQuizGameSource, getQuizzesPublicApi, registerQuizzesModule } from "./modules/quizzes/index.js";
import { createModerationTargets, moderationUserData, registerModerationModule } from "./modules/moderation/index.js";
import { reportsUserData, registerReportsModule } from "./modules/reports/index.js";
import { socialsUserData, registerSocialsModule } from "./modules/socials/index.js";
import { currentSupporterIds, supportersUserData, registerSupportersModule } from "./modules/supporters/index.js";
import { tierlistsUserData, getTierlistGameSource, registerTierlistsModule, getTierlistsPublicApi } from "./modules/tierlists/index.js";
import { registerWaitlistModule } from "./modules/waitlist/index.js";
import { registerWorksModule } from "./modules/works/index.js";

const genReqId = () => randomUUID();

export function handleError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof WorkResolutionError) {
    request.log.error(error);
    return reply.code(503).send({ error: t(localeOf(request), error.key, error.vars) });
  }
  if (error instanceof EmailUnverifiedError) {
    return reply.code(403).send({ error: t(localeOf(request), "auth.emailUnverified"), code: EMAIL_UNVERIFIED });
  }
  const locale = localeOf(request);
  const statusCode = typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
  if (statusCode === 500) {
    request.log.error(error);
    return reply.code(500).send({ error: t(locale, "common.internalError") });
  }
  const title = locale === "en" ? (STATUS_CODES[statusCode] ?? "Error") : t(locale, "common.requestFailed");
  return reply.code(statusCode).send({ statusCode, error: title, message: error.message });
}

export const USER_DATA: Record<string, UserDataOwner> = {
  gallery: galleryUserData,
  library: libraryUserData,
  socials: socialsUserData,
  supporters: supportersUserData,
  murals: muralsUserData,
  arena: arenaUserData,
  tierlists: tierlistsUserData,
  quizzes: quizzesUserData,
  community: communityUserData,
  reports: reportsUserData,
  moderation: moderationUserData,
  books: booksUserData
};

export function revokePublicShares(userId: string) {
  for (const owner of Object.values(USER_DATA)) owner.revokePublic?.(userId);
}

export function buildApp() {
  const bootStart = performance.now();
  // https only when devCerts.ts found a cert/key pair (see its own
  // comment). Two separate calls, not `https: devHttps`, because
  // Fastify's own overloads pick the http-vs-https server type off the
  // literal shape of this options object — an `https: X | undefined`
  // property defeats that and TS falls back to the http-only overload.
  // The `as FastifyInstance` on the https branch just tells TS to treat
  // both branches as the same instance type it already infers for the
  // plain-http one — this app never touches request.raw/reply.raw (the
  // only APIs that would actually differ between an http.Server and an
  // https.Server), so nothing downstream needs the more specific type.
  const app: FastifyInstance = devHttps
    ? (Fastify({ logger: true, https: devHttps, trustProxy: TRUSTED_PROXIES, genReqId }) as FastifyInstance)
    : Fastify({ logger: true, trustProxy: TRUSTED_PROXIES, genReqId });

  blockUnsafeImageLoaders();

  runStartupMigrations(app.log);

  registerStallLog(app);
  registerTrace(app);
  registerMetrics(app, {
    token: env.METRICS_TOKEN,
    dataDir: dirname(env.AUTH_DB_PATH),
    dbFiles: {
      auth: env.AUTH_DB_PATH,
      library: env.LIBRARY_DB_PATH,
      gallery: env.GALLERY_DB_PATH,
      murals: env.MURALS_DB_PATH,
      covers: env.COVERS_DB_PATH,
      socials: env.SOCIALS_DB_PATH,
      arena: env.ARENA_DB_PATH,
      tierlists: env.TIERLISTS_DB_PATH,
      quizzes: env.QUIZZES_DB_PATH,
      community: env.COMMUNITY_DB_PATH,
      waitlist: env.WAITLIST_DB_PATH
    },
    isbndbBudgetUsedToday: () => isbndbBudgetUsedToday(),
    isbndbDailyBudget: ISBNDB_DAILY_BUDGET
  });

  // Genuinely app-wide (unlike each module's own rate limiter) — the
  // frontend is a separate origin from this API in dev (Vite on 5173,
  // this on 3000) and will be in production too, so every module's
  // routes need it, not just one. Which origins pass is config/
  // corsOrigin.ts's call: FRONTEND_URL always, plus LAN addresses while
  // ALLOW_LAN_ORIGINS is set (phone testing).
  app.register(fastifyCors, {
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
    // Must list every verb the API actually exposes. A method missing
    // here fails in the BROWSER only: the preflight response omits it
    // from Access-Control-Allow-Methods, the browser blocks the real
    // request, and fetch rejects before anything reaches the server — so
    // there's no log line, no status code, and nothing to find
    // server-side. PATCH was added for renaming a tournament
    // (modules/arena) and was missing here, which looked exactly like a
    // save that silently failed. curl can't catch this: it does no
    // preflight. Verify with an OPTIONS carrying Origin and
    // Access-Control-Request-Method instead.
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    maxAge: 86400
  });

  app.get("/health", async () => ({ status: "ok" }));
  if ("root" in createObjectStore()) {
    app.get<{ Params: { "*": string } }>("/files/*", async (request, reply) => {
      const key = request.params["*"];
      try {
        assertObjectKey(key);
      } catch {
        return reply.code(400).send({ error: "Invalid object key" });
      }
      const bytes = await createObjectStore().get(key);
      if (!bytes) return reply.code(404).send({ error: "Not found" });
      const contentType = key.endsWith(".mp4") ? "video/mp4" : key.endsWith(".jpg") ? "image/jpeg" : "image/webp";
      return reply.header("Content-Type", contentType).header("Cache-Control", IMMUTABLE_CACHE_CONTROL).send(bytes);
    });
  }
  app.get("/public-config", async () => ({ frontendUrl: env.FRONTEND_URL }));

  // Fastify's default 500 serializer forwards the raw error message to
  // the client — SQLite constraint text, file paths, JSON.parse details —
  // on any unhandled throw (a corrupt row on a public share route, a
  // signup TOCTOU race hitting a UNIQUE constraint). Expected 4xx errors
  // keep the default {statusCode, error, message} shape clients already
  // parse; everything else becomes an opaque 500 with the detail logged
  // server-side only.
  app.setErrorHandler(handleError);

  app.register(registerAuthModule, {
    authRoot: app,
    deleteUserData: async (userId: string) => {
      for (const owner of Object.values(USER_DATA)) await owner.erase(userId);
    },
    revokePublicShares
  });
  const alertOwner =
    emailEnabled && env.ALERT_EMAIL
      ? (subject: string, text: string) => {
          const mail = renderEmail({ heading: subject, paragraphs: [text] }, env.FRONTEND_URL, "en");
          return sendAccountEmail(env.ALERT_EMAIL, subject, mail.text, mail.html);
        }
      : undefined;
  const visibleSupporters = (userIds: string[]) => {
    const supporters = currentSupporterIds();
    return new Set([...getCommunityPublicApi().readerVisibility(null, userIds)].filter(([id, listing]) => listing.showSupporterMark && supporters.has(id)).map(([id]) => id));
  };
  const recordActivity = createBestEffortRecorder((...event) => getCommunityPublicApi().emitEvent(...event), app.log);
  app.register(registerArenaModule, {
    emitPublished: (tournamentId: string, ownerUserId: string) => recordActivity(ownerUserId, "tournament_published", "tournament", tournamentId),
    emitVotedOn: (voterUserId: string, tournamentId: string, name: string | null) =>
      recordActivity(voterUserId, "voted_on", "tournament", tournamentId, { game: "tournament", id: tournamentId, name: name ?? "" })
  });
  app.register(registerLibraryModule, {
    isEmailVerified,
    emitBookEvents: (userId: string, events: BookEvent[]) => {
      for (const event of events) recordActivity(userId, event.type, "book", event.refId, event.payload);
    },
    enqueueCovers: (lookups: CoverLookupParams[], ownerId: string) => {
      try {
        enqueueBookCovers(lookups, ownerId);
      } catch (error) {
        app.log.error(error, "failed to queue covers for imported library");
      }
    },
    rekeyBooks: (userId: string, fromKeys: string[], toKey: string) => {
      let toWork: string | null = null;
      try {
        toWork = resolveEntryWorks(userId, [{ key: toKey }]).get(toKey)?.workId ?? null;
      } catch (error) {
        if (!(error instanceof WorkResolutionError)) throw error;
      }
      rekeyMuralsBooks(userId, fromKeys, toKey, toWork);
    }
  });
  app.register(registerGalleryModule);
  app.register(registerBooksModule, {
    heldWorks,
    koboCoverLookups,
    worksShareAnArena: (aIds: string[], bIds: string[]) => getArenaPublicApi().worksShareATournament(aIds, bIds),
    alert: alertOwner
  });
  app.register(registerReportsModule, { alert: alertOwner });
  app.register(registerModerationModule, { alert: alertOwner, purge: createCdnPurge(), sendEmail: emailEnabled ? sendAccountEmail : undefined, targets: createModerationTargets() });
  app.register(registerSocialsModule, { isEmailVerified });
  app.register(registerSupportersModule, { userExists });
  app.register(registerWaitlistModule, { sendEmail: emailEnabled ? sendAccountEmail : undefined });
  app.register(registerMuralsModule, {
    resolveOwnerTheme: getUserTheme,
    isEmailVerified,
    galleryImageUrl,
    // Cross-module wiring, same shape as covers' peekCachedCoverUrl
    // consumers: the murals module never imports tierlists' internals —
    // app.ts hands it this one function, and only for the public shared
    // mural route's tierlist block resolution (see murals/plugin.ts).
    getTierlistData: getTierlistsPublicApi().getTierlistData
  });
  app.register(registerCommunityModule, {
    isEmailVerified,
    resolveProfile: resolvePublicReaderProfile,
    resolveProfiles: resolvePublicReaderProfiles,
    resolveLibrary: resolvePublicLibrary,
    readerGlyphFor,
    supporterIds: currentSupporterIds,
    readerCardFor: resolveProfileReaderCard,
    sharedBookCounts,
    sharedBooks,
    userHasUsername,
    findUserIdByUsername,
    searchUsernameOwners,
    matchWorks,
    canonicalWorks,
    catalogGenres,
    getWorkPage,
    dailyChapterMonth: (month: string) => getDailyChapterPublicApi().monthFacts(month),
    getDashboardSeenAt,
    setDashboardSeenAt,
    murals: getMuralsPublicApi(getTierlistsPublicApi().getTierlistData),
    games: { tierlist: getTierlistGameSource(), tournament: getTournamentGameSource(), quiz: getQuizGameSource() },
    rankingCovers: getTierlistsPublicApi().fillRankingCovers,
    completedTournaments: getCompletedTournaments()
  });
  app.register(registerTierlistsModule, {
    emitPublished: (copyId: string, ownerUserId: string) => recordActivity(ownerUserId, "tierlist_published", "tierlist", copyId),
    emitVotedOn: (voterUserId: string, tierlistId: string, tierlistName: string, ranking: RankingTierPreview[]) =>
      recordActivity(voterUserId, "voted_on", "tierlist", tierlistId, { game: "tierlist", id: tierlistId, name: tierlistName, ranking })
  });
  app.register(registerQuizzesModule, {
    emitPublished: (quizId: string, ownerUserId: string) => recordActivity(ownerUserId, "quiz_published", "quiz", quizId),
    emitPlayed: (playerUserId: string, quizId: string, quizName: string) =>
      recordActivity(playerUserId, "voted_on", "quiz", quizId, { game: "quiz", id: quizId, name: quizName }),
    resolveProfiles: resolvePublicReaderProfiles,
    dailyPeople: {
      followees: (userId: string) => getCommunityPublicApi().followees(userId),
      published: (userIds: string[]) => new Set([...getCommunityPublicApi().readerVisibility(null, userIds)].filter(([, listing]) => listing.published).map(([id]) => id)),
      profiles: resolvePublicReaderProfiles,
      visibleSupporters
    },
    visibleSupporters,
    nameable: (userIds: string[]) => getCommunityPublicApi().nameable(userIds),
    usernameTaken
  });
  app.register(registerWorksModule, {
    getWorkPage,
    getRecentAwards,
    charactersOf: getWorkCharacters,
    getWorkCast,
    holdersOfWorks,
    copyOfWork,
    readerRows,
    canonicalWorks,
    seriesOfWorks,
    worksByAuthor,
    catalogGenres,
    awardWinners,
    ratedGenreWorks,
    readNextCards,
    readerVisibility: (viewerId: string | null, userIds: string[]) => getCommunityPublicApi().readerVisibility(viewerId, userIds),
    resolveProfiles: resolvePublicReaderProfiles,
    visibleSupporters,
    readerGlyphFor,
    tierlists: (workIds: string[], limit: number) => getTierlistsPublicApi().publishedByWorks(workIds, limit),
    arenas: (workIds: string[], limit: number) => getArenaPublicApi().publishedByWorks(workIds, limit),
    quizzes: (workIds: string[], limit: number) => getQuizzesPublicApi().publishedByWorks(workIds, limit),
    communityRatings,
    tierPlacements: (workIds: string[]) => getTierlistsPublicApi().tierPlacements(workIds),
    tournamentRecord: (workIds: string[]) => getArenaPublicApi().tournamentRecord(workIds)
  });

  const sweepSteps = { library: sweepLibraryWorks, murals: sweepMuralsWorks };
  let sweepJobs: Jobs | null = null;
  app.addHook("onReady", async () => {
    sweepJobs = createJobs(app.log);
    sweepJobs.every(
      "works sweep",
      WORKS_SWEEP_INTERVAL_MS,
      sweepWorks(
        Object.entries(sweepSteps).map(([name, step]) => (after: number, limit: number) => timeSync(app.log, `works-sweep:${name}`, () => step(after, limit))),
        app.log
      )
    );
  });
  app.addHook("onClose", async () => {
    sweepJobs?.stopAll();
  });

  app.addHook("onReady", async () => {
    app.log.info({ ms: Math.round(performance.now() - bootStart) }, "startup finished");
  });

  return app;
}
