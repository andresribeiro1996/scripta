import type { DatabaseSync } from "node:sqlite";
import { normalizeImageId } from "@scripta/shared";
import { openLibraryDb } from "./adapters/sqlite/connection.js";

export type HolderStatus = 0 | 1 | 2;
export type ViewerCopy = { bookKey: string; readStatus: HolderStatus; rating: number | null; highlightCount: number; isbn: string | null; coverUrl: string | null };

export type ReaderRow = { workId: string | null; author: string; readStatus: HolderStatus; rating: number | null };
export type HeldWork = { workId: string; holders: number; finished: boolean };
type KoboCoverLookup = { isbn: string | null; title: string | null; author: string | null; imageId: string; ownerId: string };

const statusOf = (value: unknown): HolderStatus => (value === 2 ? 2 : value === 1 ? 1 : 0);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const READER_ROWS_SQL = "SELECT work_id, author, read_status, rating FROM library_books WHERE user_id = ? ORDER BY position DESC";

export function createWorkHolders(db: DatabaseSync) {
  const holdersStmt = db.prepare(`SELECT user_id, position, read_status FROM library_books WHERE work_id IN (SELECT value FROM json_each(?)) ORDER BY user_id, position`);
  const copyStmt = db.prepare(`SELECT position, book_key, read_status, isbn, cover_url FROM library_books WHERE user_id = ? AND work_id IN (SELECT value FROM json_each(?)) ORDER BY position LIMIT 1`);
  const ratingsStmt = db.prepare(`SELECT user_id, rating FROM library_books WHERE work_id IN (SELECT value FROM json_each(?)) AND read_status = 2 AND rating IS NOT NULL ORDER BY user_id, position`);
  const heldStmt = db.prepare(`SELECT work_id, COUNT(DISTINCT user_id) AS holders, MAX(read_status = 2) AS finished FROM library_books WHERE work_id IS NOT NULL GROUP BY work_id`);
  const koboStmt = db.prepare(`SELECT DISTINCT isbn, title, author, image_id, user_id FROM library_books WHERE image_id IS NOT NULL`);
  const readerRowsStmt = db.prepare(READER_ROWS_SQL);
  const documentStmt = db.prepare(`SELECT data FROM library_documents WHERE user_id = ?`);

  function holdersOfWorks(workIds: string[]): Array<{ userId: string; readStatus: HolderStatus }> {
    if (workIds.length === 0) return [];
    const seen = new Set<string>();
    const holders: Array<{ userId: string; readStatus: HolderStatus }> = [];
    for (const row of holdersStmt.all(JSON.stringify(workIds)) as Array<{ user_id: string; read_status: number | null }>) {
      if (seen.has(row.user_id)) continue;
      seen.add(row.user_id);
      holders.push({ userId: row.user_id, readStatus: statusOf(row.read_status) });
    }
    return holders;
  }

  function copyOfWork(userId: string, workIds: string[]): ViewerCopy | undefined {
    if (workIds.length === 0) return undefined;
    const row = copyStmt.get(userId, JSON.stringify(workIds)) as { position: number; book_key: string; read_status: number | null; isbn: string | null; cover_url: string | null } | undefined;
    if (!row) return undefined;
    const document = documentStmt.get(userId) as { data: string } | undefined;
    const parsed: unknown = document ? JSON.parse(document.data) : null;
    const book = isRecord(parsed) && Array.isArray(parsed.books) && isRecord(parsed.books[row.position]) ? parsed.books[row.position] as Record<string, unknown> : {};
    const rating = typeof book.Rating === "number" && Number.isInteger(book.Rating) && book.Rating >= 1 && book.Rating <= 5 ? book.Rating : null;
    const highlights = Array.isArray(book.highlights) ? book.highlights.filter((h) => isRecord(h) && h.Type !== "review").length : 0;
    return { bookKey: row.book_key, readStatus: statusOf(row.read_status), rating, highlightCount: highlights, isbn: row.isbn, coverUrl: row.cover_url };
  }

  function communityRatings(workIds: string[]): Array<{ userId: string; rating: number }> {
    if (workIds.length === 0) return [];
    const seen = new Set<string>();
    const ratings: Array<{ userId: string; rating: number }> = [];
    for (const row of ratingsStmt.all(JSON.stringify(workIds)) as Array<{ user_id: string; rating: number }>) {
      if (seen.has(row.user_id)) continue;
      seen.add(row.user_id);
      ratings.push({ userId: row.user_id, rating: row.rating });
    }
    return ratings;
  }

  function heldWorks(): HeldWork[] {
    return (heldStmt.all() as Array<{ work_id: string; holders: number; finished: number | null }>).map((row) => ({ workId: row.work_id, holders: row.holders, finished: row.finished === 1 }));
  }

  function koboCoverLookups(): KoboCoverLookup[] {
    const lookups: KoboCoverLookup[] = [];
    for (const row of koboStmt.all() as Array<{ isbn: string | null; title: string | null; author: string | null; image_id: string; user_id: string }>) {
      const imageId = normalizeImageId(row.image_id);
      if (imageId) lookups.push({ isbn: row.isbn, title: row.title, author: row.author, imageId, ownerId: row.user_id });
    }
    return lookups;
  }

  function readerRows(userId: string): ReaderRow[] {
    return (readerRowsStmt.all(userId) as Array<{ work_id: string | null; author: string | null; read_status: number | null; rating: number | null }>).map((row) => ({ workId: row.work_id, author: row.author ?? "", readStatus: statusOf(row.read_status), rating: row.rating }));
  }

  return { holdersOfWorks, copyOfWork, communityRatings, heldWorks, koboCoverLookups, readerRows };
}

let holders: ReturnType<typeof createWorkHolders> | null = null;

export function holdersOfWorks(workIds: string[]) {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.holdersOfWorks(workIds);
}

export function copyOfWork(userId: string, workIds: string[]) {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.copyOfWork(userId, workIds);
}

export function communityRatings(workIds: string[]) {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.communityRatings(workIds);
}

export function heldWorks() {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.heldWorks();
}

export function koboCoverLookups() {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.koboCoverLookups();
}

export function readerRows(userId: string) {
  holders ??= createWorkHolders(openLibraryDb());
  return holders.readerRows(userId);
}
