import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { env, stripeConfigured } from "../../config/env.js";
import { rateLimitKey } from "../auth/index.js";
import { openSupportersDb } from "./adapters/sqlite/connection.js";
import { createSqliteSupportersRepository } from "./adapters/sqlite/sqliteSupportersRepository.js";
import { buildSupportersRoutes } from "./routes.js";
import { createSupportersService } from "./service.js";
import { buildStripeRoutes } from "./stripeRoutes.js";

const playConfigured = false;

export interface SupportersPluginOptions {
  userExists: (userId: string) => boolean;
}

export async function supportersPlugin(app: FastifyInstance, opts: SupportersPluginOptions) {
  const service = createSupportersService(repository());

  await app.register(fastifyRateLimit, { max: 30, timeWindow: "1 minute", keyGenerator: rateLimitKey });
  await app.register(buildSupportersRoutes(service, { stripe: stripeConfigured, play: playConfigured }));

  if (stripeConfigured) {
    await app.register(
      buildStripeRoutes({
        service,
        userExists: opts.userExists,
        stripe: new Stripe(env.STRIPE_SECRET_KEY),
        webhookSecret: env.STRIPE_WEBHOOK_SECRET,
        returnUrl: `${env.FRONTEND_URL}/dashboard/support`
      })
    );
  } else {
    app.log.warn("[supporters] Stripe secret key or webhook secret not set — its checkout and webhook routes are not registered.");
  }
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
