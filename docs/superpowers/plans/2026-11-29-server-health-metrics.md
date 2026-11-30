# Server Health Metrics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Grafana Cloud can scrape a token-protected `GET /metrics` on the backend. The route exposes request, process, volume, SQLite-file, background-job and ISBNdb-budget metrics, and a runbook tells the owner how to wire up the dashboard and email alerts.

**Architecture:** A new `backend/src/metrics.ts` owns one module-level `prom-client` registry.
- `registerMetrics(app, options)` adds the HTTP-duration hook and the `/metrics` route. It does nothing when the token is blank.
- Scrape-time gauges read the volume, the SQLite files and the ISBNdb usage row through `collect()` callbacks. The sources come from the latest `registerMetrics` call.
- `jobs.ts` updates module-level job metrics from inside `createJobs().every`, so no call site changes.

**Tech Stack:** Fastify 5.12, `prom-client` ^15.1.3, Node `fs.promises.statfs` and `stat`, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-11-29-server-health-metrics-design.md`

## Global Constraints

- No user ids, emails, raw URLs, query strings or book titles in any label or value.
- `/metrics` doesn't exist (404) while `METRICS_TOKEN` is blank. With a token set:
  - A missing header gets a 401.
  - A wrong token gets a 401.
  - `Authorization: Bearer <token>` gets a 200 in the Prometheus text format.
- Compare tokens with `crypto.timingSafeEqual`.
- `METRICS_TOKEN` is blank by default. When set, it must be at least 32 characters, or the boot fails and names the variable.
- New Railway variable: add `METRICS_TOKEN: preserve()` to `.railway/railway.ts`, in alphabetical order, and add a line to `backend/.env.example`.
- The `route` label is Fastify's route pattern (`request.routeOptions.url`). With no matched route, the label is `"unmatched"`.
- Histogram buckets are exactly `[0.1, 0.25, 0.5, 1, 2.5, 10]` seconds.
- `HEAD` and `OPTIONS` requests are not observed.
- Series budget, from the spec: about 175 routes × 9 series per label set. That is about 3.2k typically and 6.3k at worst, under the 10k free limit.
- Scrape-time reads never open a SQLite connection, except the books repository's one `typesafeUsage` read.
- The spec at `docs/superpowers/specs/2026-11-29-server-health-metrics-design.md` already holds every final name and threshold. Tasks don't edit it.
- Every new `*.test.ts` goes in the explicit `test` list in `backend/package.json`.
- No code comments (root `AGENTS.md`).
- Adding the dependency in a worktree: run `npm install --package-lock-only -w backend prom-client@^15.1.3`, then `rm -rf node_modules && npm run dev:link-deps`. A plain `npm install` writes through the borrowed links into the main checkout.
- Verify after each task with these commands, in order:
  - `npm run build --workspace @scripta/shared`
  - `npm run typecheck --workspace backend`
  - `npm test --workspace backend`

## Review Focus

1. **Bot scans hitting random URLs.** Each random path must land in `route="unmatched"` rather than becoming a new series. Task 1 test: `unmatched requests share one route label`.
2. **The scraper's first request comes with no Authorization header.** It must get a 401, not a 404 or 500, through the real app's CORS, trace, stall and error-handler hooks. Task 1 tests: `a token-protected scrape without a header is 401` (bare Fastify) and `the real app answers a header-less scrape with 401` (`buildApp`).
3. **A database file missing on disk**, such as a module that hasn't created its file yet. The scrape still succeeds and leaves just that series out. Task 2 test: `a missing database file is left out without failing the scrape`.
4. **A job paused until a retry time**, for example by the ISBNdb budget. It must not look stale while paused. Task 3 test: `a job that resolves with a retry time counts as ok until then`.
5. **Shutdown aborting a running job.** This must not count as a failure. Task 3 test: `a rejection after abort is not counted`.

---

### Task 1: `/metrics` route, token, default and HTTP metrics

**Files:**
- Create: `backend/src/metrics.ts`
- Test: `backend/src/metrics.test.ts`
- Test: `backend/src/metricsApp.test.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/README.md`
- Modify: `backend/src/config/env.ts`
- Test: `backend/src/config/env.test.ts`
- Modify: `backend/package.json`
- Modify: `backend/.env.example`
- Modify: `.railway/railway.ts`
- Modify: `package-lock.json`

**Interfaces:**
- Produces:
  - `export const registry: Registry` (from `prom-client`)
  - `export interface MetricsOptions { token: string }`
  - `export function registerMetrics(app: FastifyInstance, options: MetricsOptions): void`
  - `env.METRICS_TOKEN: string`

- [ ] **Step 1: Write the failing tests** in `backend/src/metrics.test.ts`. Use a bare `Fastify()` instance (no env preamble is needed for this file in Task 1). Call `registerMetrics` before declaring any test route. Use token `const TOKEN = "t".repeat(32)`.

```ts
test("a blank token leaves /metrics unregistered", async (t) => {
  const app = Fastify(); t.after(() => app.close());
  registerMetrics(app, { token: "" });
  assert.equal((await app.inject({ url: "/metrics" })).statusCode, 404);
});

