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

const { moderationPlugin, moderationUserData } = await import("./plugin.js");
const { createModerationService } = await import("./service.js");
const { openModerationDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteModerationRepository } = await import("./adapters/sqlite/sqliteModerationRepository.js");
const { openAuthDb } = await import("../auth/adapters/sqlite/connection.js");
const { createSqliteAuthRepository } = await import("../auth/adapters/sqlite/sqliteAuthRepository.js");
const { t } = await import("../../i18n/index.js");
const { env } = await import("../../config/env.js");
const { moderationAlert, ownerRemoval } = await import("./emails.js");

const authRepo = createSqliteAuthRepository(openAuthDb());
const pt = authRepo.createUser({ email: "pt@example.com", username: "leitora", passwordHash: null, googleId: null });
authRepo.setAppearance(pt.id, { locale: "pt-PT" });
const en = authRepo.createUser({ email: "en@example.com", username: "reader", passwordHash: null, googleId: null });
const auto = authRepo.createUser({ email: "auto@example.com", username: "automatic", passwordHash: null, googleId: null });
const admin = authRepo.createUser({ email: "admin@example.com", username: "boss", passwordHash: null, googleId: null });
env.ADMIN_USER_ID = admin.id;
const users: Record<string, { id: string; email: string; username: string | null; avatarId: null }> = {
  pt: { id: pt.id, email: "pt@example.com", username: "leitora", avatarId: null },
  en: { id: en.id, email: "en@example.com", username: "reader", avatarId: null },
  auto: { id: auto.id, email: "auto@example.com", username: "automatic", avatarId: null },
  admin: { id: admin.id, email: "admin@example.com", username: "boss", avatarId: null }
};

const fake = {
  takenDown: [] as string[],
  removed: [] as Array<{ kind: string; id: string }>,
  gone: new Set<string>(),
  stale: [] as string[],
  purgeCalls: [] as string[][],
  purgeResult: true,
  failOn: "" as string,
  reset() {
    this.takenDown = [];
    this.removed = [];
    this.gone = new Set();
    this.stale = [];
    this.purgeCalls = [];
    this.purgeResult = true;
    this.failOn = "";
  }
};

const fakeTargets = {
  resolve: (type: string, key: string) => (key === "gone" ? undefined : { type, id: `id-${key}`, ownerId: "owner", ownerUsername: "owner", title: `Title ${key}` }),
  exists: (_type: string, id: string) => !fake.gone.has(id),
  url: () => null,
  takeDownPage: (target: { id: string }) => void fake.takenDown.push(target.id),
  images: () => [
    { kind: "gallery", id: "g1", url: "https://img.test/g1.webp" },
    { kind: "gallery", id: "g2", url: "https://img.test/g2.webp" }
  ],
  removeImage: async (_target: unknown, image: { kind: string; id: string }) => {
    if (fake.failOn === image.id) throw new Error("r2 down");
    fake.removed.push({ kind: image.kind, id: image.id });
    return fake.stale.length > 0 ? [`https://img.test/${image.id}.webp`, `https://img.test/${image.id}-thumb.webp`] : [];
  }
} as never;

const repo = createSqliteModerationRepository(openModerationDb());

async function moderationApp(sendEmail?: (to: string, subject: string) => Promise<void>) {
  const alerts: Array<{ subject: string; text: string }> = [];
  const sent: Array<{ to: string; subject: string }> = [];
  const app = Fastify({ logger: { level: "silent" } });
  app.decorate("authenticateAccessToken", (token: string) => users[token] ?? null);
  await app.register(moderationPlugin, {
    targets: fakeTargets,
    purge: async (urls) => {
      fake.purgeCalls.push(urls);
      return fake.purgeResult;
    },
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

test("a reader with no pick is remembered by their last request language and emailed in it", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const headers = { authorization: "Bearer auto", "accept-language": "pt-PT,pt;q=0.9" };
  assert.equal((await app.inject({ method: "POST", url: "/moderation/reports", payload: report("auto-receipt"), headers })).statusCode, 201);
  await flush();
  assert.equal(sent[0]!.subject, t("pt-PT", "moderation.receiptSubject"));
  const row = seed({ owner_id: auto.id });
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "Illegal" })).statusCode, 200);
  assert.equal(sent.find((s) => s.to === "auto@example.com" && s.subject === t("pt-PT", "moderation.ownerSubject")) !== undefined, true);
});

