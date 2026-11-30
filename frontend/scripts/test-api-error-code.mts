import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isEmailUnverified } from "@scripta/shared";
import { ApiError, apiFetch } from "../src/api/client";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const stub = (status: number, body: unknown) => {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as typeof fetch;
};

test("a 403 with a code carries it on the ApiError", async () => {
  stub(403, { error: "x", code: "email_unverified" });
  const error = await apiFetch("/library/share", { method: "POST" }).catch((e: unknown) => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 403);
  assert.equal(error.code, "email_unverified");
  assert.equal(isEmailUnverified(error), true);
});

test("a body without a code leaves code undefined", async () => {
  stub(403, { error: "x" });
  const error = await apiFetch("/library/share", { method: "POST" }).catch((e: unknown) => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.code, undefined);
  assert.equal(isEmailUnverified(error), false);
});
