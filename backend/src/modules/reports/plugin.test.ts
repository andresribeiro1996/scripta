import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { reportBuildLine } from "@scripta/shared";
import Fastify from "fastify";
import sharp from "sharp";

const scratch = mkdtempSync(join(tmpdir(), "reports-plugin-test-"));
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.REPORTS_DB_PATH = join(scratch, "reports.sqlite");
process.env.R2_REPORTS_BUCKET = "";
process.env.R2_IMAGES_BUCKET = "";
process.env.ADMIN_USER_ID = "admin";

const { reportsPlugin, deleteReportsUserData } = await import("./plugin.js");
const { MAX_SCREENSHOT_UPLOAD_BYTES } = await import("./screenshot.js");

const users: Record<string, { id: string; email: string; username: string | null; avatarId: null }> = {
  admin: { id: "admin", email: "a@x.test", username: "admin", avatarId: null },
  tester: { id: "tester", email: "t@x.test", username: "tester", avatarId: null },
  nameless: { id: "nameless", email: "n@x.test", username: null, avatarId: null },
  spammer: { id: "spammer", email: "s@x.test", username: "spammer", avatarId: null }
};

async function reportsApp(alert?: (subject: string, text: string) => Promise<void>, logs: string[] = []) {
  const app = Fastify({ logger: { level: "error", stream: { write: (line: string) => void logs.push(line) } } });
  app.decorate("authenticateAccessToken", (token: string) => users[token] ?? null);
  await app.register(reportsPlugin, { alert });
  return app;
}

type Part = { name: string; value: string } | { name: string; file: Buffer; type: string };
const boundary = "reports";

function multipart(parts: Part[]) {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    if ("value" in part) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`));
    } else {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"; filename="s"\r\nContent-Type: ${part.type}\r\n\r\n`), part.file, Buffer.from("\r\n"));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

const base = { message: "It broke", platform: "android", os: "Android 15", runtimeVersion: "1.0.0", updateId: "abcdef12", webCommit: "" };
const fieldParts = (overrides: Record<string, string> = {}): Part[] =>
  Object.entries({ ...base, ...overrides }).map(([name, value]) => ({ name, value }));

type App = Awaited<ReturnType<typeof reportsApp>>;

function send(app: App, token: string | null, parts: Part[], headers: Record<string, string> = {}) {
  return app.inject({
    method: "POST",
    url: "/reports",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: multipart(parts)
  });
}

const as = (token: string | null) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} });
const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 9, g: 9, b: 9 } } }).png().toBuffer();

test("a report without a screenshot is saved", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", fieldParts());
  assert.equal(res.statusCode, 201);
  const { id } = res.json();
  assert.match(id, /^[0-9a-f-]{36}$/);
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, id);
  assert.equal(list[0].hasScreenshot, false);
  assert.equal(list[0].message, "It broke");
  assert.equal(list[0].platform, "android");
  assert.equal(list[0].os, "Android 15");
  assert.equal(list[0].updateId, "abcdef12");
  assert.equal(list[0].webCommit, null);
  await app.close();
});

test("a report with a screenshot is served to the admin", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", [...fieldParts(), { name: "screenshot", file: await png(), type: "image/png" }]);
  assert.equal(res.statusCode, 201);
  const { id } = res.json();
  const shot = await app.inject({ method: "GET", url: `/reports/${id}/screenshot`, ...as("admin") });
  assert.equal(shot.statusCode, 200);
  assert.equal(shot.headers["content-type"], "image/webp");
  assert.equal(shot.headers["cache-control"], "private, no-store");
  assert.equal((await sharp(shot.rawPayload).metadata()).format, "webp");
  await app.close();
});

test("a bad message or platform is 400 with its field", async () => {
  const app = await reportsApp();
  for (const message of ["", "   ", "x".repeat(4001)]) {
    const res = await send(app, "tester", fieldParts({ message }));
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().field, "message");
  }
  const noMessage = await send(app, "tester", fieldParts().filter((part) => part.name !== "message"));
  assert.equal(noMessage.statusCode, 400);
  assert.equal(noMessage.json().field, "message");
  const platform = await send(app, "tester", fieldParts({ platform: "desktop" }));
  assert.equal(platform.statusCode, 400);
  assert.equal(platform.json().field, "platform");
  assert.equal((await send(app, "tester", fieldParts({ message: "x".repeat(4000) }))).statusCode, 201);
  await app.close();
});

