import { REPORT_NOTE_MAX, REPORT_REASONS, type ReportTargetType } from "@scripta/shared/moderation";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../../config/env.js";
import { localeOf, t, validationMessage } from "../../i18n/index.js";
import { getOptionalAuthenticatedUser, rateLimitKey } from "../auth/index.js";
import type { ReportRow } from "./domain/ports.js";
import type { ModerationService } from "./service.js";

const TARGET_TYPES: [ReportTargetType, ...ReportTargetType[]] = ["mural", "profile", "tierlist", "quiz", "tournament", "card", "library", "comment"];

const bodySchema = z.object({
  targetType: z.enum(TARGET_TYPES),
  targetKey: z.string().min(1).max(200),
  reason: z.enum(REPORT_REASONS as [string, ...string[]]),
  note: z.string().trim().max(REPORT_NOTE_MAX).optional(),
  email: z.string().trim().email().max(254).optional()
});

export function buildModerationRoutes(service: ModerationService, onSubmitted: (row: ReportRow, signedInUserId: string | null) => void) {
  return async function moderationRoutes(app: FastifyInstance) {
    app.post("/moderation/reports", { config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: rateLimitKey } } }, async (request, reply) => {
      const locale = localeOf(request);
      const user = getOptionalAuthenticatedUser(request);
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: validationMessage(locale, parsed.error) });
      if (user && parsed.data.email !== undefined) return reply.code(400).send({ error: t(locale, "moderation.emailSignedIn") });

      const result = service.submit(parsed.data as Parameters<ModerationService["submit"]>[0], {
        userId: user?.id ?? null,
        dedupeKey: rateLimitKey(request),
        locale,
        secret: env.JWT_ACCESS_SECRET
      });
      if (result === "not_found") return reply.code(404).send({ error: t(locale, "moderation.targetNotFound") });
      if (result !== "duplicate") onSubmitted(result, user?.id ?? null);
      return reply.code(201).send({ ok: true });
    });
  };
}
