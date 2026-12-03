import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "socials-renewal-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { exchangeLongLived, renewalDue, renewTokens } = await import("./tokenRenewal.js");
const { SocialPostRejectedError, SocialReconnectRequiredError } = await import("./domain/errors.js");
const { getOAuthProviderConfig } = await import("./providerConfig.js");

const now = new Date("2026-06-01T00:00:00.000Z");
const minutes = (n: number) => new Date(now.getTime() + n * 60_000).toISOString();
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString();

function conn(provider: "x" | "tiktok" | "instagram" | "threads") {
  return { provider, accessToken: "old-access", refreshToken: "old-refresh", expiresAt: null, accountId: "acc", handle: "h", connectedAt: now.toISOString() };
}

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("renewalDue: X expiring in 4 minutes is due, in 6 is not", () => {
  assert.equal(renewalDue("x", minutes(4), now), true);
  assert.equal(renewalDue("x", minutes(6), now), false);
  assert.equal(renewalDue("x", null, now), false);
});

test("renewalDue: Instagram token issued 2 days ago (expires in 58 days) is due, issued 1 hour ago is not", () => {
  assert.equal(renewalDue("instagram", days(58), now), true);
  assert.equal(renewalDue("instagram", new Date(now.getTime() + 60 * 86_400_000 - 3_600_000).toISOString(), now), false);
});

test("renewTokens sends TikTok's refresh grant with client_key and returns the new expiry from expires_in", async () => {
  const { calls, fetchImpl } = fakeFetch(200, { access_token: "new-access", refresh_token: "new-refresh", expires_in: 86400 });
  const config = { ...getOAuthProviderConfig("tiktok")!, clientId: "key", clientSecret: "secret" };
  const result = await renewTokens("tiktok", conn("tiktok"), config, fetchImpl, now);
  assert.equal(calls[0]!.url, "https://open.tiktokapis.com/v2/oauth/token/");
  const sent = new URLSearchParams(String(calls[0]!.init!.body));
  assert.equal(sent.get("grant_type"), "refresh_token");
  assert.equal(sent.get("client_key"), "key");
  assert.equal(sent.get("client_secret"), "secret");
  assert.equal(sent.get("refresh_token"), "old-refresh");
  assert.deepEqual(result, { accessToken: "new-access", refreshToken: "new-refresh", expiresAt: new Date(now.getTime() + 86_400_000).toISOString() });
});

test("renewTokens throws SocialReconnectRequiredError on a 400 invalid_grant", async () => {
  const { fetchImpl } = fakeFetch(400, { error: "invalid_grant" });
  await assert.rejects(renewTokens("x", conn("x"), getOAuthProviderConfig("x")!, fetchImpl, now), SocialReconnectRequiredError);
});

test("renewTokens throws SocialPostRejectedError on a 200 with a non-JSON body", async () => {
  const fetchImpl = (async () => new Response("<html>", { status: 200 })) as typeof fetch;
  await assert.rejects(renewTokens("x", conn("x"), getOAuthProviderConfig("x")!, fetchImpl, now), SocialPostRejectedError);
});

for (const [provider, host, grant] of [
  ["instagram", "graph.instagram.com", "ig_exchange_token"],
  ["threads", "graph.threads.net", "th_exchange_token"]
] as const) {
  test(`exchangeLongLived calls ${grant} with the client secret and returns now + expires_in${provider === "threads" ? " (Threads)" : ""}`, async () => {
    const { calls, fetchImpl } = fakeFetch(200, { access_token: "long", expires_in: 5_184_000 });
    const result = await exchangeLongLived(provider, "short", "the-secret", fetchImpl, now);
    const url = new URL(calls[0]!.url);
    assert.equal(url.origin + url.pathname, `https://${host}/access_token`);
    assert.equal(url.searchParams.get("grant_type"), grant);
    assert.equal(url.searchParams.get("client_secret"), "the-secret");
    assert.equal(url.searchParams.get("access_token"), "short");
    assert.deepEqual(result, { accessToken: "long", expiresAt: new Date(now.getTime() + 5_184_000_000).toISOString() });
  });
}

test("exchangeLongLived throws SocialPostRejectedError on a non-JSON body and on a missing expiry", async () => {
  const html = (async () => new Response("<html>", { status: 200 })) as typeof fetch;
  await assert.rejects(exchangeLongLived("instagram", "s", "c", html, now), SocialPostRejectedError);
  const { fetchImpl } = fakeFetch(200, { access_token: "long" });
  await assert.rejects(exchangeLongLived("instagram", "s", "c", fetchImpl, now), SocialPostRejectedError);
});
