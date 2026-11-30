import { useQuery } from "@tanstack/react-query";
import type { AccountSecurity } from "@scripta/shared";
import { apiFetch } from "../api/client";

export function useAccountSecurity(options?: { enabled?: boolean; refetchOnWindowFocus?: boolean }) {
  return useQuery({ queryKey: ["account-security"], queryFn: () => apiFetch("/auth/account") as Promise<AccountSecurity>, ...options });
}
