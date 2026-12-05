import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import fastifyMultipart from "@fastify/multipart";
import Fastify from "fastify";
import sharp from "sharp";
import type { SocialsService } from "./service.js";

const scratch = mkdtempSync(join(tmpdir(), "socials-routes-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

process.env.X_CLIENT_ID = "client";
process.env.X_CLIENT_SECRET = "secret";
process.env.X_CALLBACK_URL = "http://localhost/socials/x/callback";
process.env.INSTAGRAM_CLIENT_ID = "iid";
process.env.INSTAGRAM_CLIENT_SECRET = "isecret";
process.env.INSTAGRAM_CALLBACK_URL = "http://localhost/socials/instagram/callback";

const { SocialNotConnectedError, SocialPostRejectedError, BlueskyAuthError, SocialsNotConfiguredError } = await import("./domain/errors.js");
const { handleError } = await import("../../app.js");
const { buildSocialsRoutes } = await import("./routes.js");
const { createPendingConnection } = await import("./linkSessions.js");
const { env } = await import("../../config/env.js");
const { openSocialsDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteSocialsRepository } = await import("./adapters/sqlite/sqliteSocialsRepository.js");
const { createSocialsService } = await import("./service.js");
const { InstagramPublishUncertainError } = await import("./instagram.js");
const { createMediaSessions } = await import("./mediaSessions.js");

const mediaObjects = new Map<string, Buffer>();
const mediaStore = {
  put: async (key: string, bytes: Buffer) => {
    mediaObjects.set(key, bytes);
  },
  get: async (key: string) => mediaObjects.get(key) ?? null,
  delete: async (key: string) => {
    mediaObjects.delete(key);
  },
  urlFor: (key: string) => `http://store.test/${key}`
};
const mediaSessions = createMediaSessions();

async function socialsApp(overrides: Partial<SocialsService> = {}, isEmailVerified = () => true) {
  const service = {
    listStatuses: () => [],
    connectBluesky: async () => {},
    postToSocial: async () => ({ id: "1" }),
    disconnect: () => {},
    ...overrides
  } as unknown as SocialsService;
  const app = Fastify();
  app.setErrorHandler(handleError);
  app.decorate("authenticateAccessToken", () => ({ id: "viewer", email: "v@example.test", username: "v", avatarId: null }));
  await app.register(fastifyMultipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
  await app.register(buildSocialsRoutes(service, isEmailVerified, { store: mediaStore, sessions: mediaSessions }));
  return app;
}

const auth = { authorization: "Bearer x" };
const portuguese = { ...auth, "accept-language": "pt-PT" };

test("route messages stay English by default and turn Portuguese on request", async () => {
  const app = await socialsApp();
  const english = await app.inject({ method: "DELETE", url: "/socials/myspace", headers: auth });
  assert.equal(english.statusCode, 400);
  assert.deepEqual(english.json(), { error: "Unknown provider \"myspace\"." });
  const ptPT = await app.inject({ method: "DELETE", url: "/socials/myspace", headers: portuguese });
  assert.deepEqual(ptPT.json(), { error: "Fornecedor \"myspace\" desconhecido." });
  const link = await app.inject({ method: "POST", url: "/socials/bluesky/link-session", headers: portuguese });
  assert.deepEqual(link.json(), { error: "\"bluesky\" não é um fornecedor baseado em OAuth." });
  await app.close();
});

test("validation messages are translated and zod defaults fall back to the generic text", async () => {
  const app = await socialsApp();
  const english = await app.inject({ method: "POST", url: "/socials/bluesky/connect", headers: auth, payload: { handle: "", appPassword: "x" } });
  assert.deepEqual(english.json(), { error: "Handle is required." });
  const ptPT = await app.inject({ method: "POST", url: "/socials/bluesky/connect", headers: portuguese, payload: { handle: "", appPassword: "x" } });
  assert.deepEqual(ptPT.json(), { error: "O identificador é obrigatório." });
  const post = await app.inject({ method: "POST", url: "/socials/x/post", headers: portuguese, payload: { text: "" } });
  assert.deepEqual(post.json(), { error: "Pedido inválido." });
  await app.close();
});

test("domain errors are translated at the route", async () => {
  const app = await socialsApp({
    connectBluesky: async () => {
      throw new BlueskyAuthError("socials.blueskyRejected");
    },
    postToSocial: async (_userId: string, provider: string) => {
      throw provider === "x" ? new SocialNotConnectedError("X") : new SocialPostRejectedError("Threads", "HTTP 500");
    }
  } as Partial<SocialsService>);
  const connect = await app.inject({ method: "POST", url: "/socials/bluesky/connect", headers: portuguese, payload: { handle: "a.bsky.social", appPassword: "x" } });
  assert.equal(connect.statusCode, 401);
  assert.deepEqual(connect.json(), { error: "O Bluesky rejeitou essa combinação de identificador e palavra-passe de aplicação." });
  const notConnected = await app.inject({ method: "POST", url: "/socials/x/post", headers: portuguese, payload: { text: "hi" } });
  assert.equal(notConnected.statusCode, 409);
  assert.deepEqual(notConnected.json(), { error: "X não está ligado — ligue-o primeiro em Definições." });
  const rejected = await app.inject({ method: "POST", url: "/socials/threads/post", headers: portuguese, payload: { text: "hi" } });
  assert.equal(rejected.statusCode, 502);
  assert.deepEqual(rejected.json(), { error: "Threads rejeitou esta publicação (HTTP 500) — tente voltar a ligar Threads em Definições." });
  const english = await app.inject({ method: "POST", url: "/socials/threads/post", headers: auth, payload: { text: "hi" } });
  assert.deepEqual(english.json(), { error: "Threads rejected this post (HTTP 500) — try reconnecting Threads in Settings." });
  await app.close();
});

test("an unverified account cannot start or confirm a connection but can still disconnect and post", async () => {
  const saved: unknown[] = [];
  const app = await socialsApp({ disconnect: () => {}, saveConnection: (connection: unknown) => { saved.push(connection); } } as Partial<SocialsService>, () => false);
  const link = await app.inject({ method: "POST", url: "/socials/x/link-session", headers: auth });
  assert.equal(link.statusCode, 403);
  assert.equal(link.json().code, "email_unverified");
  const pendingId = createPendingConnection("viewer", "x", { provider: "x", accessToken: "a", refreshToken: null, expiresAt: null, accountId: null, handle: null });
  const confirm = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: auth, payload: { pendingId } });
  assert.equal(confirm.statusCode, 403);
  assert.equal(confirm.json().code, "email_unverified");
  assert.deepEqual(saved, []);
  const bluesky = await app.inject({ method: "POST", url: "/socials/bluesky/connect", headers: auth, payload: { handle: "a", appPassword: "b" } });
  assert.equal(bluesky.statusCode, 403);
  assert.equal(bluesky.json().code, "email_unverified");
  const disconnect = await app.inject({ method: "DELETE", url: "/socials/bluesky", headers: auth });
  assert.notEqual(disconnect.statusCode, 403);
  const post = await app.inject({ method: "POST", url: "/socials/x/post", headers: auth, payload: { text: "hi" } });
  assert.notEqual(post.statusCode, 403);
  await app.close();
});

test("link-session with a redirectTarget other than MOBILE_SOCIALS_REDIRECT returns 400", async () => {
  const app = await socialsApp();
  const res = await app.inject({ method: "POST", url: "/socials/x/link-session", headers: auth, payload: { redirectTarget: "https://evil.example/cb" } });
  assert.equal(res.statusCode, 400);
  await app.close();
});

test("link-session without redirectTarget still works", async () => {
  const app = await socialsApp();
  const res = await app.inject({ method: "POST", url: "/socials/x/link-session", headers: auth });
  assert.equal(res.statusCode, 200);
  assert.ok(res.json().linkId);
  await app.close();
});

test("confirming a pending connection answers 503 when socials storage is not configured", async () => {
  const app = await socialsApp({
    saveConnection: () => {
      throw new SocialsNotConfiguredError();
    }
  } as Partial<SocialsService>);
  const pendingId = createPendingConnection("viewer", "x", { provider: "x", accessToken: "a", refreshToken: null, expiresAt: null, accountId: null, handle: null });
  const response = await app.inject({ method: "POST", url: "/socials/x/confirm", headers: auth, payload: { pendingId } });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "Socials storage is not configured on this server (SOCIALS_ENCRYPTION_KEY is unset)." });
  await app.close();
});

