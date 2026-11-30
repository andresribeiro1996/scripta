import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { z } from "zod";
import { SUPPORT_AMOUNTS, SUPPORT_CURRENCY, type SupportAmount } from "@scripta/shared/supporters";
import { localeOf, t } from "../../i18n/index.js";
import { authGuard } from "../auth/index.js";
import type { SupportersService } from "./service.js";

const checkoutSchema = z.object({
  amount: z.number().refine((amount): amount is SupportAmount => SUPPORT_AMOUNTS.some((listed) => listed === amount))
});

function supportAmount(cents: number | null): SupportAmount | undefined {
  return SUPPORT_AMOUNTS.find((amount) => amount === cents);
}

function paymentIntentId(value: string | { id: string } | null): string | null {
  return typeof value === "string" ? value : (value?.id ?? null);
}

interface StripeRoutesDeps {
  service: SupportersService;
  userExists: (userId: string) => boolean;
  stripe: Pick<Stripe, "checkout" | "webhooks">;
  webhookSecret: string;
  returnUrl: string;
}

export function buildStripeRoutes({ service, userExists, stripe, webhookSecret, returnUrl }: StripeRoutesDeps) {
  return async function stripeRoutes(app: FastifyInstance) {
    app.post(
      "/supporters/checkout",
      { preHandler: authGuard, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
      async (request, reply) => {
        const body = checkoutSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ error: t(localeOf(request), "supporters.invalidAmount") });
        const userId = request.user.id;
        const amount = body.data.amount;
        let session: Stripe.Checkout.Session;
        try {
          session = await stripe.checkout.sessions.create({
            mode: "payment",
            payment_method_types: ["card", "mb_way"],
            client_reference_id: userId,
            metadata: { userId, amountCents: String(amount) },
            payment_intent_data: { metadata: { userId } },
            line_items: [
              {
                quantity: 1,
                price_data: { currency: SUPPORT_CURRENCY, unit_amount: amount, product_data: { name: "Support Atmyshelf" } }
              }
            ],
            success_url: `${returnUrl}?paid=1`,
            cancel_url: returnUrl
          });
        } catch (error) {
          if (error instanceof Stripe.errors.StripeError) {
            request.log.error({ type: error.type, code: error.code, statusCode: error.statusCode }, "[supporters] Stripe checkout session failed");
            return reply.code(502).send({ error: t(localeOf(request), "supporters.checkoutUnavailable") });
          }
          throw error;
        }
        return { url: session.url };
      }
    );

    await app.register(async (hook) => {
      hook.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
      hook.post("/supporters/stripe/webhook", { config: { rateLimit: false } }, async (request, reply) => {
        const signature = request.headers["stripe-signature"];
        if (typeof signature !== "string") {
          return reply.code(400).send({ error: t(localeOf(request), "supporters.badSignature") });
        }
        let event: Stripe.Event;
        try {
          event = stripe.webhooks.constructEvent(request.body as Buffer, signature, webhookSecret);
        } catch (error) {
          if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
            return reply.code(400).send({ error: t(localeOf(request), "supporters.badSignature") });
          }
          throw error;
        }

        if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
          const session = event.data.object;
          const externalId = paymentIntentId(session.payment_intent);
          if (session.payment_status === "paid" && session.client_reference_id && externalId) {
            const amountCents = supportAmount(session.amount_total);
            if (amountCents === undefined) {
              request.log.warn({ amountTotal: session.amount_total, externalId }, "[supporters] ignoring a paid session with an unlisted amount");
            } else if (!userExists(session.client_reference_id)) {
              request.log.warn({ externalId }, "[supporters] ignoring a paid session for a deleted account");
            } else {
              service.recordGift({
                userId: session.client_reference_id,
                source: "stripe",
                externalId,
                amountCents,
                currency: session.currency ?? SUPPORT_CURRENCY,
                createdAt: new Date(event.created * 1000).toISOString()
              });
            }
          }
        } else if (event.type === "charge.refunded") {
          const externalId = paymentIntentId(event.data.object.payment_intent);
          if (externalId) service.revokeGift("stripe", externalId);
        } else if (event.type === "charge.dispute.created") {
          const externalId = paymentIntentId(event.data.object.payment_intent);
          if (externalId) service.revokeGift("stripe", externalId);
        }
        return { received: true };
      });
    });
  };
}
