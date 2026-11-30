import type { ReportBuild, ReportKind } from "@scripta/shared";

export interface ReportRow extends ReportBuild {
  id: string;
  userId: string;
  username: string | null;
  email: string;
  message: string;
  kind: ReportKind;
  screenshotKey: string | null;
  createdAt: string;
  doneAt: string | null;
}

export interface ReportsRepository {
  insert(row: ReportRow): void;
  list(): ReportRow[];
  find(id: string): ReportRow | null;
  setDone(id: string, doneAt: string | null): ReportRow | null;
  screenshotKeysFor(userId: string): string[];
  deleteForUser(userId: string): void;
}
