import type { Locale } from "@scripta/shared/i18n";
import { env } from "../../config/env.js";
import { t } from "../../i18n/index.js";
import { renderEmail } from "../auth/index.js";
import type { ReportRow } from "./domain/ports.js";

export function moderationAlert(row: ReportRow): { subject: string; text: string } {
  return {
    subject: t("en", "moderation.alertSubject", { type: row.target_type, title: row.target_title.replace(/\s+/g, " ") }),
    text: `${t("en", "moderation.alertBody", { reason: row.reason, note: row.note ?? "" })}\n\n${env.FRONTEND_URL}/admin/moderation`
  };
}

export function reporterReceipt(locale: Locale): { subject: string; text: string; html: string } {
  const mail = renderEmail({ heading: t(locale, "moderation.receiptHeading"), paragraphs: [t(locale, "moderation.receiptBody")] }, env.FRONTEND_URL, locale);
  return { subject: t(locale, "moderation.receiptSubject"), ...mail };
}
