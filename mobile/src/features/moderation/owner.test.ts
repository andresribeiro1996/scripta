import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameUsername } from "./owner";

test("an absent owner or viewer is never the same person", () => {
  assert.equal(isSameUsername(undefined, undefined), false);
  assert.equal(isSameUsername(undefined, null), false);
  assert.equal(isSameUsername(null, null), false);
  assert.equal(isSameUsername("", ""), false);
  assert.equal(isSameUsername("ana", undefined), false);
  assert.equal(isSameUsername("ana", "bea"), false);
});

test("matching usernames are the same person", () => {
  assert.equal(isSameUsername("ana", "ana"), true);
});