test("a signed-out reporter's typed email gets no receipt", async () => {
  const { app, sent } = await moderationApp();
  assert.equal((await post(app, report("nomail", { email: "who@example.com" }), undefined, "10.0.0.7")).statusCode, 201);
  await flush();
  assert.equal(sent.length, 0);
});

test("moderationUserData.erase unlinks the reporter id", async () => {
  const { app } = await moderationApp();
  await post(app, report("forget"), "pt");
  assert.equal(repo.listOpen().find((r) => r.target_key === "forget")?.reporter_id, pt.id);
  await moderationUserData.erase(pt.id);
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

let seeded = 0;
function seed(overrides: Partial<import("./domain/ports.js").ReportRow> = {}) {
  seeded += 1;
  const row: import("./domain/ports.js").ReportRow = {
    id: `seed-${seeded}`,
    target_type: "mural",
    target_key: `key-${seeded}`,
    target_id: `target-${seeded}`,
    owner_id: en.id,
    owner_username: "reader",
    target_title: "My mural",
    reason: "sexual",
    note: null,
    reporter_id: null,
    reporter_email: null,
    reporter_key_hash: `hash-${seeded}`,
    reporter_locale: "en",
    status: "open",
    action: null,
    action_reason: null,
    removed_images: null,
    owner_notified: null,
    created_at: new Date(Date.now() + seeded * 1000).toISOString(),
    resolved_at: null,
    ...overrides
  };
  assert.equal(repo.insertIfNew(row), true);
  return row;
}

const adminCall = (app: Awaited<ReturnType<typeof moderationApp>>["app"], method: "GET" | "POST", url: string, payload?: object, token = "admin") =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

test("non-admin gets 403 on every admin route", async () => {
  const { app } = await moderationApp();
  const row = seed();
  for (const [method, url, payload] of [
    ["GET", "/moderation/reports", undefined],
    ["GET", `/moderation/reports/${row.id}/images`, undefined],
    ["POST", `/moderation/reports/${row.id}/dismiss`, undefined],
    ["POST", `/moderation/reports/${row.id}/take-down`, { reason: "x" }],
    ["POST", `/moderation/reports/${row.id}/remove-images`, { reason: "x", images: [{ kind: "gallery", id: "g1" }] }]
  ] as const) {
    assert.equal((await adminCall(app, method, url, payload, "en")).statusCode, 403, url);
  }
  assert.equal((await app.inject({ method: "GET", url: "/moderation/reports" })).statusCode, 401);
  assert.equal(repo.find(row.id)?.status, "open");
});

test("take-down unshares via targets, resolves all open reports on the target, emails owner and each reporter", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const first = seed({ reporter_id: pt.id, reporter_locale: "pt-PT" });
  const second = seed({ target_id: first.target_id, target_key: first.target_key, reporter_email: "who@example.com" });
  const res = await adminCall(app, "POST", `/moderation/reports/${first.id}/take-down`, { reason: "Explicit content" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ownerNotified: true });
  assert.deepEqual(fake.takenDown, [first.target_id]);
  for (const id of [first.id, second.id]) {
    const row = repo.find(id)!;
    assert.equal(row.status, "actioned");
    assert.equal(row.action, "page_removed");
    assert.equal(row.action_reason, "Explicit content");
    assert.equal(row.owner_notified, 1);
    assert.equal(row.reporter_key_hash, null);
  }
  assert.deepEqual(sent.map((s) => s.to).sort(), ["en@example.com", "pt@example.com", "who@example.com"]);
  assert.equal(sent.find((s) => s.to === "pt@example.com")!.subject, t("pt-PT", "moderation.decisionSubject"));
});

test("a signed-in reporter's decision email uses the account locale, not the request locale", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const row = seed({ reporter_id: pt.id, reporter_locale: "en" });
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "Illegal" })).statusCode, 200);
  assert.equal(sent.find((s) => s.to === "pt@example.com")!.subject, t("pt-PT", "moderation.decisionSubject"));
});