test("a report without a kind is a bug and an idea keeps its kind", async () => {
  const app = await reportsApp();
  const bug = await send(app, "tester", fieldParts());
  const idea = await send(app, "tester", fieldParts({ kind: "idea" }));
  assert.equal(bug.statusCode, 201);
  assert.equal(idea.statusCode, 201);
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json() as { id: string; kind: string }[];
  assert.equal(list.find((report) => report.id === bug.json().id)?.kind, "bug");
  assert.equal(list.find((report) => report.id === idea.json().id)?.kind, "idea");
  await app.close();
});

test("an unknown kind is 400 with its field", async () => {
  const app = await reportsApp();
  for (const kind of ["feature", ""]) {
    const res = await send(app, "tester", fieldParts({ kind }));
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().field, "kind");
    assert.equal(res.json().error, "Unknown report type.");
  }
  const pt = await send(app, "tester", fieldParts({ kind: "feature" }), { "accept-language": "pt-PT" });
  assert.equal(pt.json().error, "Tipo de comunicação desconhecido.");
  await app.close();
});

test("an idea with every field and a screenshot is saved", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", [...fieldParts({ kind: "idea" }), { name: "screenshot", file: await png(), type: "image/png" }]);
  assert.equal(res.statusCode, 201);
  await app.close();
});

test("a validation error answers in Portuguese for a Portuguese request", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", fieldParts({ message: "" }), { "accept-language": "pt-PT" });
  assert.equal(res.json().error, "Escreva uma mensagem com no máximo 4000 caracteres.");
  await app.close();
});

test("long build strings are cut, not rejected", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", fieldParts({ os: "o".repeat(500) }));
  assert.equal(res.statusCode, 201);
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json();
  assert.equal(list[0].os.length, 300);
  await app.close();
});

test("a non-image screenshot is 400 and a screenshot over 10 MiB is 413", async () => {
  const app = await reportsApp();
  const before = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json().length;
  const text = await send(app, "tester", [...fieldParts(), { name: "screenshot", file: Buffer.from("not an image"), type: "image/png" }]);
  assert.equal(text.statusCode, 400);
  assert.equal(text.json().field, "screenshot");
  assert.equal(text.json().error, "Use a JPEG, PNG or WebP image.");
  const big = await send(app, "tester", [...fieldParts(), { name: "screenshot", file: Buffer.alloc(MAX_SCREENSHOT_UPLOAD_BYTES + 1), type: "image/png" }]);
  assert.equal(big.statusCode, 413);
  assert.equal(big.json().error, "Screenshots can be at most 10 MB.");
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json();
  assert.equal(list.length, before);
  await app.close();
});

test("the 11th report in an hour is 429 and the admin's GET /reports is not rate limited", async () => {
  const app = await reportsApp();
  for (let i = 0; i < 10; i++) assert.equal((await send(app, "spammer", fieldParts({ kind: i % 2 ? "idea" : "bug" }))).statusCode, 201);
  assert.equal((await send(app, "spammer", fieldParts({ kind: "idea" }))).statusCode, 429);
  assert.equal((await send(app, "tester", fieldParts())).statusCode, 201);
  for (let i = 0; i < 12; i++) assert.equal((await app.inject({ method: "GET", url: "/reports", ...as("admin") })).statusCode, 200);
  await app.close();
});

test("non-admins get 403 and no token gets 401", async () => {
  const app = await reportsApp();
  const { id } = (await send(app, "tester", fieldParts())).json();
  const routes = [
    { method: "GET", url: "/reports" },
    { method: "PATCH", url: `/reports/${id}`, payload: { done: true } },
    { method: "GET", url: `/reports/${id}/screenshot` }
  ] as const;
  for (const route of routes) {
    assert.equal((await app.inject({ ...route, ...as("tester") })).statusCode, 403, `${route.method} ${route.url}`);
    assert.equal((await app.inject({ ...route, ...as(null) })).statusCode, 401, `${route.method} ${route.url}`);
  }
  assert.equal((await send(app, null, fieldParts())).statusCode, 401);
  await app.close();
});

