import { createHmac, randomUUID } from "node:crypto";
import type { ContentReportInput } from "@scripta/shared/moderation";
import type { ModerationRepository, ModerationTargets, ReportRow } from "./domain/ports.js";

export interface ReporterContext {
  userId: string | null;
  dedupeKey: string;
  locale: string;
  secret: string;
}

export function createModerationService(repo: ModerationRepository, targets: ModerationTargets, now: () => Date) {
  return {
    submit(input: ContentReportInput, reporter: ReporterContext): ReportRow | "not_found" | "duplicate" {
      const target = targets.resolve(input.targetType, input.targetKey);
      if (!target) return "not_found";
      const row: ReportRow = {
        id: randomUUID(),
        target_type: target.type,
        target_key: input.targetKey,
        target_id: target.id,
        owner_id: target.ownerId,
        owner_username: target.ownerUsername,
        target_title: target.title,
        reason: input.reason,
        note: input.note || null,
        reporter_id: reporter.userId,
        reporter_email: input.email || null,
        reporter_key_hash: createHmac("sha256", reporter.secret).update(`moderation-dedupe:${reporter.dedupeKey}`).digest("hex"),
        reporter_locale: reporter.locale,
        status: "open",
        action: null,
        action_reason: null,
        removed_images: null,
        owner_notified: null,
        created_at: now().toISOString(),
        resolved_at: null
      };
      return repo.insertIfNew(row) ? row : "duplicate";
    }
  };
}

export type ModerationService = ReturnType<typeof createModerationService>;