test("a token-protected scrape without a header is 401", async (t) => {
  // registerMetrics(app, { token: TOKEN }); inject GET /metrics with no headers
  // assert.equal(res.statusCode, 401)
});

test("a wrong bearer token is 401, including one of a different length", async (t) => {
  // headers { authorization: `Bearer ${"x".repeat(32)}` } -> 401
  // headers { authorization: "Bearer short" } -> 401 (must not throw on length mismatch)
});

test("the right bearer token returns Prometheus text with default Node metrics", async (t) => {
  // 200; content-type matches /^text\/plain/; body matches /process_resident_memory_bytes/ and /nodejs_eventloop_lag_p99_seconds/
});

test("requests are labelled by route pattern and status class, never the raw URL", async (t) => {
  // app.get("/things/:id", async () => ({})) declared AFTER registerMetrics
  // inject /things/42, then scrape
  // body matches /http_request_duration_seconds_count\{method="GET",route="\/things\/:id",status_class="2xx"\} 1/
  // body does not match /things\/42/
});

test("unmatched requests share one route label", async (t) => {
  // inject /nope-1 and /nope-2 (both 404), then scrape
  // body matches /route="unmatched",status_class="4xx"\} 2/
  // body does not match /nope-1/
});

test("scrapes of /metrics are not themselves counted", async (t) => {
  // scrape twice; second body does not match /route="\/metrics"/
});

test("HEAD and OPTIONS requests are not observed", async (t) => {
  // app.get("/heady", ...); inject method HEAD /heady and OPTIONS /heady; scrape
  // body does not match /method="HEAD"/ nor /method="OPTIONS"/
});
```

Create `backend/src/metricsApp.test.ts`. Copy the env preamble from `backend/src/modules/works/app.test.ts:7-24`, add `METRICS_TOKEN: "m".repeat(32)`, then `await import("./app.js")`:

```ts
test("the real app answers a header-less scrape with 401", async (t) => {
  // buildApp(); inject GET /metrics without headers -> 401
});

test("the real app labels module routes by pattern", async (t) => {
  // inject GET /works/not-a-work (404 from the works module), then scrape with the token
  // body matches /route="\/works\/:id"/ and does not match /not-a-work/
});
```

The registry is module-level, so counts carry over between tests. Either give each test its own route path, or call `registry.resetMetrics()` in a `beforeEach`. The asserted counts must hold either way.

In `backend/src/config/env.test.ts`, add a boot test using the existing `bootWithVolume` helper, with the extra R2 env vars as the neighbouring tests use:

```ts
test("a METRICS_TOKEN shorter than 32 characters fails the boot and names the variable", () => {
  // result.status === 1; stderr matches /METRICS_TOKEN: /
});

test("a 32-character METRICS_TOKEN boots", () => {
  // result.status === 0
});
```

- [ ] **Step 2: Add `src/metrics.test.ts` and `src/metricsApp.test.ts` to the `test` list** in `backend/package.json`, then run `npm test --workspace backend`.
Expected: FAIL. `./metrics.js` can't be resolved, and the env test fails.

- [ ] **Step 3: Add the dependency** with the lockfile-only sequence from Global Constraints. Check with `node -p 'require("prom-client/package.json").version'` from `backend/`, which prints `15.x`.

- [ ] **Step 4: Add `METRICS_TOKEN` to `envSchema`** in `backend/src/config/env.ts`, next to `ADMIN_USER_ID`:
  - Use `z.string().optional().default("").refine((v) => v === "" || v.length >= 32, "must be blank, or at least 32 characters — generate with openssl rand -hex 32")`.
  - Add `METRICS_TOKEN: preserve(),` to `.railway/railway.ts` in alphabetical order.
  - Add to `backend/.env.example`, after `ADMIN_USER_ID=`: `# Optional — bearer token Grafana Cloud sends to GET /metrics; blank turns the route off.` followed by `METRICS_TOKEN=`.

