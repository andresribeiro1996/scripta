import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../core/apiClient";
import { shouldRetry, submitUnfinished, supportButtons } from "./supportModel";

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

test("submitUnfinished submits every purchase, skips retryable errors and rethrows the first final one last", async () => {
  const sent: string[] = [];
  const final = new ApiError(403, "mismatch");
  await assert.rejects(
    submitUnfinished(["a", "b", "c"], async (id) => {
      sent.push(id);
      if (id === "a") throw final;
      if (id === "b") throw new ApiError(502, "x");
    }, () => false),
    (error) => error === final,
  );
  assert.deepEqual(sent, ["a", "b", "c"]);
});

test("submitUnfinished stops once cancelled", async () => {
  const sent: string[] = [];
  let stop = false;
  await submitUnfinished(["a", "b"], async (id) => { sent.push(id); stop = true; }, () => stop);
  assert.deepEqual(sent, ["a"]);
});
