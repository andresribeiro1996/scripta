import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import sharp from "sharp";

const scratchDir = mkdtempSync(join(tmpdir(), "reports-service-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH ??= join(scratchDir, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratchDir, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratchDir, "gallery.sqlite");
process.env.REPORTS_DB_PATH = join(scratchDir, "reports.sqlite");
process.env.R2_REPORTS_BUCKET = "";
process.env.R2_IMAGES_BUCKET = "";

const { applyReportsMigrations } = await import("./adapters/sqlite/connection.js");
const { createSqliteReportsRepository } = await import("./adapters/sqlite/sqliteReportsRepository.js");
const { createReportsService, eraseUserReports } = await import("./service.js");
const { InvalidScreenshotError, ScreenshotDimensionsTooLargeError } = await import("./domain/errors.js");
const { createFsObjectStore, ObjectStoreUnavailableError } = await import("../../storage/objectStore.js");

import type { ObjectStore } from "../../storage/objectStore.js";
import type { ReportsRepository } from "./domain/ports.js";

const schemaBeforeKinds = `
CREATE TABLE IF NOT EXISTS bug_reports (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  username       TEXT,
  email          TEXT NOT NULL,
  message        TEXT NOT NULL,
  platform       TEXT NOT NULL CHECK (platform IN ('android','ios','web')),
  os             TEXT,
  runtime_version TEXT,
  update_id      TEXT,
  web_commit     TEXT,
  screenshot_key TEXT,
  created_at     TEXT NOT NULL,
  done_at        TEXT
);

CREATE INDEX IF NOT EXISTS bug_reports_created_at ON bug_reports(created_at);
CREATE INDEX IF NOT EXISTS bug_reports_user_id ON bug_reports(user_id);
`;

const alice = { id: "a", email: "alice@example.com", username: "alice" } as never;
const bob = { id: "b", email: "bob@example.com", username: null } as never;
const fields = { message: "It broke", kind: "bug" as const, platform: "android" as const, os: "Android 15", runtimeVersion: "1.0.0", updateId: null, webCommit: null };
const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();

function setup(options: { store?: (inner: ObjectStore) => ObjectStore; repo?: (inner: ReportsRepository) => ReportsRepository } = {}) {
  const db = new DatabaseSync(":memory:");
  applyReportsMigrations(db);
  const baseRepo = createSqliteReportsRepository(db);
  const repo = options.repo ? options.repo(baseRepo) : baseRepo;
  const fsStore = createFsObjectStore(mkdtempSync(join(tmpdir(), "reports-store-")), "");
  const store = options.store ? options.store(fsStore) : fsStore;
  let clock = new Date("2026-11-29T10:00:00.000Z");
  const logged: unknown[] = [];
  const service = createReportsService(repo, store, () => clock, { error: (obj) => logged.push(obj) });
  return { baseRepo, repo, store: fsStore, service, logged, setClock: (d: Date) => (clock = d) };
}

test("submit without a screenshot stores the snapshot", async () => {
  const { service } = setup();
  const report = await service.submit(alice, { ...fields, screenshot: null });
  assert.equal(report.username, "alice");
  assert.equal(report.email, "alice@example.com");
  assert.equal(report.hasScreenshot, false);
  assert.equal(report.doneAt, null);
  assert.equal(report.createdAt, "2026-11-29T10:00:00.000Z");
});

test("an idea is stored with its kind", async () => {
  const { service } = setup();
  const report = await service.submit(alice, { ...fields, kind: "idea", screenshot: null });
  assert.equal(report.kind, "idea");
  assert.equal(service.list()[0]!.kind, "idea");
});

test("a bug_reports table from before kinds gains the column and its rows read as bugs", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(schemaBeforeKinds);
  db.prepare(
    "INSERT INTO bug_reports (id, user_id, email, message, platform, created_at) VALUES ('old', 'a', 'a@x.test', 'm', 'web', '2026-11-01T00:00:00.000Z')"
  ).run();
  applyReportsMigrations(db);
  applyReportsMigrations(db);
  const repo = createSqliteReportsRepository(db);
  assert.equal(repo.list()[0]!.kind, "bug");
  repo.insert({ ...(repo.list()[0] as object), id: "new", kind: "idea" } as never);
  assert.equal(repo.find("new")!.kind, "idea");
  assert.throws(() =>
    db
      .prepare("INSERT INTO bug_reports (id, user_id, email, message, kind, platform, created_at) VALUES ('x', 'a', 'a@x.test', 'm', 'other', 'web', '2026-11-01T00:00:00.000Z')")
      .run()
  );
});

test("submit with a screenshot stores a webp under reports/", async () => {
  const { service, baseRepo, store } = setup();
  const report = await service.submit(alice, { ...fields, screenshot: await png(40, 40) });
  assert.equal(report.hasScreenshot, true);
  const key = baseRepo.find(report.id)?.screenshotKey ?? "";
  assert.match(key, /^reports\/[0-9a-f-]{36}\.webp$/);
  const stored = await store.get(key);
  assert.ok(stored);
  assert.equal((await sharp(stored).metadata()).format, "webp");
});

async function storedSize(width: number, height: number) {
  const { service, baseRepo, store } = setup();
  const report = await service.submit(alice, { ...fields, screenshot: await png(width, height) });
  const stored = await store.get(baseRepo.find(report.id)?.screenshotKey ?? "");
  assert.ok(stored);
  const meta = await sharp(stored).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}

test("tall screenshots keep their aspect ratio", async () => {
  const { width, height } = await storedSize(1290, 2796);
  assert.ok(Math.abs(width - 923) <= 1);
  assert.ok(Math.abs(height - 2000) <= 1);
});

test("small screenshots are not enlarged", async () => {
  assert.deepEqual(await storedSize(300, 600), { width: 300, height: 600 });
});

test("a non-image is rejected and nothing is stored", async () => {
  const { service } = setup();
  await assert.rejects(service.submit(alice, { ...fields, screenshot: Buffer.from("not an image") }), InvalidScreenshotError);
  assert.deepEqual(service.list(), []);
});

test("an SVG screenshot is rejected", async () => {
  const { service } = setup();
  await assert.rejects(service.submit(alice, { ...fields, screenshot: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>') }), InvalidScreenshotError);
});

test("an oversized input is rejected", async () => {
  const { service } = setup();
  await assert.rejects(service.submit(alice, { ...fields, screenshot: await png(8001, 10) }), ScreenshotDimensionsTooLargeError);
});

test("store outage saves nothing", async () => {
  const { service } = setup({
    store: (inner) => ({
      ...inner,
      async put() {
        throw new ObjectStoreUnavailableError("r2 down");
      }
    })
  });
  await assert.rejects(service.submit(alice, { ...fields, screenshot: await png(20, 20) }), ObjectStoreUnavailableError);
  assert.deepEqual(service.list(), []);
});

test("a failed insert removes the screenshot", async () => {
  const written: string[] = [];
  const { service, store } = setup({
    store: (inner) => ({
      ...inner,
      async put(key, bytes, type) {
        written.push(key);
        await inner.put(key, bytes, type);
      },
      urlFor: inner.urlFor
    }),
    repo: (inner) => ({
      ...inner,
      insert() {
        throw new Error("disk full");
      }
    })
  });
  await assert.rejects(service.submit(alice, { ...fields, screenshot: await png(20, 20) }), /disk full/);
  assert.equal(written.length, 1);
  assert.equal(await store.get(written[0] ?? ""), null);
});

test("a failed insert and a failed cleanup rethrow the insert error and log the cleanup", async () => {
  const { service, logged } = setup({
    store: (inner) => ({
      ...inner,
      async delete() {
        throw new Error("r2 down");
      }
    }),
    repo: (inner) => ({
      ...inner,
      insert() {
        throw new Error("disk full");
      }
    })
  });
  await assert.rejects(service.submit(alice, { ...fields, screenshot: await png(20, 20) }), /disk full/);
  assert.equal(logged.length, 1);
});

test("list is newest first", async () => {
  const { service, setClock } = setup();
  const first = await service.submit(alice, { ...fields, screenshot: null });
  setClock(new Date("2026-11-29T11:00:00.000Z"));
  const second = await service.submit(bob, { ...fields, screenshot: null });
  assert.deepEqual(service.list().map((r) => r.id), [second.id, first.id]);
});

test("setDone sets and clears doneAt", async () => {
  const { service, setClock } = setup();
  const report = await service.submit(alice, { ...fields, screenshot: null });
  setClock(new Date("2026-11-29T12:00:00.000Z"));
  assert.equal(service.setDone(report.id, true)?.doneAt, "2026-11-29T12:00:00.000Z");
  assert.equal(service.setDone(report.id, false)?.doneAt, null);
  assert.equal(service.setDone("missing", true), null);
});

test("screenshot returns the bytes, or null without one", async () => {
  const { service } = setup();
  const withShot = await service.submit(alice, { ...fields, screenshot: await png(20, 20) });
  const without = await service.submit(alice, { ...fields, screenshot: null });
  const bytes = await service.screenshot(withShot.id);
  assert.ok(bytes);
  assert.equal((await sharp(bytes).metadata()).format, "webp");
  assert.equal(await service.screenshot(without.id), null);
  assert.equal(await service.screenshot("missing"), null);
});

test("eraseUserReports removes only that user's rows and objects", async () => {
  const { service, baseRepo, store } = setup();
  const a = await service.submit(alice, { ...fields, screenshot: await png(20, 20) });
  const b = await service.submit(bob, { ...fields, screenshot: await png(20, 20) });
  const keyA = baseRepo.find(a.id)?.screenshotKey ?? "";
  const keyB = baseRepo.find(b.id)?.screenshotKey ?? "";
  await eraseUserReports(baseRepo, store, "a");
  assert.equal(await store.get(keyA), null);
  assert.ok(await store.get(keyB));
  assert.deepEqual(service.list().map((r) => r.id), [b.id]);
});

test("eraseUserReports keeps rows when an object delete fails", async () => {
  const { service, baseRepo, store } = setup();
  await service.submit(alice, { ...fields, screenshot: await png(20, 20) });
  const failing: ObjectStore = {
    ...store,
    async delete() {
      throw new Error("r2 down");
    }
  };
  await assert.rejects(eraseUserReports(baseRepo, failing, "a"), /r2 down/);
  assert.equal(service.list().length, 1);
});
