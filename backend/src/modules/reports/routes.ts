import { BUG_REPORT_PLATFORMS, REPORT_FIELD_MAX, REPORT_KINDS, REPORT_MESSAGE_MAX, type BugReport } from "@scripta/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config/env.js";
import { localeOf, t } from "../../i18n/index.js";
import { ObjectStoreUnavailableError } from "../../storage/objectStore.js";
import { authGuard, rateLimitKey } from "../auth/index.js";
import { ScreenshotError } from "./domain/errors.js";
import { MAX_SCREENSHOT_UPLOAD_BYTES } from "./screenshot.js";
import type { ReportsService } from "./service.js";

const MAX_SCREENSHOT_MB = MAX_SCREENSHOT_UPLOAD_BYTES / (1024 * 1024);

const buildField = z
  .string()
  .optional()
  .transform((value) => value?.slice(0, REPORT_FIELD_MAX) || null);

const submissionSchema = z.object({
  message: z.string({ message: "reports.invalidMessage" }).trim().min(1, "reports.invalidMessage").max(REPORT_MESSAGE_MAX, "reports.invalidMessage"),
  kind: z.enum(REPORT_KINDS as [string, ...string[]], { message: "reports.invalidKind" }).default("bug"),
  platform: z.enum(BUG_REPORT_PLATFORMS as [string, ...string[]], { message: "reports.invalidPlatform" }),
  os: buildField,
  runtimeVersion: buildField,
  updateId: buildField,
  webCommit: buildField
});

const idParamSchema = z.object({ id: z.string() });
const doneBodySchema = z.object({ done: z.boolean() });

async function forbidUnlessAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (env.ADMIN_USER_ID === "" || request.user.id !== env.ADMIN_USER_ID) {
    return reply.code(403).send({ error: "Only the admin can read bug reports." });
  }
}

export function buildReportsRoutes(service: ReportsService, onSubmitted: (report: BugReport) => void) {
  return async function reportsRoutes(app: FastifyInstance) {
    app.post(
      "/reports",
      {
        preHandler: authGuard,
        bodyLimit: MAX_SCREENSHOT_UPLOAD_BYTES + 64 * 1024,
        config: { rateLimit: { max: 10, timeWindow: "1 hour", keyGenerator: rateLimitKey } }
      },
      async (request, reply) => {
        const fields: Record<string, string> = {};
        let screenshot: Buffer | null = null;
        try {
          for await (const part of request.parts()) {
            if (part.type === "file") {
              const bytes = await part.toBuffer();
              if (part.fieldname === "screenshot") screenshot = bytes;
            } else if (typeof part.value === "string") {
              fields[part.fieldname] = part.value;
            }
          }
        } catch (error) {
          if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
            return reply.code(413).send({ error: t(localeOf(request), "reports.screenshotTooBig", { mb: MAX_SCREENSHOT_MB }) });
          }
          throw error;
        }

        if (typeof fields.message === "string") fields.message = fields.message.replaceAll("\r\n", "\n");
        const parsed = submissionSchema.safeParse(fields);
        if (!parsed.success) {
          const [issue] = parsed.error.issues as [(typeof parsed.error.issues)[number]];
          const key = issue.message as Parameters<typeof t>[1];
          const vars = key === "reports.invalidMessage" ? { max: REPORT_MESSAGE_MAX } : undefined;
          return reply.code(400).send({ error: t(localeOf(request), key, vars), field: String(issue.path[0]) });
        }

        try {
          const report = await service.submit(request.user, { ...parsed.data, kind: parsed.data.kind as BugReport["kind"], platform: parsed.data.platform as BugReport["platform"], screenshot });
          onSubmitted(report);
          return reply.code(201).send({ id: report.id });
        } catch (error) {
          if (error instanceof ScreenshotError) {
            return reply.code(400).send({ error: t(localeOf(request), error.key, error.vars), field: "screenshot" });
          }
          if (error instanceof ObjectStoreUnavailableError) {
            request.log.error({ err: error }, "bug report screenshot store unavailable");
            return reply.code(503).send({ error: t(localeOf(request), "common.requestFailed") });
          }
          throw error;
        }
      }
    );

    app.get("/reports", { preHandler: [authGuard, forbidUnlessAdmin] }, async () => service.list());

    app.patch("/reports/:id", { preHandler: [authGuard, forbidUnlessAdmin] }, async (request, reply) => {
      const params = idParamSchema.parse(request.params);
      const body = doneBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: "done must be a boolean." });
      const report = service.setDone(params.id, body.data.done);
      if (!report) return reply.code(404).send({ error: "No such report." });
      return report;
    });

    app.get("/reports/:id/screenshot", { preHandler: [authGuard, forbidUnlessAdmin] }, async (request, reply) => {
      const params = idParamSchema.parse(request.params);
      const bytes = await service.screenshot(params.id);
      if (!bytes) return reply.code(404).send({ error: "No such screenshot." });
      return reply.header("Content-Type", "image/webp").header("Cache-Control", "private, no-store").send(bytes);
    });
  };
}
