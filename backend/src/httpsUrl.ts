import { z } from "zod";
import { env } from "./config/env.js";

const MAX_URL_LENGTH = 2048;

export function ownOrigin(): string {
  return new URL(env.PUBLIC_API_URL).origin;
}

export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.origin === ownOrigin();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return false;
  }
}

export const httpsUrlSchema = z.string().refine(isHttpsUrl);

export const coverUrlSchema = z.unknown().optional().transform((value) => (isHttpsUrl(value) ? value : null));
