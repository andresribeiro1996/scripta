export type ReportTargetType = "mural" | "profile" | "tierlist" | "quiz" | "tournament" | "card" | "library" | "comment";
export type ReportReason = "sexual" | "harassment" | "illegal" | "other";
export const REPORT_REASONS: readonly ReportReason[] = ["sexual", "harassment", "illegal", "other"];
export const REPORT_NOTE_MAX = 1000;

export interface ContentReportInput {
  targetType: ReportTargetType;
  targetKey: string;
  reason: ReportReason;
  note?: string;
  email?: string;
}

export interface ModerationImage {
  kind: "gallery" | "avatar";
  id: string;
  url: string;
}

export interface ModerationReport {
  id: string;
  targetType: ReportTargetType;
  targetTitle: string;
  targetUrl: string | null;
  ownerUsername: string | null;
  reason: ReportReason;
  note: string | null;
  reporter: string;
  createdAt: string;
  targetExists: boolean;
  openReportsOnTarget: number;
}

export interface BlockedUser {
  username: string;
  avatarUrl: string | null;
}