- [ ] **Step 5: Implement `registerMetrics` in `backend/src/metrics.ts`**
  - Start the default metrics with `collectDefaultMetrics({ register: registry })` on the first non-blank call only, using a module flag.
  - Histogram `http_request_duration_seconds` with the global buckets and labels `method`, `route` and `status_class`. Define it once at module level.
  - In the `onResponse` hook:
    - Skip when `request.routeOptions.url === "/metrics"`, or when the method is `HEAD` or `OPTIONS`.
    - `route` is `request.routeOptions.url ?? "unmatched"`.
    - `status_class` is `` `${Math.floor(reply.statusCode / 100)}xx` ``.
    - Observe `reply.elapsedTime / 1000`.
  - Route `GET /metrics`:
    - Compare `sha256(header)` to `sha256("Bearer " + token)` with `timingSafeEqual`. Equal-length digests mean a short header can't throw.
    - On mismatch, reply `401` with an empty body.
    - On match, set `Content-Type` to `registry.contentType` and send `await registry.metrics()`.

- [ ] **Step 6: Wire into `buildApp`** in `backend/src/app.ts`. Call `registerMetrics(app, { token: env.METRICS_TOKEN })` right after `registerTrace(app)` and before CORS and `/health`.
  - In `backend/README.md`, add a line under `` `GET /health` `` for `` `GET /metrics` ``: Prometheus text for Grafana Cloud, bearer `METRICS_TOKEN`, and 404 while the token is blank, linking `docs/grafana.md`.
  - Add `METRICS_TOKEN` to the optional env var bullets near `ALERT_EMAIL`.

- [ ] **Step 7: Run the verify commands.** Expected: all pass, including the 7 new metrics tests and the env test.

- [ ] **Step 8: Commit**

```bash
git add backend/src/metrics.ts backend/src/metrics.test.ts backend/src/metricsApp.test.ts backend/src/app.ts backend/README.md backend/src/config/env.ts backend/src/config/env.test.ts backend/package.json backend/.env.example .railway/railway.ts package-lock.json
git commit -m "Add token-protected /metrics with request and process metrics"
```

---

### Task 2: Volume, SQLite-file and ISBNdb gauges

**Files:**
- Modify: `backend/src/metrics.ts`
- Test: `backend/src/metrics.test.ts`
- Modify: `backend/src/modules/books/publicCoverLookup.ts`
- Modify: `backend/src/modules/books/index.ts`
- Modify: `backend/src/modules/books/adapters/isbndb/isbndbBudget.ts`
- Modify: `backend/src/modules/books/plugin.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Consumes: `registry`, `registerMetrics`, and `MetricsOptions` from Task 1.
- Produces:
  - `MetricsOptions` becomes `{ token: string; dataDir: string; dbFiles: Record<string, string>; isbndbBudgetUsedToday: () => number; isbndbDailyBudget: number }`.
  - New export in the books index: `isbndbBudgetUsedToday(now?: number): number`. It returns `booksRepository().typesafeUsage(utcDay(now ?? Date.now()), "isbndb")`.
  - New export in the books index: `ISBNDB_DAILY_BUDGET = ISBNDB_DAILY_QUOTA - ISBNDB_SEARCH_RESERVE`, currently 4,800. Reuse this constant in `books/plugin.ts:99` instead of the inline subtraction.

- [ ] **Step 1: Write the failing tests** in `backend/src/metrics.test.ts`.
  - Make a temporary directory.
  - Write `a.sqlite` (10 bytes), `a.sqlite-wal` (3 bytes) and `b.sqlite` (5 bytes, no WAL).
  - Register with `dbFiles: { a: join(dir, "a.sqlite"), b: join(dir, "b.sqlite"), gone: join(dir, "gone.sqlite") }`, `dataDir: dir`, `isbndbBudgetUsedToday: () => 1234` and `isbndbDailyBudget: 4800`.
  - Update every Task 1 test's options to pass the same harmless values.

```ts
test("database file and WAL sizes are exported per database", async (t) => {
  // body matches /sqlite_file_bytes\{db="a",file="main"\} 10/
  // body matches /sqlite_file_bytes\{db="a",file="wal"\} 3/
  // body matches /sqlite_file_bytes\{db="b",file="wal"\} 0/
});

test("a missing database file is left out without failing the scrape", async (t) => {
  // statusCode 200; body does not match /db="gone"/
});

