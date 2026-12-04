import assert from "node:assert/strict";
import { test } from "node:test";
import { SocialPostRejectedError, SocialReconnectRequiredError } from "./domain/errors.js";
import { InstagramPublishUncertainError, publishInstagram } from "./instagram.js";
import type { DecryptedConnection } from "./service.js";

const conn: DecryptedConnection = {
  provider: "instagram",
  accessToken: "tok",
  refreshToken: null,
  expiresAt: null,
  accountId: "17841",
  handle: "@reader",
  connectedAt: "2026-12-01T00:00:00Z"
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function script(handler: (method: string, path: string, body: Record<string, unknown> | null) => Response) {
  const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
  let containers = 0;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const path = String(url).replace("https://graph.instagram.com", "");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, path, body });
    const custom = handler(method, path, body);
    if (custom.status !== 299) return custom;
    if (method === "POST" && path === "/17841/media") return json({ id: `c${(containers += 1)}` });
    if (path.includes("status_code")) return json({ status_code: "FINISHED" });
    if (path === "/17841/media_publish") return json({ id: "m1" });
    return json({ permalink: "https://www.instagram.com/p/abc/" });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const passthrough = () => new Response(null, { status: 299 });
const noWait = async () => {};

test("one slide publishes a single image and returns its permalink", async () => {
  const { calls, fetchImpl } = script(passthrough);
  const result = await publishInstagram(conn, ["https://s/0.jpg"], "hello", fetchImpl, noWait);
  assert.deepEqual(result, { postUrl: "https://www.instagram.com/p/abc/" });
  assert.deepEqual(calls[0]!.body, { image_url: "https://s/0.jpg", caption: "hello", access_token: "tok" });
  assert.deepEqual(
    calls.map((c) => c.path.split("?")[0]),
    ["/17841/media", "/c1", "/17841/media_publish", "/m1"]
  );
  assert.deepEqual(calls[2]!.body, { creation_id: "c1", access_token: "tok" });
});

test("three slides publish a carousel with three children", async () => {
  const { calls, fetchImpl } = script(passthrough);
  await publishInstagram(conn, ["https://s/0.jpg", "https://s/1.jpg", "https://s/2.jpg"], "cap", fetchImpl, noWait);
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 5);
  assert.equal(posts[0]!.body!.is_carousel_item, true);
  assert.equal("caption" in posts[0]!.body!, false);
  assert.deepEqual(posts[3]!.body, { media_type: "CAROUSEL", children: ["c1", "c2", "c3"], caption: "cap", access_token: "tok" });
  assert.deepEqual(posts[4]!.body, { creation_id: "c4", access_token: "tok" });
});

test("a container in ERROR is reported as rejected", async () => {
  const { fetchImpl } = script((_m, path) => (path.includes("status_code") ? json({ status_code: "ERROR" }) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), SocialPostRejectedError);
});

test("a container that never finishes times out as rejected after polling", async () => {
  let waits = 0;
  const { fetchImpl } = script((_m, path) => (path.includes("status_code") ? json({ status_code: "IN_PROGRESS" }) : passthrough()));
  await assert.rejects(
    publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, async () => {
      waits += 1;
    }),
    SocialPostRejectedError
  );
  assert.equal(waits, 14);
});

test("a personal account gets the account-type message", async () => {
  const { fetchImpl } = script((m, path) => (m === "POST" && path === "/17841/media" ? json({ error: { code: 100, error_subcode: 2207050, message: "secret raw text" } }, 400) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), (err: unknown) => {
    assert.ok(err instanceof SocialPostRejectedError);
    assert.equal(err.key, "socials.instagramAccountType");
    return true;
  });
});

test("HTTP 429 and Meta codes 4 and 9 map to the rate-limit message", async () => {
  for (const [status, code] of [[429, 0], [400, 4], [400, 9]] as const) {
    const { fetchImpl } = script((m) => (m === "POST" ? json({ error: { code } }, status) : passthrough()));
    await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), (err: unknown) => {
      assert.ok(err instanceof SocialPostRejectedError);
      assert.equal(err.key, "socials.rateLimited");
      return true;
    });
  }
});

test("401 and Meta token errors ask to reconnect; other failures stay generic without raw bodies", async () => {
  for (const [status, code] of [[401, 0], [400, 190]] as const) {
    const { fetchImpl } = script((m) => (m === "POST" ? json({ error: { code } }, status) : passthrough()));
    await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), SocialReconnectRequiredError);
  }
  const { fetchImpl } = script((m) => (m === "POST" ? json({ error: { code: 1, message: "tok leaked" } }, 500) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), (err: unknown) => {
    assert.ok(err instanceof SocialPostRejectedError);
    assert.equal(err.vars?.detail, "HTTP 500");
    return true;
  });
});

test("a throwing permalink lookup still succeeds with no URL", async () => {
  const base = script(passthrough);
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes("fields=permalink")) throw new TypeError("fetch failed");
    return base.fetchImpl(url, init);
  }) as typeof fetch;
  assert.deepEqual(await publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), {});
});

test("media_publish answering 5xx or throwing is uncertain; a 4xx is a plain rejection", async () => {
  const five = script((_m, path) => (path === "/17841/media_publish" ? json({}, 503) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", five.fetchImpl, noWait), InstagramPublishUncertainError);
  const base = script(passthrough);
  const throwing = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/media_publish")) throw new TypeError("fetch failed");
    return base.fetchImpl(url, init);
  }) as typeof fetch;
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", throwing, noWait), InstagramPublishUncertainError);
  const four = script((_m, path) => (path === "/17841/media_publish" ? json({ error: { code: 1 } }, 400) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", four.fetchImpl, noWait), (err: unknown) => err instanceof SocialPostRejectedError && !(err instanceof InstagramPublishUncertainError));
});

test("network throws before publishing are plain rejections", async () => {
  const fetchImpl = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", fetchImpl, noWait), (err: unknown) => err instanceof SocialPostRejectedError && !(err instanceof InstagramPublishUncertainError));
});

test("once media_publish is sent, an unreadable, non-JSON or id-less 200 is uncertain", async () => {
  const unreadable = new Response("{}", { status: 200 });
  Object.defineProperty(unreadable, "json", {
    value: async () => {
      throw new TypeError("terminated");
    }
  });
  for (const answer of [unreadable, new Response("<html>", { status: 200 }), json({}), json({ id: 7 })]) {
    const server = script((_m, path) => (path === "/17841/media_publish" ? answer : passthrough()));
    await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", server.fetchImpl, noWait), InstagramPublishUncertainError);
  }
});

test("a container reply without an id before publishing is a plain rejection", async () => {
  const server = script((_m, path) => (path === "/17841/media" ? json({}) : passthrough()));
  await assert.rejects(publishInstagram(conn, ["https://s/0.jpg"], "x", server.fetchImpl, noWait), (err: unknown) => err instanceof SocialPostRejectedError && !(err instanceof InstagramPublishUncertainError));
});
