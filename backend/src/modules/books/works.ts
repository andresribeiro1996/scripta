import { PRIZES, isPrizeKey, knownAwards, normalizeBookGenres, validBookRating, workGenres, type AwardAnnouncement, type AwardWinner, type PrizeKey, type ReadNextBook, type WorkAward, type WorkCast, type WorkGenres } from "@scripta/shared";
import { findOrCreateBook } from "./domain/findOrCreate.js";
import { searchTokens, WORK_SCAN_LIMIT, type BookLookup } from "./domain/normalize.js";
import type { SeriesEntry } from "./domain/series.js";
import { hiddenSynopsisHashes } from "./domain/synopsis.js";
import type { BooksRepository } from "./domain/ports.js";
import { buildCast } from "./domain/cast.js";
import { firstEditionPerWork, workIdsOf } from "./domain/workSearch.js";
import { booksRepository, coverUrlFor } from "./publicCoverLookup.js";

export type WorkLookup = BookLookup;

export function canonicalWorksWith(books: BooksRepository, ids: string[]): Map<string, string> {
  return ids.length === 0 ? new Map() : books.canonicalWorkIds(ids);
}

export function resolveWorksWith(books: BooksRepository, lookups: WorkLookup[], ownerId?: string): Array<string | null> {
  const createdAt = new Date().toISOString();
  const ids = books.transaction(() => lookups.map((lookup) => {
    const book = findOrCreateBook(books, lookup, createdAt, ownerId);
    return book ? book.work_id ?? books.assignWork(book.id) : null;
  }));
  const canonical = canonicalWorksWith(books, ids.filter((id): id is string => id !== null));
  return ids.map((id) => (id ? canonical.get(id) ?? id : null));
}

export function resolveWorks(lookups: WorkLookup[], ownerId?: string): Array<string | null> {
  return resolveWorksWith(booksRepository(), lookups, ownerId);
}

export function canonicalWorks(ids: string[]): Map<string, string> {
  return canonicalWorksWith(booksRepository(), ids);
}

export function matchWorksWith(books: BooksRepository, query: string, limit: number): string[] {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  const rows = books.searchBooks(tokens, WORK_SCAN_LIMIT);
  const works = firstEditionPerWork(rows, canonicalWorksWith(books, workIdsOf(rows)))
    .flatMap(({ workId }) => (workId ? [workId] : []))
    .slice(0, limit);
  return works.length === 0 ? [] : [...works, ...books.aliasesOf(works)];
}

export function matchWorks(query: string, limit: number): string[] {
  return matchWorksWith(booksRepository(), query, limit);
}

export type CatalogWorkPage = {
  id: string;
  title: string;
  author: string;
  summary: string | null;
  aliasIds: string[];
  series?: SeriesEntry | null;
  awards?: WorkAward[];
  characters?: string[];
  editions: Array<{ bookId: string; title: string; language: string | null; year: number | null; firstPublishedYear: number | null; isbn: string | null; summary: string | null; coverUrl: string | null; coverColor: string | null; genres: string[]; rating: number | null; ratingCount: number; pages: number | null; possible?: boolean; collection?: SeriesEntry | null }>;
};