const connectedInstagram = {
  listStatuses: () => [{ provider: "instagram", enabled: true, connected: true, handle: "me", connectedAt: "2026-12-01T00:00:00Z", needsReconnect: false }]
} as Partial<SocialsService>;

function upload(app: Awaited<ReturnType<typeof socialsApp>>, parts: { rowBoundaries?: string; file?: { bytes: Buffer; type: string }; after?: boolean }) {
  const boundary = "media-boundary";
  const chunks: Buffer[] = [];
  const field = parts.rowBoundaries !== undefined ? Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="rowBoundaries"\r\n\r\n${parts.rowBoundaries}\r\n`) : null;
  if (field && !parts.after) chunks.push(field);
  if (parts.file) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="card"\r\nContent-Type: ${parts.file.type}\r\n\r\n`), parts.file.bytes, Buffer.from("\r\n"));
  }
  if (field && parts.after) chunks.push(field);
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return app.inject({ method: "POST", url: "/socials/media", headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat(chunks) });
}

async function banded(width: number, height: number, splitRow: number, format: "png" | "jpeg" = "png") {
  const top = await sharp({ create: { width, height: splitRow, channels: 3, background: { r: 200, g: 0, b: 0 } } }).png().toBuffer();
  const bottom = await sharp({ create: { width, height: height - splitRow, channels: 3, background: { r: 0, g: 200, b: 0 } } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: "#000" } })
    .composite([{ input: top, top: 0, left: 0 }, { input: bottom, top: splitRow, left: 0 }])
    [format]()
    .toBuffer();
}

