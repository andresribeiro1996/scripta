import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import fastifyCookie from "@fastify/cookie";
import { MOBILE_SOCIALS_REDIRECT } from "@scripta/shared";
import Fastify from "fastify";

const scratch = mkdtempSync(join(tmpdir(), "socials-plugin-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.SOCIALS_DB_PATH = join(scratch, "socials.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.SOCIALS_ENCRYPTION_KEY = "c".repeat(64);
process.env.X_CLIENT_ID = "client";
process.env.X_CLIENT_SECRET = "secret";
process.env.X_CALLBACK_URL = "http://localhost/socials/x/callback";
process.env.SOCIALS_SUCCESS_REDIRECT_URL = "http://localhost/settings";

const { socialsPlugin } = await import("./plugin.js");

let currentUser = "viewer";

async function socialsApp() {
  const app = Fastify();
  app.decorate("authenticateAccessToken", () => ({ id: currentUser, email: "v@example.test", username: "v", avatarId: null }));
  await app.register(fastifyCookie);
  await socialsPlugin(app, { isEmailVerified: () => true });
  await app.ready();
  return app;
}

async function failedCallback(app: Awaited<ReturnType<typeof socialsApp>>, headers: Record<string, string>) {
  const link = await app.inject({ method: "POST", url: "/socials/x/link-session", headers: { authorization: "Bearer x", "accept-language": "pt-PT" } });
  const { linkId } = link.json();
  const callback = await app.inject({ method: "GET", url: `/socials/x/callback?state=${linkId}&code=nope`, headers });
  assert.equal(callback.statusCode, 302);
  return new URL(callback.headers.location as string).searchParams.get("social_message");
}

test("a link session created under pt-PT answers a failed callback in Portuguese whatever the browser sends", async () => {
  const app = await socialsApp();
  assert.equal(await failedCallback(app, {}), "Não foi possível concluir a ligação a X.");
  assert.equal(await failedCallback(app, { "accept-language": "en-US" }), "Não foi possível concluir a ligação a X.");
  await app.close();
});

test("an unknown link session answers in English", async () => {
  const app = await socialsApp();
  const callback = await app.inject({ method: "GET", url: "/socials/x/callback?state=missing", headers: { "accept-language": "pt-PT" } });
  assert.equal(new URL(callback.headers.location as string).searchParams.get("social_message"), "This connection link expired — please try again.");
  await app.close();
});

type TestApp = Awaited<ReturnType<typeof socialsApp>>;

async function connectedCallback(app: TestApp, body: Record<string, unknown> = {}) {
  const link = await app.inject({ method: "POST", url: "/socials/x/link-session", headers: { authorization: "Bearer x" }, payload: body });
  const { linkId } = link.json();
  const oauth = (app as unknown as { xOAuth2: { oauth2: { getToken: () => Promise<{ token: { access_token: string } }> } } }).xOAuth2;
  oauth.oauth2.getToken = async () => ({ token: { access_token: "x-access-token" } });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { id: "42", username: "reader" } }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    return await app.inject({
      method: "GET",
      url: `/socials/x/callback?state=${linkId}&code=ok`,
      headers: { cookie: `oauth2-redirect-state=${linkId}; oauth2-code-verifier=verifier` }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function connectedStatus(app: TestApp) {
  const list = await app.inject({ method: "GET", url: "/socials", headers: { authorization: "Bearer x" } });
  return (list.json().socials as { provider: string; connected: boolean }[]).find((status) => status.provider === "x")?.connected;
}

test("callback does not save a connection until confirmed", async () => {
  const app = await socialsApp();
  const callback = await connectedCallback(app);
  assert.equal(callback.statusCode, 302);
  const params = new URL(callback.headers.location as string).searchParams;
  assert.equal(params.get("social_status"), "pending");
  assert.equal(params.get("social"), "x");
  assert.ok(params.get("social_pending"));
  assert.equal(await connectedStatus(app), false);
  await app.close();
});

test("a link session's redirectTarget receives the pending result", async () => {
  const app = await socialsApp();
  const callback = await connectedCallback(app, { redirectTarget: MOBILE_SOCIALS_REDIRECT });
  const location = new URL(callback.headers.location as string);
  assert.equal(location.protocol, "https:");
  assert.equal(location.searchParams.get("social_status"), "pending");
  assert.ok(location.searchParams.get("social_pending"));
  await app.close();
});

test("confirm by the minting user saves the connection", async () => {
  const app = await socialsApp();
  const callback = await connectedCallback(app);
  const pendingId = new URL(callback.headers.location as string).searchParams.get("social_pending");
  const confirm = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: { authorization: "Bearer x" }, payload: { pendingId } });
  assert.equal(confirm.statusCode, 200);
  assert.deepEqual(confirm.json(), { connected: true });
  assert.equal(await connectedStatus(app), true);
  const again = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: { authorization: "Bearer x" }, payload: { pendingId } });
  assert.equal(again.statusCode, 404);
  await app.close();
});

test("confirm by a different user returns 403 and saves nothing", async () => {
  const app = await socialsApp();
  await app.inject({ method: "DELETE", url: "/socials/x", headers: { authorization: "Bearer x" } });
  const callback = await connectedCallback(app);
  const pendingId = new URL(callback.headers.location as string).searchParams.get("social_pending");
  currentUser = "intruder";
  const confirm = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: { authorization: "Bearer x" }, payload: { pendingId } });
  assert.equal(confirm.statusCode, 403);
  currentUser = "viewer";
  assert.equal(await connectedStatus(app), false);
  const retry = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: { authorization: "Bearer x" }, payload: { pendingId } });
  assert.equal(retry.statusCode, 404);
  await app.close();
});
