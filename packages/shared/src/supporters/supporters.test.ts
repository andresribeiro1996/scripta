import assert from "node:assert/strict";
import { test } from "node:test";
import { amountForPlayProduct, createSupportersApi, formatEuros, supporterGlyphSvg } from "./index.js";

test("play products map back to amounts", () => {
  assert.equal(amountForPlayProduct("support_eur_5"), 500);
  assert.equal(amountForPlayProduct("nope"), null);
});

test("formatEuros prints whole euros", () => {
  assert.match(formatEuros(500, "en"), /€\s?5/);
});

test("glyph is an evenodd coffee mug in the given colour and size", () => {
  const svg = supporterGlyphSvg("#97532d", 16);
  assert.ok(svg.includes('width="16"'));
  assert.ok(svg.includes('fill="#97532d"'));
  assert.ok(svg.includes('fill-rule="evenodd"'));
  assert.ok(svg.includes("M4 9h12v7a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"));
});

test("supporters api calls the server routes", async () => {
  const calls: Array<[string, unknown]> = [];
  const api = createSupportersApi((async (path: string, options: unknown) => {
    calls.push([path, options]);
    return {};
  }) as never);
  await api.fetchStatus();
  await api.startCheckout(500);
  await api.submitPlayPurchase({ productId: "support_eur_5", purchaseToken: "tok" });
  assert.deepEqual(calls, [
    ["/supporters/me", { auth: "required" }],
    ["/supporters/checkout", { method: "POST", body: { amount: 500 }, auth: "required" }],
    ["/supporters/play", { method: "POST", body: { productId: "support_eur_5", purchaseToken: "tok" }, auth: "required" }],
  ]);
});
