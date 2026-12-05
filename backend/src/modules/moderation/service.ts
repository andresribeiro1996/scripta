import { createHmac, randomUUID } from "node:crypto";
import type { ContentReportInput, ModerationImage, ModerationReport } from "@scripta/shared/moderation";
import { getUserContact } from "../auth/index.js";
import type { ModerationRepository, ModerationTargets, ReportRow, ResolvedTarget } from "./domain/ports.js";

export interface ReporterContext {
  userId: string | null;
  dedupeKey: string;
  locale: string;
  secret: string;
}

export interface ModerationDeps {
  purge: (urls: string[]) => Promise<boolean>;
  notifyOwner: (row: ReportRow, imageCount: number | null, reason: string) => Promise<boolean>;
  notifyReporters: (rows: ReportRow[], actioned: boolean) => Promise<void>;
  logError: (error: unknown, message: string) => void;
}

export type AdminActionFailure = "not_found" | "not_open" | "target_gone" | "bad_image";

export interface RemoveImagesResult {
  ownerNotified: boolean;
  cachePurged: boolean;
  staleUrls: string[];
}

const targetOf = (row: ReportRow): ResolvedTarget => ({
  type: row.target_type,
  id: row.target_id,
  ownerId: row.owner_id,
  ownerUsername: row.owner_username,
  title: row.target_title
});

export function createModerationService(repo: ModerationRepository, targets: ModerationTargets, now: () => Date, deps: ModerationDeps) {
  const openReport = (id: string): ReportRow | "not_found" | "not_open" => {
    const row = repo.find(id);
    if (!row) return "not_found";
    return row.status === "open" ? row : "not_open";
  };

  const targetUrlOf = (row: ReportRow): string | null => {
    if (row.target_type !== "profile") return targets.url(row.target_type, row.target_key);
    const username = row.owner_id ? getUserContact(row.owner_id)?.username : null;
    return username ? targets.url("profile", username) : null;
  };

  return {
    listOpen(): ModerationReport[] {
      const rows = repo.listOpen();
      const perTarget = new Map<string, number>();
      for (const row of rows) perTarget.set(`${row.target_type}:${row.target_id}`, (perTarget.get(`${row.target_type}:${row.target_id}`) ?? 0) + 1);
      return rows.map((row) => {
        const username = row.reporter_id ? getUserContact(row.reporter_id)?.username : null;
        return {
          id: row.id,
          targetType: row.target_type,
          targetTitle: row.target_title,
          targetUrl: targetUrlOf(row),
          ownerUsername: row.owner_username,
          reason: row.reason,
          note: row.note,
          reporter: username ? `@${username}` : (row.reporter_email ?? "anonymous"),
          createdAt: row.created_at,
          targetExists: targets.exists(row.target_type, row.target_id),
          openReportsOnTarget: (perTarget.get(`${row.target_type}:${row.target_id}`) ?? 1) - 1
        };
      });
    },

    images(id: string): ModerationImage[] | "not_found" {
      const row = repo.find(id);
      return row ? targets.images(targetOf(row)) : "not_found";
    },

    async dismiss(id: string): Promise<"ok" | AdminActionFailure> {
      const row = openReport(id);
      if (typeof row === "string") return row;
      repo.resolve([id], { status: "dismissed", action: null, action_reason: null, removed_images: null, owner_notified: null, resolved_at: now().toISOString() });
      await deps.notifyReporters([row], false);
      return "ok";
    },

    async takeDown(id: string, reason: string): Promise<{ ownerNotified: boolean } | AdminActionFailure> {
      const row = openReport(id);
      if (typeof row === "string") return row;
      if (!targets.exists(row.target_type, row.target_id)) return "target_gone";
      targets.takeDownPage(targetOf(row));
      const open = repo.openForTarget(row.target_type, row.target_id);
      const ids = open.map((r) => r.id);
      repo.resolve(ids, { status: "actioned", action: "page_removed", action_reason: reason, removed_images: null, owner_notified: 0, resolved_at: now().toISOString() });
      const ownerNotified = await deps.notifyOwner(row, null, reason);
      if (ownerNotified) repo.setOwnerNotified(ids, 1);
      await deps.notifyReporters(open, true);
      return { ownerNotified };
    },

    async removeImages(id: string, reason: string, requested: Array<{ kind: ModerationImage["kind"]; id: string }>): Promise<RemoveImagesResult | AdminActionFailure> {
      const images = [...new Map(requested.map((image) => [`${image.kind}:${image.id}`, image])).values()];
      const row = openReport(id);
      if (typeof row === "string") return row;
      const target = targetOf(row);
      const available = targets.images(target);
      const chosen = images.map((image) => available.find((a) => a.kind === image.kind && a.id === image.id));
      if (chosen.some((image) => image === undefined)) return "bad_image";

      const stale = new Set<string>();
      const removed: string[] = [];
      let removalError: unknown;
      try {
        for (const image of chosen as ModerationImage[]) {
          for (const url of await targets.removeImage(target, image)) stale.add(url);
          removed.push(`${image.kind}:${image.id}`);
        }
      } catch (error) {
        removalError = error;
      }
      const staleUrls = [...stale];

      let cachePurged = true;
      if (staleUrls.length > 0) {
        cachePurged = false;
        try {
          cachePurged = await deps.purge(staleUrls);
          if (!cachePurged) deps.logError(new Error("purge was not accepted"), `cdn purge failed; stale urls: ${staleUrls.join(" ")}`);
        } catch (error) {
          deps.logError(error, `cdn purge failed; stale urls: ${staleUrls.join(" ")}`);
        }
      }
      if (removalError !== undefined) {
        deps.logError(removalError, `image removal failed partway; removed images: ${removed.join(" ")}; stale urls: ${staleUrls.join(" ")}`);
        throw removalError;
      }

      const open = repo.openForTarget(row.target_type, row.target_id);
      const ids = open.map((r) => r.id);
      repo.resolve(ids, {
        status: "actioned",
        action: "images_removed",
        action_reason: reason,
        removed_images: JSON.stringify(images.map(({ kind, id: imageId }) => ({ kind, id: imageId }))),
        owner_notified: 0,
        resolved_at: now().toISOString()
      });
      const ownerNotified = await deps.notifyOwner(row, images.length, reason);
      if (ownerNotified) repo.setOwnerNotified(ids, 1);
      await deps.notifyReporters(open, true);
      return { ownerNotified, cachePurged, staleUrls };
    },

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
