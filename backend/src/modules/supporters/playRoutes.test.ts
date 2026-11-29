import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import Fastify from "fastify";

const scratch = mkdtempSync(join(tmpdir(), "supporters-play-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { createSqliteSupportersRepository } = await import("./adapters/sqlite/sqliteSupportersRepository.js");
const { createSupportersService } = await import("./service.js");
const { buildSupportersRoutes } = await import("./routes.js");
const { buildPlayRoutes } = await import("./playRoutes.js");
const { PlayApiError } = await import("./play.js");

const PURCHASED_AT = String(Date.now() - 3 * 24 * 60 * 60 * 1000);

type Purchase = { purchaseTimeMillis: string; purchaseState: number; consumptionState: number; obfuscatedExternalAccountId?: string };

async function setup(options: { purchase?: Purchase; getFails?: unknown; consumeFails?: () => boolean; userExists?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./adapters/sqlite/schema.sql", import.meta.url), "utf8"));
  const service = createSupportersService(createSqliteSupportersRepository(db));
  const state = { consumed: 0, purchase: options.purchase ?? { purchaseTimeMillis: PURCHASED_AT, purchaseState: 0, consumptionState: 0, obfuscatedExternalAccountId: "viewer" } };
  const play = {
    getPurchase: async () => {
      if (options.getFails) throw options.getFails;
      return state.purchase;
    },
    consume: async () => {
      state.consumed += 1;
      if (options.consumeFails?.()) throw new PlayApiError(503);
    },
    voidedTokens: async () => []
  };
  const app = Fastify();
  app.decorate("authenticateAccessToken", (token: string) =>
    token === "x" ? { id: "viewer", email: "v@example.test", username: "v", avatarId: null } : null
  );
  await app.register(buildSupportersRoutes(service, { stripe: false, play: true }));
  await app.register(buildPlayRoutes({ service, userExists: () => options.userExists ?? true, play }));
  const giftCount = () => (db.prepare("SELECT COUNT(*) AS n FROM gifts").get() as { n: number }).n;
  const post = (payload: unknown = { productId: "support_eur_5", purchaseToken: "tok" }) =>
    app.inject({ method: "POST", url: "/supporters/play", headers: { authorization: "Bearer x" }, payload: payload as object });
  return { app, state, giftCount, post, db };
}

test("a valid purchase is recorded once and consumed", async () => {
  const { post, giftCount, state, db } = await setup();
  const res = await post();
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().recorded, true);
  assert.ok(res.json().supporterUntil);
  assert.equal(giftCount(), 1);
  assert.equal((db.prepare("SELECT amount_cents AS a FROM gifts").get() as { a: number }).a, 500);
  assert.equal(state.consumed, 1);
});

test("the same token again records nothing and does not consume a consumed purchase", async () => {
  const { post, giftCount, state } = await setup();
  await post();
  state.purchase = { purchaseTimeMillis: PURCHASED_AT, purchaseState: 0, consumptionState: 1, obfuscatedExternalAccountId: "viewer" };
  const res = await post();
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().recorded, false);
  assert.equal(giftCount(), 1);
  assert.equal(state.consumed, 1);
});

test("another user's account id is a 403 and records nothing", async () => {
  const { post, giftCount } = await setup({ purchase: { purchaseTimeMillis: PURCHASED_AT, purchaseState: 0, consumptionState: 0, obfuscatedExternalAccountId: "someone-else" } });
  assert.equal((await post()).statusCode, 403);
  assert.equal(giftCount(), 0);
});

test("a missing account id is a 403", async () => {
  const { post, giftCount } = await setup({ purchase: { purchaseTimeMillis: PURCHASED_AT, purchaseState: 0, consumptionState: 0 } });
  assert.equal((await post()).statusCode, 403);
  assert.equal(giftCount(), 0);
});

test("an unknown product is a 400", async () => {
  const { post, giftCount } = await setup();
  assert.equal((await post({ productId: "x", purchaseToken: "tok" })).statusCode, 400);
  assert.equal(giftCount(), 0);
});

test("a purchase that is not purchased is a 409", async () => {
  const { post, giftCount } = await setup({ purchase: { purchaseTimeMillis: PURCHASED_AT, purchaseState: 1, consumptionState: 0, obfuscatedExternalAccountId: "viewer" } });
  assert.equal((await post()).statusCode, 409);
  assert.equal(giftCount(), 0);
});

test("a 4xx from Play is a 409", async () => {
  const { post, giftCount } = await setup({ getFails: new PlayApiError(400) });
  assert.equal((await post()).statusCode, 409);
  assert.equal(giftCount(), 0);
});

test("a 404 from Play is a 409", async () => {
  const { post } = await setup({ getFails: new PlayApiError(404) });
  assert.equal((await post()).statusCode, 409);
});

test("auth and quota failures from Play are 502, never a final refusal", async () => {
  for (const status of [401, 403, 429]) {
    const { post, giftCount } = await setup({ getFails: new PlayApiError(status) });
    assert.equal((await post()).statusCode, 502);
    assert.equal(giftCount(), 0);
  }
});

test("a 5xx or network failure from Play is a 502", async () => {
  for (const getFails of [new PlayApiError(503), new TypeError("fetch failed"), new DOMException("timed out", "TimeoutError")]) {
    const { post, giftCount } = await setup({ getFails });
    assert.equal((await post()).statusCode, 502);
    assert.equal(giftCount(), 0);
  }
});

test("a consume failure is a 502 and the retry consumes again without a new gift", async () => {
  let fail = true;
  const { post, giftCount, state } = await setup({ consumeFails: () => fail });
  assert.equal((await post()).statusCode, 502);
  assert.equal(giftCount(), 1);
  fail = false;
  const res = await post();
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().recorded, false);
  assert.equal(giftCount(), 1);
  assert.equal(state.consumed, 2);
});

test("the route needs a bearer token", async () => {
  const { app } = await setup();
  const res = await app.inject({ method: "POST", url: "/supporters/play", payload: { productId: "support_eur_5", purchaseToken: "tok" } });
  assert.equal(res.statusCode, 401);
});

test("GET /supporters/me reports play when configured", async () => {
  const { app } = await setup();
  const res = await app.inject({ method: "GET", url: "/supporters/me", headers: { authorization: "Bearer x" } });
  assert.equal(res.json().play, true);
});

test("the gift is dated at Google's purchase time", async () => {
  const { post, db } = await setup();
  await post();
  assert.equal((db.prepare("SELECT created_at AS c FROM gifts").get() as { c: string }).c, new Date(Number(PURCHASED_AT)).toISOString());
});

test("an account deleted while Play was answering gets no gift and no consume", async () => {
  const { post, giftCount, state } = await setup({ userExists: false });
  assert.equal((await post()).statusCode, 403);
  assert.equal(giftCount(), 0);
  assert.equal(state.consumed, 0);
});
