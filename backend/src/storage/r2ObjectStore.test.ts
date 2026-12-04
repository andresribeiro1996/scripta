import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ObjectStoreUnavailableError } from "./objectStore.js";
import { createR2ObjectStore } from "./r2ObjectStore.js";

const id = "0b6f9c1e-3a4d-4e5f-8a7b-1c2d3e4f5a6b";
const key = `covers/${id}.webp`;
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const store = createR2ObjectStore({
  endpoint: "https://acct.r2.test",
  accessKeyId: "AKID",
  secretAccessKey: "secret",
  bucket: "atmyshelf-images",
  publicUrl: "https://images.test"
});

function stub(status: number, body = "") {
  const calls: { url: string; method: string; headers: Headers }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push({ url: request.url, method: request.method, headers: request.headers });
    return new Response(body || null, { status });
  }) as typeof fetch;
  return calls;
}

function reject(error: Error) {
  globalThis.fetch = (async () => {
    throw error;
  }) as typeof fetch;
}

const timeout = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const methods: Array<[string, () => Promise<unknown>]> = [
  ["PUT", () => store.put(key, Buffer.from("img"), "image/webp")],
  ["GET", () => store.get(key)],
  ["DELETE", () => store.delete(key)]
];

test("put signs a PUT with the content type and the immutable cache header", async () => {
  const calls = stub(200);
  await store.put(key, Buffer.from("img"), "image/webp");
  assert.equal(calls[0]!.method, "PUT");
  assert.equal(calls[0]!.url, `https://acct.r2.test/atmyshelf-images/${key}`);
  assert.equal(calls[0]!.headers.get("content-type"), "image/webp");
  assert.equal(calls[0]!.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.match(calls[0]!.headers.get("authorization") ?? "", /^AWS4-HMAC-SHA256/);
});

test("social/ keys get max-age=3600, covers keep the immutable year", async () => {
  const calls = stub(200);
  await store.put(`social/${id}-0.jpg`, Buffer.from("img"), "image/jpeg");
  await store.put(key, Buffer.from("img"), "image/webp");
  assert.equal(calls[0]!.headers.get("cache-control"), "public, max-age=3600");
  assert.equal(calls[1]!.headers.get("cache-control"), "public, max-age=31536000, immutable");
});

test("put rejects on a non-2xx", async () => {
  stub(403);
  await assert.rejects(store.put(key, Buffer.from("img"), "image/webp"), /HTTP 403/);
});

test("get returns the bytes, null on 404, and rejects on other failures", async () => {
  stub(200, "img");
  assert.deepEqual(await store.get(key), Buffer.from("img"));
  stub(404);
  assert.equal(await store.get(key), null);
  stub(500);
  await assert.rejects(store.get(key), /HTTP 500/);
});

test("delete accepts 204, 200 and 404 and rejects otherwise", async () => {
  for (const status of [204, 200, 404]) {
    const calls = stub(status);
    await store.delete(key);
    assert.equal(calls[0]!.method, "DELETE");
  }
  stub(403);
  await assert.rejects(store.delete(key), /HTTP 403/);
});

test("a timeout, an abort, a network error, a 429 and a 5xx are ObjectStoreUnavailableError on every method", async (t) => {
  t.mock.method(Math, "random", () => 0);
  for (const [method, call] of methods) {
    for (const error of [timeout(), new DOMException("aborted", "AbortError"), new TypeError("fetch failed")]) {
      reject(error);
      await assert.rejects(call(), (thrown) => thrown instanceof ObjectStoreUnavailableError && thrown.message === `R2 ${method} ${key} failed: ${error.message}`);
    }
    for (const status of [429, 503]) {
      stub(status);
      await assert.rejects(call(), (thrown) => thrown instanceof ObjectStoreUnavailableError && thrown.message === `R2 ${method} ${key} failed: HTTP ${status}`);
    }
  }
});

test("a body that stalls past the timeout is ObjectStoreUnavailableError", async () => {
  globalThis.fetch = (async () => new Response(new ReadableStream({ start: (controller) => controller.error(timeout()) }))) as typeof fetch;
  await assert.rejects(store.get(key), ObjectStoreUnavailableError);
});

test("any other failure stays a plain Error", async () => {
  for (const [method, call] of methods) {
    stub(403);
    await assert.rejects(call(), (thrown) => thrown instanceof Error && !(thrown instanceof ObjectStoreUnavailableError) && thrown.message === `R2 ${method} ${key} failed: HTTP 403`);
  }
  reject(new RangeError("boom"));
  await assert.rejects(store.put(key, Buffer.from("img"), "image/webp"), RangeError);
});

test("every request carries a 15s abort signal", async (t) => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const calls = stub(200);
  await store.put(key, Buffer.from("img"), "image/webp");
  await store.get(key);
  await store.delete(key);
  assert.equal(calls.length, 3);
  assert.deepEqual(timeout.mock.calls.map((call) => call.arguments[0]), [15_000, 15_000, 15_000]);
});

test("methods validate the key before any request", async () => {
  const calls = stub(200);
  await assert.rejects(store.get("covers/../x.webp"), /Invalid object key/);
  assert.equal(calls.length, 0);
});

test("urlFor joins the public URL and the key", () => {
  assert.equal(store.urlFor(key), `https://images.test/${key}`);
});
