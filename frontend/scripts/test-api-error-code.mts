import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isEmailUnverified } from "@scripta/shared";
import { ApiError, apiFetch } from "../src/api/client";
import { setLocalePreference } from "../src/i18n";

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

test("a network failure keeps its TypeError type with the catalog text in each language", async () => {
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  try {
    await assert.rejects(apiFetch("/library"), (error: unknown) => error instanceof TypeError && error.message === "Couldn’t connect. Check your connection and try again.");
    setLocalePreference("pt-PT");
    await assert.rejects(apiFetch("/library"), (error: unknown) => error instanceof TypeError && !/Failed to fetch|Couldn’t connect/.test(error.message));
  } finally {
    setLocalePreference("auto");
  }
});

test("an aborted request still propagates as the abort", async () => {
  globalThis.fetch = (async () => { throw new DOMException("Aborted", "AbortError"); }) as typeof fetch;
  await assert.rejects(apiFetch("/library"), (error: unknown) => error instanceof DOMException && error.name === "AbortError");
});
