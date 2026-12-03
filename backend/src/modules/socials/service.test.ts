import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "socials-service-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.X_CLIENT_ID = "xid";
process.env.X_CLIENT_SECRET = "xsecret";
process.env.X_CALLBACK_URL = "http://localhost/cb";

const { env } = await import("../../config/env.js");
const { openSocialsDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteSocialsRepository } = await import("./adapters/sqlite/sqliteSocialsRepository.js");
const { createSocialsService } = await import("./service.js");
const { isReconnectError } = await import("./tokenRenewal.js");
const { SocialPostRejectedError, SocialReconnectRequiredError } = await import("./domain/errors.js");

const now = new Date("2026-06-01T00:00:00.000Z");
const KEY = "ab".repeat(32);

function setup(name: string, fetchImpl: typeof fetch) {
  (env as { SOCIALS_DB_PATH: string }).SOCIALS_DB_PATH = join(scratch, `${name}.sqlite`);
  const repo = createSqliteSocialsRepository(openSocialsDb());
  const service = createSocialsService(repo, KEY, { fetchImpl, now: () => now });
  service.saveConnection({
    userId: "u1",
    provider: "x",
    accessToken: "old-access",
    refreshToken: "old-refresh",
    expiresAt: new Date(now.getTime() - 60_000).toISOString(),
    accountId: "acc",
    handle: "@reader"
  });
  return { repo, service };
}

test("postToSocial renews an expired X token before posting and stores the new one", async () => {
  const urls: string[] = [];
  const auth: string[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    auth.push(String((init?.headers as Record<string, string>)?.Authorization));
    if (String(url).endsWith("/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { id: "99" } }), { status: 201 });
  }) as typeof fetch;
  const { service } = setup("renew", fetchImpl);
  const result = await service.postToSocial("u1", "x", { text: "hi" });
  assert.equal(result.postUrl, "https://x.com/i/web/status/99");
  assert.deepEqual(urls, ["https://api.x.com/2/oauth2/token", "https://api.x.com/2/tweets"]);
  assert.equal(auth[1], "Bearer new-access");
  const stored = service.getDecryptedConnection("u1", "x")!;
  assert.equal(stored.accessToken, "new-access");
  assert.equal(stored.refreshToken, "new-refresh");
  assert.equal(stored.expiresAt, new Date(now.getTime() + 7200_000).toISOString());
});

test("a refused renewal marks the connection needsReconnect and throws SocialReconnectRequiredError", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as typeof fetch;
  const { repo, service } = setup("refused", fetchImpl);
  await assert.rejects(service.postToSocial("u1", "x", { text: "hi" }), SocialReconnectRequiredError);
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 1);
});

test("a 401 from the X post endpoint marks needsReconnect", async () => {
  const fetchImpl = (async () => new Response("{}", { status: 401 })) as typeof fetch;
  const { repo, service } = setup("post401", fetchImpl);
  repo.updateTokens("u1", "x", { accessTokenEnc: repo.getConnection("u1", "x")!.access_token_enc, refreshTokenEnc: null, expiresAt: null });
  await assert.rejects(service.postToSocial("u1", "x", { text: "hi" }), SocialReconnectRequiredError);
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 1);
});

test("isReconnectError: a Meta 400 with error code 190 or 10 is a reconnect; a 400 with code 100 is not", () => {
  assert.equal(isReconnectError("instagram", 400, { error: { code: 190 } }), true);
  assert.equal(isReconnectError("threads", 400, { error: { code: 10 } }), true);
  assert.equal(isReconnectError("threads", 400, { error: { code: 100 } }), false);
  assert.equal(isReconnectError("x", 401, null), true);
  assert.equal(isReconnectError("x", 403, null), false);
  assert.equal(isReconnectError("x", 400, { error: { code: 190 } }), false);
});

test("an X post answering 403 duplicate content rejects without marking needsReconnect", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ detail: "You are not allowed to create a Tweet with duplicate content." }), { status: 403 })) as typeof fetch;
  const { repo, service } = setup("post403", fetchImpl);
  repo.updateTokens("u1", "x", { accessTokenEnc: repo.getConnection("u1", "x")!.access_token_enc, refreshTokenEnc: null, expiresAt: null });
  await assert.rejects(service.postToSocial("u1", "x", { text: "hi" }), SocialPostRejectedError);
  assert.equal(repo.getConnection("u1", "x")!.needs_reconnect, 0);
});

test("two concurrent getUsableConnection calls on an expired X token cause exactly one refresh request", async () => {
  let refreshes = 0;
  const fetchImpl = (async () => {
    refreshes += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return new Response(JSON.stringify({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }), { status: 200 });
  }) as typeof fetch;
  const { service } = setup("concurrent", fetchImpl);
  const [a, b] = await Promise.all([service.getUsableConnection("u1", "x"), service.getUsableConnection("u1", "x")]);
  assert.equal(refreshes, 1);
  assert.equal(a.accessToken, "new-access");
  assert.equal(b.accessToken, "new-access");
});
