import assert from "node:assert/strict";
import { test } from "node:test";
import { consumeGoogleSignInNonce, createGoogleSignInNonce } from "./googleSignInNonce.js";

test("a fresh nonce is consumed once, then refused", () => {
  const nonce = createGoogleSignInNonce();
  assert.equal(consumeGoogleSignInNonce(nonce), true);
  assert.equal(consumeGoogleSignInNonce(nonce), false);
});

test("an unknown nonce is not consumed", () => {
  assert.equal(consumeGoogleSignInNonce("never-issued"), false);
});

test("an expired nonce is not consumed", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const nonce = createGoogleSignInNonce();
  t.mock.timers.tick(10 * 60 * 1000 + 1);
  assert.equal(consumeGoogleSignInNonce(nonce), false);
});
