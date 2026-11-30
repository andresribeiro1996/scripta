import assert from "node:assert/strict";
import { test } from "node:test";
import { redirectNativeIntent } from "./nativeIntent";

test("auth and socials returns never navigate while the app is open", () => {
  assert.equal(redirectNativeIntent("/oauth-redirect?code=c&state=s", false), null);
  assert.equal(redirectNativeIntent("/socials-redirect?social_status=pending", false), null);
  assert.equal(redirectNativeIntent("https://atmyshelf.com/socials-redirect?social_pending=p", false), null);
});

test("a cold start from a return lands on the root", () => {
  assert.equal(redirectNativeIntent("/oauth-redirect?code=c", true), "/");
  assert.equal(redirectNativeIntent("https://atmyshelf.com/socials-redirect?x=1", true), "/");
});

test("other paths pass through unchanged", () => {
  assert.equal(redirectNativeIntent("/shared/library/abc", false), "/shared/library/abc");
  assert.equal(redirectNativeIntent("/shared/library/abc", true), "/shared/library/abc");
  assert.equal(redirectNativeIntent("http://", false), "http://");
});
