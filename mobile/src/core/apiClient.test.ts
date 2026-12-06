/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { saveFailureMessage } from "@scripta/shared";
import { ApiError, createApiClient, isPermanentError } from "./apiClient.js";
import { setLocalePreference } from "../i18n";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function jsonResponse(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("logout during refresh revokes the newest token and leaves no local session", async () => {
  let accessToken: string | null = "access-old";
  let refreshToken: string | null = "refresh-old";
  const refreshResponse = deferred<Response>();
  const refreshStarted = deferred<void>();
  const revokedTokens: string[] = [];
  const fetcher: typeof fetch = async (_input, init) => {
    const body = JSON.parse(init?.body?.toString() ?? "{}");
    if (body.refreshToken === "refresh-old") {
      refreshStarted.resolve();
      return refreshResponse.promise;
    }
    revokedTokens.push(body.refreshToken);
    return new Response(null, { status: 204 });
  };
  const tokenStore = {
    async getRefreshToken() {
      return refreshToken;
    },
    async setRefreshToken(token: string) {
      refreshToken = token;
    },
    async clearRefreshToken() {
      refreshToken = null;
    },
  };
  const session = createApiClient(
    "http://api.test",
    tokenStore,
    () => accessToken,
    (token) => {
      accessToken = token;
    },
    fetcher,
  );

  const refreshing = session.refreshAccessToken();
  await refreshStarted.promise;
  const loggingOut = session.logout();
  refreshResponse.resolve(jsonResponse(200, { accessToken: "access-new", refreshToken: "refresh-new" }));

  assert.equal(await refreshing, true);
  await loggingOut;
  assert.deepEqual(revokedTokens, ["refresh-new"]);
  assert.equal(accessToken, null);
  assert.equal(refreshToken, null);
});

test("late old-token 401 responses reuse the completed refresh", async () => {
  let accessToken: string | null = "access-old";
  let refreshToken: string | null = "refresh-old";
  let refreshRequests = 0;
  const lateResponses = [deferred<Response>(), deferred<Response>()];
  let oldTokenRequests = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(input.toString()).pathname;
    if (path === "/auth/refresh") {
      refreshRequests += 1;
      return jsonResponse(200, { accessToken: "access-new", refreshToken: "refresh-new" });
    }
    if (new Headers(init?.headers).get("Authorization") === "Bearer access-old") {
      const requestIndex = oldTokenRequests++;
      return requestIndex === 0 ? jsonResponse(401, { error: "expired" }) : lateResponses[requestIndex - 1]!.promise;
    }
    return jsonResponse(200, { ok: true });
  };
  const tokenStore = {
    async getRefreshToken() {
      return refreshToken;
    },
    async setRefreshToken(token: string) {
      refreshToken = token;
    },
    async clearRefreshToken() {
      refreshToken = null;
    },
  };
  const session = createApiClient(
    "http://api.test",
    tokenStore,
    () => accessToken,
    (token) => {
      accessToken = token;
    },
    fetcher,
  );

  const requests = [1, 2, 3].map(() => session.apiClient.request<{ ok: boolean }>("/resource", { auth: true }));
  await requests[0];
  for (const response of lateResponses) response.resolve(jsonResponse(401, { error: "expired" }));

  assert.deepEqual(await Promise.all(requests), [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(refreshRequests, 1);
});

test("a rejected refresh expires the app session", async () => {
  let accessToken: string | null = "access-old";
  let refreshToken: string | null = "refresh-old";
  let expired = false;
  const session = createApiClient(
    "http://api.test",
    {
      async getRefreshToken() {
        return refreshToken;
      },
      async setRefreshToken(token) {
        refreshToken = token;
      },
      async clearRefreshToken() {
        refreshToken = null;
      },
    },
    () => accessToken,
    (token) => {
      accessToken = token;
    },
    async () => jsonResponse(401, { error: "expired" }),
  );
  session.setSessionExpiredHandler(() => {
    expired = true;
  });

  assert.equal(await session.refreshAccessToken(), false);
  assert.equal(accessToken, null);
  assert.equal(refreshToken, null);
  assert.equal(expired, true);
});

test("multipart bodies are sent unchanged without a JSON content type", async () => {
  const form = new FormData();
  form.append("image", new Blob(["image"]), "cover.jpg");
  let received: RequestInit | undefined;
  const session = createApiClient(
    "http://api.test",
    { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} },
    () => "access",
    () => {},
    async (_input, init) => {
      received = init;
      return jsonResponse(200, { ok: true });
    },
  );

  await session.apiClient.request("/gallery", { method: "POST", body: form, auth: true });
  assert.equal(received?.body, form);
  assert.equal(new Headers(received?.headers).has("Content-Type"), false);
});

test("non-JSON responses become ApiError messages", async () => {
  const session = createApiClient(
    "http://api.test",
    { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} },
    () => "access",
    () => {},
    async () => new Response("Bad gateway", { status: 502 }),
  );

  await assert.rejects(session.apiClient.request("/gallery", { auth: true }), /Request failed \(502\)/);
});

test("a 413 reaches saveFailureMessage with the server's message", async () => {
  const message = "Your library is over 10 MB, the most Scripta can store. Remove some books or highlights and try again.";
  const session = createApiClient(
    "http://api.test",
    { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} },
    () => "access",
    () => {},
    async () => jsonResponse(413, { error: message }),
  );

  const caught = await session.apiClient.request("/library", { method: "PUT", auth: true }).catch((error: unknown) => error);

  assert.equal(saveFailureMessage(caught, "generic", "en"), message);
});

