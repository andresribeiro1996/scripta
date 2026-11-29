import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../core/apiClient";
import { shouldRetry, supportButtons } from "./supportModel";

test("supportButtons orders by amount, drops unknown and missing products, and keeps Play's labels", () => {
  const buttons = supportButtons([
    { productId: "support_eur_10", localizedPrice: "10,00 €" },
    { productId: "support_eur_3", localizedPrice: "3,00 €" },
    { productId: "other", localizedPrice: "1 €" },
  ]);
  assert.deepEqual(buttons.map((button) => button.amount), [300, 1000]);
  assert.deepEqual(buttons.map((button) => button.label), ["3,00 €", "10,00 €"]);
  assert.deepEqual(supportButtons([]), []);
});

test("shouldRetry keeps only network failures and 502s", () => {
  assert.equal(shouldRetry(new ApiError(502, "x")), true);
  assert.equal(shouldRetry(new TypeError("Network request failed")), true);
  assert.equal(shouldRetry(new ApiError(409, "x")), false);
  assert.equal(shouldRetry(new Error("x")), false);
});
