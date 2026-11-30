import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import type { SupportersService } from "./service.js";

const scratch = mkdtempSync(join(tmpdir(), "supporters-routes-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { buildSupportersRoutes } = await import("./routes.js");

async function supportersApp() {
  const service = { status: () => ({ supporterUntil: null }) } as unknown as SupportersService;
  const app = Fastify();
  app.decorate("authenticateAccessToken", (token: string) =>
    token === "x" ? { id: "viewer", email: "v@example.test", username: "v", avatarId: null } : null
  );
  await app.register(buildSupportersRoutes(service, { stripe: false, play: false }));
  return app;
}

test("GET /supporters/me needs a bearer token", async () => {
  const app = await supportersApp();
  const res = await app.inject({ method: "GET", url: "/supporters/me" });
  assert.equal(res.statusCode, 401);
});

test("GET /supporters/me reports no support and no configured sides", async () => {
  const app = await supportersApp();
  const res = await app.inject({ method: "GET", url: "/supporters/me", headers: { authorization: "Bearer x" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { supporterUntil: null, stripe: false, play: false });
});
