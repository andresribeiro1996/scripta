import fastifyRateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { getUserContact } from "../auth/index.js";
import { openModerationDb } from "./adapters/sqlite/connection.js";
import { createSqliteModerationRepository } from "./adapters/sqlite/sqliteModerationRepository.js";
import type { ModerationTargets } from "./domain/ports.js";
import { moderationAlert, reporterReceipt } from "./emails.js";
import { buildModerationRoutes } from "./routes.js";
import { createModerationService } from "./service.js";

type SendEmail = (to: string, subject: string, text: string, html?: string) => Promise<void>;

export interface ModerationPluginOptions {
  targets: ModerationTargets;
  alert?: (subject: string, text: string) => Promise<void>;
  sendEmail?: SendEmail;
}

export async function moderationPlugin(app: FastifyInstance, options: ModerationPluginOptions) {
  const repo = createSqliteModerationRepository(openModerationDb());
  const service = createModerationService(repo, options.targets, () => new Date());

  await app.register(fastifyRateLimit, { global: false });
  await app.register(
    buildModerationRoutes(service, async (row, signedInUserId) => {
      try {
        const { subject, text } = moderationAlert(row);
        await options.alert?.(subject, text);
      } catch (error) {
        app.log.error({ err: error }, "content report alert failed");
      }
      try {
        const contact = signedInUserId ? getUserContact(signedInUserId) : undefined;
        if (contact && options.sendEmail) {
          const { subject, text, html } = reporterReceipt(contact.locale);
          await options.sendEmail(contact.email, subject, text, html);
        }
      } catch (error) {
        app.log.error({ err: error }, "content report receipt failed");
      }
    })
  );
}

let erasingModeration: ReturnType<typeof createSqliteModerationRepository> | undefined;

export async function deleteModerationUserData(userId: string): Promise<void> {
  (erasingModeration ??= createSqliteModerationRepository(openModerationDb())).forgetReporter(userId);
}