test("PATCH done then reopen", async () => {
  const app = await reportsApp();
  const { id } = (await send(app, "tester", fieldParts())).json();
  const done = await app.inject({ method: "PATCH", url: `/reports/${id}`, payload: { done: true }, ...as("admin") });
  assert.equal(done.statusCode, 200);
  assert.equal(typeof done.json().doneAt, "string");
  const reopened = await app.inject({ method: "PATCH", url: `/reports/${id}`, payload: { done: false }, ...as("admin") });
  assert.equal(reopened.json().doneAt, null);
  const missing = await app.inject({ method: "PATCH", url: "/reports/nope", payload: { done: true }, ...as("admin") });
  assert.equal(missing.statusCode, 404);
  await app.close();
});

test("the screenshot route 404s for a report without one", async () => {
  const app = await reportsApp();
  const { id } = (await send(app, "tester", fieldParts())).json();
  assert.equal((await app.inject({ method: "GET", url: `/reports/${id}/screenshot`, ...as("admin") })).statusCode, 404);
  assert.equal((await app.inject({ method: "GET", url: "/reports/nope/screenshot", ...as("admin") })).statusCode, 404);
  await app.close();
});

test("the alert gets the report after it is saved", async () => {
  const calls: { subject: string; text: string }[] = [];
  const app = await reportsApp(async (subject, text) => {
    calls.push({ subject, text });
  });
  await send(app, "tester", fieldParts({ message: "Cover is missing" }));
  await send(app, "nameless", fieldParts());
  assert.equal(calls[0]!.subject, "Bug report from @tester");
  assert.ok(calls[0]!.text.includes("Cover is missing"));
  assert.ok(calls[0]!.text.includes(reportBuildLine({ platform: "android", os: "Android 15", runtimeVersion: "1.0.0", updateId: "abcdef12", webCommit: null })));
  assert.ok(calls[0]!.text.includes("/admin/reports"));
  assert.equal(calls[1]!.subject, "Bug report from n@x.test");
  await send(app, "tester", fieldParts({ kind: "idea" }));
  assert.equal(calls[2]!.subject, "Idea from @tester");
  await app.close();
});

test("a failing alert still returns 201", async () => {
  const app = await reportsApp(async () => {
    throw new Error("smtp down");
  });
  const res = await send(app, "tester", fieldParts());
  assert.equal(res.statusCode, 201);
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json();
  assert.ok(list.some((report: { id: string }) => report.id === res.json().id));
  await app.close();
});

test("an alert that throws synchronously still returns 201 and is logged", async () => {
  const logs: string[] = [];
  const app = await reportsApp(() => {
    throw new Error("render failed");
  }, logs);
  const res = await send(app, "tester", fieldParts());
  assert.equal(res.statusCode, 201);
  await new Promise((resolve) => setImmediate(resolve));
  const list = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json();
  assert.ok(list.some((report: { id: string }) => report.id === res.json().id));
  assert.ok(logs.some((line) => line.includes("bug report alert failed") && line.includes("render failed")));
  await app.close();
});

test("deleteReportsUserData removes the user's reports", async () => {
  const app = await reportsApp();
  const mine = (await send(app, "nameless", [...fieldParts(), { name: "screenshot", file: await png(), type: "image/png" }])).json().id;
  const other = (await send(app, "tester", fieldParts())).json().id;
  await deleteReportsUserData("nameless");
  const ids = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json().map((report: { id: string }) => report.id);
  assert.ok(!ids.includes(mine));
  assert.ok(ids.includes(other));
  await app.close();
});

test("a message with CRLF line breaks counts each break once and is stored with LF", async () => {
  const app = await reportsApp();
  const res = await send(app, "tester", fieldParts({ message: "a".repeat(2000) + "\r\n" + "b".repeat(1999) }));
  assert.equal(res.statusCode, 201);
  const stored = (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json().find((report: { id: string }) => report.id === res.json().id);
  assert.ok(stored.message.includes("\n"));
  assert.ok(!stored.message.includes("\r"));
  await app.close();
});

test("too many fields or an oversized field is rejected and nothing is saved", async () => {
  const app = await reportsApp();
  const count = async () => (await app.inject({ method: "GET", url: "/reports", ...as("admin") })).json().length;
  const before = await count();
  const manyFields = await send(app, "tester", [...fieldParts({ kind: "bug" }), { name: "extra", value: "x" }]);
  assert.equal(manyFields.statusCode, 413);
  const bigField = await send(app, "tester", fieldParts({ message: "x".repeat(20 * 1024) }));
  assert.equal(bigField.statusCode, 400);
  assert.equal(await count(), before);
  await app.close();
});
