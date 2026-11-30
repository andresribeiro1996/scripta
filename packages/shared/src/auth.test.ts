import assert from "node:assert/strict";
import { test } from "node:test";
import { EMAIL_UNVERIFIED, isEmailUnverified, isValidUsername, showVerifyBadge, type AccountSecurity } from "./auth.js";

test("isValidUsername checks the trimmed value", () => {
  assert.equal(isValidUsername("ab"), false);
  assert.equal(isValidUsername("abc"), true);
  assert.equal(isValidUsername("a b c"), false);
  assert.equal(isValidUsername("a".repeat(30)), true);
  assert.equal(isValidUsername("a".repeat(31)), false);
  assert.equal(isValidUsername(" abc "), true);
});

test("isEmailUnverified matches the code on any object", () => {
  assert.equal(EMAIL_UNVERIFIED, "email_unverified");
  assert.equal(isEmailUnverified({ code: "email_unverified" }), true);
  assert.equal(isEmailUnverified(new Error("x")), false);
  assert.equal(isEmailUnverified({ status: 403 }), false);
  assert.equal(isEmailUnverified(null), false);
});

test("showVerifyBadge is true only for a loaded unverified account", () => {
  const account = (emailVerified: boolean) => ({ email: "a@b.c", emailVerified }) as AccountSecurity;
  assert.equal(showVerifyBadge(undefined), false);
  assert.equal(showVerifyBadge(account(true)), false);
  assert.equal(showVerifyBadge(account(false)), true);
});
