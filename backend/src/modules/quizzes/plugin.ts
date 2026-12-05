// The quizzes module's Fastify plugin and composition root — mirrors
// modules/tierlists/plugin.ts: two route builders, each in its OWN
// encapsulation scope so the public one carries its rate limit.

import type { UserDataOwner } from "../../userData.js";
import { env } from "../../config/env.js";
import { createSqliteDailyChapterRepository } from "./adapters/sqlite/sqliteDailyChapterRepository.js";
import type { DailyChapterPeople } from "./domain/dailyChapter.js";
import { createDailyChapterService } from "./dailyChapterService.js";
import { buildDailyChapterRoutes } from "./dailyChapterRoutes.js";
import type { DailyChapterMonthFacts } from "@scripta/shared";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { getWorkCharacters } from "../books/index.js";
import { canonicalByKey, knownWorkIds, resolvePublicBooksByWork, resolveTitleWorks } from "../library/index.js";
import { openQuizzesDb } from "./adapters/sqlite/connection.js";
import { createSqliteQuizzesRepository } from "./adapters/sqlite/sqliteQuizzesRepository.js";
import type { QuizWorks } from "./domain/ports.js";
import { buildPublicQuizRoutes, buildQuizRoutes } from "./routes.js";
import type { EmitPlayed, EmitPublished, Nameable, QuizzesPublicApi, ResolveProfiles, UsernameTaken, VisibleSupporters } from "./service.js";
import { createQuizzesPublicApi, createQuizzesService } from "./service.js";

export interface QuizzesPluginOptions {
  emitPublished?: EmitPublished;
  emitPlayed?: EmitPlayed;
  resolveProfiles?: ResolveProfiles;
  visibleSupporters?: VisibleSupporters;
  nameable?: Nameable;
  usernameTaken?: UsernameTaken;
  dailyPeople?: DailyChapterPeople;
}

export const quizWorks: QuizWorks = { knownWorkIds, resolveTitleWorks, canonicalByKey, publicBooksByWork: resolvePublicBooksByWork, charactersOf: getWorkCharacters };

export async function quizzesPlugin(app: FastifyInstance, opts: QuizzesPluginOptions = {}) {
  // --- composition: swap this one block to change storage technology ---
  const db = openQuizzesDb();
  const quizzesService = createQuizzesService(createSqliteQuizzesRepository(db), quizWorks, opts.emitPublished, opts.emitPlayed, opts.resolveProfiles, opts.visibleSupporters, opts.nameable, opts.usernameTaken);
  // -----------------------------------------------------------------------

  await app.register(buildQuizRoutes(quizzesService));
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 120, timeWindow: "1 minute" });
    await scoped.register(buildDailyChapterRoutes(createDailyChapterService(createSqliteDailyChapterRepository(db), createSqliteQuizzesRepository(db), undefined, opts.dailyPeople), (userId) => Boolean(env.ADMIN_USER_ID) && userId === env.ADMIN_USER_ID));
  });

  // Same 30/minute public-write limit as tierlists' ballot routes: this
  // surface is unauthenticated AND writes (a play).
  await app.register(async (scoped) => {
    await scoped.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute" });
    await scoped.register(buildPublicQuizRoutes(quizzesService));
  });
}

let cachedApi: QuizzesPublicApi | null = null;

export function getQuizzesPublicApi(): QuizzesPublicApi {
  if (!cachedApi) cachedApi = createQuizzesPublicApi(createQuizzesService(createSqliteQuizzesRepository(openQuizzesDb()), quizWorks));
  return cachedApi;
}

let cachedDailyChapterApi: { monthFacts(month: string): DailyChapterMonthFacts | null } | null = null;

export function getDailyChapterPublicApi() {
  if (!cachedDailyChapterApi) {
    const db = openQuizzesDb();
    const service = createDailyChapterService(createSqliteDailyChapterRepository(db), createSqliteQuizzesRepository(db));
    cachedDailyChapterApi = { monthFacts: (month) => service.monthFacts(month) };
  }
  return cachedDailyChapterApi;
}

let erasingQuizzes: ReturnType<typeof createSqliteQuizzesRepository> | undefined;

export const quizzesUserData: UserDataOwner = {
  erase: (userId) => (erasingQuizzes ??= createSqliteQuizzesRepository(openQuizzesDb())).deleteUserData(userId)
};

export type GameTarget = { id: string; ownerId: string; name: string; code: string };

let moderatedQuizzes: ReturnType<typeof createSqliteQuizzesRepository> | undefined;

function moderatedQuizRepo() {
  return (moderatedQuizzes ??= createSqliteQuizzesRepository(openQuizzesDb()));
}

function toQuizTarget(row: { id: string; owner_user_id: string; name: string; vote_code: string | null } | undefined): GameTarget | undefined {
  return row && { id: row.id, ownerId: row.owner_user_id, name: row.name, code: row.vote_code ?? "" };
}

export function findQuizByCode(code: string): GameTarget | undefined {
  return toQuizTarget(moderatedQuizRepo().getByVoteCode(code));
}

export function findQuiz(id: string): GameTarget | undefined {
  return toQuizTarget(moderatedQuizRepo().getPublicById(id));
}

export function adminDeleteQuiz(id: string): boolean {
  return moderatedQuizRepo().deleteAny(id);
}