export function getWorkPageWith(books: BooksRepository, coverUrl: (imageId: string) => string, id: string): CatalogWorkPage | undefined {
  const rows = books.workPageRows(id);
  if (!rows) return undefined;
  const hidden = hiddenSynopsisHashes(books, [rows.work.summary_hash, ...rows.editions.map((edition) => edition.summary_hash)]);
  const shown = (text: string | null, hash: string | null) => (text?.trim() && !(hash !== null && hidden.has(hash)) ? text : null);
  const series = books.bestSeriesOf([rows.work.id]).get(rows.work.id) ?? null;
  const collections = books.collectionsOf(rows.editions.map((edition) => edition.id));
  return {
    id: rows.work.id,
    title: rows.work.title,
    author: rows.work.author,
    summary: shown(rows.work.summary, rows.work.summary_hash),
    aliasIds: rows.aliasIds,
    series,
    awards: knownAwards(books.awardsOf([rows.work.id]).get(rows.work.id)),
    characters: books.charactersOf([rows.work.id]).get(rows.work.id) ?? [],
    editions: rows.editions.map((edition) => ({
      bookId: edition.id,
      title: edition.title,
      language: edition.language,
      year: edition.year,
      firstPublishedYear: edition.first_published_year,
      isbn: edition.isbn,
      summary: shown(edition.summary, edition.summary_hash),
      coverUrl: edition.cover_image_id ? coverUrl(edition.cover_image_id) : null,
      coverColor: edition.cover_color || null,
      genres: normalizeBookGenres(JSON.parse(edition.genres)),
      rating: edition.rating,
      ratingCount: edition.rating_count,
      pages: edition.pages,
      possible: isPossibleGenre(edition.genres_source, edition.genres_confidence),
      collection: collections.get(edition.id) ?? null
    }))
  };
}

export function getWorkPage(id: string): CatalogWorkPage | undefined {
  return getWorkPageWith(booksRepository(), (imageId) => coverUrlFor(imageId, "file"), id);
}

export type WorkSeries = { workId: string; name: string; members: Array<{ workId: string; position: number }> };

export function seriesOfWorksWith(books: BooksRepository, workIds: string[]): WorkSeries[] {
  const own = books.seriesOf(workIds);
  const members = new Map<string, Array<{ workId: string; position: number }>>();
  for (const { nameKey } of own.values()) {
    if (members.has(nameKey)) continue;
    members.set(nameKey, books.seriesMembers(nameKey)
      .flatMap(({ workId, position }) => (position !== null && /^\d+$/.test(position) ? [{ workId, position: Number(position) }] : []))
      .sort((a, b) => a.position - b.position));
  }
  return [...own].map(([workId, { name, nameKey }]) => ({ workId, name, members: members.get(nameKey)! }));
}

export function seriesOfWorks(workIds: string[]): WorkSeries[] {
  return seriesOfWorksWith(booksRepository(), workIds);
}

export function worksByAuthorWith(books: BooksRepository, authorKey: string, limit: number): string[] {
  return books.authorWorks(authorKey, limit);
}

export function worksByAuthor(authorKey: string, limit: number): string[] {
  return worksByAuthorWith(booksRepository(), authorKey, limit);
}

export function readNextCardsWith(books: BooksRepository, coverUrl: (imageId: string) => string, workIds: string[]): Map<string, ReadNextBook> {
  return new Map(books.workCards(workIds).map((row) => [row.id, {
    workId: row.id,
    title: row.title,
    author: row.author,
    coverUrl: row.cover_image_id ? coverUrl(row.cover_image_id) : null,
    coverColor: row.cover_color || null
  }]));
}

export function readNextCards(workIds: string[]): Map<string, ReadNextBook> {
  return readNextCardsWith(booksRepository(), (imageId) => coverUrlFor(imageId, "file"), workIds);
}

export function awardWinnersWith(books: BooksRepository): Array<{ workId: string; prize: PrizeKey; year: number }> {
  const seen = new Set<string>();
  return books.awardWinners().flatMap((row) => {
    if (!isPrizeKey(row.prize) || PRIZES[row.prize].honours !== "work" || seen.has(row.work_id)) return [];
    seen.add(row.work_id);
    return [{ workId: row.work_id, prize: row.prize, year: row.year }];
  });
}

export function awardWinners(): Array<{ workId: string; prize: PrizeKey; year: number }> {
  return awardWinnersWith(booksRepository());
}

export function ratedGenreWorksWith(books: BooksRepository): Array<{ workId: string; genres: string[]; ratingCount: number }> {
  const rated = books.ratedWorks(50).filter((row) => (validBookRating(row.rating) ?? 0) >= 3.8);
  const genres = catalogGenresWith(books, rated.map((row) => row.work_id));
  return rated.flatMap((row) => {
    const own = genres.get(row.work_id)?.genres ?? [];
    return own.length === 0 ? [] : [{ workId: row.work_id, genres: own, ratingCount: row.rating_count }];
  });
}

