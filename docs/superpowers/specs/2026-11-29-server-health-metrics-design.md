# Server health metrics (Grafana Cloud)

## Intent

There's no outside view of production health today. The Fastify API writes JSON logs that are only readable in Railway's viewer. Nothing calls `/health` from outside Railway, and there are no metrics or history. The 2026-10-04 outage (volume full, SQLite disk-full crash loop, 502s) and the event-loop stalls were found by hand. The owner wants a dashboard and email alerts for server health, volume space and similar metrics.

Feature engagement (sign-ups, shares, use of each area) is read from the same per-route request counts in Grafana. PostHog product analytics is dropped.

## Goals

- A Grafana Cloud dashboard showing:
  - API up or down
  - Request rate, latency and errors per route
  - CPU and memory
  - Free space on the `/data` volume
  - The size of each SQLite database and its WAL
  - Success and failure of background jobs
  - ISBNdb calls used today
- Email alerts, sent from Grafana to the owner's email address, when:
  - The API has been unreachable for 2 minutes
  - The volume is more than 80% full
  - p95 latency is over 1 s for 10 minutes
  - The 5xx share of requests is over 5% for 10 minutes
  - A job has gone three of its own intervals (at least 5 minutes each) without a success. This replaces the "one hour" first discussed, because jobs run anywhere from every 30 seconds to every 24 hours.
  - Background ISBNdb calls today are above 90% of their 4,800 budget. Searches aren't counted; they have their own 200-call reserve within the 5,000 quota.
- Feature engagement read from per-route request counts in Grafana, with no new metric and no user ids. Counts are enough; distinct users are not needed.
- Everything stays inside Grafana Cloud's free plan: 10k active series and 14-day retention.

## Non-goals

- Log shipping (Loki). Railway keeps the logs.
- Litestream replication lag, and backup health generally.
- Tracing (OpenTelemetry).
- Dashboards or alert rules kept as code in the repo.
- Self-hosting Grafana or Prometheus.

## Anti-goals

- Any personal data in a metric: no user ids, emails, raw URLs, query strings or book titles in labels or values.
- A `/metrics` route reachable without the token.
- Metrics collection that slows requests or opens extra SQLite connections at scrape time beyond the one ISBNdb read below.
- Running over the free tier's series limit because of label explosion.

## Constraints

- One Railway replica (`.railway/railway.ts`, `replicas: { iad: 1 }`) with a 5 GB volume at `/data`. Counters reset on deploy, which is fine for `rate()`.
- Eleven SQLite databases, all under `/data`, all in WAL mode (`backend/src/db/openSqlite.ts`). Their paths come from `*_DB_PATH` in `backend/src/config/env.ts`.
- Env vars are validated once with zod in `backend/src/config/env.ts`. Modules import `env` and never read `process.env`.
- A new Railway variable must be listed as `preserve()` in `.railway/railway.ts`. `railway config apply` deletes variables the file does not list.
- New backend `*.test.ts` files must be added to the explicit list in the `test` script in `backend/package.json`.
- Production runs Node 24 and CI runs Node 26. `fs.statfs` is available on both.
- API changes stay additive (`backend/AGENTS.md`).

## Approaches considered

1. **PostHog + Grafana Cloud** (chosen). Grafana Cloud's Metrics Endpoint integration scrapes a public, authenticated `/metrics` route once a minute, with no agent to run. Synthetic Monitoring checks `/health` from outside Railway, and Grafana alerting sends email. This gives app-level metrics (latency per route, DB sizes, quota) and history, at the cost of a new route and a second dashboard besides PostHog.
2. **PostHog + Railway's built-in metrics + a free uptime pinger.** Less to build, but it can't show app-level numbers, and its alerting is limited to Railway's usage alerts.

Also ruled out:
- **Datadog:** paid quickly, more than one backend needs.
- **Self-hosted Grafana/Prometheus on Railway:** another service to keep alive.
- **PostHog alone:** it isn't built for gauges or infra alerts.

## Decided

- **Library:** `prom-client`, with its default Node metrics enabled. These cover process CPU, resident memory, heap, GC, and event-loop lag percentiles. The existing stall monitor in `backend/src/stallLog.ts` stays as it is.
- **Route:** `GET /metrics`, registered beside `/health` in `backend/src/app.ts`, returning the Prometheus text format. It is registered only when `METRICS_TOKEN` is set.
- **Auth:**
  - New env var `METRICS_TOKEN`, optional, blank by default. When set, it must be at least 32 characters.
  - The route requires `Authorization: Bearer <token>`, compared with `crypto.timingSafeEqual`.
  - A missing or wrong header gets a 401. Grafana's scraper is reported to send a first request without the header and expects a 401 to it.
  - Add the var to `.railway/railway.ts` as `preserve()` and to `.env.example`.
