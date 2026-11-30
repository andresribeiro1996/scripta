import { useQuery } from "@tanstack/react-query";
import type { AccountSecurity } from "@scripta/shared";
import { apiClient } from "../../core/api";

export function useAccountSecurity(options?: { enabled?: boolean }) {
  return useQuery({ queryKey: ["account-security"], queryFn: () => apiClient.request<AccountSecurity>("/auth/account", { auth: true }), ...options });
}
