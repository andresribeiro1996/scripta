import fastifyMultipart from "@fastify/multipart";
import type { UserDataOwner } from "../../userData.js";
import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { openReportsDb } from "./adapters/sqlite/connection.js";
import { createSqliteReportsRepository } from "./adapters/sqlite/sqliteReportsRepository.js";
import { reportAlert } from "./alert.js";
import { buildReportsRoutes } from "./routes.js";
import { MAX_SCREENSHOT_UPLOAD_BYTES } from "./screenshot.js";
import { createScreenshotStore } from "./screenshotStore.js";
import { createReportsService, eraseUserReports } from "./service.js";

export interface ReportsPluginOptions {
  alert?: (subject: string, text: string) => Promise<void>;
}

export async function reportsPlugin(app: FastifyInstance, options: ReportsPluginOptions = {}) {
  const repo = createSqliteReportsRepository(openReportsDb());
  const service = createReportsService(repo, createScreenshotStore(), () => new Date(), app.log);

  await app.register(fastifyRateLimit, { global: false });
  await app.register(fastifyMultipart, { limits: { fileSize: MAX_SCREENSHOT_UPLOAD_BYTES, files: 1, fields: 7, fieldSize: 16 * 1024, parts: 8 } });
  await app.register(
    buildReportsRoutes(service, (report) => {
      Promise.resolve()
        .then(() => {
          const { subject, text } = reportAlert(report, env.FRONTEND_URL);
          return options.alert?.(subject, text);
        })
        .catch((error) => app.log.error({ err: error }, "bug report alert failed"));
    })
  );
}

let erasingReports: { repo: ReturnType<typeof createSqliteReportsRepository>; store: ReturnType<typeof createScreenshotStore> } | undefined;

export const reportsUserData: UserDataOwner = {
  erase: async (userId) => {
    erasingReports ??= { repo: createSqliteReportsRepository(openReportsDb()), store: createScreenshotStore() };
    await eraseUserReports(erasingReports.repo, erasingReports.store, userId);
  }
};
