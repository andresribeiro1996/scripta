import type { SocialStatus } from "./types.js";

export type SocialStatusKind = "notConfigured" | "needsReconnect" | "connected" | "notConnected";

export const canPostWith = (status: SocialStatus | undefined): boolean => (status?.connected ?? false) && !status?.needsReconnect;

export function socialStatusKind(status: SocialStatus): SocialStatusKind {
  if (!status.enabled) return "notConfigured";
  if (status.needsReconnect) return "needsReconnect";
  return status.connected ? "connected" : "notConnected";
}
