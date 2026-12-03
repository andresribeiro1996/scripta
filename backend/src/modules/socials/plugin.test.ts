import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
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
process.env.INSTAGRAM_CLIENT_ID = "ig-client";
process.env.INSTAGRAM_CLIENT_SECRET = "ig-secret";
process.env.INSTAGRAM_CALLBACK_URL = "http://localhost/socials/instagram/callback";
process.env.TIKTOK_CLIENT_KEY = "tt-key";
process.env.TIKTOK_CLIENT_SECRET = "tt-secret";
process.env.TIKTOK_CALLBACK_URL = "http://localhost/socials/tiktok/callback";
process.env.SOCIALS_SUCCESS_REDIRECT_URL = "http://localhost/settings";

const { socialsPlugin } = await import("./plugin.js");
const { takePendingConnection } = await import("./linkSessions.js");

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

async function instagramCallback(app: TestApp, exchange: Response, tokenResponse: Record<string, unknown> = { data: [{ access_token: "short-token", user_id: 17841, permissions: "x" }] }) {
  const link = await app.inject({ method: "POST", url: "/socials/instagram/link-session", headers: { authorization: "Bearer x" } });
  const { linkId } = link.json();
  const oauth = (app as unknown as { instagramOAuth2: { oauth2: { getToken: () => Promise<{ token: Record<string, unknown> }> } } }).instagramOAuth2;
  oauth.oauth2.getToken = async () => ({ token: tokenResponse });
  const urls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/access_token")) return exchange;
    return new Response(JSON.stringify({ user_id: "17841", id: "app-scoped", username: "reader" }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const callback = await app.inject({
      method: "GET",
      url: `/socials/instagram/callback?state=${linkId}&code=ok`,
      headers: { cookie: `oauth2-redirect-state=${linkId}` }
    });
    return { callback, urls };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("the Instagram callback parks the long-lived token and its expiry", async () => {
  const app = await socialsApp();
  const exchange = new Response(JSON.stringify({ access_token: "long-token", expires_in: 5_184_000 }), { status: 200 });
  const before = Date.now();
  const { callback, urls } = await instagramCallback(app, exchange);
  const params = new URL(callback.headers.location as string).searchParams;
  assert.equal(params.get("social_status"), "pending");
  const pending = takePendingConnection(params.get("social_pending")!, "instagram")!;
  assert.equal(pending.connection.accessToken, "long-token");
  assert.equal(pending.connection.accountId, "17841");
  const expiresAt = new Date(pending.connection.expiresAt!).getTime();
  assert.ok(Math.abs(expiresAt - (before + 5_184_000_000)) < 60_000);
  assert.ok(urls.some((u) => u.includes("/access_token") && u.includes("access_token=short-token")));
  assert.ok(urls.some((u) => u.includes("fields=user_id,username") && u.includes("long-token")));
  await app.close();
});

test("a failed Instagram exchange fails the callback and parks nothing", async () => {
  const app = await socialsApp();
  const { callback } = await instagramCallback(app, new Response("{}", { status: 400 }));
  const params = new URL(callback.headers.location as string).searchParams;
  assert.equal(params.get("social_status"), "error");
  assert.equal(params.get("social_pending"), null);
  await app.close();
});

for (const [provider, scope] of [
  ["tiktok", "user.info.basic,video.publish"],
  ["instagram", "instagram_business_basic,instagram_business_content_publish"]
] as const) {
  test(`the ${provider} connect redirect joins scopes with commas`, async () => {
    const app = await socialsApp();
    const link = await app.inject({ method: "POST", url: `/socials/${provider}/link-session`, headers: { authorization: "Bearer x" } });
    const { linkId } = link.json();
    const start = await app.inject({ method: "GET", url: `/socials/${provider}/connect?linkId=${linkId}` });
    assert.equal(start.statusCode, 302);
    assert.equal(new URL(start.headers.location as string).searchParams.get("scope"), scope);
    await app.close();
  });
}

test("an Instagram token response with no access token fails the callback and parks nothing", async () => {
  const app = await socialsApp();
  const { callback, urls } = await instagramCallback(app, new Response("{}", { status: 400 }), { data: [] });
  const params = new URL(callback.headers.location as string).searchParams;
  assert.equal(params.get("social_status"), "error");
  assert.equal(params.get("social_pending"), null);
  assert.equal(urls.length, 0);
  await app.close();
});

test("TikTok sends client_key and client_secret in the token request body and X uses Basic auth", async () => {
  const seen: { path: string; auth: string | undefined; body: URLSearchParams }[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      seen.push({ path: req.url ?? "", auth: req.headers.authorization, body: new URLSearchParams(raw) });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ access_token: "tok", token_type: "bearer" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const tokenHost = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const { OAUTH_PROVIDERS, credentialOptions } = await import("./providerConfig.js");
  for (const provider of ["tiktok", "x"] as const) {
    const config = OAUTH_PROVIDERS.find((c) => c.provider === provider)!;
    const app = Fastify();
    await app.register(fastifyCookie);
    await app.register((await import("@fastify/oauth2")).default, {
      name: "probe",
      scope: config.scope,
      credentials: {
        client: { id: "id", secret: "secret", ...(config.clientIdParamName ? { idParamName: config.clientIdParamName } : {}) },
        auth: { ...config.auth, tokenHost, tokenPath: "/token" },
        ...credentialOptions(config)
      },
      startRedirectPath: "/start",
      callbackUri: "http://localhost/cb"
    });
    await (app as unknown as { probe: { oauth2: { getToken: (p: object) => Promise<unknown> } } }).probe.oauth2.getToken({ code: "c", redirect_uri: "http://localhost/cb" });
    await app.close();
  }
  server.close();
  const [tiktok, x] = seen;
  assert.equal(tiktok!.auth, undefined);
  assert.equal(tiktok!.body.get("client_key"), "id");
  assert.equal(tiktok!.body.get("client_secret"), "secret");
  assert.ok(x!.auth?.startsWith("Basic "));
  assert.equal(x!.body.get("client_secret"), null);
});