test("a signed-in reporter with no saved locale gets the language they reported from; a saved one wins", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const saved = authRepo.createUser({ email: "saved-en@example.com", username: "savedEn", passwordHash: null, googleId: null });
  authRepo.setAppearance(saved.id, { locale: "en" });
  const unsaved = seed({ reporter_id: en.id, reporter_locale: "pt-PT" });
  const explicit = seed({ reporter_id: saved.id, reporter_locale: "pt-PT" });
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${unsaved.id}/take-down`, { reason: "Illegal" })).statusCode, 200);
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${explicit.id}/take-down`, { reason: "Illegal" })).statusCode, 200);
  assert.equal(sent.find((s) => s.to === "en@example.com" && s.subject === t("pt-PT", "moderation.decisionSubject")) !== undefined, true);
  assert.equal(sent.find((s) => s.to === "saved-en@example.com")!.subject, t("en", "moderation.decisionSubject"));
});

test("the owner removal email names the target type in both languages", () => {
  assert.match(ownerRemoval("en", "tierlist", "My list", null, "r").text, /tier list "My list"/);
  assert.match(ownerRemoval("pt-PT", "tierlist", "My list", 2, "r").text, /\(tabela de níveis\) "My list"/);
  assert.match(ownerRemoval("en", "comment", "hi", 1, "r").text, /comment "hi"/);
});

test("a long stored title is accepted and the alert subject keeps only 200 characters of it", () => {
  const title = `${"long ".repeat(300)}end`;
  const row = seed({ target_title: title });
  assert.equal(repo.find(row.id)?.target_title, title);
  const { subject } = moderationAlert(row);
  assert.equal(subject, t("en", "moderation.alertSubject", { type: "mural", title: title.slice(0, 200) }));
});

test("take-down with no owner contact still succeeds, answers ownerNotified false and stores owner_notified 0", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const row = seed({ owner_id: "no-such-user" });
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "Illegal" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ownerNotified: false });
  assert.equal(repo.find(row.id)?.status, "actioned");
  assert.equal(repo.find(row.id)?.owner_notified, 0);
  assert.equal(sent.length, 0);
});

test("a failing owner email does not fail the take-down", async () => {
  fake.reset();
  const { app } = await moderationApp(async () => {
    throw new Error("smtp down");
  });
  const row = seed();
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "Illegal" });
  assert.deepEqual(res.json(), { ownerNotified: false });
  assert.equal(repo.find(row.id)?.owner_notified, 0);
});

test("take-down on a deleted target is 409 and changes nothing", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const row = seed();
  fake.gone.add(row.target_id);
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "Illegal" });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(fake.takenDown, []);
  assert.equal(repo.find(row.id)?.status, "open");
  assert.equal(sent.length, 0);
});

test("take-down needs a reason of 1 to 500 characters", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "" })).statusCode, 400);
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "x".repeat(501) })).statusCode, 400);
  assert.equal(repo.find(row.id)?.status, "open");
});

test("remove-images rejects an image not on the target (400) and removes listed ones", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  const bad = await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, { reason: "Explicit", images: [{ kind: "gallery", id: "g1" }, { kind: "gallery", id: "nope" }] });
  assert.equal(bad.statusCode, 400);
  assert.deepEqual(fake.removed, []);
  assert.equal(repo.find(row.id)?.status, "open");

  const images = [
    { kind: "gallery", id: "g1" },
    { kind: "gallery", id: "g2" }
  ];
  const ok = await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, { reason: "Explicit", images });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(fake.removed, images);
  const stored = repo.find(row.id)!;
  assert.equal(stored.status, "actioned");
  assert.equal(stored.action, "images_removed");
  assert.deepEqual(JSON.parse(stored.removed_images!), images);
});