async function pixel(jpeg: Buffer, x: number, y: number) {
  const { data } = await sharp(jpeg).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [data[0] ?? -1, data[1] ?? -1, data[2] ?? -1];
}

test("uploading a PNG returns a mediaId and one URL per slide", async () => {
  const app = await socialsApp(connectedInstagram);
  const png = await banded(1080, 2700, 1300);
  const res = await upload(app, { rowBoundaries: "[]", file: { bytes: png, type: "image/png" } });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.kind, "photo");
  assert.equal(body.urls.length, 2);
  assert.match(body.urls[0], /^http:\/\/store\.test\/social\/[0-9a-f-]{36}-0\.jpg$/);
  assert.equal(mediaObjects.has(body.urls[1].replace("http://store.test/", "")), true);
  assert.deepEqual(mediaSessions.get("viewer", body.mediaId), { kind: "photo", urls: body.urls });
  await app.close();
});

test("a JPEG labelled image/png is accepted as a photo", async () => {
  const app = await socialsApp(connectedInstagram);
  const jpeg = await banded(1080, 1000, 500, "jpeg");
  const res = await upload(app, { file: { bytes: jpeg, type: "image/png" } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().kind, "photo");
  await app.close();
});

test("rowBoundaries sent before the file reach toSlides", async () => {
  const app = await socialsApp(connectedInstagram);
  const png = await banded(1080, 2700, 1300);
  const res = await upload(app, { rowBoundaries: "[1300]", file: { bytes: png, type: "image/png" } });
  assert.equal(res.statusCode, 200);
  const first = mediaObjects.get(res.json().urls[0].replace("http://store.test/", ""))!;
  assert.deepEqual((await pixel(first, 540, 1330)).map((v) => Math.round(v / 50)), [4, 0, 0]);
  await app.close();
});

test("a video with ftyp is stored as an mp4", async () => {
  const app = await socialsApp(connectedInstagram);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(32)]);
  const res = await upload(app, { file: { bytes: mp4, type: "video/mp4" } });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.kind, "video");
  assert.match(body.urls[0], /\/social\/[0-9a-f-]{36}\.mp4$/);
  assert.deepEqual(mediaSessions.get("viewer", body.mediaId), { kind: "video", url: body.urls[0] });
  await app.close();
});

test("malformed rowBoundaries answer 400", async () => {
  const app = await socialsApp(connectedInstagram);
  const png = await banded(100, 100, 50);
  for (const rowBoundaries of ["not json", '{"a":1}', "[-1]", '["x"]', JSON.stringify(Array.from({ length: 201 }, (_, i) => i))]) {
    const res = await upload(app, { rowBoundaries, file: { bytes: png, type: "image/png" } });
    assert.equal(res.statusCode, 400, rowBoundaries);
  }
  await app.close();
});

