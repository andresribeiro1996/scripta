import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../core/apiClient";
import { recheckUntilRecorded, shouldRetry, submitUnfinished, supportButtons } from "./supportModel";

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

test("shouldRetry retries network failures and non-permanent API errors", () => {
  assert.equal(shouldRetry(new ApiError(502, "x")), true);
  assert.equal(shouldRetry(new TypeError("Network request failed")), true);
  assert.equal(shouldRetry(new ApiError(409, "x")), false);
  assert.equal(shouldRetry(new ApiError(503, "x")), true);
  assert.equal(shouldRetry(new ApiError(429, "x")), true);
  assert.equal(shouldRetry(new ApiError(403, "x")), false);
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

test("recheckUntilRecorded resubmits until one succeeds", async () => {
  let calls = 0;
  const waits: number[] = [];
  const recorded = await recheckUntilRecorded(async () => {
    if (++calls < 3) throw new ApiError(502, "x");
  }, () => false, async (ms) => void waits.push(ms));
  assert.equal(recorded, true);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [3000, 3000, 3000]);
});

test("recheckUntilRecorded gives up after 30 seconds of retryable failures", async () => {
  let calls = 0;
  const recorded = await recheckUntilRecorded(async () => {
    calls++;
    throw new TypeError("Network request failed");
  }, () => false, async () => {});
  assert.equal(recorded, false);
  assert.equal(calls, 10);
});

test("recheckUntilRecorded rethrows a permanent error and stops when cancelled", async () => {
  const final = new ApiError(403, "mismatch");
  await assert.rejects(recheckUntilRecorded(async () => { throw final; }, () => false, async () => {}), (error) => error === final);
  let calls = 0;
  assert.equal(await recheckUntilRecorded(async () => void calls++, () => true, async () => {}), false);
  assert.equal(calls, 0);
});
