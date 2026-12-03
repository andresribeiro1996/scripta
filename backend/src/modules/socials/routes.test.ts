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

const { SocialNotConnectedError, SocialPostRejectedError, BlueskyAuthError, SocialsNotConfiguredError } = await import("./domain/errors.js");
const { handleError } = await import("../../app.js");
const { buildSocialsRoutes } = await import("./routes.js");
const { createPendingConnection } = await import("./linkSessions.js");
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

function upload(app: Awaited<ReturnType<typeof socialsApp>>, parts: { rowBoundaries?: string; file?: { bytes: Buffer; type: string } }) {
  const boundary = "media-boundary";
  const chunks: Buffer[] = [];
  if (parts.rowBoundaries !== undefined) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="rowBoundaries"\r\n\r\n${parts.rowBoundaries}\r\n`));
  }
  if (parts.file) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="card"\r\nContent-Type: ${parts.file.type}\r\n\r\n`), parts.file.bytes, Buffer.from("\r\n"));
  }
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

test("an image over the pixel cap answers 413", async () => {
  const app = await socialsApp(connectedInstagram);
  const huge = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: "#fff" } }).png({ compressionLevel: 9 }).toBuffer();
  const res = await upload(app, { file: { bytes: huge, type: "image/png" } });
  assert.equal(res.statusCode, 413);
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
