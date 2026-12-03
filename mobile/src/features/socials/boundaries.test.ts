import assert from "node:assert/strict";
import test from "node:test";
import { scaleBoundaries } from "./boundaries";

test("scaleBoundaries maps view points to captured pixels", () => {
  assert.deepEqual(scaleBoundaries([100, 250], 500, 1000), [200, 500]);
  assert.deepEqual(scaleBoundaries([33.3], 100, 300), [100]);
  assert.deepEqual(scaleBoundaries([], 500, 1000), []);
});