export function ratedGenreWorks(): Array<{ workId: string; genres: string[]; ratingCount: number }> {
  return ratedGenreWorksWith(booksRepository());
}

export function getWorkCast(id: string): WorkCast | undefined {
  const rows = booksRepository().castRows(id);
  return rows ? buildCast(rows, (imageId) => coverUrlFor(imageId, "file")) : undefined;
}

export function getWorkCharacters(workIds: string[]): Map<string, string[]> {
  return booksRepository().charactersOf(workIds);
}

export const ANNOUNCE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRIZE_ORDER = Object.keys(PRIZES);

export function getRecentAwardsWith(books: BooksRepository, coverUrl: (imageId: string) => string, now: Date): AwardAnnouncement[] {
  const since = new Date(now.getTime() - ANNOUNCE_DAYS * DAY_MS).toISOString();
  const winnerOf = (workId: string): AwardWinner | undefined => {
    const rows = books.workPageRows(workId);
    if (!rows) return undefined;
    const imageId = rows.editions.find((edition) => edition.cover_image_id)?.cover_image_id;
    return { workId: rows.work.id, title: rows.work.title, author: rows.work.author, coverUrl: imageId ? coverUrl(imageId) : null };
  };
  const firstAuthor = (workIds: string[]) => {
    for (const workId of workIds) {
      const winner = winnerOf(workId);
      if (winner) return winner.author;
    }
    return undefined;
  };
  const announcements: AwardAnnouncement[] = [];
  const recent = books.recentAwards(now.getUTCFullYear(), since).sort((left, right) =>
    (left.announcedAt < right.announcedAt ? 1 : left.announcedAt > right.announcedAt ? -1 : 0) || PRIZE_ORDER.indexOf(left.prize) - PRIZE_ORDER.indexOf(right.prize));
  for (const row of recent) {
    if (!isPrizeKey(row.prize)) continue;
    const { prize, year, announcedAt, nomineeWorkIds } = row;
    if (PRIZES[row.prize].honours === "author") {
      const name = row.honoree ?? firstAuthor(row.winnerWorkIds);
      if (name) announcements.push({ prize, year, announcedAt, winners: [], nomineeWorkIds, honoree: { name, workIds: row.winnerWorkIds } });
      continue;
    }
    const winners = row.winnerWorkIds.flatMap((id) => winnerOf(id) ?? []);
    if (winners.length > 0) announcements.push({ prize, year, announcedAt, winners, nomineeWorkIds, honoree: null });
  }
  return announcements;
}

export function getRecentAwards(): AwardAnnouncement[] {
  return getRecentAwardsWith(booksRepository(), (imageId) => coverUrlFor(imageId, "file"), new Date());
}

export const CONFIDENT_GENRE_LINE = 0.8;

export function isPossibleGenre(source: string | null, confidence: number | null): boolean {
  return source === "jev" && (confidence ?? 0) < CONFIDENT_GENRE_LINE;
}

export function catalogGenresWith(books: BooksRepository, workIds: string[]): Map<string, WorkGenres> {
  const byWork = new Map<string, Array<{ genres: string[]; possible: boolean }>>();
  for (const row of workIds.length === 0 ? [] : books.editionGenres(workIds)) {
    const editions = byWork.get(row.work_id) ?? [];
    editions.push({ genres: normalizeBookGenres(JSON.parse(row.genres)), possible: isPossibleGenre(row.genres_source, row.genres_confidence) });
    byWork.set(row.work_id, editions);
  }
  return new Map([...byWork].map(([workId, editions]) => [workId, workGenres(editions)]));
}

export function catalogGenres(workIds: string[]): Map<string, WorkGenres> {
  return catalogGenresWith(booksRepository(), workIds);
}
