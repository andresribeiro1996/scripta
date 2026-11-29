# Grafana Cloud

Server health dashboard, uptime check and email alerts. The API exposes `GET /metrics` (`backend/src/metrics.ts`); Grafana Cloud scrapes it every 60 s. Everything below is set up by hand in the Grafana UI.

## Rollout

Generate a token and set it on the Railway `scripta` service as `METRICS_TOKEN` (at least 32 characters):

```
openssl rand -hex 32
```

Without the variable `/metrics` is not registered and returns 404, so merging first is harmless. After the deploy:

```
curl -s -o /dev/null -w '%{http_code}' https://api.atmyshelf.com/metrics
curl -s -H "Authorization: Bearer <token>" https://api.atmyshelf.com/metrics | head
```

The first prints `401`, the second prints metric lines. A `404` means the variable isn't set on the service yet (or the deploy hasn't finished).

## Stack

Create a free Grafana Cloud stack and pick an EU region.

## Scrape job

Connections → Metrics Endpoint → add a scrape job:

- URL `https://api.atmyshelf.com/metrics`, every 60 s.
- Authentication: Bearer. Paste the token without the word `Bearer`.
- Test Connection, then save.

## Uptime

Testing & synthetics → Synthetic Monitoring → add an HTTP check:

- URL `https://api.atmyshelf.com/health`, every 60 s.
- At least two probes.

## Contact point

Alerting → Contact points → add an email contact point with the owner's address.

## Alert rules

Alerting → Alert rules → new rule, data source the stack's Prometheus, notify the contact point above.

Each rule's query returns the raw value, with no comparison. The threshold goes in the rule's Threshold condition, next to the `for` duration. A healthy system then has data, so leave "If no data" at No Data: a dead scrape (for example a rotated `METRICS_TOKEN` that Grafana doesn't have) emails a DatasourceNoData alert, and that is what such an email means.

API down: threshold IS BELOW 1, for 2m, summary "API unreachable". The max makes it fire only when every probe fails.

```promql
max(probe_success{instance="https://api.atmyshelf.com/health"})
```

Volume over 80%: threshold IS ABOVE 0.8, for 5m, summary "`/data` volume more than 80% full"

```promql
1 - volume_free_bytes / volume_size_bytes
```

Slow: threshold IS ABOVE 1, for 10m, summary "p95 latency over 1 s"

```promql
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
```

Errors: threshold IS ABOVE 0.05, for 10m, summary "5xx share over 5%"

```promql
sum(rate(http_request_duration_seconds_count{status_class="5xx"}[5m])) / sum(rate(http_request_duration_seconds_count[5m]))
```

Job stale: threshold IS ABOVE 0, for 5m, summary "Background job `{{ or $labels.exported_job $labels.job }}` has not succeeded in three intervals". The query is the seconds past three intervals.

```promql
time() - job_last_ok_timestamp_seconds - 3 * clamp_min(job_interval_seconds, 300)
```

ISBNdb budget: threshold IS ABOVE 0.9, for 0m, summary "ISBNdb background calls over 90% of today's budget"

```promql
isbndb_budget_used_today / isbndb_budget_daily
```

Prometheus scrapes attach their own `job` label to every series, so our `job` label arrives as `exported_job` unless the scrape job sets honor_labels. `{{ or $labels.exported_job $labels.job }}` works either way; use the same pair in any per-job legend or grouping.

`job_last_ok_timestamp_seconds` is set when a job is registered, and moved forward when a run asks to pause, so a fresh deploy or a paused job doesn't alert. The 300 s floor and the 5 m hold keep the 30 s arena sweep from alerting on one late scrape.

## Dashboard

Dashboards → New → Import, the community "NodeJS Application Dashboard" for the `prom-client` defaults (CPU, memory, heap, GC, event-loop lag). Then add panels:

- API up/down: `probe_success`
- Volume used: `1 - volume_free_bytes / volume_size_bytes`
- `sqlite_file_bytes`, legend `{{db}} {{file}}`
- p95 latency by route: `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))`
- 5xx rate: `sum(rate(http_request_duration_seconds_count{status_class="5xx"}[5m]))`
- Request rate per route: `sum by (route) (rate(http_request_duration_seconds_count[5m]))`
- Errors per route: `sum by (route) (rate(http_request_duration_seconds_count{status_class="5xx"}[5m]))`
- Job success and failure: `sum by (exported_job, result) (increase(job_runs_total[1h]))`; the job label arrives as `exported_job` (see the alert rules), so group by it, or by `job` if honor_labels is on
- Job last-ok age: `time() - job_last_ok_timestamp_seconds`
- ISBNdb budget use: `isbndb_budget_used_today / isbndb_budget_daily`

## Feature usage

Engagement comes from per-route request counts, with no extra metric and no user ids. The `route` label is Fastify's route pattern, so it is the registered path (routes are registered with their full path, no plugin prefix) with `:params` kept as written; unmatched requests are `route="unmatched"`.

One panel per feature, from the weekly count of successful requests (use `increase(...[1d])` for daily totals):

Library:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/library.*", status_class="2xx"}[7d]))
```

Murals:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/murals.*", status_class="2xx"}[7d]))
```

Tier lists:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/tierlists.*", status_class="2xx"}[7d]))
```

Tournaments:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/arenas.*", status_class="2xx"}[7d]))
```

Quizzes:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/quizzes.*", status_class="2xx"}[7d]))
```

Daily Chapter:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/daily-chapter.*", status_class="2xx"}[7d]))
```

Community:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/community.*|/top-shelf.*", status_class="2xx"}[7d]))
```

Work pages:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/works.*", status_class="2xx"}[7d]))
```

Books and search:

```promql
sum(increase(http_request_duration_seconds_count{route=~"/books.*|/covers.*", status_class="2xx"}[7d]))
```

Sign-ups: `method="POST", route="/auth/signup"`.

Share links turned on, a sum over the POST routes:

```promql
sum(increase(http_request_duration_seconds_count{method="POST", route=~"/library/share|/murals/:id/share|/community/card/share|/tierlists/:id/open-voting|/quizzes/:id/publish", status_class="2xx"}[7d]))
```

Share links opened, a sum over the public GET routes:

```promql
sum(increase(http_request_duration_seconds_count{method="GET", route=~"/library/shared/:token|/murals/shared/:token|/community/cards/shared/:token|/tierlists/voting/:code|/quizzes/voting/:code", status_class="2xx"}[7d]))
```

Caveats:

- These count requests, not people.
- GET counts include background fetches and prefetch.
- Client-only actions, such as a share sheet that is opened and then cancelled, are invisible.
- Google sign-ups share `/auth/google/exchange` with logins, so they can't be separated.
- Counters reset on deploy; `increase()` and `rate()` handle that.

## Series budget

Connections → Usage (or the stack's Usage page): active series should stay under about 6.5k, the spec's worst case, against the 10k free limit. A jump means a label is exploding; check `route` first.
