import { createSupportersApi } from "@scripta/shared/supporters";
import { request } from "../../core/api";

export const SUPPORTER_STATUS_KEY = ["supporters", "me"] as const;

export const { fetchStatus: fetchSupporterStatus, submitPlayPurchase } = createSupportersApi(request);
