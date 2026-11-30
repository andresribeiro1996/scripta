import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import Fastify from "fastify";
import Stripe from "stripe";

const scratch = mkdtempSync(join(tmpdir(), "supporters-stripe-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { createSqliteSupportersRepository } = await import("./adapters/sqlite/sqliteSupportersRepository.js");
const { createSupportersService } = await import("./service.js");
const { buildSupportersRoutes } = await import("./routes.js");
const { buildStripeRoutes } = await import("./stripeRoutes.js");

const secret = "whsec_test";
const real = new Stripe("sk_test_x");

async function setup(createFails = false, existingUsers: string[] = ["viewer"]) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./adapters/sqlite/schema.sql", import.meta.url), "utf8"));
  const service = createSupportersService(createSqliteSupportersRepository(db));
  const created: Array<Record<string, unknown>> = [];
  const stripe = {
    webhooks: real.webhooks,
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          if (createFails) throw new Stripe.errors.StripeAuthenticationError({ message: "Invalid API Key provided: sk_test_x", type: "invalid_request_error" });
          created.push(params);
          return { url: "https://checkout.stripe.test/s" };
        }
      }
    }
  } as unknown as Stripe;
  const app = Fastify();
  app.decorate("authenticateAccessToken", (token: string) =>
    token === "x" ? { id: "viewer", email: "v@example.test", username: "v", avatarId: null } : null
  );
  await app.register(buildSupportersRoutes(service, { stripe: true, play: false }));
  await app.register(buildStripeRoutes({ service, userExists: (id) => existingUsers.includes(id), stripe, webhookSecret: secret, returnUrl: "https://app.test/dashboard/support" }));
  const giftCount = () => (db.prepare("SELECT COUNT(*) AS n FROM gifts").get() as { n: number }).n;
  return { app, service, created, giftCount, db };
}

function signed(event: unknown) {
  const payload = JSON.stringify(event);
  const signature = real.webhooks.generateTestHeaderString({ payload, secret });
  return { payload, headers: { "content-type": "application/json", "stripe-signature": signature } };
}

const completed = (overrides: Record<string, unknown> = {}) => ({
  id: "evt_1",
  object: "event",
  created: Math.floor(Date.now() / 1000),
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_1",
      object: "checkout.session",
      payment_status: "paid",
      payment_intent: "pi_1",
      client_reference_id: "viewer",
      amount_total: 500,
      currency: "eur",
      ...overrides
    }
  }
});

test("checkout creates a session for a listed amount", async () => {
  const { app, created } = await setup();
  const res = await app.inject({
    method: "POST",
    url: "/supporters/checkout",
    headers: { authorization: "Bearer x" },
    payload: { amount: 500 }
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { url: "https://checkout.stripe.test/s" });
  const params = created[0] as { payment_method_types: string[]; client_reference_id: string; line_items: Array<{ price_data: { unit_amount: number } }> };
  assert.equal(params.line_items[0]?.price_data.unit_amount, 500);
  assert.deepEqual(params.payment_method_types, ["card", "mb_way"]);
  assert.equal(params.client_reference_id, "viewer");
});

test("a Stripe failure on checkout is a generic 502", async () => {
  const { app } = await setup(true);
  const res = await app.inject({ method: "POST", url: "/supporters/checkout", headers: { authorization: "Bearer x" }, payload: { amount: 500 } });
  assert.equal(res.statusCode, 502);
  assert.doesNotMatch(res.body, /API Key|sk_test|Stripe/i);
});

test("checkout rejects an unlisted amount", async () => {
  const { app, created } = await setup();
  const res = await app.inject({
    method: "POST",
    url: "/supporters/checkout",
    headers: { authorization: "Bearer x" },
    payload: { amount: 400 }
  });
  assert.equal(res.statusCode, 400);
  assert.equal(created.length, 0);
});

test("checkout needs a bearer token", async () => {
  const { app } = await setup();
  const res = await app.inject({ method: "POST", url: "/supporters/checkout", payload: { amount: 500 } });
  assert.equal(res.statusCode, 401);
});

test("a webhook with a bad signature is rejected and records nothing", async () => {
  const { app, giftCount } = await setup();
  const res = await app.inject({
    method: "POST",
    url: "/supporters/stripe/webhook",
    headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=bad" },
    payload: JSON.stringify(completed())
  });
  assert.equal(res.statusCode, 400);
  assert.equal(giftCount(), 0);
});

test("a webhook without a signature is rejected", async () => {
  const { app } = await setup();
  const res = await app.inject({
    method: "POST",
    url: "/supporters/stripe/webhook",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify(completed())
  });
  assert.equal(res.statusCode, 400);
});

test("a signed paid session records one gift, and a repeat does not add another", async () => {
  const { app, service, giftCount } = await setup();
  const { payload, headers } = signed(completed());
  for (let i = 0; i < 2; i++) {
    const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers, payload });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { received: true });
  }
  assert.equal(giftCount(), 1);
  assert.notEqual(service.status("viewer").supporterUntil, null);
});

