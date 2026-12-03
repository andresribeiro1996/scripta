import assert from "node:assert/strict";
import test from "node:test";
import { onceAsync, scaleBoundaries } from "./boundaries";

test("scaleBoundaries maps view points to captured pixels", () => {
  assert.deepEqual(scaleBoundaries([100, 250], 500, 1000), [200, 500]);
  assert.deepEqual(scaleBoundaries([33.3], 100, 300), [100]);
  assert.deepEqual(scaleBoundaries([], 500, 1000), []);
});

test("onceAsync creates once across attempts and retries after a failure", async () => {
  let calls = 0;
  const ok = onceAsync(async () => { calls += 1; return "link"; });
  assert.equal(await ok(), "link");
  assert.equal(await ok(), "link");
  assert.equal(calls, 1);
  let tries = 0;
  const flaky = onceAsync(async () => { tries += 1; if (tries === 1) throw new Error("no"); return "link"; });
  await assert.rejects(flaky());
  assert.equal(await flaky(), "link");
  assert.equal(tries, 2);
});
