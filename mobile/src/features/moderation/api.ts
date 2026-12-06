import { createModerationApi } from "@scripta/shared/moderation";
import { request } from "../../core/api";

export const { submitContentReport } = createModerationApi(request);
