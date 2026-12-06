import assert from "node:assert/strict";
import { test } from "node:test";
import { gaxios, type TokenPayload } from "google-auth-library";
import { GoogleIdTokenInvalidError, GoogleNoEmailError, googleProfileFromIdToken } from "./googleIdToken.js";

function payload(overrides: Partial<TokenPayload> = {}): TokenPayload {
  return { iss: "https://accounts.google.com", aud: "client", sub: "google-1", iat: 0, exp: 0, nonce: "n1", email: "a@example.com", email_verified: true, ...overrides };
}

const liveNonce = () => true;

test("a valid payload with a live nonce returns the Google id and email", async () => {
  const consumed: string[] = [];
  const profile = await googleProfileFromIdToken("tok", async () => payload(), (nonce) => { consumed.push(nonce); return true; });
  assert.deepEqual(profile, { googleId: "google-1", email: "a@example.com" });
  assert.deepEqual(consumed, ["n1"]);
});

test("a verify failure that is not a GaxiosError is an invalid token", async () => {
  await assert.rejects(
    googleProfileFromIdToken("tok", async () => { throw new Error("bad signature"); }, liveNonce),
    GoogleIdTokenInvalidError
  );
});

test("a GaxiosError from verify is rethrown, not reported as an invalid token", async () => {
  const outage = new gaxios.GaxiosError("cert fetch failed", {} as never);
  await assert.rejects(
    googleProfileFromIdToken("tok", async () => { throw outage; }, liveNonce),
    (error) => error === outage
  );
});

test("an undefined payload is an invalid token", async () => {
  await assert.rejects(googleProfileFromIdToken("tok", async () => undefined, liveNonce), GoogleIdTokenInvalidError);
});

test("a payload without a nonce is an invalid token", async () => {
  await assert.rejects(googleProfileFromIdToken("tok", async () => payload({ nonce: undefined }), liveNonce), GoogleIdTokenInvalidError);
});

test("a nonce that cannot be consumed is an invalid token", async () => {
  await assert.rejects(googleProfileFromIdToken("tok", async () => payload(), () => false), GoogleIdTokenInvalidError);
});

test("an unverified or missing email is a no-email error", async () => {
  await assert.rejects(googleProfileFromIdToken("tok", async () => payload({ email_verified: false }), liveNonce), GoogleNoEmailError);
  await assert.rejects(googleProfileFromIdToken("tok", async () => payload({ email: undefined }), liveNonce), GoogleNoEmailError);
});
