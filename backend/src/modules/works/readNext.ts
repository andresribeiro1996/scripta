import { firstAuthor } from "@scripta/shared";

export const READ_NEXT_ROW = 10;
export const LOVED_AUTHORS = 10;
export const BOOKS_PER_AUTHOR = 3;
export const READ_NEXT_MIN_SECTIONS = 4;

export type ReadNextInput = {
  reader: Array<{ workId: string | null; author: string; readStatus: 0 | 1 | 2; rating: number | null }>;
  series: Array<{ workId: string; name: string; members: Array<{ workId: string; position: number }> }>;
  authorWorks: Map<string, string[]>;
  winners: Array<{ workId: string; prize: string; year: number }>;
  genreRanking: Map<string, string[]>;
  readerGenres: Map<string, string[]>;
  minSections: number;
};

export type ReadNextPicks = Array<
  | { kind: "series"; books: Array<{ workId: string; series: string; position: number }> }
  | { kind: "authors"; workIds: string[] }
  | { kind: "prizes"; books: Array<{ workId: string; prize: string; year: number }> }
  | { kind: "genre"; genre: string; workIds: string[] }
>;

export function lovedAuthors(reader: ReadNextInput["reader"]): string[] {
  const finished = new Map<string, { count: number; liked: boolean }>();
  for (const book of reader) {
    if (book.readStatus !== 2) continue;
    const key = firstAuthor(book.author);
    if (!key) continue;
    const entry = finished.get(key) ?? { count: 0, liked: false };
    entry.count += 1;
    entry.liked ||= book.rating !== null && book.rating >= 4;
    finished.set(key, entry);
  }
  return [...finished]
    .filter(([, entry]) => entry.liked || entry.count >= 2)
    .map(([key]) => key)
    .slice(0, LOVED_AUTHORS);
}

export function buildReadNext(input: ReadNextInput): ReadNextPicks {
  const owned = new Set<string>();
  const started = new Set<string>();
  for (const book of input.reader) {
    if (!book.workId) continue;
    owned.add(book.workId);
    if (book.readStatus !== 0) started.add(book.workId);
  }
  const taken = new Set<string>();
  const free = (workId: string) => !owned.has(workId) && !taken.has(workId);
  const picks: ReadNextPicks = [];

  const seriesByWork = new Map<string, ReadNextInput["series"]>();
  for (const entry of input.series) {
    if (started.has(entry.workId)) seriesByWork.set(entry.workId, [...(seriesByWork.get(entry.workId) ?? []), entry]);
  }
  const seriesBooks: Array<{ workId: string; series: string; position: number }> = [];
  const seenSeries = new Set<string>();
  for (const book of input.reader) {
    for (const entry of (book.workId && seriesByWork.get(book.workId)) || []) {
      if (seenSeries.has(entry.name)) continue;
      seenSeries.add(entry.name);
      const next = entry.members
        .filter((member) => Number.isInteger(member.position) && free(member.workId))
        .sort((a, b) => a.position - b.position)[0];
      if (!next || seriesBooks.length >= READ_NEXT_ROW) continue;
      taken.add(next.workId);
      seriesBooks.push({ workId: next.workId, series: entry.name, position: next.position });
    }
  }
  if (seriesBooks.length) picks.push({ kind: "series", books: seriesBooks });

  const queues = lovedAuthors(input.reader).map((key) =>
    (input.authorWorks.get(key) ?? []).filter((workId) => free(workId)).slice(0, BOOKS_PER_AUTHOR),
  );
  const authorIds: string[] = [];
  for (let round = 0; round < BOOKS_PER_AUTHOR; round++) {
    for (const queue of queues) {
      const workId = queue[round];
      if (workId === undefined || authorIds.length >= READ_NEXT_ROW || !free(workId)) continue;
      taken.add(workId);
      authorIds.push(workId);
    }
  }
  if (authorIds.length) picks.push({ kind: "authors", workIds: authorIds });

  const prizeBooks: Array<{ workId: string; prize: string; year: number }> = [];
  for (const winner of input.winners) {
    if (prizeBooks.length >= READ_NEXT_ROW) break;
    if (!free(winner.workId)) continue;
    taken.add(winner.workId);
    prizeBooks.push(winner);
  }
  if (prizeBooks.length) picks.push({ kind: "prizes", books: prizeBooks });

  const counts = new Map<string, number>();
  for (const workId of started) {
    for (const genre of input.readerGenres.get(workId) ?? []) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  const size = (genre: string) => input.genreRanking.get(genre)?.length ?? 0;
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const ranked = [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || size(b) - size(a) || byName(a, b));
  const others = [...input.genreRanking.keys()].filter((genre) => !counts.has(genre)).sort((a, b) => size(b) - size(a) || byName(a, b));
  let genreRows = 0;
  for (const genre of [...ranked, ...others]) {
    if (genreRows > 0 && picks.length >= input.minSections) break;
    const workIds = (input.genreRanking.get(genre) ?? []).filter((workId) => free(workId)).slice(0, READ_NEXT_ROW);
    if (!workIds.length) continue;
    for (const workId of workIds) taken.add(workId);
    picks.push({ kind: "genre", genre, workIds });
    genreRows += 1;
  }
  return picks;
}

export const READ_NEXT_CACHE_MS = 3_600_000;

export type ReadNextGlobals = { winners: Array<{ workId: string; prize: string; year: number }>; genreRanking: Map<string, string[]> };

export function buildReadNextGlobals(
  winners: ReadNextGlobals["winners"],
  rated: Array<{ workId: string; genres: string[]; ratingCount: number }>,
): ReadNextGlobals {
  const genreRanking = new Map<string, string[]>();
  const sorted = [...rated].sort((a, b) => b.ratingCount - a.ratingCount || (a.workId < b.workId ? -1 : a.workId > b.workId ? 1 : 0));
  for (const work of sorted) {
    for (const genre of new Set(work.genres)) {
      const ids = genreRanking.get(genre);
      if (ids) ids.push(work.workId);
      else genreRanking.set(genre, [work.workId]);
    }
  }
  return { winners, genreRanking };
}

export function createStaleCache<T>(
  build: () => T,
  opts: { ttlMs: number; now: () => number; defer: (run: () => void) => void; onError: (error: unknown) => void },
): () => T {
  let value: T;
  let builtAt = 0;
  let loaded = false;
  let pending = false;
  return () => {
    if (!loaded) {
      value = build();
      builtAt = opts.now();
      loaded = true;
      return value;
    }
    if (!pending && opts.now() - builtAt >= opts.ttlMs) {
      pending = true;
      opts.defer(() => {
        try {
          value = build();
          builtAt = opts.now();
        } catch (error) {
          builtAt = opts.now();
          opts.onError(error);
        } finally {
          pending = false;
        }
      });
    }
    return value;
  };
}
