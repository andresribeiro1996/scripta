import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { catalogMismatches } from "@scripta/shared/i18n";
import { z } from "zod";

const scratch = mkdtempSync(join(tmpdir(), "i18n-test-"));
process.env.AUTH_DB_PATH ??= join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH ??= join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH ??= join(scratch, "gallery.sqlite");
process.env.COVERS_DB_PATH ??= join(scratch, "covers.sqlite");
process.env.JWT_ACCESS_SECRET ??= "a".repeat(64);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(64);

const { en } = await import("./messages/en.js");
const { ptPT } = await import("./messages/pt-PT.js");
const { LocalizedError, localeOf, t, validationMessage } = await import("./index.js");
const { handleError } = await import("../app.js");

function requestWith(acceptLanguage?: string) {
  return { headers: acceptLanguage === undefined ? {} : { "accept-language": acceptLanguage } } as Parameters<typeof localeOf>[0];
}

function failure(schema: z.ZodTypeAny, value: unknown): z.ZodError {
  const parsed = schema.safeParse(value);
  assert.equal(parsed.success, false);
  return (parsed as { error: z.ZodError }).error;
}

test("the backend catalogs have no mismatches", () => {
  assert.deepEqual(catalogMismatches(en, ptPT), []);
});

test("localeOf reads the first Accept-Language tag", () => {
  assert.equal(localeOf(requestWith()), "en");
  assert.equal(localeOf(requestWith("pt-BR,en;q=0.5")), "pt-PT");
  assert.equal(localeOf(requestWith("en-PT")), "en");
});

test("t keeps English as it was and translates for pt-PT", () => {
  assert.equal(t("en", "common.internalError"), "Internal server error");
  assert.equal(t("pt-PT", "common.internalError"), "Erro interno do servidor");
});

test("LocalizedError carries the key and an English message", () => {
  const error = new LocalizedError("common.invalidRequest");
  assert.equal(error.key, "common.invalidRequest");
  assert.equal(error.message, "Invalid request.");
});

test("validationMessage translates zod defaults for pt-PT and leaves English alone", () => {
  const error = failure(z.object({ name: z.string() }), { name: 1 });
  assert.equal(validationMessage("en", error), "Expected string, received number");
  assert.equal(validationMessage("pt-PT", error), "Pedido inválido.");
});

test("validationMessage translates a catalog key used as a zod message", () => {
  const error = failure(z.string().min(3, "common.requestFailed"), "a");
  assert.equal(validationMessage("pt-PT", error), "Não foi possível concluir o pedido.");
  assert.equal(validationMessage("en", error), "Request failed.");
});

test("validationMessage falls back when there are no issues", () => {
  assert.equal(validationMessage("en", new z.ZodError([])), "Invalid request.");
  assert.equal(validationMessage("pt-PT", new z.ZodError([])), "Pedido inválido.");
});

async function inject(headers: Record<string, string>) {
  const app = Fastify();
  app.setErrorHandler(handleError);
  app.post("/echo", async () => ({ ok: true }));
  app.get("/boom", async () => {
    throw new Error("SQLITE_CONSTRAINT");
  });
  const bad = await app.inject({ method: "POST", url: "/echo", headers: { "content-type": "application/json", ...headers }, payload: "{" });
  const boom = await app.inject({ method: "GET", url: "/boom", headers });
  await app.close();
  return { bad, boom };
}

test("bad JSON keeps the default 4xx shape in English", async () => {
  const { bad, boom } = await inject({});
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().statusCode, 400);
  assert.equal(bad.json().error, "Bad Request");
  assert.equal(typeof bad.json().message, "string");
  assert.deepEqual(boom.json(), { error: "Internal server error" });
});

test("bad JSON returns a Portuguese error for pt-PT", async () => {
  const { bad, boom } = await inject({ "accept-language": "pt-PT" });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().statusCode, 400);
  assert.equal(bad.json().error, "Não foi possível concluir o pedido.");
  assert.deepEqual(boom.json(), { error: "Erro interno do servidor" });
});

test("a 429 keeps its English message because the clients parse it", async () => {
  const app = Fastify();
  app.setErrorHandler(handleError);
  app.get("/limited", async () => {
    throw Object.assign(new Error("Rate limit exceeded, retry in 5 minutes"), { statusCode: 429 });
  });
  const response = await app.inject({ method: "GET", url: "/limited", headers: { "accept-language": "pt-PT" } });
  await app.close();
  assert.equal(response.statusCode, 429);
  assert.equal(response.json().message, "Rate limit exceeded, retry in 5 minutes");
});

test("the default English messages match zod 3's wording", () => {
  const color = z.object({ a: z.enum(["x", "y"]) });
  const kind = z.discriminatedUnion("k", [z.object({ k: z.literal("a") }), z.object({ k: z.literal("b") })]);
  const cases: Array<[string, z.ZodTypeAny, unknown, string]> = [
    ["required", z.object({ a: z.string() }), {}, "Required"],
    ["invalid type", z.string(), 1, "Expected string, received number"],
    ["null", z.string(), null, "Expected string, received null"],
    ["array", z.string(), [], "Expected string, received array"],
    ["string min", z.string().min(3), "x", "String must contain at least 3 character(s)"],
    ["string max", z.string().max(1), "xy", "String must contain at most 1 character(s)"],
    ["array min", z.array(z.string()).min(2), ["a"], "Array must contain at least 2 element(s)"],
    ["array max", z.array(z.string()).max(1), ["a", "b"], "Array must contain at most 1 element(s)"],
    ["number min", z.number().min(3), 1, "Number must be greater than or equal to 3"],
    ["number max", z.number().max(3), 5, "Number must be less than or equal to 3"],
    ["url", z.string().url(), "x", "Invalid url"],
    ["email", z.string().email(), "x", "Invalid email"],
    ["uuid", z.string().uuid(), "x", "Invalid uuid"],
    ["datetime", z.string().datetime(), "x", "Invalid datetime"],
    ["regex", z.string().regex(/a/), "x", "Invalid"],
    ["enum missing", color, {}, "Required"],
    ["enum wrong type", color, { a: 1 }, "Expected 'x' | 'y', received number"],
    ["enum null", color, { a: null }, "Expected 'x' | 'y', received null"],
    ["enum object", color, { a: { b: 1 } }, "Expected 'x' | 'y', received object"],
    ["enum wrong string", color, { a: "c" }, "Invalid enum value. Expected 'x' | 'y', received 'c'"],
    ["literal string", z.literal("x"), "y", 'Invalid literal value, expected "x"'],
    ["literal number", z.literal(5), "y", "Invalid literal value, expected 5"],
    ["literal boolean", z.literal(true), 1, "Invalid literal value, expected true"],
    ["int", z.number().int(), 1.5, "Expected integer, received float"],
    ["nan", z.number(), Number.NaN, "Expected number, received nan"],
    ["unrecognized keys", z.object({}).strict(), { q: 1 }, "Unrecognized key(s) in object: 'q'"],
    ["discriminated union", kind, { k: "c" }, "Invalid discriminator value. Expected 'a' | 'b'"],
    ["discriminator missing", kind, {}, "Invalid discriminator value. Expected 'a' | 'b'"],
    ["plain union", z.union([z.string(), z.number()]), true, "Invalid input"],
    ["custom", z.string().refine(() => false), "x", "Invalid input"]
  ];
  for (const [name, schema, value, message] of cases) assert.equal(failure(schema, value).issues[0]?.message, message, name);
});
