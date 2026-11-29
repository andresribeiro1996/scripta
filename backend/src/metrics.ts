import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { collectDefaultMetrics, Histogram, Registry } from "prom-client";

export const registry = new Registry();

export interface MetricsOptions {
  token: string;
}

const requestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration by route pattern and status class",
  labelNames: ["method", "route", "status_class"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry]
});

let defaultsStarted = false;

const sha256 = (value: string) => createHash("sha256").update(value).digest();

export function registerMetrics(app: FastifyInstance, options: MetricsOptions) {
  if (options.token === "") return;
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
