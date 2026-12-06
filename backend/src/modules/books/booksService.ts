import { randomUUID } from "node:crypto";
import { isObjectKey } from "../../storage/objectStore.js";
import { canonicalIsbn, isAcceptableCover, looksLikeIsbnQuery, normalizeImageId, type BookGenre, type BookMetadata, type BookSearchResult, type BookSeries, type CoverCandidatesResponse, type CoverCandidateView, type CoverChoice, type CoverPickSource } from "@scripta/shared";
import { coverSteps, findBestCover, offerable, type CoverSources, type FetchCoverImage } from "./coverResolver.js";
import { MIN_GOOD_WIDTH } from "./domain/constants.js";
import { BookNotFoundError, CoverOfferExpiredError, DailyLimitError, FileTooLargeError, InvalidImageError, SourcePausedError, SourceUnavailableError, UnusableCoverError, WorkMergeError } from "./domain/errors.js";
import { coverColor, encodeCover, type EncodedCover } from "./domain/images.js";
import { hiddenSynopsisHashes, summaryHashOf } from "./domain/synopsis.js";
import { findExisting, findOrCreateBook } from "./domain/findOrCreate.js";
import { siblingCoverImageIds } from "./domain/siblingCover.js";
import { coveredFirst, workIdsOf } from "./domain/workSearch.js";
import { editionLanguage, findByIdentity, normalizeWorkKey, isPortugalIsbn, isPortugueseIsbn, isValidIsbn, lookupIdentity, searchTokens, type BookIdentity, type BookLookup } from "./domain/normalize.js";
import { summaryMatchesLanguage } from "./adapters/catalog/languageFilter.js";
import { canonicalHits, catalogHits, type Hit } from "./catalogSearch.js";
import { saveCatalogHits, storeSeries } from "./saveHits.js";
import type { BookCatalog, BooksRepository, CatalogDetails, CatalogSearchHit, CoverBlobReader, CoverBlobStore, CoverCandidate, CoverSource, EditionRecordSource, PageCursor } from "./domain/ports.js";
import type { SeriesEntry } from "./domain/series.js";
import { cleanWorkSubjects } from "./domain/workSubjects.js";
import type { BookRow, CoverSourceName, CoverStatus, WorkView } from "./domain/types.js";
import type { CoverPriority } from "./worker.js";
import type { Spend } from "./typesafe.js";

const RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const WORK_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
const UNAVAILABLE_BACKOFF_MS = 10 * 60 * 1000;
const KNOWN_BNP_INTERVAL_MS = 60 * 60 * 1000;
const COVER_EXTENSION = "webp";
const ISBN_ONLY_BEFORE_YEAR = 2002;
const COVER_OFFER_TTL_MS = 30 * 60 * 1000;
const NO_SOURCE: CoverSource = { byIsbn: async () => [], byTitle: async () => [] };

const withSpend = (source: CoverSource, spend: Spend): CoverSource => ({
  byIsbn: (isbn) => source.byIsbn(isbn, spend),
  byTitle: (title, author, accept, isbn) => source.byTitle(title, author, accept, isbn, spend)
});
const NO_COVER: ResolvedCover = { url: null, fullUrl: null, pending: false, upgrading: false };
const PENDING: ResolvedCover = { url: null, fullUrl: null, pending: true, upgrading: false };

export const COVER_ENQUEUE_BATCH = 500;
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export type CoverFileSize = "file" | "thumb";

type Found = { result: BookSearchResult; bookId: string | null; matched?: SeriesEntry };
type CoverOffer = { source: CoverCandidate["source"]; expiresAt: number };

function isbnOnlyFor(book: BookRow): boolean {
  return book.created_by === "bnp" && book.year !== null && book.year < ISBN_ONLY_BEFORE_YEAR;
}

export interface ResolvedCover {
  url: string | null;
  fullUrl: string | null;
  pending: boolean;
  upgrading: boolean;
}

export interface BooksServiceDeps {
  repo: BooksRepository;
  blobs: CoverBlobStore & CoverBlobReader;
  sources: CoverSources;
  pickerSources?: CoverSources;
  externalDetailsQuota: { take(userId: string): boolean };
  catalog: BookCatalog;
  backgroundCatalog: BookCatalog;
  editionRecords: EditionRecordSource;
  fetchImage: FetchCoverImage;
  fetchPickedImage?: FetchCoverImage;
  enqueue: (bookId: string, priority?: CoverPriority) => void;
  publicUrlFor: (imageId: string, size: CoverFileSize) => string;
  isAdmin: (userId: string) => boolean;
  sharesArena: (from: string, into: string) => boolean;
  warn: (details: Record<string, unknown>, message: string) => void;
  onDetailsChecked?: (book: BookRow) => void;
  bnpLookup?: (isbn: string) => Promise<BookRow | null>;
  heldWorkIds?: () => string[];
  now?: () => Date;
}

