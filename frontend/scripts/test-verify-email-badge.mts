import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountSecurity } from "@scripta/shared";
import { showVerifyBadge } from "../src/auth/VerifyEmailDialog.tsx";

const account = (emailVerified: boolean) => ({ email: "a@b.c", emailVerified }) as AccountSecurity;

test("showVerifyBadge is true only for a loaded unverified account", () => {
  assert.equal(showVerifyBadge(undefined), false);
  assert.equal(showVerifyBadge(account(true)), false);
  assert.equal(showVerifyBadge(account(false)), true);
});
