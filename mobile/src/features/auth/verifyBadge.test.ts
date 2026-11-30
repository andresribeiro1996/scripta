import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountSecurity } from "@scripta/shared";
import { showVerifyBadge } from "./verifyBadge";

const account = (emailVerified: boolean) => ({ emailVerified }) as AccountSecurity;

test("the verify badge shows only once the account is known to be unverified", () => {
  assert.equal(showVerifyBadge(undefined), false);
  assert.equal(showVerifyBadge(account(false)), true);
  assert.equal(showVerifyBadge(account(true)), false);
});
