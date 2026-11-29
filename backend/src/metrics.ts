import { createHash, timingSafeEqual } from "node:crypto";
import { stat, statfs } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from "prom-client";

export const registry = new Registry();

export interface MetricsOptions {
  token: string;
  dataDir: string;
  dbFiles: Record<string, string>;
  isbndbBudgetUsedToday: () => number;
  isbndbDailyBudget: number;
}

let sources: MetricsOptions;

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function sizeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

new Gauge({
  name: "volume_size_bytes",
  help: "Size of the filesystem holding the data directory",
  registers: [registry],
  async collect() {
    const fs = await statfs(sources.dataDir);
    this.set(fs.bsize * fs.blocks);
  }
});

new Gauge({
  name: "volume_free_bytes",
  help: "Free space on the filesystem holding the data directory",
  registers: [registry],
  async collect() {
    const fs = await statfs(sources.dataDir);
    this.set(fs.bsize * fs.bavail);
  }
});

new Gauge({
  name: "sqlite_file_bytes",
  help: "Size of each SQLite database file and its WAL",
  labelNames: ["db", "file"],
  registers: [registry],
  async collect() {
    this.reset();
    for (const [db, path] of Object.entries(sources.dbFiles)) {
      const main = await sizeOf(path);
      if (main === null) continue;
      this.set({ db, file: "main" }, main);
      this.set({ db, file: "wal" }, (await sizeOf(`${path}-wal`)) ?? 0);
    }
  }
});

new Gauge({
  name: "isbndb_budget_used_today",
  help: "ISBNdb non-search calls spent today (UTC)",
  registers: [registry],
  collect() {
    this.set(sources.isbndbBudgetUsedToday());
  }
});

new Gauge({
  name: "isbndb_budget_daily",
  help: "ISBNdb daily budget of non-search calls",
  registers: [registry],
  collect() {
    this.set(sources.isbndbDailyBudget);
  }
});

const requestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration by route pattern and status class",
  labelNames: ["method", "route", "status_class"],
  buckets: [0.1, 0.25, 0.5, 1, 2.5, 10],
  registers: [registry]
});

export const jobRuns = new Counter<"job" | "result">({
  name: "job_runs_total",
  help: "Background job runs by outcome",
  labelNames: ["job", "result"],
  registers: [registry]
});

export const jobLastOk = new Gauge<"job">({
  name: "job_last_ok_timestamp_seconds",
  help: "Unix time until which each background job counts as healthy",
  labelNames: ["job"],
  registers: [registry]
});

export const jobInterval = new Gauge<"job">({
  name: "job_interval_seconds",
  help: "Configured interval of each background job",
  labelNames: ["job"],
  registers: [registry]
});

let defaultsStarted = false;

const sha256 = (value: string) => createHash("sha256").update(value).digest();

export function registerMetrics(app: FastifyInstance, options: MetricsOptions) {
  if (options.token === "") return;
  sources = options;
  if (!defaultsStarted) {
    defaultsStarted = true;
    collectDefaultMetrics({ register: registry });
  }
  const expected = sha256(`Bearer ${options.token}`);

  app.addHook("onResponse", (request, reply, done) => {
    const route = request.routeOptions.url;
    if (route !== "/metrics" && request.method !== "HEAD" && request.method !== "OPTIONS") {
      requestDuration.observe(
        { method: request.method, route: route ?? "unmatched", status_class: `${Math.floor(reply.statusCode / 100)}xx` },
        reply.elapsedTime / 1000
      );
    }
    done();
  });

  app.get("/metrics", async (request, reply) => {
    if (!timingSafeEqual(sha256(request.headers.authorization ?? ""), expected)) {
      return reply.code(401).send();
    }
    return reply.header("Content-Type", registry.contentType).send(await registry.metrics());
  });
}
