import fastifyRateLimit from "@fastify/rate-limit";
import type { UserDataOwner } from "../../userData.js";
import type { FastifyInstance } from "fastify";
import type { Locale } from "@scripta/shared/i18n";
import { findSavedLocale, getUserContact } from "../auth/index.js";
import { openModerationDb } from "./adapters/sqlite/connection.js";
import { createSqliteModerationRepository } from "./adapters/sqlite/sqliteModerationRepository.js";
import type { ModerationTargets } from "./domain/ports.js";
import { moderationAlert, ownerRemoval, reporterDecision, reporterReceipt } from "./emails.js";
import { buildModerationRoutes } from "./routes.js";
import { createModerationService } from "./service.js";

type SendEmail = (to: string, subject: string, text: string, html?: string) => Promise<void>;

export interface ModerationPluginOptions {
  targets: ModerationTargets;
  alert?: (subject: string, text: string) => Promise<void>;
  sendEmail?: SendEmail;
  purge: (urls: string[]) => Promise<boolean>;
}

export async function moderationPlugin(app: FastifyInstance, options: ModerationPluginOptions) {
  const repo = createSqliteModerationRepository(openModerationDb());
  const { sendEmail } = options;
  const service = createModerationService(repo, options.targets, () => new Date(), {
    purge: options.purge,
    logError: (error, message) => app.log.error({ err: error }, message),
    async notifyOwner(row, imageCount, reason) {
      try {
        const contact = getUserContact(row.owner_id);
        if (!contact || !sendEmail) return false;
        const { subject, text, html } = ownerRemoval(contact.locale, row.target_type, row.target_title, imageCount, reason);
        await sendEmail(contact.email, subject, text, html);
        return true;
      } catch (error) {
        app.log.error({ err: error }, "content removal owner email failed");
        return false;
      }
    },
    async notifyReporters(rows, actioned) {
      for (const row of rows) {
        try {
          const contact = row.reporter_id ? getUserContact(row.reporter_id) : undefined;
          const to = row.reporter_email ?? contact?.email;
          if (!to || !sendEmail) continue;
          const { subject, text, html } = reporterDecision(((row.reporter_id ? findSavedLocale(row.reporter_id) : null) ?? row.reporter_locale ?? "en") as Locale, actioned);
          await sendEmail(to, subject, text, html);
        } catch (error) {
          app.log.error({ err: error }, "content report decision email failed");
        }
      }
    }
  });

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

export const moderationUserData: UserDataOwner = {
  erase: (userId) => (erasingModeration ??= createSqliteModerationRepository(openModerationDb())).forgetReporter(userId)
};