test("an unverified account gets 403", async () => {
  const app = await socialsApp(connectedInstagram, () => false);
  const res = await upload(app, { file: { bytes: await banded(100, 100, 50), type: "image/png" } });
  assert.equal(res.statusCode, 403);
  await app.close();
});

test("no Instagram or TikTok connection answers 409", async () => {
  const noPosting = [
    { provider: "x", enabled: true, connected: true, handle: "me", connectedAt: "2026-12-01T00:00:00Z", needsReconnect: false },
    { provider: "tiktok", enabled: true, connected: true, handle: "me", connectedAt: "2026-12-01T00:00:00Z", needsReconnect: true }
  ];
  for (const listStatuses of [() => [], () => noPosting]) {
    const app = await socialsApp({ listStatuses } as unknown as Partial<SocialsService>);
    const res = await upload(app, { file: { bytes: await banded(100, 100, 50), type: "image/png" } });
    assert.equal(res.statusCode, 409);
    await app.close();
  }
});

test("a GIF, and bytes labelled video/mp4 without ftyp, are refused with 400", async () => {
  const app = await socialsApp(connectedInstagram);
  const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).gif().toBuffer();
  assert.equal((await upload(app, { file: { bytes: gif, type: "image/gif" } })).statusCode, 400);
  assert.equal((await upload(app, { file: { bytes: Buffer.alloc(64, 7), type: "video/mp4" } })).statusCode, 400);
  assert.equal((await upload(app, { rowBoundaries: "[]" })).statusCode, 400);
  await app.close();
});

test("an image over the pixel cap answers 413 without blaming the file size", async () => {
  const app = await socialsApp(connectedInstagram);
  const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: "#fff" } }).png({ compressionLevel: 9 }).toBuffer();
  const res = await upload(app, { file: { bytes: huge, type: "image/png" } });
  assert.equal(res.statusCode, 413);
  assert.deepEqual(res.json(), { error: "That image is too big to post. Try a smaller one." });
  await app.close();
});

test("an upload over 20 MB answers 413", async () => {
  const app = await socialsApp(connectedInstagram);
  const res = await upload(app, { file: { bytes: Buffer.alloc(20 * 1024 * 1024 + 1, 1), type: "image/png" } });
  assert.equal(res.statusCode, 413);
  await app.close();
});

test("an upload with no file part answers 400", async () => {
  const app = await socialsApp(connectedInstagram);
  const res = await upload(app, { rowBoundaries: "[]" });
  assert.equal(res.statusCode, 400);
  await app.close();
});

test("rowBoundaries sent after the file reach toSlides", async () => {
  const app = await socialsApp(connectedInstagram);
  const png = await banded(1080, 2700, 1300);
  const res = await upload(app, { file: { bytes: png, type: "image/png" }, rowBoundaries: "[1300]", after: true });
  assert.equal(res.statusCode, 200);
  const first = mediaObjects.get(res.json().urls[0].replace("http://store.test/", ""))!;
  assert.deepEqual((await pixel(first, 540, 1330)).map((v) => Math.round(v / 50)), [4, 0, 0]);
  await app.close();
});

test("an image taller than 50 times its width answers 400", async () => {
  const app = await socialsApp(connectedInstagram);
  const tall = await sharp({ create: { width: 10, height: 1000, channels: 3, background: "#fff" } }).png().toBuffer();
  const res = await upload(app, { file: { bytes: tall, type: "image/png" } });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.json(), { error: "Invalid request." });
  await app.close();
});

test("mediaSessions: get by another user returns null; after remove, get returns null", () => {
  let now = 0;
  const sessions = createMediaSessions(() => now);
  const id = sessions.put("a", { kind: "video", url: "u" });
  assert.deepEqual(sessions.get("a", id), { kind: "video", url: "u" });
  assert.equal(sessions.get("b", id), null);
  now = 60 * 60 * 1000 + 1;
  assert.equal(sessions.get("a", id), null);
  now = 0;
  const second = sessions.put("a", { kind: "photo", urls: ["x"] });
  sessions.remove(second);
  assert.equal(sessions.get("a", second), null);
});

const postMedia = (app: Awaited<ReturnType<typeof socialsApp>>, headers: Record<string, string>, payload: unknown) =>
  app.inject({ method: "POST", url: "/socials/instagram/post-media", headers, payload: payload as Record<string, unknown> });