test("remove-images purges every stale URL in one call and answers cachePurged", async () => {
  fake.reset();
  fake.stale = ["on"];
  const { app } = await moderationApp();
  const row = seed();
  const images = [
    { kind: "gallery", id: "g1" },
    { kind: "gallery", id: "g2" }
  ];
  const urls = ["https://img.test/g1.webp", "https://img.test/g1-thumb.webp", "https://img.test/g2.webp", "https://img.test/g2-thumb.webp"];
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, { reason: "Explicit", images });
  assert.deepEqual(res.json(), { ownerNotified: true, cachePurged: true, staleUrls: urls });
  assert.deepEqual(fake.purgeCalls, [urls]);

  fake.reset();
  fake.stale = ["on"];
  fake.purgeResult = false;
  const second = seed();
  const failed = await adminCall(app, "POST", `/moderation/reports/${second.id}/remove-images`, { reason: "Explicit", images });
  assert.equal(failed.statusCode, 200);
  assert.deepEqual(failed.json(), { ownerNotified: true, cachePurged: false, staleUrls: urls });
  assert.deepEqual(fake.removed, images);
  assert.equal(repo.find(second.id)?.status, "actioned");
});

test("dismiss resolves only that report and emails its reporter \"no action\"", async () => {
  fake.reset();
  const { app, sent } = await moderationApp();
  const first = seed({ reporter_id: en.id });
  const second = seed({ target_id: first.target_id, target_key: first.target_key });
  const res = await adminCall(app, "POST", `/moderation/reports/${first.id}/dismiss`);
  assert.equal(res.statusCode, 204);
  assert.equal(repo.find(first.id)?.status, "dismissed");
  assert.equal(repo.find(first.id)?.reporter_key_hash, null);
  assert.equal(repo.find(second.id)?.status, "open");
  assert.deepEqual(fake.takenDown, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "en@example.com");
  assert.equal(sent[0]!.subject, t("en", "moderation.decisionSubject"));
});

