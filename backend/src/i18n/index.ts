import { createTranslator, parseAcceptLanguage, resolveLocale, type Locale, type Translate, type Vars } from "@scripta/shared/i18n";
import type { FastifyRequest } from "fastify";
import { z, type ZodError } from "zod";
import { en } from "./messages/en.js";
import { ptPT } from "./messages/pt-PT.js";

function receivedType(input: unknown): string {
  if (input === null) return "null";
  if (Array.isArray(input)) return "array";
  if (typeof input === "number" && Number.isNaN(input)) return "nan";
  return typeof input;
}

const limitUnits: Record<string, [string, string]> = { string: ["String", "character(s)"], array: ["Array", "element(s)"], set: ["Set", "element(s)"] };

function sizeMessage(issue: { origin: string; inclusive?: boolean; exact?: boolean }, limit: unknown, small: boolean): string {
  const unit = limitUnits[issue.origin];
  if (unit === undefined) return `${issue.origin === "number" ? "Number" : "Value"} must be ${small ? "greater" : "less"} than ${issue.inclusive ? "or equal to " : ""}${String(limit)}`;
  const bound = issue.exact ? "exactly" : small ? (issue.inclusive ? "at least" : "over") : issue.inclusive ? "at most" : "under";
  return `${unit[0]} must contain ${bound} ${String(limit)} ${unit[1]}`;
}

z.config({
  customError: (issue) => {
    switch (issue.code) {
      case "invalid_type":
        if (issue.input === undefined) return "Required";
        if (issue.expected === "int" && typeof issue.input === "number") return "Expected integer, received float";
        return `Expected ${issue.expected}, received ${receivedType(issue.input)}`;
      case "too_small":
        return sizeMessage(issue, issue.minimum, true);
      case "too_big":
        return sizeMessage(issue, issue.maximum, false);
      case "invalid_format":
        return issue.format === "regex" ? "Invalid" : `Invalid ${issue.format}`;
      case "invalid_value": {
        if (issue.values.length === 1) return `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`;
        if (issue.input === undefined) return "Required";
        const expected = issue.values.map((v) => (typeof v === "string" ? `'${v}'` : String(v))).join(" | ");
        if (typeof issue.input !== "string") return `Expected ${expected}, received ${receivedType(issue.input)}`;
        return `Invalid enum value. Expected ${expected}, received '${issue.input}'`;
      }
      case "unrecognized_keys":
        return `Unrecognized key(s) in object: ${issue.keys.map((k) => `'${k}'`).join(", ")}`;
      default:
        return undefined;
    }
  }
});

export type BackendKey = keyof typeof en;

const translators: Record<Locale, Translate<typeof en>> = { en: createTranslator(en), "pt-PT": createTranslator(ptPT) };

export function t(locale: Locale, key: BackendKey, vars?: Vars): string {
  return translators[locale](key, vars);
}

export function isBackendKey(value: string): value is BackendKey {
  return Object.hasOwn(en, value);
}

export function localeOf(request: FastifyRequest): Locale {
  return resolveLocale(null, parseAcceptLanguage(request.headers["accept-language"]));
}

export class LocalizedError extends Error {
  constructor(
    readonly key: BackendKey,
    readonly vars?: Vars
  ) {
    super(t("en", key, vars));
  }
}

export function validationMessage(locale: Locale, error: ZodError): string {
  const message = error.issues[0]?.message;
  if (message !== undefined && isBackendKey(message)) return t(locale, message);
  if (locale === "en") return message ?? t("en", "common.invalidRequest");
  return t(locale, "common.invalidRequest");
}