test("a failed post keeps the media so Post can be retried; a successful one removes it", async () => {
  let fail = true;
  const app = await socialsApp({
    postMedia: async () => {
      if (fail) throw new SocialPostRejectedError("Instagram", "HTTP 500");
      return { postUrl: "https://www.instagram.com/p/abc/" };
    }
  } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  const failed = await postMedia(app, auth, { mediaId, caption: "hi" });
  assert.equal(failed.statusCode, 502);
  assert.notEqual(mediaSessions.get("viewer", mediaId), null);
  fail = false;
  const ok = await postMedia(app, auth, { mediaId, caption: "hi" });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json(), { postUrl: "https://www.instagram.com/p/abc/" });
  assert.equal(mediaSessions.get("viewer", mediaId), null);
  await app.close();
});

test("an unknown mediaId answers 404 mediaExpired", async () => {
  const app = await socialsApp({ postMedia: async () => ({}) } as Partial<SocialsService>);
  const english = await postMedia(app, auth, { mediaId: "nope", caption: "hi" });
  assert.equal(english.statusCode, 404);
  assert.deepEqual(english.json(), { error: "That image expired. Share it again." });
  const ptPT = await postMedia(app, portuguese, { mediaId: "nope", caption: "hi" });
  assert.deepEqual(ptPT.json(), { error: "Essa imagem expirou. Partilhe-a de novo." });
  await app.close();
});

test("post-media validates the body, the provider and the verified email", async () => {
  const app = await socialsApp({ postMedia: async () => ({}) } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  assert.equal((await postMedia(app, auth, { mediaId, caption: "x".repeat(2201) })).statusCode, 400);
  assert.equal((await postMedia(app, auth, { caption: "hi" })).statusCode, 400);
  const other = await app.inject({ method: "POST", url: "/socials/x/post-media", headers: auth, payload: { mediaId, caption: "hi" } });
  assert.equal(other.statusCode, 400);
  await app.close();
  const unverified = await socialsApp({ postMedia: async () => ({}) } as Partial<SocialsService>, () => false);
  assert.equal((await postMedia(unverified, auth, { mediaId, caption: "hi" })).statusCode, 403);
  await unverified.close();
});

test("the token is renewed at post time, not upload time", async () => {
  const now = new Date();
  (env as { SOCIALS_DB_PATH: string }).SOCIALS_DB_PATH = join(scratch, "renew.sqlite");
  const repo = createSqliteSocialsRepository(openSocialsDb());
  const requests: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    const href = String(url);
    requests.push(href);
    if (href.includes("refresh_access_token")) return new Response(JSON.stringify({ access_token: "new", expires_in: 5_184_000 }), { status: 200 });
    if (href.endsWith("/media")) return new Response(JSON.stringify({ id: "c1" }), { status: 200 });
    if (href.includes("status_code")) return new Response(JSON.stringify({ status_code: "FINISHED" }), { status: 200 });
    if (href.endsWith("/media_publish")) return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
    return new Response(JSON.stringify({ permalink: "https://www.instagram.com/p/z/" }), { status: 200 });
  }) as typeof fetch;
  const service = createSocialsService(repo, "ab".repeat(32), { fetchImpl, now: () => now, wait: async () => {} });
  service.saveConnection({
    userId: "viewer",
    provider: "instagram",
    accessToken: "old",
    refreshToken: null,
    expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    accountId: "17841",
    handle: "@reader"
  });
  const app = await socialsApp(service as unknown as Partial<SocialsService>);
  const png = await banded(1080, 1350, 600);
  const uploaded = await upload(app, { rowBoundaries: "[]", file: { bytes: png, type: "image/png" } });
  assert.equal(uploaded.statusCode, 200);
  assert.equal(requests.some((href) => href.includes("refresh_access_token")), false);
  const posted = await postMedia(app, auth, { mediaId: uploaded.json().mediaId, caption: "hi" });
  assert.equal(posted.statusCode, 200);
  assert.equal(requests.filter((href) => href.includes("refresh_access_token")).length, 1);
  assert.deepEqual(posted.json(), { postUrl: "https://www.instagram.com/p/z/" });
  assert.equal(repo.getConnection("viewer", "instagram")!.needs_reconnect, 0);
  await app.close();
});

