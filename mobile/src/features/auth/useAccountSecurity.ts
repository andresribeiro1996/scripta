import { useQuery } from "@tanstack/react-query";
import type { AccountSecurity } from "@scripta/shared";
import { apiClient } from "../../core/api";
import { useT } from "../../i18n";

export function useAccountSecurity(options?: { enabled?: boolean }) {
  return useQuery({ queryKey: ["account-security"], queryFn: () => apiClient.request<AccountSecurity>("/auth/account", { auth: true }), ...options });
}

export function useRequestErrorMessage(): (reason: unknown) => string {
  const t = useT();
  return (reason) => reason instanceof TypeError ? t("shell.connectFailedShort") : reason instanceof Error ? reason.message : t("shell.pleaseTryAgain");
}
