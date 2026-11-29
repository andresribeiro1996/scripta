import assert from "node:assert/strict";
import { test } from "node:test";
import { createBilling, type Iap } from "./playBilling";

type Handler = (value: never) => void;

function fakeIap(overrides: Record<string, unknown> = {}) {
  const state = {
    updated: null as Handler | null,
    errored: null as Handler | null,
    removed: 0,
    requests: [] as unknown[],
    connects: 0,
  };
  const iap = {
    initConnection: async () => {
      state.connects++;
      return true;
    },
    purchaseUpdatedListener: (handler: Handler) => {
      state.updated = handler;
      return { remove: () => void state.removed++ };
    },
    purchaseErrorListener: (handler: Handler) => {
      state.errored = handler;
      return { remove: () => void state.removed++ };
    },
    isUserCancelledError: (error: { code?: string }) => error.code === "user-cancelled",
    requestPurchase: async (request: unknown) => {
      state.requests.push(request);
      return null;
    },
    getAvailablePurchases: async () => [],
    fetchProducts: async () => [],
    ...overrides,
  };
  return { iap: iap as unknown as Iap, state };
}

const purchase = (overrides: Record<string, unknown> = {}) => ({ productId: "support_eur_3", purchaseToken: "tok", purchaseState: "purchased", ...overrides });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("buy resolves the purchase delivered through the listener", async () => {
  const { iap, state } = fakeIap();
  const result = createBilling(iap).buy("support_eur_3", "acct");
  await tick();
  state.updated!(purchase() as never);
  assert.deepEqual(await result, { productId: "support_eur_3", purchaseToken: "tok" });
  assert.equal(state.removed, 2);
});

test("buy calls requestPurchase with the product and the obfuscated account id", async () => {
  const { iap, state } = fakeIap();
  const result = createBilling(iap).buy("support_eur_3", "acct");
  await tick();
  state.updated!(purchase() as never);
  await result;
  assert.deepEqual(state.requests, [{ request: { google: { skus: ["support_eur_3"], obfuscatedAccountId: "acct" } }, type: "in-app" }]);
});

test("buy resolves the purchase returned by requestPurchase", async () => {
  const { iap, state } = fakeIap({ requestPurchase: async () => [purchase()] });
  assert.deepEqual(await createBilling(iap).buy("support_eur_3", "acct"), { productId: "support_eur_3", purchaseToken: "tok" });
  assert.equal(state.removed, 2);
});

test("buy ignores a listener event for another product and still resolves the right one", async () => {
  const { iap, state } = fakeIap();
  let settled = false;
  const result = createBilling(iap).buy("support_eur_3", "acct").then((value) => {
    settled = true;
    return value;
  });
  await tick();
  state.updated!(purchase({ productId: "support_eur_10" }) as never);
  await tick();
  assert.equal(settled, false);
  assert.equal(state.removed, 0);
  state.updated!(purchase() as never);
  assert.deepEqual(await result, { productId: "support_eur_3", purchaseToken: "tok" });
});

test("buy resolves null for a purchase that is not in the purchased state", async () => {
  const { iap, state } = fakeIap();
  const result = createBilling(iap).buy("support_eur_3", "acct");
  await tick();
  state.updated!(purchase({ purchaseState: "pending" }) as never);
  assert.equal(await result, null);
});

test("buy resolves null on a user-cancelled error and rejects on another", async () => {
  const first = fakeIap();
  const cancelled = createBilling(first.iap).buy("support_eur_3", "acct");
  await tick();
  first.state.errored!({ code: "user-cancelled" } as never);
  assert.equal(await cancelled, null);
  assert.equal(first.state.removed, 2);

  const second = fakeIap();
  const failure = { code: "network-error" };
  const failed = createBilling(second.iap).buy("support_eur_3", "acct");
  await tick();
  second.state.errored!(failure as never);
  await assert.rejects(failed, (error) => error === failure);
  assert.equal(second.state.removed, 2);
});

test("buy treats a rejected requestPurchase like a purchase error", async () => {
  const cancelled = fakeIap({ requestPurchase: async () => Promise.reject({ code: "user-cancelled" }) });
  assert.equal(await createBilling(cancelled.iap).buy("support_eur_3", "acct"), null);
  assert.equal(cancelled.state.removed, 2);

  const failure = { code: "network-error" };
  const failed = fakeIap({ requestPurchase: async () => Promise.reject(failure) });
  await assert.rejects(createBilling(failed.iap).buy("support_eur_3", "acct"), (error) => error === failure);
  assert.equal(failed.state.removed, 2);
});

test("unfinished keeps purchased, known, tokened purchases for this account", async () => {
  const { iap } = fakeIap({
    getAvailablePurchases: async () => [
      purchase({ obfuscatedAccountIdAndroid: "acct" }),
      purchase({ productId: "support_eur_10", purchaseToken: "tok2", obfuscatedAccountIdAndroid: "acct" }),
      purchase({ obfuscatedAccountIdAndroid: "other" }),
      purchase({ purchaseState: "pending", obfuscatedAccountIdAndroid: "acct" }),
      purchase({ productId: "unknown", obfuscatedAccountIdAndroid: "acct" }),
      purchase({ purchaseToken: "", obfuscatedAccountIdAndroid: "acct" }),
      purchase(),
    ],
  });
  assert.deepEqual(await createBilling(iap).unfinished("acct"), [
    { productId: "support_eur_3", purchaseToken: "tok" },
    { productId: "support_eur_10", purchaseToken: "tok2" },
  ]);
});

test("a failed initConnection is retried on the next call", async () => {
  let calls = 0;
  const { iap } = fakeIap({
    initConnection: async () => {
      if (++calls === 1) throw new Error("service unavailable");
      return true;
    },
  });
  const billing = createBilling(iap);
  await assert.rejects(billing.products(), /service unavailable/);
  assert.deepEqual(await billing.products(), []);
  assert.equal(calls, 2);
});
