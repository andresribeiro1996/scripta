import type { ModerationImage, ReportReason, ReportTargetType } from "@scripta/shared/moderation";

export type ReportStatus = "open" | "actioned" | "dismissed";
export type ReportAction = "page_removed" | "images_removed";

export interface ReportRow {
  id: string;
  target_type: ReportTargetType;
  target_key: string;
  target_id: string;
  owner_id: string;
  owner_username: string | null;
  target_title: string;
  reason: ReportReason;
  note: string | null;
  reporter_id: string | null;
  reporter_email: string | null;
  reporter_key_hash: string | null;
  reporter_locale: string | null;
  status: ReportStatus;
  action: ReportAction | null;
  action_reason: string | null;
  removed_images: string | null;
  owner_notified: 0 | 1 | null;
  created_at: string;
  resolved_at: string | null;
}

export interface ResolveFields {
  status: Exclude<ReportStatus, "open">;
  action: ReportAction | null;
  action_reason: string | null;
  removed_images: string | null;
  owner_notified: 0 | 1 | null;
  resolved_at: string;
}

export interface ModerationRepository {
  insertIfNew(row: ReportRow): boolean;
  listOpen(): ReportRow[];
  find(id: string): ReportRow | undefined;
  openForTarget(type: ReportTargetType, targetId: string): ReportRow[];
  resolve(ids: string[], fields: ResolveFields): void;
  setOwnerNotified(ids: string[], notified: 0 | 1): void;
  forgetReporter(userId: string): void;
}

export interface ResolvedTarget {
  type: ReportTargetType;
  id: string;
  ownerId: string;
  ownerUsername: string | null;
  title: string;
}

export interface ModerationTargets {
  resolve(type: ReportTargetType, key: string): ResolvedTarget | undefined;
  exists(type: ReportTargetType, id: string): boolean;
  url(type: ReportTargetType, key: string): string | null;
  takeDownPage(target: ResolvedTarget): void;
  images(target: ResolvedTarget): ModerationImage[];
  removeImage(target: ResolvedTarget, image: ModerationImage): Promise<string[]>;
}