test("an ambiguous publish removes the media; a definite rejection and an early failure keep it", async () => {
  const cases: [Error, boolean][] = [
    [new InstagramPublishUncertainError(), false],
    [new SocialPostRejectedError("Instagram", "HTTP 400"), true],
    [new SocialPostRejectedError("Instagram", "network error: fetch failed"), true]
  ];
  for (const [error, kept] of cases) {
    const app = await socialsApp({
      postMedia: async () => {
        throw error;
      }
    } as Partial<SocialsService>);
    const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
    const res = await postMedia(app, auth, { mediaId, caption: "hi" });
    assert.equal(res.statusCode, 502);
    assert.equal(mediaSessions.get("viewer", mediaId) !== null, kept);
    if (!kept) assert.deepEqual(res.json(), { error: "Instagram may have published this post. Check your profile before posting it again." });
    await app.close();
  }
});

test("a second request for a media that is already being posted answers 404", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const app = await socialsApp({
    postMedia: async () => {
      calls += 1;
      await gate;
      return {};
    }
  } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  const first = postMedia(app, auth, { mediaId, caption: "hi" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await postMedia(app, auth, { mediaId, caption: "hi" });
  assert.equal(second.statusCode, 404);
  release();
  assert.equal((await first).statusCode, 200);
  assert.equal(calls, 1);
  await app.close();
});

const tiktokInfo = {
  nickname: "Reader",
  avatarUrl: "https://a/x.jpg",
  privacyLevelOptions: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"],
  commentDisabled: false,
  duetDisabled: false,
  stitchDisabled: false,
  maxVideoPostDurationSec: 600
};
const tiktokBody = {
  title: "My shelf",
  description: "",
  privacyLevel: "SELF_ONLY",
  allowComments: true,
  allowDuet: false,
  allowStitch: false,
  commercial: { on: false, yourBrand: false, brandedContent: false }
};
const postTikTok = (app: Awaited<ReturnType<typeof socialsApp>>, headers: Record<string, string>, payload: unknown) =>
  app.inject({ method: "POST", url: "/socials/tiktok/post-media", headers, payload: payload as Record<string, unknown> });

test("tiktok post-media answers 403 to an unverified account before validating the body, and posts nothing", async () => {
  const posted: unknown[] = [];
  const app = await socialsApp({ postMedia: async (...args: unknown[]) => { posted.push(args); return {}; } } as Partial<SocialsService>, () => false);
  const invalid = await postTikTok(app, auth, {});
  assert.equal(invalid.statusCode, 403);
  assert.equal(invalid.json().code, "email_unverified");
  assert.equal((await postTikTok(app, auth, { mediaId: "m", ...tiktokBody })).statusCode, 403);
  assert.deepEqual(posted, []);
  await app.close();
});

test("tiktok post-media reaches the TikTok handler, not the generic one, and removes the media on success", async () => {
  let received: unknown;
  const app = await socialsApp({
    tiktokCreatorInfo: async () => tiktokInfo,
    postMedia: async (_userId: string, provider: string, _media: unknown, input: unknown) => {
      received = { provider, input };
      return { publishId: "p1" };
    }
  } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  const res = await postTikTok(app, auth, { mediaId, ...tiktokBody });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { publishId: "p1" });
  assert.deepEqual(received, { provider: "tiktok", input: tiktokBody });
  assert.equal(mediaSessions.get("viewer", mediaId), null);
  await app.close();
});

test("tiktok post-media without privacyLevel answers 400", async () => {
  const app = await socialsApp({ tiktokCreatorInfo: async () => tiktokInfo, postMedia: async () => ({ publishId: "p" }) } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  const { privacyLevel: _omitted, ...rest } = tiktokBody;
  assert.equal((await postTikTok(app, auth, { mediaId, ...rest })).statusCode, 400);
  assert.notEqual(mediaSessions.get("viewer", mediaId), null);
  await app.close();
});

test("a privacyLevel the creator doesn't offer answers 400 and keeps the media", async () => {
  let posted = false;
  const app = await socialsApp({
    tiktokCreatorInfo: async () => ({ ...tiktokInfo, privacyLevelOptions: ["SELF_ONLY"] }),
    postMedia: async () => {
      posted = true;
      return { publishId: "p" };
    }
  } as Partial<SocialsService>);
  const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  const res = await postTikTok(app, auth, { mediaId, ...tiktokBody, privacyLevel: "PUBLIC_TO_EVERYONE" });
  assert.equal(res.statusCode, 400);
  assert.equal(posted, false);
  assert.notEqual(mediaSessions.get("viewer", mediaId), null);
  await app.close();
});

test("tiktok titles are capped at 90 for photos and 2200 for videos", async () => {
  const app = await socialsApp({ tiktokCreatorInfo: async () => tiktokInfo, postMedia: async () => ({ publishId: "p" }) } as Partial<SocialsService>);
  const photo = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
  assert.equal((await postTikTok(app, auth, { mediaId: photo, ...tiktokBody, title: "x".repeat(91) })).statusCode, 400);
  assert.equal((await postTikTok(app, auth, { mediaId: photo, ...tiktokBody, description: "x".repeat(4001) })).statusCode, 400);
  const video = mediaSessions.put("viewer", { kind: "video", url: "http://store.test/v.mp4" });
  assert.equal((await postTikTok(app, auth, { mediaId: video, ...tiktokBody, title: "x".repeat(2201) })).statusCode, 400);
  assert.equal((await postTikTok(app, auth, { mediaId: video, ...tiktokBody, title: "x".repeat(2200) })).statusCode, 200);
  await app.close();
});

test("tiktok session lifecycle: 4xx keeps the media, an ambiguous init removes it", async () => {
  const { TikTokPublishUncertainError } = await import("./tiktok.js");
  const cases: [Error, boolean][] = [
    [new SocialPostRejectedError("TikTok", "HTTP 400"), true],
    [new TikTokPublishUncertainError(), false]
  ];
  for (const [error, kept] of cases) {
    const app = await socialsApp({
      tiktokCreatorInfo: async () => tiktokInfo,
      postMedia: async () => {
        throw error;
      }
    } as Partial<SocialsService>);
    const mediaId = mediaSessions.put("viewer", { kind: "photo", urls: ["http://store.test/a.jpg"] });
    const res = await postTikTok(app, { ...portuguese }, { mediaId, ...tiktokBody });
    assert.equal(res.statusCode, 502);
    assert.equal(mediaSessions.get("viewer", mediaId) !== null, kept);
    if (!kept) assert.deepEqual(res.json(), { error: "O TikTok pode ter publicado esta publicação. Verifique o seu perfil antes de a publicar de novo." });
    await app.close();
  }
});

test("tiktok routes map reconnect to 409 and speak Portuguese on request", async () => {
  const { SocialReconnectRequiredError, SocialPostRejectedError: Rejected } = await import("./domain/errors.js");
  const app = await socialsApp({
    tiktokCreatorInfo: async () => {
      throw new SocialReconnectRequiredError("TikTok");
    },
    tiktokPostStatus: async () => {
      throw new Rejected("TikTok", undefined, "socials.tiktokPrivateOnly");
    }
  } as Partial<SocialsService>);
  const info = await app.inject({ method: "GET", url: "/socials/tiktok/creator-info", headers: auth });
  assert.equal(info.statusCode, 409);
  const status = await app.inject({ method: "GET", url: "/socials/tiktok/status/p1", headers: portuguese });
  assert.equal(status.statusCode, 502);
  assert.deepEqual(status.json(), { error: "Até o TikTok aprovar o Atmyshelf, só pode publicar numa conta privada do TikTok." });
  await app.close();
});

test("tiktok status validates the publish id and returns the status", async () => {
  const ids: string[] = [];
  const app = await socialsApp({
    tiktokPostStatus: async (_userId: string, publishId: string) => {
      ids.push(publishId);
      return { status: "published" };
    }
  } as Partial<SocialsService>);
  const ok = await app.inject({ method: "GET", url: "/socials/tiktok/status/v2_pub.1", headers: auth });
  assert.deepEqual(ok.json(), { status: "published" });
  assert.deepEqual(ids, ["v2_pub.1"]);
  const tooLong = await app.inject({ method: "GET", url: "/socials/tiktok/status/a%20b", headers: auth });
  assert.equal(tooLong.statusCode, 400);
  assert.equal(ids.length, 1);
  await app.close();
});

test("creator-info returns the service's creator info", async () => {
  const app = await socialsApp({ tiktokCreatorInfo: async () => tiktokInfo } as Partial<SocialsService>);
  const res = await app.inject({ method: "GET", url: "/socials/tiktok/creator-info", headers: auth });
  assert.deepEqual(res.json(), tiktokInfo);
  await app.close();
});
