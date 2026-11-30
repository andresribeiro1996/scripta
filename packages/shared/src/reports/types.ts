export type BugReportPlatform = "android" | "ios" | "web";

export const BUG_REPORT_PLATFORMS: readonly BugReportPlatform[] = ["android", "ios", "web"];

export type ReportKind = "bug" | "idea";

export const REPORT_KINDS: readonly ReportKind[] = ["bug", "idea"];

export const REPORT_MESSAGE_MAX = 4000;
export const REPORT_FIELD_MAX = 300;

export interface ReportBuild {
  platform: BugReportPlatform;
  os: string | null;
  runtimeVersion: string | null;
  updateId: string | null;
  webCommit: string | null;
}

export interface ReportFields extends ReportBuild {
  kind: ReportKind;
  message: string;
}

export interface BugReport extends ReportFields {
  id: string;
  userId: string;
  username: string | null;
  email: string;
  hasScreenshot: boolean;
  createdAt: string;
  doneAt: string | null;
}
