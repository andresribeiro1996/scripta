import type { Locale } from "@scripta/shared/i18n";
import type { ReportTargetType } from "@scripta/shared/moderation";
import { env } from "../../config/env.js";
import { t } from "../../i18n/index.js";
import { renderEmail } from "../auth/index.js";
import type { ReportRow } from "./domain/ports.js";

export function moderationAlert(row: ReportRow): { subject: string; text: string } {
  return {
    subject: t("en", "moderation.alertSubject", { type: row.target_type, title: row.target_title.replace(/\s+/g, " ").slice(0, 200) }),
    text: `${t("en", "moderation.alertBody", { reason: row.reason, note: row.note ?? "" })}\n\n${env.FRONTEND_URL}/admin/moderation`
  };
}

export function reporterReceipt(locale: Locale): { subject: string; text: string; html: string } {
  const mail = renderEmail({ heading: t(locale, "moderation.receiptHeading"), paragraphs: [t(locale, "moderation.receiptBody")] }, env.FRONTEND_URL, locale);
  return { subject: t(locale, "moderation.receiptSubject"), ...mail };
}

export const LEGAL_CONTACT = "privacy@atmyshelf.com";

export function ownerRemoval(locale: Locale, targetType: ReportTargetType, title: string, imageCount: number | null, reason: string): { subject: string; text: string; html: string } {
  const type = t(locale, `moderation.type.${targetType}`);
  const what = imageCount === null ? t(locale, "moderation.ownerPageRemoved", { type, title }) : t(locale, "moderation.ownerImagesRemoved", { count: imageCount, type, title });
  const mail = renderEmail(
    {
      heading: t(locale, "moderation.ownerHeading"),
      paragraphs: [what, t(locale, "moderation.ownerReason", { reason }), t(locale, "moderation.ownerContest", { url: `${env.FRONTEND_URL}/terms`, contact: LEGAL_CONTACT })]
    },
    env.FRONTEND_URL,
    locale
  );
  return { subject: t(locale, "moderation.ownerSubject"), ...mail };
}

export function reporterDecision(locale: Locale, actioned: boolean): { subject: string; text: string; html: string } {
  const mail = renderEmail(
    { heading: t(locale, "moderation.decisionHeading"), paragraphs: [t(locale, actioned ? "moderation.decisionActioned" : "moderation.decisionDismissed")] },
    env.FRONTEND_URL,
    locale
  );
  return { subject: t(locale, "moderation.decisionSubject"), ...mail };
}
