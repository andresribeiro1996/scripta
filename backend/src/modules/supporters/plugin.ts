import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { rateLimitKey } from "../auth/index.js";
import { openSupportersDb } from "./adapters/sqlite/connection.js";
import { createSqliteSupportersRepository } from "./adapters/sqlite/sqliteSupportersRepository.js";
import { buildSupportersRoutes } from "./routes.js";
import { createSupportersService } from "./service.js";

const stripeConfigured = false;
const playConfigured = false;

export async function supportersPlugin(app: FastifyInstance) {
  const service = createSupportersService(createSqliteSupportersRepository(openSupportersDb()));

  await app.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
  await app.register(buildSupportersRoutes(service, { stripe: stripeConfigured, play: playConfigured }));
}

let readingSupporters: ReturnType<typeof createSqliteSupportersRepository> | undefined;

function repository() {
  return (readingSupporters ??= createSqliteSupportersRepository(openSupportersDb()));
}

export function deleteSupportersUserData(userId: string) {
  repository().deleteUserData(userId);
}

export function currentSupporterIds(): ReadonlySet<string> {
  return createSupportersService(repository()).currentSupporterIds();
}
