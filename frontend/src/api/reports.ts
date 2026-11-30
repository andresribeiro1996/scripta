import { reportFieldEntries, type BugReport, type ReportFields, type ReportKind } from "@scripta/shared";
import { WEB_COMMIT } from "../lib/webCommit";
import { apiFetch, apiFetchBlob } from "./client";

export function webReportFields(kind: ReportKind, message: string, userAgent: string): ReportFields {
  return { kind, message, platform: "web", os: userAgent, runtimeVersion: null, updateId: null, webCommit: WEB_COMMIT };
}

export async function submitReport(fields: ReportFields, screenshot: File | null): Promise<{ id: string }> {
  const form = new FormData();
  for (const [name, value] of reportFieldEntries(fields)) form.append(name, value);
  if (screenshot) form.append("screenshot", screenshot, screenshot.name);
  return (await apiFetch("/reports", { method: "POST", body: form })) as { id: string };
}

export function replaceReport(reports: BugReport[], updated: BugReport): BugReport[] {
  return reports.map((report) => (report.id === updated.id ? updated : report));
}

export async function fetchReports(): Promise<BugReport[]> {
  return (await apiFetch("/reports")) as BugReport[];
}

export async function setReportDone(id: string, done: boolean): Promise<BugReport> {
  return (await apiFetch(`/reports/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ done }) })) as BugReport;
}

export function fetchReportScreenshot(id: string): Promise<Blob> {
  return apiFetchBlob(`/reports/${encodeURIComponent(id)}/screenshot`);
}
