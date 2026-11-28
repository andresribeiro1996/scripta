/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { createTier, DEFAULT_TIER_PRESET } from "@scripta/shared";
import { tierlistCreateDirty } from "./tierlistCreateDraft.js";

const pristine = { name: "", pool: [], tiers: DEFAULT_TIER_PRESET.map((tier) => createTier(tier.label, tier.color)), visibility: "private", access: "anonymous", direction: "best" };

test("the untouched create wizard is not dirty", () => {
  assert.equal(tierlistCreateDirty(pristine), false);
  assert.equal(tierlistCreateDirty({ ...pristine, name: "   " }), false);
});

test("any typed name or changed choice makes the create wizard dirty", () => {
  assert.equal(tierlistCreateDirty({ ...pristine, name: "Mine" }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, pool: ["a"] }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, visibility: "public" }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, access: "members" }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, direction: "worst" }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, tiers: pristine.tiers.slice(1) }), true);
  assert.equal(tierlistCreateDirty({ ...pristine, tiers: pristine.tiers.map((tier, index) => index === 0 ? { ...tier, label: "Z" } : tier) }), true);
});