test("volume size and free space come from the filesystem holding dataDir", async (t) => {
  // parse volume_size_bytes and volume_free_bytes values; both > 0 and free <= size
});

test("ISBNdb budget use and daily budget are exported", async (t) => {
  // body matches /isbndb_budget_used_today 1234/ and /isbndb_budget_daily 4800/
});
```

- [ ] **Step 2: Run `npm test --workspace backend`.** Expected: the new tests FAIL, because the metrics are missing.

- [ ] **Step 3: Implement the gauges in `backend/src/metrics.ts`.** Define each gauge once at module level, with an async `collect()` that reads a module-level `sources` set by the latest `registerMetrics` call:
  - `volume_size_bytes` is `bsize * blocks` and `volume_free_bytes` is `bsize * bavail`, from `fs.promises.statfs(dataDir)`.
  - `sqlite_file_bytes{db,file}`:
    - Call `this.reset()` first, then `stat` each path and its `-wal`.
    - A WAL `ENOENT` sets 0.
    - A main-file `ENOENT` skips that db's series.
    - Any other error is rethrown.
  - `isbndb_budget_used_today` and `isbndb_budget_daily` come straight from the options.

- [ ] **Step 4: Add `isbndbBudgetUsedToday` and `ISBNDB_DAILY_BUDGET`.**
  - Put the function beside `booksRepository()` in `publicCoverLookup.ts`, and export both from `modules/books/index.ts`.
  - Put `ISBNDB_DAILY_BUDGET` in `isbndbBudget.ts` and use it at `books/plugin.ts:99`.

- [ ] **Step 5: Pass the full options from `app.ts`.**
  - `dataDir` is `dirname(env.AUTH_DB_PATH)`. On Railway this resolves to `/data`, and `statfs` reports the volume.
  - `dbFiles` maps the 11 short names (`auth`, `library`, `gallery`, `murals`, `covers`, `socials`, `arena`, `tierlists`, `quizzes`, `community`, `waitlist`) to the `env.*_DB_PATH` value of each.
  - Pass `isbndbBudgetUsedToday` and `ISBNDB_DAILY_BUDGET`.

- [ ] **Step 6: Run the verify commands.** Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add backend/src/metrics.ts backend/src/metrics.test.ts backend/src/modules/books/publicCoverLookup.ts backend/src/modules/books/index.ts backend/src/modules/books/adapters/isbndb/isbndbBudget.ts backend/src/modules/books/plugin.ts backend/src/app.ts
git commit -m "Export volume, SQLite file and ISBNdb budget gauges"
```

---

### Task 3: Background job metrics

**Files:**
- Modify: `backend/src/jobs.ts`
- Test: `backend/src/jobs.test.ts`
- Modify: `backend/src/metrics.ts`

**Interfaces:**
- Consumes: `registry` from Task 1.
- Produces these metrics, registered on `registry` at module level in `metrics.ts` and exported for `jobs.ts`:
  - `jobRuns: Counter<"job" | "result">`, named `job_runs_total`
  - `jobLastOk: Gauge<"job">`, named `job_last_ok_timestamp_seconds`
  - `jobInterval: Gauge<"job">`, named `job_interval_seconds`

- [ ] **Step 1: Write the failing tests** in `backend/src/jobs.test.ts`. Use the existing `fakeTimers()` helper, a `createJobs` with a no-op logger, and read values with `(await registry.getSingleMetric("job_runs_total")!.get()).values`. Use a unique job name per test.

```ts
test("registering a job records its interval and treats it as ok from now", async () => {
  // every("t-reg", 600_000, async () => {}, 60_000)
  // job_interval_seconds{job="t-reg"} === 600
  // job_last_ok_timestamp_seconds{job="t-reg"} within 5 s of Date.now()/1000
});

test("a resolved run counts as success and moves last-ok forward", async () => {
  // first tick resolves; job_runs_total{job,result="success"} === 1
});

test("a rejected run counts as failure and leaves last-ok alone", async () => {
  // run throws; job_runs_total{result="failure"} === 1; last-ok unchanged from registration
});

test("a job that resolves with a retry time counts as ok until then", async () => {
  // run resolves Date.now() + 3_600_000; last-ok === that value / 1000
});

test("a rejection after abort is not counted", async () => {
  // run awaits a promise, stopAll() aborts it, then the run rejects; no failure sample for that job
});
```

Look at how `jobs.test.ts` drives `startJob` ticks today, and use the same mechanism.

