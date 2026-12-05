import { apiPath } from "../api/path.js";
import type { ApiRequest } from "../api/port.js";
import type { BugReport } from "./types.js";

export function createReportsApi(request: ApiRequest) {
  return {
    submitReport(form: FormData): Promise<{ id: string }> {
      return request("/reports", { method: "POST", body: form, auth: "required" });
    },
    fetchReports(): Promise<BugReport[]> {
      return request("/reports", { auth: "required" });
    },
    setReportDone(id: string, done: boolean): Promise<BugReport> {
      return request(apiPath`/reports/${id}`, { method: "PATCH", body: { done }, auth: "required" });
    },
  };
}

export type ReportsApi = ReturnType<typeof createReportsApi>;
