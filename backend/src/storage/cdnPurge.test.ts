import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const scratch = mkdtempSync(join(tmpdir(), "cdn-purge-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");

const { env } = await import("../config/env.js");
const { createCdnPurge } = await import("./cdnPurge.js");

function fakeFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("cdnPurge posts files to the zone purge endpoint with the bearer token", async () => {
  env.CLOUDFLARE_ZONE_ID = "zone1";
  env.CLOUDFLARE_PURGE_TOKEN = "tok";
  const { impl, calls } = fakeFetch(200, { success: true });
  assert.equal(await createCdnPurge(impl)(["https://img.test/a.webp", "https://img.test/b.webp"]), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.cloudflare.com/client/v4/zones/zone1/purge_cache");
  assert.equal(calls[0]!.init.method, "POST");
  assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), { files: ["https://img.test/a.webp", "https://img.test/b.webp"] });
});

test("cdnPurge returns false without fetching when the token or zone is blank", async () => {
  const { impl, calls } = fakeFetch(200, { success: true });
  env.CLOUDFLARE_ZONE_ID = "zone1";
  env.CLOUDFLARE_PURGE_TOKEN = "";
  assert.equal(await createCdnPurge(impl)(["https://img.test/a.webp"]), false);
  env.CLOUDFLARE_ZONE_ID = "";
  env.CLOUDFLARE_PURGE_TOKEN = "tok";
  assert.equal(await createCdnPurge(impl)(["https://img.test/a.webp"]), false);
  env.CLOUDFLARE_ZONE_ID = "zone1";
  assert.equal(await createCdnPurge(impl)([]), false);
  assert.equal(calls.length, 0);
});

test("cdnPurge returns false on a non-2xx or success:false answer", async () => {
  env.CLOUDFLARE_ZONE_ID = "zone1";
  env.CLOUDFLARE_PURGE_TOKEN = "tok";
  assert.equal(await createCdnPurge(fakeFetch(500, { success: true }).impl)(["https://img.test/a.webp"]), false);
  assert.equal(await createCdnPurge(fakeFetch(200, { success: false }).impl)(["https://img.test/a.webp"]), false);
});

test("cdnPurge sends at most 30 urls per request and needs every chunk to succeed", async () => {
  env.CLOUDFLARE_ZONE_ID = "zone1";
  env.CLOUDFLARE_PURGE_TOKEN = "tok";
  const urls = Array.from({ length: 31 }, (_, i) => `https://img.test/${i}.webp`);
  const { impl, calls } = fakeFetch(200, { success: true });
  assert.equal(await createCdnPurge(impl)(urls), true);
  assert.deepEqual(calls.map((c) => JSON.parse(c.init.body as string).files.length), [30, 1]);
  const failing = fakeFetch(500, { success: true });
  assert.equal(await createCdnPurge(failing.impl)(urls), false);
});
