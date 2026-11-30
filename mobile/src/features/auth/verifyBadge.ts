import type { AccountSecurity } from "@scripta/shared";

export function showVerifyBadge(account: AccountSecurity | undefined): boolean {
  return account?.emailVerified === false;
}
