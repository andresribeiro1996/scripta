import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { registerMetrics } from "./metrics.js";

const TOKEN = "t".repeat(32);
const dir = mkdtempSync(join(tmpdir(), "metrics-"));
writeFileSync(join(dir, "a.sqlite"), "x".repeat(10));
writeFileSync(join(dir, "a.sqlite-wal"), "x".repeat(3));
writeFileSync(join(dir, "b.sqlite"), "x".repeat(5));
const sources = {
  dataDir: dir,
  dbFiles: { a: join(dir, "a.sqlite"), b: join(dir, "b.sqlite"), gone: join(dir, "gone.sqlite") },
  isbndbBudgetUsedToday: () => 1234,
  isbndbDailyBudget: 4800
};
const auth = { authorization: `Bearer ${TOKEN}` };

function scraped(app: ReturnType<typeof Fastify>) {
  return app.inject({ url: "/metrics", headers: auth });
}

test("a blank token leaves /metrics unregistered", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: "" });
  assert.equal((await app.inject({ url: "/metrics" })).statusCode, 404);
});

test("a token-protected scrape without a header is 401", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  assert.equal((await app.inject({ url: "/metrics" })).statusCode, 401);
});

test("a wrong bearer token is 401, including one of a different length", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const same = await app.inject({ url: "/metrics", headers: { authorization: `Bearer ${"x".repeat(32)}` } });
  assert.equal(same.statusCode, 401);
  const short = await app.inject({ url: "/metrics", headers: { authorization: "Bearer short" } });
  assert.equal(short.statusCode, 401);
});

test("the right bearer token returns Prometheus text with default Node metrics", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const res = await scraped(app);
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers["content-type"]), /^text\/plain/);
  assert.match(res.body, /process_resident_memory_bytes/);
  assert.match(res.body, /nodejs_eventloop_lag_p99_seconds/);
});

test("requests are labelled by route pattern and status class, never the raw URL", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  app.get("/things/:id", async () => ({}));
  await app.inject({ url: "/things/42" });
  const res = await scraped(app);
  assert.match(res.body, /http_request_duration_seconds_count\{method="GET",route="\/things\/:id",status_class="2xx"\} 1/);
  assert.doesNotMatch(res.body, /things\/42/);
  const les = [...res.body.matchAll(/http_request_duration_seconds_bucket\{le="([^"]+)",method="GET",route="\/things\/:id",status_class="2xx"\}/g)].map((m) => m[1]);
  assert.deepEqual(les, ["0.1", "0.25", "0.5", "1", "2.5", "10", "+Inf"]);
});

test("unmatched requests share one route label", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  await app.inject({ url: "/nope-1" });
  await app.inject({ url: "/nope-2" });
  const res = await scraped(app);
  assert.match(res.body, /route="unmatched",status_class="4xx"\} 2/);
  assert.doesNotMatch(res.body, /nope-1/);
});

test("scrapes of /metrics are not themselves counted", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  await scraped(app);
  const res = await scraped(app);
  assert.doesNotMatch(res.body, /route="\/metrics"/);
});

test("HEAD and OPTIONS requests are not observed", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  app.get("/heady", async () => ({}));
  app.options("/heady", async () => ({}));
  await app.inject({ method: "HEAD", url: "/heady" });
  await app.inject({ method: "OPTIONS", url: "/heady" });
  const res = await scraped(app);
  assert.doesNotMatch(res.body, /method="HEAD"/);
  assert.doesNotMatch(res.body, /method="OPTIONS"/);
});

test("database file and WAL sizes are exported per database", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const res = await scraped(app);
  assert.match(res.body, /sqlite_file_bytes\{db="a",file="main"\} 10/);
  assert.match(res.body, /sqlite_file_bytes\{db="a",file="wal"\} 3/);
  assert.match(res.body, /sqlite_file_bytes\{db="b",file="wal"\} 0/);
});

test("a missing database file is left out without failing the scrape", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const res = await scraped(app);
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /db="gone"/);
});

test("volume size and free space come from the filesystem holding dataDir", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const res = await scraped(app);
  const size = Number(/^volume_size_bytes (\S+)$/m.exec(res.body)?.[1]);
  const free = Number(/^volume_free_bytes (\S+)$/m.exec(res.body)?.[1]);
  assert.ok(size > 0);
  assert.ok(free > 0);
  assert.ok(free <= size);
});

test("ISBNdb budget use and daily budget are exported", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, token: TOKEN });
  const res = await scraped(app);
  assert.match(res.body, /isbndb_budget_used_today 1234/);
  assert.match(res.body, /isbndb_budget_daily 4800/);
});

test("a stat error other than a missing file fails the scrape", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerMetrics(app, { ...sources, dbFiles: { broken: join(dir, "a.sqlite", "x") }, token: TOKEN });
  assert.equal((await scraped(app)).statusCode, 500);
});