function store(initial: string | null) {
  let refreshToken = initial;
  return {
    read: () => refreshToken,
    async getRefreshToken() {
      return refreshToken;
    },
    async setRefreshToken(token: string) {
      refreshToken = token;
    },
    async clearRefreshToken() {
      refreshToken = null;
    },
  };
}

test("an authed request with no access token refreshes instead of failing", async () => {
  // The shape after a cold start whose refresh failed on a flaky network: the
  // refresh token is still good, only the in-memory access token is missing.
  let accessToken: string | null = null;
  const tokenStore = store("refresh-1");
  const urls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/auth/refresh")) return jsonResponse(200, { accessToken: "access-new", refreshToken: "refresh-2" });
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
    return auth === "Bearer access-new" ? jsonResponse(200, { ok: true }) : jsonResponse(401, { error: "unauthorized" });
  };
  const session = createApiClient("http://api.test", tokenStore, () => accessToken, (t) => { accessToken = t; }, fetcher);

  assert.deepEqual(await session.apiClient.request("/library", { auth: true }), { ok: true });
  assert.ok(urls.some((u) => u.endsWith("/auth/refresh")), "should have attempted a refresh");
  assert.equal(tokenStore.read(), "refresh-2");
});

test("an authed request with neither token fails fast without touching the network", async () => {
  const tokenStore = store(null);
  const urls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    urls.push(String(input));
    return jsonResponse(200, {});
  };
  const session = createApiClient("http://api.test", tokenStore, () => null, () => {}, fetcher);

  await assert.rejects(() => session.apiClient.request("/library", { auth: true }), /Not signed in/);
  assert.equal(urls.length, 0, "no refresh token means there is nothing to recover with");
});

test("a refresh that fails on the network leaves the refresh token in place", async () => {
  // The transient-outage case: nothing should be cleared, so a later attempt
  // can still succeed.
  const tokenStore = store("refresh-1");
  const fetcher: typeof fetch = async () => {
    throw new TypeError("Network request failed");
  };
  const session = createApiClient("http://api.test", tokenStore, () => null, () => {}, fetcher);

  assert.equal(await session.refreshAccessToken(), false);
  assert.equal(tokenStore.read(), "refresh-1", "a network failure is not proof the session is gone");
});

test("only a definite 4xx answer is a permanent error", () => {
  for (const status of [400, 401, 403, 404, 410]) assert.equal(isPermanentError(new ApiError(status, "No")), true);
  for (const status of [408, 429, 500, 502, 503]) assert.equal(isPermanentError(new ApiError(status, "No")), false);
  assert.equal(isPermanentError(new TypeError("Network request failed")), false);
  assert.equal(isPermanentError(null), false);
});

test("every request carries the client's Accept-Language, English by default", async () => {
  const seen: Array<string | null> = [];
  const fetcher: typeof fetch = async (_input, init) => {
    seen.push(new Headers(init?.headers).get("Accept-Language"));
    return jsonResponse(200, {});
  };
  const tokenStore = { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} };
  await createApiClient("http://api.test", tokenStore, () => null, () => {}, fetcher).apiClient.request("/library");
  await createApiClient("http://api.test", tokenStore, () => null, () => {}, fetcher, () => "pt-PT").apiClient.request("/library");
  assert.deepEqual(seen, ["en", "pt-PT"]);
});

test("the client's own error messages stay English and follow an explicit Portuguese pick", async () => {
  const tokenStore = { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} };
  const failing = (response: Response) => createApiClient("http://api.test", tokenStore, () => "access", () => {}, async () => response).apiClient;
  await assert.rejects(failing(new Response("<html>", { status: 200 })).request("/library", { auth: true }), /Server returned an invalid response/);
  await assert.rejects(failing(new Response("{}", { status: 500 })).request("/library", { auth: true }), /Request failed \(500\)/);
  setLocalePreference("pt-PT");
  try {
    await assert.rejects(failing(new Response("{}", { status: 500 })).request("/library", { auth: true }), /O pedido falhou \(500\)/);
  } finally {
    setLocalePreference("auto");
  }
});

test("ApiError carries the server's code when the response has one", async () => {
  const tokenStore = { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} };
  const failing = (response: Response) => createApiClient("http://api.test", tokenStore, () => "access", () => {}, async () => response).apiClient;
  await assert.rejects(
    failing(jsonResponse(403, { error: "x", code: "email_unverified" })).request("/library/share", { auth: true }),
    (error) => error instanceof ApiError && error.code === "email_unverified",
  );
  await assert.rejects(
    failing(jsonResponse(403, { error: "x" })).request("/library/share", { auth: true }),
    (error) => error instanceof ApiError && error.code === undefined,
  );
});

test("a network failure keeps its TypeError type with the catalog text in each language", async () => {
  const tokenStore = { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} };
  const offline = createApiClient("http://api.test", tokenStore, () => "access", () => {}, async () => { throw new TypeError("Network request failed"); }).apiClient;
  await assert.rejects(offline.request("/library", { auth: true }), (error) => error instanceof TypeError && error.message === "Couldn’t connect. Check your connection and try again.");
  setLocalePreference("pt-PT");
  try {
    await assert.rejects(offline.request("/library", { auth: true }), (error) => error instanceof TypeError && !/Network request failed|Couldn’t connect/.test(error.message));
  } finally {
    setLocalePreference("auto");
  }
});

test("an aborted request still propagates as the abort", async () => {
  const tokenStore = { async getRefreshToken() { return null; }, async setRefreshToken() {}, async clearRefreshToken() {} };
  const aborting = createApiClient("http://api.test", tokenStore, () => "access", () => {}, async () => { throw new DOMException("Aborted", "AbortError"); }).apiClient;
  await assert.rejects(aborting.request("/library", { auth: true }), (error) => error instanceof DOMException && error.name === "AbortError");
});
