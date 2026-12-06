import type { Locale } from "../i18n/locale.js";
import { sharedT } from "../i18n/sharedT.js";
import { workIdOf } from "../library/works.js";
import { normalizeImageId, normalizeIsbn } from "../library/covers.js";
import type { SeedBook } from "./types.js";

export interface SeedCoverLookup {
  isbn?: string;
  imageId?: string;
  title?: string;
  author?: string;
}

export function seedCoverLookup(book: Record<string, unknown>): SeedCoverLookup | null {
  const isbn = normalizeIsbn(book.ISBN);
  const imageId = normalizeImageId(book.ImageId);
  const title = String(book.Title ?? "").trim();
  if (!isbn && !imageId && !title) return null;
  return {
    isbn: isbn || undefined,
    imageId: imageId || undefined,
    title: title || undefined,
    author: book.Attribution ? String(book.Attribution) : undefined
  };
}

export function toSeedBook(book: Record<string, unknown>, cover: string | null, locale: Locale): SeedBook | null {
  const t = sharedT(locale);
  const workId = workIdOf(book);
  return workId ? { workId, title: String(book.Title ?? t("shared.arenaSeed.untitled")), author: String(book.Attribution ?? t("shared.arenaSeed.unknownAuthor")), cover } : null;
}

const DEFAULT_ROUND_MINUTES = 1440;

const MAX_ROUND_MINUTES = 720 * 60;

function hoursToMinutes(text: string): number {
  return Math.round(Number(text.replace(",", ".")) * 60);
}

export function parseRoundMinutes(text: string): number | null {
  if (!text.trim()) return DEFAULT_ROUND_MINUTES;
  const minutes = hoursToMinutes(text);
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_ROUND_MINUTES ? minutes : null;
}

export function roundMinutesFromHours(text: string): number {
  const minutes = hoursToMinutes(text);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_ROUND_MINUTES;
}
