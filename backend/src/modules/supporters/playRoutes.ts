import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SUPPORT_CURRENCY, amountForPlayProduct } from "@scripta/shared/supporters";
import { localeOf, t } from "../../i18n/index.js";
import { authGuard } from "../auth/index.js";
import { PlayApiError, type PlayClient } from "./play.js";
import type { SupportersService } from "./service.js";

const bodySchema = z.object({ productId: z.string().min(1).max(128), purchaseToken: z.string().min(1).max(4096) });

const REJECTED_STATUSES: ReadonlySet<number> = new Set([400, 404, 410]);

function isTransient(error: unknown): boolean {
  return (
    error instanceof PlayApiError ||
    error instanceof TypeError ||
    (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError"))
  );
}

interface PlayRoutesDeps {
  service: SupportersService;
  userExists: (userId: string) => boolean;
  play: PlayClient;
}

export function buildPlayRoutes({ service, userExists, play }: PlayRoutesDeps) {
  return async function playRoutes(app: FastifyInstance) {
    app.post(
      "/supporters/play",
      { preHandler: authGuard, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const locale = localeOf(request);
        const body = bodySchema.safeParse(request.body);
        const amountCents = body.success ? amountForPlayProduct(body.data.productId) : null;
        if (!body.success || amountCents === null) return reply.code(400).send({ error: t(locale, "supporters.invalidProduct") });
        const { productId, purchaseToken } = body.data;
        const userId = request.user.id;

        let purchase;
        try {
          purchase = await play.getPurchase(productId, purchaseToken);
        } catch (error) {
          if (error instanceof PlayApiError && REJECTED_STATUSES.has(error.status)) return reply.code(409).send({ error: t(locale, "supporters.playNotCompleted") });
          if (isTransient(error)) {
            request.log.error({ err: error }, "[supporters] Play purchase lookup failed");
            return reply.code(502).send({ error: t(locale, "supporters.playUnavailable") });
          }
          throw error;
        }
        if (purchase.purchaseState !== 0) return reply.code(409).send({ error: t(locale, "supporters.playNotCompleted") });
        if (purchase.obfuscatedExternalAccountId !== userId) return reply.code(403).send({ error: t(locale, "supporters.playAccountMismatch") });

        if (!userExists(userId)) return reply.code(403).send({ error: t(locale, "supporters.playAccountMismatch") });

        const recorded = service.recordGift({
          userId,
          source: "play",
          externalId: purchaseToken,
          amountCents,
          currency: SUPPORT_CURRENCY,
          createdAt: new Date(Number(purchase.purchaseTimeMillis)).toISOString()
        });
        if (purchase.consumptionState === 0) {
          try {
            await play.consume(productId, purchaseToken);
          } catch (error) {
            if (!isTransient(error)) throw error;
            request.log.error({ err: error }, "[supporters] Play consume failed");
            return reply.code(502).send({ error: t(locale, "supporters.playUnavailable") });
          }
        }
        return { recorded, supporterUntil: service.status(userId).supporterUntil };
      }
    );
  };
}
