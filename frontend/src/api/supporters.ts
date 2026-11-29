import { createSupportersApi } from "@scripta/shared/supporters";
import { request } from "./request";

export type { SupporterStatus } from "@scripta/shared/supporters";

export const SUPPORTER_STATUS_KEY = ["supporters", "me"] as const;

export const { fetchStatus: fetchSupporterStatus } = createSupportersApi(request);
