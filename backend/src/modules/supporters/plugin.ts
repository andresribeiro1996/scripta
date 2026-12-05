import fastifyRateLimit from "@fastify/rate-limit";
import type { UserDataOwner } from "../../userData.js";
import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { env, playConfigured, stripeConfigured } from "../../config/env.js";
import { createJobs } from "../../jobs.js";
import { rateLimitKey } from "../auth/index.js";
import { openSupportersDb } from "./adapters/sqlite/connection.js";
import { createSqliteSupportersRepository } from "./adapters/sqlite/sqliteSupportersRepository.js";
import { createPlayClient, revokeVoidedPlayPurchases } from "./play.js";
import { buildPlayRoutes } from "./playRoutes.js";
import { buildSupportersRoutes } from "./routes.js";
import { createSupportersService } from "./service.js";
import { buildStripeRoutes } from "./stripeRoutes.js";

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

  if (playConfigured) {
    const play = createPlayClient(env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, env.GOOGLE_PLAY_PACKAGE_NAME);
    await app.register(buildPlayRoutes({ service, userExists: opts.userExists, play }));
    const jobs = createJobs(app.log);
    jobs.every("play voided purchases", 24 * 60 * 60 * 1000, () => revokeVoidedPlayPurchases({ play, service }), 240_000);
    app.addHook("onClose", async () => jobs.stopAll());
  } else {
    app.log.warn("[supporters] Google Play service account not set — its purchase route and voided-purchases job are not registered.");
  }
}

let readingSupporters: ReturnType<typeof createSqliteSupportersRepository> | undefined;

function repository() {
  return (readingSupporters ??= createSqliteSupportersRepository(openSupportersDb()));
}

export const supportersUserData: UserDataOwner = {
  erase: (userId) => repository().deleteUserData(userId)
};

export function currentSupporterIds(): ReadonlySet<string> {
  return createSupportersService(repository()).currentSupporterIds();
}
