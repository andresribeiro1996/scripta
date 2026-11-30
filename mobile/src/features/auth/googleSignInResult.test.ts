/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizationCodeFromGoogleRedirect, GoogleSignInStateMismatchError } from "./googleSignInResult.js";

test("accepts the authorization code when the returned state matches", () => {
  assert.equal(authorizationCodeFromGoogleRedirect("scripta://oauth-redirect?code=code-1&state=nonce-1", "nonce-1"), "code-1");
});

test("rejects the authorization code when the returned state does not match", () => {
  assert.throws(
    () => authorizationCodeFromGoogleRedirect("scripta://oauth-redirect?code=attacker-code&state=wrong", "nonce-1"),
    GoogleSignInStateMismatchError,
  );
});

test("accepts the authorization code returned on the App Link when the state matches", () => {
  assert.equal(authorizationCodeFromGoogleRedirect("https://atmyshelf.com/oauth-redirect?code=code-2&state=nonce-2", "nonce-2"), "code-2");
});

test("rejects the App Link redirect when the state does not match", () => {
  assert.throws(
    () => authorizationCodeFromGoogleRedirect("https://atmyshelf.com/oauth-redirect?code=other-code&state=wrong", "nonce-2"),
    GoogleSignInStateMismatchError,
  );
});
