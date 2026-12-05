import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason, type ReportTargetType } from "@scripta/shared/moderation";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config/env.js";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { authGuard, getOptionalAuthenticatedUser, isAdminUser, rateLimitKey } from "../auth/index.js";
import type { ReportRow } from "./domain/ports.js";
import type { ModerationService } from "./service.js";

const TARGET_TYPES: [ReportTargetType, ...ReportTargetType[]] = ["mural", "profile", "tierlist", "quiz", "tournament", "card", "library", "comment"];

const bodySchema = z.object({
  targetType: z.enum(TARGET_TYPES),
  targetKey: z.string().min(1).max(200),
  reason: z.enum(REPORT_REASONS as [ReportReason, ...ReportReason[]]),
  note: z.string().trim().max(REPORT_NOTE_MAX).optional(),
  email: z.string().trim().email().max(254).optional()
});

const idParams = z.object({ id: z.string().min(1) });
const reasonSchema = z.string().trim().min(1).max(500);
const takeDownBody = z.object({ reason: reasonSchema });
const removeImagesBody = z.object({
  reason: reasonSchema,
  images: z.array(z.object({ kind: z.enum(["gallery", "avatar"]), id: z.string().min(1).max(200) })).min(1).max(100)
});

async function forbidUnlessAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (!isAdminUser(request.user.id)) return reply.code(403).send({ error: "Only the admin can moderate content." });
}

const failureStatus = { not_found: [404, "Report not found."], not_open: [409, "That report is already resolved."], target_gone: [409, "That page no longer exists."], bad_image: [400, "An image does not belong to that page."] } as const;

function fail(reply: FastifyReply, failure: keyof typeof failureStatus) {
  const [status, error] = failureStatus[failure];
  return reply.code(status).send({ error });
}

export function buildModerationRoutes(service: ModerationService, onSubmitted: (row: ReportRow, signedInUserId: string | null) => Promise<void>) {
  return async function moderationRoutes(app: FastifyInstance) {
    const admin = { preHandler: [authGuard, forbidUnlessAdmin] };

    app.get("/moderation/reports", admin, async () => ({ reports: service.listOpen() }));

    app.get("/moderation/reports/:id/images", admin, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return fail(reply, "not_found");
      const images = service.images(params.data.id);
      return images === "not_found" ? fail(reply, images) : { images };
    });

    app.post("/moderation/reports/:id/dismiss", admin, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return fail(reply, "not_found");
      const result = await service.dismiss(params.data.id);
      return result === "ok" ? reply.code(204).send() : fail(reply, result);
    });

    app.post("/moderation/reports/:id/take-down", admin, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return fail(reply, "not_found");
      const body = takeDownBody.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      const result = await service.takeDown(params.data.id, body.data.reason);
      return typeof result === "string" ? fail(reply, result) : result;
    });

    app.post("/moderation/reports/:id/remove-images", admin, async (request, reply) => {
      const params = idParams.safeParse(request.params);
      if (!params.success) return fail(reply, "not_found");
      const body = removeImagesBody.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: validationMessage(localeOf(request), body.error) });
      const result = await service.removeImages(params.data.id, body.data.reason, body.data.images);
      return typeof result === "string" ? fail(reply, result) : result;
    });

    app.post("/moderation/reports", { config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: rateLimitKey } } }, async (request, reply) => {
      const locale = localeOf(request);
      const user = getOptionalAuthenticatedUser(request);
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(locale, parsed.error) });
      if (user && parsed.data.email !== undefined) return reply.code(400).send({ error: t(locale, "moderation.emailSignedIn") });

      const result = service.submit(parsed.data, {
        userId: user?.id ?? null,
        dedupeKey: rateLimitKey(request),
        locale,
        secret: env.JWT_ACCESS_SECRET
      });
      if (result === "not_found") return reply.code(404).send({ error: t(locale, "moderation.targetNotFound") });
      if (result !== "duplicate") await onSubmitted(result, user?.id ?? null);
      return reply.code(201).send({ ok: true });
    });
  };
}