test("an already resolved report is 409 on every action and a missing one is 404", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/dismiss`)).statusCode, 204);
  const resolvedAt = repo.find(row.id)?.resolved_at;
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/dismiss`)).statusCode, 409);
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/take-down`, { reason: "x" })).statusCode, 409);
  assert.equal((await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, { reason: "x", images: [{ kind: "gallery", id: "g1" }] })).statusCode, 409);
  assert.deepEqual(fake.takenDown, []);
  assert.deepEqual(fake.removed, []);
  assert.equal(repo.find(row.id)?.status, "dismissed");
  assert.equal(repo.find(row.id)?.resolved_at, resolvedAt);
  assert.equal((await adminCall(app, "POST", "/moderation/reports/missing/dismiss")).statusCode, 404);
});

test("GET /moderation/reports lists open reports with the reporter label and open count", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const signedIn = seed({ reporter_id: en.id });
  seed({ target_id: signedIn.target_id, target_key: signedIn.target_key, reporter_email: "who@example.com" });
  const res = await adminCall(app, "GET", "/moderation/reports");
  assert.equal(res.statusCode, 200);
  const reports = res.json().reports as Array<{ id: string; reporter: string; openReportsOnTarget: number; targetExists: boolean }>;
  const mine = reports.find((r) => r.id === signedIn.id)!;
  assert.equal(mine.reporter, "@reader");
  assert.equal(mine.openReportsOnTarget, 1);
  assert.equal(reports.find((r) => r.reporter === "who@example.com")?.openReportsOnTarget, 1);
  const anonymous = seed();
  const again = (await adminCall(app, "GET", "/moderation/reports")).json().reports as Array<{ id: string; reporter: string; openReportsOnTarget: number }>;
  assert.deepEqual(again.find((r) => r.id === anonymous.id), { ...again.find((r) => r.id === anonymous.id)!, reporter: "anonymous", openReportsOnTarget: 0 });
});

test("GET /moderation/reports shows targetExists false after the owner deletes the target", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  fake.gone.add(row.target_id);
  const reports = (await adminCall(app, "GET", "/moderation/reports")).json().reports as Array<{ id: string; targetExists: boolean }>;
  assert.equal(reports.find((r) => r.id === row.id)?.targetExists, false);
});

test("GET /moderation/reports/:id/images lists the target's images", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  const res = await adminCall(app, "GET", `/moderation/reports/${row.id}/images`);
  assert.equal(res.json().images.length, 2);
  assert.equal((await adminCall(app, "GET", "/moderation/reports/missing/images")).statusCode, 404);
});

test("a removal that throws partway still purges the urls it collected", async () => {
  fake.reset();
  fake.stale = ["on"];
  fake.failOn = "g2";
  const { app } = await moderationApp();
  const row = seed();
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, {
    reason: "Explicit",
    images: [
      { kind: "gallery", id: "g1" },
      { kind: "gallery", id: "g2" }
    ]
  });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(fake.purgeCalls, [["https://img.test/g1.webp", "https://img.test/g1-thumb.webp"]]);
  assert.equal(repo.find(row.id)?.status, "open");
});

test("remove-images with no stale urls skips the purge and answers cachePurged true", async () => {
  fake.reset();
  const { app } = await moderationApp();
  const row = seed();
  const res = await adminCall(app, "POST", `/moderation/reports/${row.id}/remove-images`, { reason: "Explicit", images: [{ kind: "gallery", id: "g1" }] });
  assert.deepEqual(res.json(), { ownerNotified: true, cachePurged: true, staleUrls: [] });
  assert.deepEqual(fake.purgeCalls, []);
});

const serviceWith = (logs: Array<{ error: unknown; message: string }>, purge: () => Promise<boolean>) =>
  createModerationService(repo, { ...(fakeTargets as object), url: (type: string, key: string) => `https://app.test/${type}/${key}` } as never, () => new Date(), {
    purge,
    notifyOwner: async () => true,
    notifyReporters: async () => {},
    logError: (error, message) => void logs.push({ error, message })
  });

test("a profile report links to the owner's current username, not the stored one", () => {
  const stale = seed({ target_type: "profile", target_key: "old-name", owner_id: en.id });
  const gone = seed({ target_type: "profile", target_key: "ghost", owner_id: "deleted-user" });
  const other = seed({ target_type: "mural", target_key: "tok-x", owner_id: en.id });
  const listed = serviceWith([], async () => true).listOpen();
  assert.equal(listed.find((r) => r.id === stale.id)?.targetUrl, "https://app.test/profile/reader");
  assert.equal(listed.find((r) => r.id === gone.id)?.targetUrl, null);
  assert.equal(listed.find((r) => r.id === other.id)?.targetUrl, "https://app.test/mural/tok-x");
});

test("both purge failure logs carry the stale urls", async () => {
  fake.reset();
  fake.stale = ["on"];
  const images = [{ kind: "gallery" as const, id: "g1" }];
  const rejected: Array<{ error: unknown; message: string }> = [];
  await serviceWith(rejected, async () => false).removeImages(seed().id, "Explicit", images);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0]!.message, /stale urls: https:\/\/img\.test\/g1\.webp https:\/\/img\.test\/g1-thumb\.webp/);
  const thrown: Array<{ error: unknown; message: string }> = [];
  await serviceWith(thrown, async () => { throw new Error("cf down"); }).removeImages(seed().id, "Explicit", images);
  assert.equal(thrown.length, 1);
  assert.match(thrown[0]!.message, /stale urls: https:\/\/img\.test\/g1\.webp/);
});
