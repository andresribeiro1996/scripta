import assert from "node:assert/strict";
import { test } from "node:test";

const { PlayApiError, revokeVoidedPlayPurchases, VOIDED_LOOKBACK_MS } = await import("./play.js");

test("the voided job revokes every token Play returns, looking back 29 days", async () => {
  const revoked: Array<[string, string]> = [];
  const asked: number[] = [];
  const play = {
    getPurchase: async () => {
      throw new Error("unused");
    },
    consume: async () => {},
    voidedTokens: async (sinceMs: number) => {
      asked.push(sinceMs);
      return ["tok-a", "tok-b"];
    }
  };
  await revokeVoidedPlayPurchases({ play, service: { revokeGift: (source, id) => void revoked.push([source, id]) } }, 1_000_000_000);
  assert.deepEqual(asked, [1_000_000_000 - VOIDED_LOOKBACK_MS]);
  assert.deepEqual(revoked, [["play", "tok-a"], ["play", "tok-b"]]);
});

test("PlayApiError carries the status", () => {
  assert.equal(new PlayApiError(503).status, 503);
});

test("a key that cannot sign becomes a 503 PlayApiError keeping the cause, without reaching the network", async () => {
  const { createPlayClient } = await import("./play.js");
  const client = createPlayClient(JSON.stringify({ client_email: "a@b.c", private_key: "not a key" }), "com.example");
  await assert.rejects(client.getPurchase("support_eur_5", "tok"), (error: unknown) => error instanceof PlayApiError && error.status === 503 && error.cause instanceof Error);
});
