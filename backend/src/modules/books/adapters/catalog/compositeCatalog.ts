import type { CatalogBookMetadata } from "@scripta/shared";
import { DailyLimitError, SourceUnavailableError } from "../../domain/errors.js";
import { lookupIdentity, SEARCH_LIMIT } from "../../domain/normalize.js";
import type { BookCatalog, CatalogSearchHit } from "../../domain/ports.js";

type Attempt<T> = { ok: true; value: T } | { ok: false; error: SourceUnavailableError };

async function attempt<T>(task: Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await task };
  } catch (error) {
    if (error instanceof SourceUnavailableError) return { ok: false, error };
    throw error;
  }
}

function hitKey({ result }: CatalogSearchHit): string | null {
  return lookupIdentity({ isbn: result.isbn, title: result.title, author: result.authors.join(", ") })?.key ?? null;
}

function listsOf(attempts: Array<Attempt<CatalogSearchHit[]>>): CatalogSearchHit[][] {
  const lists = attempts.map((one) => (one.ok ? one.value : []));
  const failed = attempts.find((one) => !one.ok);
  if (lists.every((list) => list.length === 0) && failed && !failed.ok) throw failed.error;
  return lists;
}

function dropRepeats(hits: CatalogSearchHit[]): CatalogSearchHit[] {
  const kept: CatalogSearchHit[] = [];
  const indexOf = new Map<string, number>();
  for (const hit of hits) {
    const key = hitKey(hit);
    const at = key === null ? undefined : indexOf.get(key);
    if (at === undefined) {
      if (key !== null) indexOf.set(key, kept.length);
      kept.push(hit);
      continue;
    }
    const existing = kept[at]!;
    const takeWorkKey = existing.workKey == null && hit.workKey != null;
    const takeCoverId = existing.olCoverId == null && hit.olCoverId != null;
    const takeCoverUrl = existing.result.coverUrl == null && hit.result.coverUrl != null;
    const takePages = existing.result.pages == null && hit.result.pages != null && hit.result.pages > 0;
    const takeSubjectSeries = existing.subjectSeries == null && hit.subjectSeries != null;
    if (!takeWorkKey && !takeCoverId && !takeCoverUrl && !takePages && !takeSubjectSeries) continue;
    kept[at] = {
      ...existing,
      workKey: takeWorkKey ? hit.workKey : existing.workKey,
      olCoverId: takeCoverId ? hit.olCoverId : existing.olCoverId,
      result: {
        ...existing.result,
        ...(takeCoverUrl ? { coverUrl: hit.result.coverUrl } : {}),
        ...(takePages ? { pages: hit.result.pages } : {})
      },
      ...(takeSubjectSeries ? { subjectSeries: hit.subjectSeries } : {})
    };
  }
  return kept;
}

export function createCompositeCatalog(primary: BookCatalog, secondary: BookCatalog | null, strict = false): BookCatalog {
  if (!secondary) return primary;
  return {
    async fetchDetails(lookup, spend) {
      const first = await attempt(primary.fetchDetails(lookup, spend));
      const found = first.ok ? first.value : null;
      if ((found?.metadata.summary && found.metadata.genres.length > 0) || !lookup.isbn) {
        if (!first.ok) throw first.error;
        return found;
      }
      if (strict && !first.ok) throw first.error;
      const second = await attempt(secondary.fetchDetails(lookup, spend).catch((error: unknown) => {
        throw error instanceof DailyLimitError ? (first.ok ? new DailyLimitError(found) : first.error) : error;
      }));
      if (!second.ok) {
        if (found && !strict) return found;
        throw second.error;
      }
      if (!found) {
        if (!second.value && !first.ok) throw first.error;
        return second.value;
      }
      if (!second.value) return found;
      const have = found.metadata;
      const extra = second.value.metadata;
      const metadata: CatalogBookMetadata = {
        ...have,
        summary: have.summary ?? extra.summary,
        genres: have.genres.length > 0 ? have.genres : extra.genres,
        pages: have.pages ?? extra.pages,
        publisher: have.publisher ?? extra.publisher,
        year: have.year ?? extra.year,
        translator: have.translator ?? extra.translator
      };
      if (JSON.stringify(metadata) === JSON.stringify(have)) return found;
      return {
        ...found,
        metadata,
        sources: [...found.sources, ...second.value.sources],
        summarySource: have.summary ? found.summarySource : extra.summary ? second.value.summarySource : null
      };
    },

    async search(query) {
      if ("isbn" in query) {
        const first = await attempt(secondary.search(query));
        if (first.ok && first.value.length > 0) return first.value;
        return listsOf([first, await attempt(primary.search(query))]).flat();
      }
      const [first, second] = await Promise.all([attempt(primary.search(query)), attempt(secondary.search(query))]);
      const [primaryHits, secondaryHits] = listsOf([first, second]);
      return dropRepeats([...secondaryHits!, ...primaryHits!]).slice(0, SEARCH_LIMIT);
    }
  };
}