export interface BooksService {
  resolveCover(lookup: BookLookup, front?: boolean, ownerId?: string): ResolvedCover;
  enqueueCovers(lookups: BookLookup[], ownerId?: string): void;
  recordKoboImageIds(lookups: Array<BookLookup & { ownerId?: string }>): void;
  enqueueUnchecked(): void;
  processBook(bookId: string, lane: CoverPriority): Promise<void>;
  getDetails(lookup: BookLookup, ownerId?: string): Promise<BookMetadata | null>;
  backfillDetails(limit: number, signal?: AbortSignal): Promise<number | null>;
  backfillWorkKeys(limit: number, signal?: AbortSignal): Promise<number | null>;
  backfillEditionYears(limit: number, signal?: AbortSignal): Promise<number | null>;
  fillCoverColors(limit: number): Promise<number>;
  search(query: string, options?: { byWork?: boolean }): BookSearchResult[];
  searchExternal(query: string, ownerId?: string): Promise<BookSearchResult[]>;
  isAdmin(userId: string): boolean;
  rejectCover(lookup: BookLookup): ResolvedCover;
  uploadCover(lookup: BookLookup, bytes: Buffer): Promise<ResolvedCover>;
  listCoverCandidates(userId: string, lookup: BookLookup, from: CoverPickSource): Promise<CoverCandidatesResponse>;
  pickCover(userId: string, lookup: BookLookup, choice: CoverChoice, everyone: boolean): Promise<ResolvedCover>;
  mergeWorks(from: BookLookup, into: BookLookup): WorkView;
  detachEdition(edition: BookLookup): WorkView;
}

export async function storeCoverImage(
  deps: { repo: Pick<BooksRepository, "insertImage">; blobs: CoverBlobStore },
  bookId: string,
  source: CoverSourceName,
  sourceUrl: string | null,
  image: EncodedCover,
  at: string,
  origin?: string
): Promise<string> {
  const id = randomUUID();
  await deps.blobs.save(id, COVER_EXTENSION, image.full);
  await deps.blobs.save(`${id}-thumb`, COVER_EXTENSION, image.thumb);
  deps.repo.insertImage({ id, book_id: bookId, source, source_url: sourceUrl, origin, width: image.width, height: image.height, byte_size: image.full.byteLength, color: image.color ?? "", created_at: at });
  return id;
}

