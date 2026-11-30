import { createSupportersApi, type SupportAmount } from "@scripta/shared/supporters";
import { request } from "./request";

export type { SupporterStatus } from "@scripta/shared/supporters";

export const SUPPORTER_STATUS_KEY = ["supporters", "me"] as const;

export const { fetchStatus: fetchSupporterStatus, startCheckout } = createSupportersApi(request);

export const BEFORE_KEY = "supporters.before";

export async function startSupporterCheckout(amount: SupportAmount, before: string | null): Promise<void> {
  try {
    sessionStorage.setItem(BEFORE_KEY, before ?? "none");
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  }
  const { url } = await startCheckout(amount);
  window.location.assign(url);
}
