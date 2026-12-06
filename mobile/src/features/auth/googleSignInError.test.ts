import assert from "node:assert/strict";
import { test } from "node:test";
import { t } from "../../i18n";
import { GoogleSignInCancelledError, toGoogleSignInError } from "./googleSignInError";

test("a cancelled sheet maps to the cancel class", () => {
  const error = Object.assign(new Error("cancelled"), { code: "ERR_CANCELLED" });
  assert.ok(toGoogleSignInError(error) instanceof GoogleSignInCancelledError);
});

test("any other failure maps to the localized message and keeps the cause", () => {
  const coded = Object.assign(new Error("odd"), { code: "ERR_UNEXPECTED_CREDENTIAL" });
  for (const cause of [coded, new Error("boom"), "boom", null]) {
    const mapped = toGoogleSignInError(cause);
    assert.ok(!(mapped instanceof GoogleSignInCancelledError));
    assert.equal(mapped.message, t("shell.googleSignInFailed"));
    assert.equal(mapped.cause, cause);
  }
});