test("an unpaid session records no gift", async () => {
  const { app, giftCount } = await setup();
  const { payload, headers } = signed(completed({ payment_status: "unpaid" }));
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers, payload });
  assert.equal(res.statusCode, 200);
  assert.equal(giftCount(), 0);
});

test("a paid session with an unlisted amount records no gift", async () => {
  const { app, giftCount } = await setup();
  const { payload, headers } = signed(completed({ amount_total: 700 }));
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers, payload });
  assert.equal(res.statusCode, 200);
  assert.equal(giftCount(), 0);
});

test("a refund revokes the gift", async () => {
  const { app, service } = await setup();
  const gift = signed(completed());
  await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: gift.headers, payload: gift.payload });
  const refund = signed({ id: "evt_2", object: "event", type: "charge.refunded", data: { object: { id: "ch_1", object: "charge", payment_intent: "pi_1" } } });
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: refund.headers, payload: refund.payload });
  assert.equal(res.statusCode, 200);
  assert.equal(service.status("viewer").supporterUntil, null);
});

test("a refund delivered before its checkout leaves no supporter", async () => {
  const { app, service } = await setup();
  const refund = signed({ id: "evt_2", object: "event", type: "charge.refunded", data: { object: { id: "ch_1", object: "charge", payment_intent: "pi_1" } } });
  await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: refund.headers, payload: refund.payload });
  const gift = signed(completed());
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: gift.headers, payload: gift.payload });
  assert.equal(res.statusCode, 200);
  assert.equal(service.status("viewer").supporterUntil, null);
});

test("a dispute revokes the gift", async () => {
  const { app, service } = await setup();
  const gift = signed(completed({ payment_intent: "pi_2" }));
  await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: gift.headers, payload: gift.payload });
  assert.notEqual(service.status("viewer").supporterUntil, null);
  const dispute = signed({ id: "evt_3", object: "event", type: "charge.dispute.created", data: { object: { id: "dp_1", object: "dispute", payment_intent: "pi_2" } } });
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers: dispute.headers, payload: dispute.payload });
  assert.equal(res.statusCode, 200);
  assert.equal(service.status("viewer").supporterUntil, null);
});

test("GET /supporters/me reports stripe as configured", async () => {
  const { app } = await setup();
  const res = await app.inject({ method: "GET", url: "/supporters/me", headers: { authorization: "Bearer x" } });
  assert.deepEqual(res.json(), { supporterUntil: null, stripe: true, play: false });
});

test("a late checkout.session.async_payment_succeeded records the gift dated at the event", async () => {
  const { app, db } = await setup();
  const event = { ...completed(), type: "checkout.session.async_payment_succeeded", created: Date.UTC(2026, 0, 5) / 1000 };
  const { payload, headers } = signed(event);
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers, payload });
  assert.equal(res.statusCode, 200);
  const row = db.prepare("SELECT created_at FROM gifts").get() as { created_at: string };
  assert.equal(row.created_at, "2026-01-05T00:00:00.000Z");
});

test("a paid session for a deleted account records no gift", async () => {
  const { app, giftCount } = await setup(false, []);
  const { payload, headers } = signed(completed());
  const res = await app.inject({ method: "POST", url: "/supporters/stripe/webhook", headers, payload });
  assert.equal(res.statusCode, 200);
  assert.equal(giftCount(), 0);
});