- **HTTP metric:**
  - One histogram, `http_request_duration_seconds`, observed in an `onResponse` hook.
  - `HEAD` and `OPTIONS` requests are not observed. Fastify adds a `HEAD` route for every `GET`, and CORS adds an `OPTIONS *` route.
  - Labels are `method`, `route` (Fastify's route pattern, `request.routeOptions.url`) and `status_class` (`2xx`, `3xx`, `4xx`, `5xx`).
  - Requests with no matched route, such as bot scans and 404s, are labelled `route="unmatched"`. This keeps the label bounded no matter what URLs arrive.
  - Series budget: about 175 routes (77 GET, 63 POST, 20 PUT, 12 DELETE, 3 PATCH) × 9 series per label set (6 buckets, `+Inf`, `_sum`, `_count`).
    - About 3.2k when each route sees two status classes.
    - About 6.3k in the worst case, where every route sees all four.
    - Both stay under the 10k free limit, with about 100 default metrics on top.
  - Before writing the hook, check the global hooks in `app.ts`, including CORS, rate limiting and the stall wrapper. A request without the header must reach the token check and get the 401.
  - Buckets: 0.1, 0.25, 0.5, 1, 2.5 and 10 s.
  - `/metrics` itself is excluded.
- **Volume:**
  - Gauges `volume_size_bytes` and `volume_free_bytes`, read with `fs.statfs` at scrape time.
  - The path is the directory of `AUTH_DB_PATH`. On Railway that is `/data`, and `statfs` reports the filesystem holding it, which is the volume.
- **Databases:**
  - Gauge `sqlite_file_bytes{db, file}`, where `file` is `main` or `wal`.
  - Read with `fs.stat` at scrape time for each `*_DB_PATH`, from an explicit list built from the parsed `env`. `db` is the short name (`auth`, `library`, `covers`, …).
  - A missing WAL file counts as 0. A missing main file means that series is left out for that scrape (`ENOENT` only), so one absent database doesn't fail the whole scrape. Any other stat error propagates.
- **Registry:** one module-level `prom-client` registry, owned by the metrics module. Job metrics are module-level too, so `createJobs`'s signature and its four call sites (books, community and arena plugins, and `app.ts`) don't change. Tests must tolerate `buildApp` being called repeatedly in one process: reuse the metric objects and never register them twice.
- **Jobs:**
  - In `createJobs().every` (`backend/src/jobs.ts`), wrap `run` to update three metrics:
    - Counter `job_runs_total{job, result}`, where `result` is `success` or `failure`.
    - Gauge `job_last_ok_timestamp_seconds{job}`.
    - Gauge `job_interval_seconds{job}`.
  - A resolved `run` is a success and a rejected one is a failure, whatever it returns. A rejection after the job's abort signal has fired (shutdown) isn't counted.
  - When a job is registered, `job_last_ok_timestamp_seconds` is set to the current time. A job that has never run since the last deploy therefore isn't stale until three intervals have passed.
  - A run that resolves with a retry time (the job pauses itself, for example because the ISBNdb budget is spent) sets last-ok to the later of now and that time. A paused job therefore doesn't look stale.
  - The stale alert is `time() - job_last_ok_timestamp_seconds > 3 * clamp_min(job_interval_seconds, 300)`, held for 5 minutes. The floor and the hold stop the 30-second arena sweep from alerting on one late scrape.
  - The `job` label is the existing job name string, unchanged. Renaming a job breaks its history, which is accepted.
  - Jobs added with `own()` are not covered.
- **ISBNdb:**
  - Gauge `isbndb_budget_used_today`, read at scrape time from the books repository's `typesafeUsage(utcDay(now), "isbndb")`. This row counts every ISBNdb call except user searches.
  - Also export the gauge `isbndb_budget_daily`, taken from a new `ISBNDB_DAILY_BUDGET` constant (`ISBNDB_DAILY_QUOTA - ISBNDB_SEARCH_RESERVE`, currently 4,800), so alerts don't hard-code it.
  - Both gauges are exported even when ISBNdb isn't configured; usage then reads 0.
- **Grafana setup is done by the owner**, following a runbook committed at `docs/grafana.md`. It covers:
  - Rollout order: generate a token (for example `openssl rand -hex 32`), set `METRICS_TOKEN` on the Railway `scripta` service, then merge. The route stays off (404) until the variable is set, so merging first is harmless.
  - Creating the free stack.
  - A Metrics Endpoint scrape job for `https://api.atmyshelf.com/metrics` every 60 s, with bearer auth.
  - A Synthetic Monitoring HTTP check on `/health` from at least two probes.
  - An email contact point.
  - The six alert rules above, written as PromQL.
  - Where to start the dashboard. It's built in the UI, and the Node.js prom-client dashboard is fine to import.
- **Feature usage:** panels built from `http_request_duration_seconds_count` per route, listed in the runbook's Feature usage section in `docs/grafana.md`. They count requests, not people.
- **Docs:**
  - Add Grafana Cloud to `docs/services.md`. Keep its "Not present" line, which stays true, and note there that metrics and uptime checks now exist.
  - Document `GET /metrics` and `METRICS_TOKEN` in `backend/README.md`.

## Left to the builder

- Where the metrics module lives (for example `backend/src/metrics.ts`) and how `app.ts` hands it the books repository and DB paths.
- Whether scrape-time gauges use `prom-client` `collect()` callbacks or are set in the route handler.
- Exact PromQL in the runbook, and the exact bucket list within the series budget.
- Test shape. At least cover:
  - 404 when the token is unset
  - 401 without a header and with a wrong token
  - 200 with the right token, with the expected metric names present
  - Route labels use patterns, not raw URLs
  - Through the real `buildApp()` with a token set, a header-less scrape still reaches the 401 past the global hooks
  - Job success and failure counting
