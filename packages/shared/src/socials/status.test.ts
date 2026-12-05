import assert from "node:assert/strict";
import { test } from "node:test";
import { canPostWith, socialStatusKind } from "./status.js";
import type { SocialStatus } from "./types.js";

const status = (patch: Partial<SocialStatus>): SocialStatus => ({
  provider: "x",
  enabled: true,
  connected: false,
  handle: null,
  connectedAt: null,
  needsReconnect: false,
  ...patch,
});

test("canPostWith needs a connected status that does not need reconnecting", () => {
  assert.equal(canPostWith(undefined), false);
  assert.equal(canPostWith(status({ connected: true })), true);
  assert.equal(canPostWith(status({ connected: true, needsReconnect: true })), false);
  assert.equal(canPostWith(status({ connected: false })), false);
});

test("socialStatusKind ranks not configured, then reconnect, then connected", () => {
  assert.equal(socialStatusKind(status({ enabled: false, connected: true })), "notConfigured");
  assert.equal(socialStatusKind(status({ connected: true, needsReconnect: true })), "needsReconnect");
  assert.equal(socialStatusKind(status({ connected: true })), "connected");
  assert.equal(socialStatusKind(status({})), "notConnected");
});