- [ ] **Step 2: Run `npm test --workspace backend`.** Expected: the new tests FAIL.

- [ ] **Step 3: Implement in `createJobs().every`** (`backend/src/jobs.ts`):
  - On `every(name, intervalMs, …)`, set `jobInterval{job:name}` to `intervalMs / 1000` and `jobLastOk{job:name}` to `Date.now() / 1000`.
  - Wrap `run`:
    - On resolve with value `r`, increment `success` and set last-ok to `Math.max(Date.now(), typeof r === "number" ? r : 0) / 1000`, then return `r`.
    - On reject, increment `failure` unless `signal.aborted`, then rethrow.
  - `startJob`, `own()` and `stopAll()` are unchanged.

- [ ] **Step 4: Run the verify commands.** Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend/src/jobs.ts backend/src/jobs.test.ts backend/src/metrics.ts
git commit -m "Count background job runs and export last-ok time"
```

---

### Task 4: Grafana Cloud runbook and services index

**Files:**
- Create: `docs/grafana.md`
- Modify: `docs/services.md`

**Interfaces:**
- Consumes these metric names from Tasks 1–3:
  - `http_request_duration_seconds`
  - `volume_size_bytes` and `volume_free_bytes`
  - `sqlite_file_bytes`
  - `isbndb_budget_used_today` and `isbndb_budget_daily`
  - `job_runs_total`, `job_last_ok_timestamp_seconds` and `job_interval_seconds`
  - The defaults from `prom-client`

- [ ] **Step 1: Write `docs/grafana.md`** with these sections, in order:
  1. **Rollout:**
     - `openssl rand -hex 32`
     - Set `METRICS_TOKEN` on the Railway `scripta` service.
     - Deploy, then check: `curl -s -o /dev/null -w '%{http_code}' https://api.atmyshelf.com/metrics` prints `401`, and `curl -s -H "Authorization: Bearer $METRICS_TOKEN" https://api.atmyshelf.com/metrics | head` prints metric lines.
  2. **Stack:** create a free Grafana Cloud stack, choosing an EU region.
  3. **Scrape job:**
     - Connections → Metrics Endpoint, URL `https://api.atmyshelf.com/metrics`, every 60 s.
     - Bearer auth, pasting the token without the word `Bearer`.
     - Test Connection.
  4. **Uptime:** a Synthetic Monitoring HTTP check on `https://api.atmyshelf.com/health`, from at least two probes, every 60 s.
  5. **Contact point:** email to the owner's address.
  6. **Alert rules.** Each rule gets its PromQL, a `for` duration and a summary. Starting points:
     - **API down:** the synthetic check's `probe_success` is `0` for 2 minutes.
     - **Volume over 80%:** `1 - volume_free_bytes / volume_size_bytes > 0.8` for 5 minutes.
     - **Slow:** `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m]))) > 1` for 10 minutes.
     - **Errors:** `sum(rate(http_request_duration_seconds_count{status_class="5xx"}[5m])) / sum(rate(http_request_duration_seconds_count[5m])) > 0.05` for 10 minutes.
     - **Job stale:** `time() - job_last_ok_timestamp_seconds > 3 * clamp_min(job_interval_seconds, 300)`, for 5 minutes.
     - **ISBNdb budget:** `isbndb_budget_used_today > 0.9 * isbndb_budget_daily`, for 0 minutes.
  7. **Dashboard:** import the community "NodeJS Application Dashboard" for the prom-client defaults. Then add panels for the volume-used percentage, `sqlite_file_bytes` by db, p95 latency by route, 5xx rate, job last-ok age and ISBNdb budget use.
  8. **Series budget:** check under Usage that active series stay below about 6.5k, the spec's worst case.

- [ ] **Step 2: Update `docs/services.md`.**
  - Add a Grafana Cloud row to Production: "Metrics dashboard, uptime check, email alerts", in `docs/grafana.md`, `backend/src/metrics.ts`, on the Free plan. Cost risk: "Free while under 10k active series and the synthetic-check allowance".
  - Keep the `Not present` line, which stays true. Add a sentence after it that server metrics, an uptime check and email alerts now run in Grafana Cloud.
  - Add `METRICS_TOKEN` to Env vars by service.

- [ ] **Step 3: Run `npm run check:agents`.** Expected: pass (docs only, no agent files changed).

- [ ] **Step 4: Commit**

```bash
git add docs/grafana.md docs/services.md
git commit -m "Add Grafana Cloud runbook and list it in services"
```