export function createBooksService(deps: BooksServiceDeps): BooksService {
  const now = deps.now ?? (() => new Date());
  const backoffUntil = new Map<string, number>();
  const offers = new Map<string, Map<string, CoverOffer>>();
  const picks = new Map<string, Promise<string>>();
  const pickerSources = deps.pickerSources ?? deps.sources;
  const fetchPickedImage = deps.fetchPickedImage ?? deps.fetchImage;
  let uncheckedCursor: PageCursor | null = null;
  let upgradeCursor: PageCursor | null = null;

  const olderThan = (iso: string | null, ms: number) => iso === null || now().getTime() - Date.parse(iso) >= ms;

  function coverOf(imageId: string, upgrading: boolean): ResolvedCover {
    return { url: deps.publicUrlFor(imageId, "thumb"), fullUrl: deps.publicUrlFor(imageId, "file"), pending: false, upgrading };
  }

  function lookupDue(book: BookRow): boolean {
    if (book.cover_image_id) return book.cover_status === "low_res" && olderThan(book.cover_checked_at, RETRY_AFTER_MS);
    return book.cover_status !== "missing" || olderThan(book.cover_checked_at, RETRY_AFTER_MS);
  }

  const watermarked = (source: CoverSourceName | undefined, isbn: string | null) => source === "isbndb" && isPortugueseIsbn(isbn);

  function koboUpgradeWanted(book: BookRow): boolean {
    if (book.cover_status === "missing" || book.cover_status === "low_res") return true;
    if (book.cover_status !== "good" || !book.cover_image_id) return false;
    return watermarked(deps.repo.getImage(book.cover_image_id)?.source, book.isbn);
  }

  function recordKoboId(book: BookRow, imageId: string): boolean {
    return imageId !== "" && deps.repo.setKoboImageId(book.id, imageId);
  }

  function sourcesFor(lane: CoverPriority, book: BookRow): CoverSources {
    if (lane === "front" || lane === "normal") return { apple: NO_SOURCE, isbndb: deps.sources.isbndb, openlibrary: deps.sources.openlibrary };
    if (lane === "upgrade") return { apple: deps.sources.apple, isbndb: null, openlibrary: NO_SOURCE };
    if (!olderThan(book.apple_checked_at, RETRY_AFTER_MS)) return { ...deps.sources, apple: NO_SOURCE };
    return deps.sources;
  }

  function userSpend(userId: string): Spend {
    return () => {
      if (!deps.externalDetailsQuota.take(userId)) throw new DailyLimitError();
    };
  }

  function setManualCover(bookId: string, imageId: string, at: string) {
    deps.repo.setCover(bookId, { imageId, status: "manual", checkedAt: at });
    deps.repo.setUpgradeWanted(bookId, null);
    backoffUntil.delete(bookId);
  }

  function recordOffers(key: string, found: CoverCandidate[]) {
    const at = now().getTime();
    for (const [offerKey, entries] of offers) {
      for (const [url, offer] of entries) if (offer.expiresAt <= at) entries.delete(url);
      if (entries.size === 0) offers.delete(offerKey);
    }
    if (found.length === 0) return;
    const entries = offers.get(key) ?? new Map<string, CoverOffer>();
    for (const { source, url } of found) entries.set(url, { source, expiresAt: at + COVER_OFFER_TTL_MS });
    offers.set(key, entries);
  }

  function storedPick(book: BookRow, coverImageId: string): string {
    const row = deps.repo.getImage(coverImageId);
    if (!row || row.book_id !== book.id || (row.source_url !== null && deps.repo.listRejectedUrls(book.id).has(row.source_url))) throw new BookNotFoundError();
    return row.id;
  }

  async function offeredPick(userId: string, book: BookRow, url: string, at: string): Promise<string> {
    const offer = offers.get(`${userId}\n${book.id}`)?.get(url);
    if (!offer || offer.expiresAt <= now().getTime() || deps.repo.listRejectedUrls(book.id).has(url)) throw new CoverOfferExpiredError();
    const stored = deps.repo.listImages(book.id).find((row) => row.source_url === url);
    if (stored) return stored.id;
    const key = `${book.id}\n${url}`;
    const running = picks.get(key);
    if (running) return running;
    const download = (async () => {
      const image = await fetchPickedImage({ source: offer.source, url });
      if (!image || !isAcceptableCover(offer.source, image.width, image.height)) throw new UnusableCoverError();
      return storeCoverImage(deps, book.id, offer.source, url, image, at);
    })().finally(() => picks.delete(key));
    picks.set(key, download);
    return download;
  }

  function schedule(bookId: string, priority: CoverPriority = "normal") {
    if ((backoffUntil.get(bookId) ?? 0) > now().getTime()) return;
    deps.enqueue(bookId, priority);
  }

  function openLibraryThumb(coverId: number | null): string | null {
    return coverId === null ? null : `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`;
  }

  function summaryLink(book: BookRow): string {
    if (book.summary_source === "publisher") return book.publisher_url ?? "";
    if (book.summary_source === "bnp" || book.summary_source === "hardcover") return "";
    if (book.summary_source === "isbndb") return book.isbn ? `https://isbndb.com/book/${book.isbn}` : "";
    return book.source_url ?? "";
  }

  function workSummaryOf(book: BookRow): { summary: string; sourceUrl: string } | null {
    const work = deps.repo.getWorkSummary(book.id);
    if (!work?.summary || !work.olWorkKey) return null;
    if (hiddenSynopsisHashes(deps.repo, [work.summaryHash]).size > 0) return null;
    if (!summaryMatchesLanguage(work.summary, book.language ?? (isPortugueseIsbn(book.isbn) ? "pt" : null))) return null;
    return { summary: work.summary, sourceUrl: `https://openlibrary.org/works/${work.olWorkKey}` };
  }

  function detailsOf(book: BookRow): BookMetadata {
    const own = book.summary && hiddenSynopsisHashes(deps.repo, [book.summary_hash]).size === 0 ? book.summary : null;
    const fromWork = own ? null : workSummaryOf(book);
    return {
      summary: fromWork?.summary ?? own,
      rating: book.rating,
      ratingCount: book.rating_count,
      sourceUrl: fromWork?.sourceUrl ?? (own ? summaryLink(book) : book.source_url ?? ""),
      genres: JSON.parse(book.genres) as BookGenre[],
      pages: book.pages,
      publisher: book.publisher,
      year: book.year,
      translator: book.translator,
      summarySource: fromWork ? "openlibrary" : own ? book.summary_source : null
    };
  }

  function unsavedDetails(book: BookRow, partial: CatalogDetails): BookMetadata {
    const visible = (text: string | null | undefined) => (text && hiddenSynopsisHashes(deps.repo, [summaryHashOf(text)]).size === 0 ? text : null);
    const own = visible(partial.metadata.summary);
    const workKey = normalizeWorkKey(partial.workKey);
    const workSummary = own || workKey === null ? null : visible(partial.workSummary);
    const fromWork = workSummary && summaryMatchesLanguage(workSummary, book.language ?? (isPortugueseIsbn(book.isbn) ? "pt" : null)) ? { summary: workSummary, sourceUrl: `https://openlibrary.org/works/${workKey}` } : null;
    return {
      ...partial.metadata,
      summary: fromWork?.summary ?? own,
      sourceUrl: fromWork?.sourceUrl ?? partial.metadata.sourceUrl,
      summarySource: fromWork ? "openlibrary" : own ? partial.summarySource : null
    };
  }

  function toSearchResult(book: BookRow, workId: string | null): BookSearchResult {
    return {
      title: book.title,
      authors: book.author ? book.author.split(", ") : [],
      year: book.year ?? book.first_published_year,
      isbn: book.isbn,
      publisher: book.publisher,
      pages: book.pages,
      coverUrl: book.cover_image_id ? deps.publicUrlFor(book.cover_image_id, "thumb") : openLibraryThumb(book.ol_cover_id),
      genres: JSON.parse(book.genres) as BookGenre[],
      ...(workId ? { workId } : {})
    };
  }

  function withSeries(found: Found[]): BookSearchResult[] {
    const workIds = [...new Set(found.flatMap(({ result }) => (result.workId ? [result.workId] : [])))];
    const stories = deps.repo.bestSeriesOf(workIds);
    const collections = deps.repo.collectionsOf(found.flatMap(({ bookId, matched }) => (bookId && !matched ? [bookId] : [])));
    return found.map(({ result, bookId, matched }) => {
      const story = result.workId ? stories.get(result.workId) : undefined;
      const collection = matched ?? (bookId ? collections.get(bookId) : undefined);
      const asCollection: BookSeries | null = collection ? { ...collection, kind: "collection" } : null;
      const series = matched ? asCollection : story ? { ...story, kind: "series" as const } : asCollection;
      const edition = bookId ? { ...result, bookId } : result;
      return series ? { ...edition, series } : edition;
    });
  }

  function resultsOf(hits: Hit[]): BookSearchResult[] {
    return withSeries(hits.map(({ row, workId, matched }) => ({ result: toSearchResult(row, workId), bookId: row.id, matched })));
  }

  function withWorkIds(rows: BookRow[]): BookSearchResult[] {
    return resultsOf(canonicalHits(deps.repo, rows));
  }

  function searchCatalog(tokens: string[], byWork: boolean): BookSearchResult[] {
    return resultsOf(catalogHits(deps.repo, tokens, byWork));
  }

  async function nationalBibliographyBook(query: string, isbn: string, ownerId?: string): Promise<BookRow | null> {
    if (!deps.bnpLookup || !isPortugalIsbn(isbn) || !isValidIsbn(query)) return null;
    const held = deps.repo.findBookByKey(`isbn:${isbn}`);
    if (held?.created_by === "bnp") return held;
    if (!held && ownerId !== undefined && !deps.repo.takeCatalogRow(ownerId)) return null;
    try {
      return await deps.bnpLookup(isbn);
    } catch (error) {
      if (!(error instanceof SourceUnavailableError)) throw error;
      deps.warn({ isbn, source: error.source, error: error.message }, "bnp lookup unavailable");
      return null;
    }
  }

  function saveHits(hits: CatalogSearchHit[], ownerId?: string): BookSearchResult[] {
    const rows = saveCatalogHits({ repo: deps.repo, sharesArena: deps.sharesArena }, hits, now().toISOString(), ownerId);
    const saved = hits.map(({ result }, index) => {
      const book = rows[index] ?? null;
      return { result: book?.cover_image_id ? { ...result, coverUrl: deps.publicUrlFor(book.cover_image_id, "thumb") } : result, book };
    });
    const books = saved.flatMap(({ book }) => (book ? [book] : []));
    for (const book of books) if (!book.cover_image_id && lookupDue(book)) schedule(book.id);
    const canonical = deps.repo.canonicalWorkIds(workIdsOf(books));
    const found = withSeries(saved.map(({ result, book }) => ({
      result: book?.work_id ? { ...result, workId: canonical.get(book.work_id) ?? book.work_id } : result,
      bookId: book?.id ?? null
    })));
    return coveredFirst(found, ({ workId }) => workId ?? null, ({ coverUrl }) => coverUrl !== null, ({ title }) => title);
  }

  function existingEdition(lookup: BookLookup): BookRow {
    const identity = lookupIdentity(lookup);
    if (lookup.isbn?.trim() && !identity?.isbn) throw new BookNotFoundError();
    const book = identity ? (identity.isbn ? deps.repo.findBookByKey(identity.key) : findByIdentity(deps.repo, identity)) : undefined;
    if (!book) throw new BookNotFoundError();
    return book;
  }

  function workView(workId: string): WorkView {
    const view = deps.repo.getWorkView(workId);
    if (!view) throw new Error(`Work ${workId} is missing.`);
    return view;
  }

  function storeSubjects(bookId: string, details: CatalogDetails, at: string) {
    if (!details.subjects) return;
    const workId = deps.repo.getBook(bookId)?.work_id;
    const work = workId ? deps.repo.getWorkView(workId) : undefined;
    const key = normalizeWorkKey(details.workKey);
    if (work && key !== null && work.olWorkKey === key) deps.repo.replaceWorkSubjects(work.id, cleanWorkSubjects({ ...details.subjects, authors: [details.subjects.authors, work.author].flat() }).subjects, at);
  }

  let knownBnpQueriedAt = Number.NEGATIVE_INFINITY;

  async function lookupDetails(book: BookRow, catalog: BookCatalog, spend?: Spend) {
    const details = await catalog.fetchDetails({ isbn: book.isbn, title: book.title, author: book.author, language: book.language ?? (isPortugueseIsbn(book.isbn) ? "pt" : null), workKey: book.ol_work_key }, spend);
    const at = now().toISOString();
    if (details && (details.metadata.summary || details.workSummary || details.metadata.genres.length > 0 || details.metadata.rating !== null)) {
      deps.repo.saveDetails(book.id, details.metadata, details.sources, details.summarySource, at);
      deps.repo.setWorkKey(book.id, details.workKey);
      if (details.workSummary) deps.repo.setWorkSummary(book.id, details.workSummary);
      storeSeries(deps.repo, book.id, details, at);
      storeSubjects(book.id, details, at);
      return;
    }
    if (details) {
      deps.repo.mergeDetails(book.id, { ...details.metadata, summary: null }, null);
      deps.repo.setWorkKey(book.id, details.workKey);
      storeSeries(deps.repo, book.id, details, at);
      storeSubjects(book.id, details, at);
    }
    deps.repo.markDetailsMissing(book.id, at);
  }

  return {
    resolveCover(lookup, front = false, ownerId) {
      const book = findOrCreateBook(deps.repo, lookup, now().toISOString(), ownerId);
      if (!book) return lookupIdentity(lookup) ? { ...NO_COVER, upgrading: true } : NO_COVER;
      const due = lookupDue(book);
      if (due) schedule(book.id, front ? "front" : "normal");
      if (book.cover_image_id) return coverOf(book.cover_image_id, book.cover_upgrade_wanted_at !== null);
      const lent = siblingCoverImageIds(deps.repo, [book]).get(book.id);
      if (lent) return coverOf(lent, true);
      return due ? PENDING : NO_COVER;
    },

    enqueueCovers(lookups, ownerId) {
      for (const lookup of lookups) {
        const book = findOrCreateBook(deps.repo, lookup, now().toISOString(), ownerId);
        if (!book) continue;
        const recorded = recordKoboId(book, normalizeImageId(lookup.imageId));
        if (lookupDue(book)) {
          schedule(book.id);
        } else if (recorded && koboUpgradeWanted(book)) {
          deps.repo.setUpgradeWanted(book.id, now().toISOString());
          schedule(book.id, "upgrade");
        }
      }
    },

    recordKoboImageIds(lookups) {
      const marked = deps.repo.transaction(() => {
        const ids: string[] = [];
        for (const lookup of lookups) {
          const imageId = normalizeImageId(lookup.imageId);
          if (imageId === "") continue;
          const identity = lookupIdentity(lookup);
          const book = identity ? findExisting(deps.repo, identity, lookup.ownerId) : undefined;
          if (!book || !recordKoboId(book, imageId) || !koboUpgradeWanted(book)) continue;
          deps.repo.setUpgradeWanted(book.id, now().toISOString());
          ids.push(book.id);
        }
        return ids;
      });
      for (const id of marked) schedule(id, "upgrade");
    },

    enqueueUnchecked() {
      const unchecked = deps.repo.listUncheckedCoverIds(uncheckedCursor, COVER_ENQUEUE_BATCH);
      for (const id of unchecked.ids) schedule(id, "background");
      uncheckedCursor = unchecked.next;
      const upgrades = deps.repo.listUpgradeWantedIds(upgradeCursor, COVER_ENQUEUE_BATCH);
      for (const id of upgrades.ids) schedule(id, "upgrade");
      upgradeCursor = upgrades.next;
    },

    async processBook(bookId, lane) {
      const book = deps.repo.getBook(bookId);
      if (!book || book.cover_status === "manual") return;
      try {
        const sources = sourcesFor(lane, book);
        const outcome = await findBestCover({ isbn: book.isbn, title: book.title, author: book.author, koboImageId: book.kobo_image_id, isbnOnly: isbnOnlyFor(book) }, deps.repo.listRejectedUrls(bookId), sources, deps.fetchImage);
        const endedAtKobo = outcome.found?.candidate.source === "kobo" && outcome.found.image.width >= MIN_GOOD_WIDTH;
        if (sources.apple !== NO_SOURCE && !endedAtKobo && !outcome.failures.some((failure) => failure.source === "apple")) deps.repo.setAppleChecked(bookId, now().toISOString());
        for (const failure of outcome.failures.filter((failure) => !(failure instanceof SourcePausedError))) deps.warn({ bookId, source: failure.source, error: failure.message }, "cover source unavailable");

        const latest = deps.repo.getBook(bookId);
        if (!latest || latest.cover_image_id !== book.cover_image_id || latest.cover_status !== book.cover_status) return;
        const current = latest.cover_image_id ? deps.repo.getImage(latest.cover_image_id) : undefined;
        const at = now().toISOString();
        let imageId = latest.cover_image_id;
        let width = current?.width ?? 0;
        let source = current?.source;
        const found = outcome.found;
        const replacesWatermark = lane === "upgrade" && found !== null && found.image.width >= MIN_GOOD_WIDTH && watermarked(source, book.isbn);
        if (found && (found.image.width > width || replacesWatermark)) {
          const stored = deps.repo.listImages(bookId).find((row) => row.source_url === found.candidate.url && row.width === found.image.width && row.height === found.image.height);
          imageId = stored?.id ?? await storeCoverImage(deps, bookId, found.candidate.source, found.candidate.url, found.image, at);
          width = found.image.width;
          source = found.candidate.source;
        }
        const status: CoverStatus = imageId === null ? "missing" : width >= MIN_GOOD_WIDTH ? "good" : "low_res";

        if (outcome.complete) {
          backoffUntil.delete(bookId);
          if (!deps.repo.setCoverIf(bookId, latest.cover_image_id, { imageId, status, checkedAt: at })) return;
          if (lane === "upgrade") {
            deps.repo.setUpgradeWanted(bookId, null);
          } else if (lane !== "background" || latest.kobo_image_id !== book.kobo_image_id) {
            const wanted = status !== "good" || watermarked(source, book.isbn);
            deps.repo.setUpgradeWanted(bookId, wanted ? at : null);
            if (wanted) schedule(bookId, "upgrade");
          }
          return;
        }
        backoffUntil.set(bookId, Math.max(now().getTime() + UNAVAILABLE_BACKOFF_MS, ...outcome.failures.map((failure) => failure.retryAt ?? 0)));
        if (imageId !== latest.cover_image_id) deps.repo.setCoverIf(bookId, latest.cover_image_id, { imageId, status, checkedAt: latest.cover_checked_at });
      } catch (error) {
        backoffUntil.set(bookId, now().getTime() + UNAVAILABLE_BACKOFF_MS);
        throw error;
      }
    },

    async getDetails(lookup, ownerId) {
      const book = findOrCreateBook(deps.repo, lookup, now().toISOString(), ownerId);
      if (!book) {
        if (lookupIdentity(lookup)) throw new DailyLimitError();
        return null;
      }
      if (book.details_status === "found") return detailsOf(book);
      if (book.details_status === "missing" && !olderThan(book.details_checked_at, RETRY_AFTER_MS)) return book.summary ? detailsOf(book) : null;
      try {
        await lookupDetails(book, deps.catalog, ownerId === undefined ? undefined : userSpend(ownerId));
      } catch (error) {
        if (error instanceof DailyLimitError) {
          const stored = book.summary ? detailsOf(book) : null;
          if (stored && stored.genres.length > 0) return stored;
          if (error.partial && error.partial.metadata.genres.length > 0) return unsavedDetails(book, error.partial);
          throw error;
        }
        if (error instanceof SourceUnavailableError && book.summary) {
          const stored = detailsOf(book);
          if (stored.genres.length > 0) return stored;
        }
        throw error;
      }
      const latest = deps.repo.getBook(book.id) ?? book;
      deps.onDetailsChecked?.(latest);
      return latest.details_status === "found" || latest.summary ? detailsOf(latest) : null;
    },

    async backfillDetails(limit, signal) {
      const held = deps.heldWorkIds
        ? deps.repo.listHeldBnpDetailIds([...new Set(deps.repo.canonicalWorkIds(deps.heldWorkIds()).values())], limit)
        : [];
      let known: string[] = [];
      if (held.length < limit && now().getTime() - knownBnpQueriedAt >= KNOWN_BNP_INTERVAL_MS) {
        knownBnpQueriedAt = now().getTime();
        known = deps.repo.listKnownBnpDetailIds(limit - held.length);
      }
      const front = [...new Set([...held, ...known])];
      const queue = front.length < limit ? deps.repo.listUncheckedDetailIds(limit - front.length) : [];
      for (const id of [...front, ...queue]) {
        if (signal?.aborted) return null;
        const book = deps.repo.getBook(id);
        if (!book || book.details_status !== null) continue;
        try {
          await lookupDetails(book, deps.backgroundCatalog);
          const latest = deps.repo.getBook(id);
          if (latest) deps.onDetailsChecked?.(latest);
        } catch (error) {
          if (error instanceof SourcePausedError) return error.retryAt;
          if (!(error instanceof SourceUnavailableError)) throw error;
          deps.repo.markDetailsAttempted(id, now().toISOString());
          deps.warn({ bookId: id, source: error.source, error: error.message }, "details source unavailable");
        }
      }
      return null;
    },

    async backfillWorkKeys(limit, signal) {
      const recheckBefore = new Date(now().getTime() - WORK_RECHECK_MS).toISOString();
      for (const id of deps.repo.listWorkLookupIds(limit, recheckBefore)) {
        if (signal?.aborted) return null;
        const book = deps.repo.getBook(id);
        if (!book?.isbn || book.ol_work_key) continue;
        try {
          const record = await deps.editionRecords.fetchEditionRecord(book.isbn);
          if (record?.workKey) {
            deps.repo.setWorkKey(id, record.workKey);
            const language = editionLanguage(record.languages, book.isbn);
            if (language) deps.repo.replaceLanguage(id, language);
          }
          if (record) storeSeries(deps.repo, id, { editionSeries: record.series }, now().toISOString());
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          if (error.retryAt !== undefined) return error.retryAt;
          if (error.status === 429) return now().getTime() + UNAVAILABLE_BACKOFF_MS;
          deps.warn({ bookId: id, source: error.source, error: error.message }, "work key source unavailable");
        }
        deps.repo.markWorkChecked(id, now().toISOString());
      }
      return null;
    },

    async backfillEditionYears(limit, signal) {
      const recheckBefore = new Date(now().getTime() - WORK_RECHECK_MS).toISOString();
      for (const id of deps.repo.listEditionYearIds(limit, recheckBefore)) {
        if (signal?.aborted) return null;
        const book = deps.repo.getBook(id);
        if (!book?.isbn) continue;
        try {
          const record = await deps.editionRecords.fetchEditionRecord(book.isbn);
          deps.repo.setEditionYear(id, record?.year ?? null, now().toISOString());
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          if (error.retryAt !== undefined) return error.retryAt;
          if (error.status === 429) return now().getTime() + UNAVAILABLE_BACKOFF_MS;
          deps.warn({ bookId: id, source: error.source, error: error.message }, "edition year source unavailable");
          deps.repo.setEditionYear(id, null, now().toISOString());
        }
      }
      return null;
    },

    async fillCoverColors(limit) {
      const ids = deps.repo.listPendingColorImageIds(limit);
      for (const id of ids) {
        const thumb = isObjectKey(`covers/${id}-thumb.${COVER_EXTENSION}`) ? await deps.blobs.read(`${id}-thumb`, COVER_EXTENSION) : null;
        deps.repo.setImageColor(id, (thumb && await coverColor(thumb)) ?? "");
      }
      return ids.length;
    },

    search(query, options = {}) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      if (looksLikeIsbnQuery(trimmed)) {
        const saved = deps.repo.findBookByKey(`isbn:${canonicalIsbn(trimmed)}`);
        return saved && deps.repo.isSearchable(saved.id) ? withWorkIds([saved]) : [];
      }
      const tokens = searchTokens(trimmed);
      if (tokens.length === 0) return [];
      return searchCatalog(tokens, options.byWork === true);
    },

    async searchExternal(query, ownerId) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      if (looksLikeIsbnQuery(trimmed)) {
        const isbn = canonicalIsbn(trimmed);
        const national = await nationalBibliographyBook(trimmed, isbn, ownerId);
        return national ? withWorkIds([national]) : saveHits(await deps.catalog.search({ isbn }), ownerId);
      }
      if (searchTokens(trimmed).length === 0) return [];
      return saveHits(await deps.catalog.search({ text: trimmed }), ownerId);
    },

    isAdmin(userId) {
      return deps.isAdmin(userId);
    },

    rejectCover(lookup) {
      const identity = lookupIdentity(lookup);
      const book = identity ? findByIdentity(deps.repo, identity) : undefined;
      if (!book) throw new BookNotFoundError();
      const imageId = book.cover_image_id ?? siblingCoverImageIds(deps.repo, [book]).get(book.id);
      const image = imageId ? deps.repo.getImage(imageId) : undefined;
      if (image?.source_url) deps.repo.addRejection(book.id, image.source_url, now().toISOString());
      deps.repo.setCover(book.id, { imageId: null, status: null, checkedAt: null });
      backoffUntil.delete(book.id);
      deps.enqueue(book.id, "front");
      return { url: null, fullUrl: null, pending: true, upgrading: false };
    },

    mergeWorks(from, into) {
      const source = existingEdition(from);
      const target = existingEdition(into);
      if (!source.work_id || !target.work_id) throw new WorkMergeError("That edition has no work yet.");
      return workView(deps.repo.mergeWorks(source.work_id, target.work_id));
    },

    detachEdition(edition) {
      return workView(deps.repo.detachEdition(existingEdition(edition).id, now().toISOString()));
    },

    async uploadCover(lookup, bytes) {
      if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new FileTooLargeError(MAX_UPLOAD_BYTES);
      if (!lookupIdentity(lookup)) throw new BookNotFoundError();
      const image = await encodeCover(bytes);
      if (!image) throw new InvalidImageError();
      const book = findOrCreateBook(deps.repo, lookup, now().toISOString());
      if (!book) throw new BookNotFoundError();
      const at = now().toISOString();
      const imageId = await storeCoverImage(deps, book.id, "upload", null, image, at);
      setManualCover(book.id, imageId, at);
      return coverOf(imageId, false);
    },

    async listCoverCandidates(userId, lookup, from) {
      const book = findOrCreateBook(deps.repo, lookup, now().toISOString(), userId);
      if (!book) throw new BookNotFoundError();
      const rejected = deps.repo.listRejectedUrls(book.id);
      const stored = deps.repo.listImages(book.id).filter((row) => row.source_url === null || !rejected.has(row.source_url));
      const seen = new Set(stored.flatMap((row) => (row.source_url === null ? [] : [row.source_url])));
      const sources: CoverSources = from === "quick"
        ? { ...pickerSources, apple: NO_SOURCE, isbndb: pickerSources.isbndb && withSpend(pickerSources.isbndb, userSpend(userId)) }
        : { apple: pickerSources.apple, isbndb: null, openlibrary: NO_SOURCE };
      const steps = coverSteps({ isbn: book.isbn, title: book.title, author: book.author, koboImageId: from === "quick" ? book.kobo_image_id : null, isbnOnly: isbnOnlyFor(book) }, sources);
      const found: CoverCandidate[] = [];
      const unavailable: string[] = [];
      for (const step of steps) {
        let result: CoverCandidate[];
        try {
          result = await step();
        } catch (error) {
          if (!(error instanceof SourceUnavailableError)) throw error;
          if (!unavailable.includes(error.source)) unavailable.push(error.source);
          continue;
        }
        for (const candidate of offerable(result, rejected)) {
          if (seen.has(candidate.url)) continue;
          seen.add(candidate.url);
          found.push(candidate);
        }
      }
      recordOffers(`${userId}\n${book.id}`, found);
      const storedViews: CoverCandidateView[] = from === "quick"
        ? stored.map((row) => ({ source: row.source, url: deps.publicUrlFor(row.id, "thumb"), fullUrl: deps.publicUrlFor(row.id, "file"), coverImageId: row.id, width: row.width, height: row.height }))
        : [];
      const foundViews = found.map(({ source, url }): CoverCandidateView => ({ source, url, fullUrl: url, coverImageId: null, width: null, height: null }));
      return { candidates: [...storedViews, ...foundViews], unavailable };
    },

    async pickCover(userId, lookup, choice, everyone) {
      const identity = lookupIdentity(lookup);
      const book = identity ? findByIdentity(deps.repo, identity) : undefined;
      if (!book) throw new BookNotFoundError();
      const at = now().toISOString();
      const imageId = "coverImageId" in choice ? storedPick(book, choice.coverImageId) : await offeredPick(userId, book, choice.url, at);
      if (everyone) setManualCover(book.id, imageId, at);
      return coverOf(imageId, false);
    }
  };
}
