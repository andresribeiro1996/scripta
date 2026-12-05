import { readNextCaption, type ReadNext, type ReadNextBook, type TopShelfBook } from "@scripta/shared";
import type { Locale } from "@scripta/shared/i18n";

const ROW_CAP = 10;

export type ReadNextRow = {
  key: "series" | "authors" | "tierLists" | "prizes" | "genre";
  genre?: string;
  board?: "highestTier" | "tiered";
  books: Array<{ workId: string; title: string; coverUrl: string | null; caption: string | null }>;
};

const SERVER_ORDER = ["series", "authors"] as const;

function unowned(books: TopShelfBook[] | undefined, owned: ReadonlySet<string>): TopShelfBook[] {
  return (books ?? []).filter((book) => !owned.has(book.workId));
}

export function needsTieredBoard(highestTier: TopShelfBook[] | undefined, owned: ReadonlySet<string>): boolean {
  return highestTier !== undefined && unowned(highestTier, owned).length === 0;
}

export function readNextRows(readNext: ReadNext | undefined, tierBoards: { highestTier?: TopShelfBook[]; tiered?: TopShelfBook[] }, owned: ReadonlySet<string>, locale: Locale): ReadNextRow[] {
  const server = (kind: "series" | "authors" | "prizes" | "genre"): ReadNextRow[] =>
    (readNext?.sections ?? [])
      .filter((section) => section.kind === kind)
      .map((section): ReadNextRow => ({
        key: kind,
        ...(section.kind === "genre" ? { genre: section.genre } : {}),
        books: (section.books as ReadNextBook[])
          .filter((book) => !owned.has(book.workId))
          .slice(0, ROW_CAP)
          .map((book) => ({ workId: book.workId, title: book.title, coverUrl: book.coverUrl, caption: readNextCaption(book, locale) })),
      }));
  const highest = unowned(tierBoards.highestTier, owned);
  const board = highest.length > 0 ? "highestTier" : "tiered";
  const tierBooks = (highest.length > 0 ? highest : unowned(tierBoards.tiered, owned)).slice(0, ROW_CAP);
  const tierRow: ReadNextRow[] = [{ key: "tierLists", board, books: tierBooks.map((book) => ({ workId: book.workId, title: book.title, coverUrl: book.coverUrl, caption: null })) }];
  const shown = new Set<string>();
  return [...SERVER_ORDER.flatMap(server), ...tierRow, ...server("prizes"), ...server("genre")]
    .map((row): ReadNextRow => {
      const books = row.books.filter((book) => !shown.has(book.workId));
      books.forEach((book) => shown.add(book.workId));
      return { ...row, books };
    })
    .filter((row) => row.books.length > 0);
}
