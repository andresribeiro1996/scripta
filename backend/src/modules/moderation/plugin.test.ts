import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";

const scratch = mkdtempSync(join(tmpdir(), "moderation-plugin-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.MODERATION_DB_PATH = join(scratch, "moderation.sqlite");
process.env.FRONTEND_URL = "https://app.test";

const { moderationPlugin, deleteModerationUserData } = await import("./plugin.js");
const { openModerationDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteModerationRepository } = await import("./adapters/sqlite/sqliteModerationRepository.js");
const { openAuthDb } = await import("../auth/adapters/sqlite/connection.js");
const { createSqliteAuthRepository } = await import("../auth/adapters/sqlite/sqliteAuthRepository.js");
const { t } = await import("../../i18n/index.js");

const authRepo = createSqliteAuthRepository(openAuthDb());
const pt = authRepo.createUser({ email: "pt@example.com", username: "leitora", passwordHash: null, googleId: null });
authRepo.setAppearance(pt.id, { locale: "pt-PT" });
const en = authRepo.createUser({ email: "en@example.com", username: "reader", passwordHash: null, googleId: null });
const users: Record<string, { id: string; email: string; username: string | null; avatarId: null }> = {
  pt: { id: pt.id, email: "pt@example.com", username: "leitora", avatarId: null },
  en: { id: en.id, email: "en@example.com", username: "reader", avatarId: null }
};

const fakeTargets = {
  resolve: (type: string, key: string) => (key === "gone" ? undefined : { type, id: `id-${key}`, ownerId: "owner", ownerUsername: "owner", title: `Title ${key}` }),
  exists: () => true,
  url: () => null,
  takeDownPage: () => undefined,
  images: () => [],
  removeImage: async () => []
} as never;

const repo = createSqliteModerationRepository(openModerationDb());

async function moderationApp(sendEmail?: (to: string, subject: string) => Promise<void>) {
  const alerts: Array<{ subject: string; text: string }> = [];
  const sent: Array<{ to: string; subject: string }> = [];
  const app = Fastify({ logger: { level: "silent" } });
  app.decorate("authenticateAccessToken", (token: string) => users[token] ?? null);
  await app.register(moderationPlugin, {
    targets: fakeTargets,
    alert: async (subject, text) => void alerts.push({ subject, text }),
    sendEmail: sendEmail ?? (async (to, subject) => void sent.push({ to, subject }))
  });
  return { app, alerts, sent };
}

const post = (app: Awaited<ReturnType<typeof moderationApp>>["app"], payload: unknown, token?: string, ip?: string) =>
  app.inject({ method: "POST", url: "/moderation/reports", payload: payload as object, remoteAddress: ip, headers: token ? { authorization: `Bearer ${token}` } : {} });
const report = (key: string, extra: object = {}) => ({ targetType: "mural", targetKey: key, reason: "sexual", ...extra });
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("anonymous report on a live share link is stored and alerts the admin", async () => {
  const { app, alerts } = await moderationApp();
  const res = await post(app, report("tok"), undefined, "10.0.0.1");
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json(), { ok: true });
  await flush();
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]!.subject, "Content report: mural — Title tok");
  assert.match(alerts[0]!.text, /https:\/\/app\.test\/admin\/moderation/);
  assert.equal(repo.listOpen().filter((r) => r.target_key === "tok").length, 1);
});

test("a revoked token is 404 and stores nothing", async () => {
  const { app, alerts } = await moderationApp();
  const before = repo.listOpen().length;
  const res = await post(app, report("gone"), undefined, "10.0.0.2");
  assert.equal(res.statusCode, 404);
  assert.equal(repo.listOpen().length, before);
  assert.equal(alerts.length, 0);
});

test("the same reporter twice yields one row and two 201s", async () => {
  const { app, alerts } = await moderationApp();
  assert.equal((await post(app, report("twice"), "en")).statusCode, 201);
  assert.equal((await post(app, report("twice"), "en")).statusCode, 201);
  await flush();
  assert.equal(repo.listOpen().filter((r) => r.target_key === "twice").length, 1);
  assert.equal(alerts.length, 1);
});

