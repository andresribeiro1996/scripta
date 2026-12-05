import { apiPath } from "../api/path.js";
import type { ApiRequest } from "../api/port.js";
import type { ContentReportInput, ModerationImage, ModerationReport } from "./types.js";

export function createModerationApi(request: ApiRequest) {
  return {
    async submitContentReport(input: ContentReportInput): Promise<void> {
      await request("/moderation/reports", { method: "POST", auth: "optional", body: input });
    },
    async fetchModerationReports(): Promise<ModerationReport[]> {
      return (await request<{ reports: ModerationReport[] }>("/moderation/reports", { auth: "required" })).reports;
    },
    async fetchModerationImages(id: string): Promise<ModerationImage[]> {
      return (await request<{ images: ModerationImage[] }>(apiPath`/moderation/reports/${id}/images`, { auth: "required" })).images;
    },
    async dismissModerationReport(id: string): Promise<void> {
      await request(apiPath`/moderation/reports/${id}/dismiss`, { method: "POST", auth: "required" });
    },
    async takeDownModerationReport(id: string, reason: string): Promise<{ ownerNotified: boolean }> {
      return request<{ ownerNotified: boolean }>(apiPath`/moderation/reports/${id}/take-down`, {
        method: "POST",
        auth: "required",
        body: { reason },
      });
    },
    async removeModerationImages(
      id: string,
      reason: string,
      images: Pick<ModerationImage, "kind" | "id">[],
    ): Promise<{ ownerNotified: boolean; cachePurged: boolean; staleUrls: string[] }> {
      return request<{ ownerNotified: boolean; cachePurged: boolean; staleUrls: string[] }>(
        apiPath`/moderation/reports/${id}/remove-images`,
        { method: "POST", auth: "required", body: { reason, images } },
      );
    },
  };
}
