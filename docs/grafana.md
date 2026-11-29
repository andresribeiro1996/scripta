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
curl -s -H "Authorization: Bearer $METRICS_TOKEN" https://api.atmyshelf.com/metrics | head
```

The first prints `401`, the second prints metric lines.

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

API down: for 2m, summary "API unreachable"

```
probe_success{instance="https://api.atmyshelf.com/health"} == 0
```

Volume over 80%: for 5m, summary "`/data` volume more than 80% full"

```
1 - volume_free_bytes / volume_size_bytes > 0.8
```

Slow: for 10m, summary "p95 latency over 1 s"

```
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m]))) > 1
```

Errors: for 10m, summary "5xx share over 5%"

```
sum(rate(http_request_duration_seconds_count{status_class="5xx"}[5m])) / sum(rate(http_request_duration_seconds_count[5m])) > 0.05
```

Job stale: for 5m, summary "Background job `{{ $labels.job }}` has not succeeded in three intervals"

```
time() - job_last_ok_timestamp_seconds > 3 * clamp_min(job_interval_seconds, 300)
```

ISBNdb budget: for 0m, summary "ISBNdb background calls over 90% of today's budget"

```
isbndb_budget_used_today > 0.9 * isbndb_budget_daily
```

`job_last_ok_timestamp_seconds` is set when a job is registered, and moved forward when a run asks to pause, so a fresh deploy or a paused job doesn't alert. The 300 s floor and the 5 m hold keep the 30 s arena sweep from alerting on one late scrape.

## Dashboard

Dashboards → New → Import, the community "NodeJS Application Dashboard" for the `prom-client` defaults (CPU, memory, heap, GC, event-loop lag). Then add panels:

- Volume used: `1 - volume_free_bytes / volume_size_bytes`
- `sqlite_file_bytes`, legend `{{db}} {{file}}`
- p95 latency by route: `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))`
- 5xx rate: `sum(rate(http_request_duration_seconds_count{status_class="5xx"}[5m]))`
- Job last-ok age: `time() - job_last_ok_timestamp_seconds`
- ISBNdb budget use: `isbndb_budget_used_today / isbndb_budget_daily`

## Feature usage

Engagement comes from per-route request counts, with no extra metric and no user ids. The `route` label is Fastify's route pattern, so it is the registered path (routes are registered with their full path, no plugin prefix) with `:params` kept as written; unmatched requests are `route="unmatched"`.

Build each panel from the weekly count, or `rate()` for a per-day series:

```
sum(increase(http_request_duration_seconds_count{route=~"/murals.*", status_class="2xx"}[7d]))
```

Features and their `route` regex, one panel each:

- Library: `route=~"/library.*"`
- Murals: `route=~"/murals.*"`
- Tier lists: `route=~"/tierlists.*"`
- Tournaments: `route=~"/arenas.*"`
- Quizzes: `route=~"/quizzes.*"`
- Daily Chapter: `route=~"/daily-chapter.*"`
- Community: `route=~"/community.*|/top-shelf.*"`
- Work pages: `route=~"/works.*"`
- Books and search: `route=~"/books.*|/covers.*"`

Sign-ups: `method="POST", route="/auth/signup"`.

Share links turned on, a sum over the POST routes:

```
sum(increase(http_request_duration_seconds_count{method="POST", route=~"/library/share|/murals/:id/share|/community/card/share|/tierlists/:id/open-voting|/quizzes/:id/publish", status_class="2xx"}[7d]))
```

Share links opened, a sum over the public GET routes:

```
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