test("signed-out email is accepted, signed-in email field is rejected 400", async () => {
  const { app } = await moderationApp();
  assert.equal((await post(app, report("mail", { email: "who@example.com" }), undefined, "10.0.0.3")).statusCode, 201);
  assert.equal(repo.listOpen().find((r) => r.target_key === "mail")?.reporter_email, "who@example.com");
  assert.equal((await post(app, report("mail2", { email: "who@example.com" }), "en")).statusCode, 400);
  assert.equal((await post(app, report("mail3", { email: "not-an-email" }), undefined, "10.0.0.3")).statusCode, 400);
});

test("note over 1000 chars is 400", async () => {
  const { app } = await moderationApp();
  assert.equal((await post(app, report("long", { note: "x".repeat(1001) }), undefined, "10.0.0.4")).statusCode, 400);
  assert.equal((await post(app, report("long", { note: "x".repeat(1000) }), undefined, "10.0.0.4")).statusCode, 201);
});

test("an unknown reason or target type is 400", async () => {
  const { app } = await moderationApp();
  assert.equal((await post(app, report("bad", { reason: "spam" }), undefined, "10.0.0.5")).statusCode, 400);
  assert.equal((await post(app, { ...report("bad"), targetType: "nope" }, undefined, "10.0.0.5")).statusCode, 400);
});

test("eleventh report in an hour is 429", async () => {
  const { app } = await moderationApp();
  for (let i = 0; i < 10; i++) assert.equal((await post(app, report(`rl${i}`), undefined, "10.0.0.6")).statusCode, 201);
  assert.equal((await post(app, report("rl10"), undefined, "10.0.0.6")).statusCode, 429);
});

test("receipt goes to the account email in the account locale", async () => {
  const { app, sent } = await moderationApp();
  assert.equal((await post(app, report("receipt"), "pt")).statusCode, 201);
  await flush();
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "pt@example.com");
  assert.equal(sent[0]!.subject, t("pt-PT", "moderation.receiptSubject"));
});

test("a signed-out reporter's typed email gets no receipt", async () => {
  const { app, sent } = await moderationApp();
  assert.equal((await post(app, report("nomail", { email: "who@example.com" }), undefined, "10.0.0.7")).statusCode, 201);
  await flush();
  assert.equal(sent.length, 0);
});

test("deleteModerationUserData unlinks the reporter id", async () => {
  const { app } = await moderationApp();
  await post(app, report("forget"), "pt");
  assert.equal(repo.listOpen().find((r) => r.target_key === "forget")?.reporter_id, pt.id);
  await deleteModerationUserData(pt.id);
  assert.equal(repo.listOpen().find((r) => r.target_key === "forget")?.reporter_id, null);
});

test("the same anonymous reporter twice yields one row and two 201s", async () => {
  const { app } = await moderationApp();
  assert.equal((await post(app, report("anon-twice"), undefined, "10.0.0.8")).statusCode, 201);
  assert.equal((await post(app, report("anon-twice"), undefined, "10.0.0.8")).statusCode, 201);
  assert.equal(repo.listOpen().filter((r) => r.target_key === "anon-twice").length, 1);
});

test("a failing receipt sender still answers 201 with the row stored", async () => {
  const { app } = await moderationApp(async () => {
    throw new Error("smtp down");
  });
  assert.equal((await post(app, report("sender-fails"), "en")).statusCode, 201);
  assert.equal(repo.listOpen().filter((r) => r.target_key === "sender-fails").length, 1);
});

test("newlines in the target title are collapsed in the alert subject", async () => {
  const { app, alerts } = await moderationApp();
  assert.equal((await post(app, report("a\nb"), undefined, "10.0.0.9")).statusCode, 201);
  assert.equal(alerts[0]!.subject, "Content report: mural — Title a b");
});
