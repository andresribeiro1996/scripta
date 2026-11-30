import type { ApiRequest } from "../api/port.js";
import type { SupportAmount, SupporterStatus } from "./index.js";

export function createSupportersApi(request: ApiRequest) {
  return {
    fetchStatus(): Promise<SupporterStatus> {
      return request("/supporters/me", { auth: "required" });
    },
    startCheckout(amount: SupportAmount): Promise<{ url: string }> {
      return request("/supporters/checkout", { method: "POST", body: { amount }, auth: "required" });
    },
    submitPlayPurchase(input: { productId: string; purchaseToken: string }): Promise<{ recorded: boolean; supporterUntil: string | null }> {
      return request("/supporters/play", { method: "POST", body: input, auth: "required" });
    },
  };
}

export type SupportersApi = ReturnType<typeof createSupportersApi>;
