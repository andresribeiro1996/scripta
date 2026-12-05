import { createModerationApi } from "@scripta/shared";
import { request } from "./request";

export const {
  submitContentReport,
  fetchModerationReports,
  fetchModerationImages,
  dismissModerationReport,
  takeDownModerationReport,
  removeModerationImages,
} = createModerationApi(request);
