import type { BookMetadata, BookSearchResult, CatalogBookMetadata, WorkAward } from "@scripta/shared";
import type { KeyedWork } from "./duplicateWorks.js";
import type { SynopsisJudgment, SynopsisKind } from "./synopsis.js";
import type { CollectionSource, SeriesEntry, SeriesMatch, SeriesSource } from "./series.js";
import type { WorkSignals } from "./searchRank.js";
import type { OriginalClaim } from "./translation.js";
import type { Spend } from "../typesafe.js";
import type { RawWorkSubjects, WorkSubjects } from "./workSubjects.js";
import type { BookRow, CastRows, CoverImageRow, CoverSourceName, CoverStatus, DataSource, GenreEvidence, GenresSource, JevRejection, JevTask, LossyBook, MergeSource, MojibakeApplied, NewBook, RowRepair, SummarySource, WorkMatchJudgment, WorkPageRows, WorkView } from "./types.js";

export type MergeableDetails = Pick<BookMetadata, "summary" | "pages" | "year" | "publisher" | "translator">;

export interface CoverBlobStore {
  save(id: string, extension: string, bytes: Buffer): Promise<void>;
}

export interface CoverBlobReader {
  read(id: string, extension: string): Promise<Buffer | null>;
}

export interface PageCursor { at: string; row: number }
export interface IdPage { ids: string[]; next: PageCursor | null }

export interface RecentAward {
  prize: string;
  year: number;
  announcedAt: string;
  winnerWorkIds: string[];
  nomineeWorkIds: string[];
  honoree: string | null;
}

export interface WorkMerges {
  mergeWorks(fromId: string, intoId: string, at?: string): string;
  mergeDuplicateWork(fromId: string, intoId: string, at: string): string;
  addWorkAlias(key: string, intoId: string, at: string): void;
  mergeTranslation(fromId: string, intoId: string, source: "code" | "jev" | "manual", confidence: number | null, at: string): string;
  undoMerge(fromId: string, at: string): { into: string; editions: number };
  groupTitleKeys(keys: string[], limit: number, at?: string, skip?: (from: string, into: string) => boolean): number;
  undoneMergeAmong(workIds: string[]): boolean;
  activeMerges(source: MergeSource): Array<{ id: number; fromWork: string; intoWork: string; movedBookIds: string[]; mergedAt: string; confidence: number | null }>;
  groupableTitleKeys(after: string, limit: number): string[];
  keyedWorksWithTitleKeys(keys: string[]): KeyedWork[];
  isSeriesName(nameKey: string): boolean;
}

export interface BooksRepository extends WorkMerges {
  transaction<T>(write: () => T): T;
  findBookByKey(key: string): BookRow | undefined;
  findBooksByKeys(keys: string[]): Map<string, BookRow>;
  getBook(id: string): BookRow | undefined;
  createBook(input: NewBook, keys: string[], createdAt: string): BookRow;
  addKey(key: string, bookId: string): void;
  fillIdentity(id: string, title: string, author: string): void;
  listBlankTitled(): Array<{ id: string; publisher_url: string }>;
  makeSearchable(id: string): void;
  isSearchable(id: string): boolean;
  getImage(id: string): CoverImageRow | undefined;
  listImages(bookId: string): CoverImageRow[];
  insertImage(row: CoverImageRow): void;
  listPendingColorImageIds(limit: number): string[];
  setImageColor(id: string, color: string): void;
  setCover(bookId: string, cover: { imageId: string | null; status: CoverStatus | null; checkedAt: string | null }): void;
  setCoverIf(bookId: string, expectedImageId: string | null, cover: { imageId: string | null; status: CoverStatus | null; checkedAt: string | null }): boolean;
  addRejection(bookId: string, sourceUrl: string, createdAt: string): void;
  listRejectedUrls(bookId: string): Set<string>;
  saveDetails(bookId: string, details: CatalogBookMetadata, sources: DataSource[], summarySource: DataSource | null, checkedAt: string): void;
  mergeDetails(bookId: string, details: MergeableDetails, summarySource: SummarySource | null): void;
  markDetailsMissing(bookId: string, checkedAt: string): void;
  markDetailsAttempted(bookId: string, checkedAt: string): void;
  searchBooks(tokens: string[], limit: number): Array<BookRow & { search_score: number }>;
  listUncheckedCoverIds(after: PageCursor | null, limit: number): IdPage;
  listUncheckedDetailIds(limit: number): string[];
  listHeldBnpDetailIds(workIds: string[], limit: number): string[];
  fillSubjectGenres(bookId: string, genres: string[]): void;
  confirmWithSource(bookId: string, source: DataSource): void;
  getHarvestCursor(feed: string): string | null;
  setHarvestCursor(feed: string, through: string): void;
  setUpgradeWanted(bookId: string, at: string | null): void;
  setAppleChecked(bookId: string, at: string): void;
  setKoboImageId(bookId: string, imageId: string): boolean;
  setWorkKey(id: string, key: string | null | undefined): void;
  assignMissingWorks(limit: number): number;
  fillTitleKeys(limit: number): number;
  listWorkLookupIds(limit: number, recheckBefore: string): string[];
  markWorkChecked(id: string, at: string): void;
  listEditionYearIds(limit: number, recheckBefore: string): string[];
  setEditionYear(id: string, year: number | null, checkedAt: string): void;
  fillFirstPublishedYear(id: string, year: number): void;
  replaceLanguage(id: string, tag: string): void;
  detachEdition(bookId: string, at: string): string;
  getWorkView(id: string): WorkView | undefined;
  workPageRows(id: string): WorkPageRows | undefined;
  assignWork(bookId: string): string;
  setWorkSummary(bookId: string, summary: string): void;
  getWorkSummary(bookId: string): { summary: string | null; olWorkKey: string | null; summaryHash: string | null } | undefined;
  canonicalWorkIds(ids: string[]): Map<string, string>;
  worksNeedingGenreJudgment(workIds: string[], limit: number, rejectionLimit: number): string[];
  saveGenreJudgment(judgment: { workId: string; model: string; genre: string | null; confidence: number; askedAt: string }): void;
  genreJudgments(workIds: string[]): Map<string, { model: string; genre: string | null; confidence: number }>;
  applyGenreJudgment(workId: string, saveLine: number): void;
  deleteGenreJudgment(workId: string): void;
  recordGenreRejection(rejection: { workId: string; status: number | null; reason: string; at: string }): void;
  clearGenreRejection(workId: string): void;
  genreRejections(workIds: string[]): Map<string, { status: number | null; reason: string; attempts: number; lastAt: string }>;
  workCoverImageIds(workIds: string[]): Map<string, string>;
  genreEvidence(workId: string): GenreEvidence | undefined;
  setManualGenres(workId: string, genres: string[]): number;
  aliasesOf(workIds: string[]): string[];
  editionGenres(workIds: string[]): Array<{ work_id: string; genres: string; genres_source: GenresSource | null; genres_confidence: number | null }>;
  spendTypesafe(day: string, source: string, limit: number): boolean;
  takeCatalogRow(userId: string): boolean;
  deleteUserData(userId: string): void;
  typesafeUsage(day: string, source: string): number;
  synopsisJudgments(hashes: string[]): Map<string, SynopsisJudgment>;
  saveSynopsisJudgment(hash: string, judgment: SynopsisJudgment): void;
  jevRejections(task: JevTask, subjects: string[]): Map<string, JevRejection>;
  recordJevRejection(rejection: { task: JevTask; subject: string; status: number | null; reason: string; at: string }): void;
  clearJevRejection(task: JevTask, subject: string): void;
  synopsesNeedingJudgment(workIds: string[], limit: number, rejectionLimit: number): string[];
  worksNeedingSynopsisJudgment(workIds: string[], limit: number, rejectionLimit: number): string[];
  synopsisText(hash: string): { text: string; title: string; author: string } | undefined;
  synopsisBacklog(rejectionLimit: number): Array<{ hash: string; workId: string | null; source: string | null; createdAt: string }>;
  flaggedSynopses(reviewBelow: number): Array<{ hash: string; model: string; usable: number; kind: SynopsisKind }>;
  synopsisCarriers(hashes: string[]): Array<{ hash: string; workId: string | null; title: string; author: string; coverImageId: string | null; source: string | null; text: string; isEdition: boolean }>;
  synopsisTexts(): Array<{ hash: string; source: string; title: string; author: string; text: string }>;
  fillOriginalTitle(bookId: string, title: string): void;
  fillOriginalTitlesFromSummaries(workId?: string): number;
  workMatchJudgments(workIds: string[]): Map<string, WorkMatchJudgment>;
  saveWorkMatchJudgment(workId: string, judgment: WorkMatchJudgment): void;
  portugueseWorksNeedingMatch(workIds: string[] | null, limit: number, rejectionLimit: number, recheckBefore: string | null): string[];
  translationEvidence(workId: string): { workId: string; workAuthor: string; editions: Array<{ title: string; author: string; publisher: string | null; summary: string | null; originalTitle: string | null }> } | undefined;
  originalTitleClaims(): OriginalClaim[];
  originalClaimsOf(key: string): OriginalClaim[];
  originalKeysOf(wholeKey: string): string[];
  originalArrivals(limit: number): string[];
  dropOriginalArrival(titleKey: string): void;
  editionsOf(workIds: string[]): Array<{ id: string; workId: string; title: string; author: string; language: string | null; isbn: string | null; originalTitle: string | null; hasCover: boolean }>;
  titleCandidates(pattern: string): Array<{ id: string; title: string }>;
  authorCandidates(pattern: string): string[];
  matchCandidates(workIds: string[]): Array<{ id: string; title: string; author: string; year: number | null; editions: number; languages: string[] }>;
  translationReviewRows(mergeAt: number, reviewAt: number): Array<{ workId: string; intoWorkId: string; model: string; confidence: number | null; mergedAt: string | null; group: "possible" | "blocked" | "merged" }>;
  translationReviewWorks(workIds: string[]): Map<string, { title: string; author: string; coverImageId: string | null; originalTitle: string | null; synopsis: string | null }>;
  portugueseWorksWithEvidence(): string[];
  workIdsByWorkKeys(keys: string[]): Map<string, string>;
  listPublisherUrls(): Array<{ work_id: string | null; publisher_url: string }>;
  fillSourceGenres(workId: string, genres: string[]): number;
  genreBacklogWorks(limit: number, minSynopsis: number, rejectionLimit: number): string[];
  jevJudgedWorkIds(): string[];
  countEmptyGenreEditions(workId: string): number;
  setLanguage(id: string, tag: string | null): void;
  setPublisherUrl(id: string, url: string): void;
  listUpgradeWantedIds(after: PageCursor | null, limit: number): IdPage;
  listRetitleWanted(limit: number): LossyBook[];
  clearRetitleWanted(id: string): void;
  applyTitleRepairs(plan: { books: RowRepair[]; works: RowRepair[] }): MojibakeApplied;
  addWorkSeries(workId: string, entries: SeriesEntry[], source: SeriesSource, at: string): number;
  hasWorkSeries(workId: string, source: SeriesSource): boolean;
  isbnPage(afterRowid: number, limit: number): Array<{ rowid: number; id: string; isbn: string; workId: string | null; language: string | null; hasSummary: boolean }>;
  bnpPublisherBooks(): Array<{ id: string; title: string; publisher: string; isbn: string | null }>;
  bookHolds(bookIds: string[]): Array<{ id: string; workIds: string[]; keys: string[] }>;
  removeBooks(bookIds: string[]): { books: number; works: number; coverImageIds: string[] };
  removeSeriesNames(nameKeys: string[], source: SeriesSource): { rows: number; searchRows: number };
  removeWorkSeries(workId: string, nameKey: string, source: SeriesSource): number;
  addBookCollection(bookId: string, entry: SeriesEntry, source: CollectionSource, at: string): boolean;
  seriesMemberKind(nameKey: string, workId: string): "series" | "collection" | null;
  seriesPositionsOf(workId: string): Array<{ nameKey: string; position: string | null }>;
  bestSeriesOf(workIds: string[]): Map<string, SeriesEntry>;
  seriesOf(workIds: string[]): Map<string, SeriesEntry & { nameKey: string }>;
  seriesMembers(nameKey: string): Array<{ workId: string; position: string | null }>;
  authorWorks(authorKey: string, limit: number): string[];
  workCards(workIds: string[]): Array<{ id: string; title: string; author: string; cover_image_id: string | null; cover_color: string | null }>;
  awardWinners(): Array<{ work_id: string; prize: string; year: number }>;
  ratedWorks(minCount: number): Array<{ work_id: string; rating: number; rating_count: number }>;
  castRows(workId: string): CastRows | undefined;
  collectionsOf(bookIds: string[]): Map<string, SeriesEntry>;
  searchSeries(tokens: string[]): { workIds: string[]; matches: SeriesMatch[] };
  workSignals(workIds: string[]): Map<string, WorkSignals>;
  setWikipediaSites(rows: Array<{ olWorkKey: string; sites: number }>): number;
  searchCollectionBooks(tokens: string[], limit: number): Array<{ bookId: string } & SeriesEntry>;
  addWorkAward(row: { workId: string; prize: string; year: number; won: boolean; honoree: string | null }, at: string): boolean;
  awardsOf(workIds: string[]): Map<string, WorkAward[]>;
  recentAwards(year: number, since: string): RecentAward[];
  replaceWorkSubjects(workId: string, subjects: WorkSubjects, at: string): void;
  charactersOf(workIds: string[]): Map<string, string[]>;
  worksWithOpenLibraryKey(): Array<{ rowid: number; id: string; olWorkKey: string; author: string }>;
}

export interface CoverCandidate {
  source: Exclude<CoverSourceName, "upload" | "publisher">;
  url: string;
}

export interface TitledCandidate extends CoverCandidate {
  title: string;
  authors: string[];
}

export interface CoverSource {
  byIsbn(isbn: string, spend?: Spend): Promise<CoverCandidate[]>;
  byTitle(title: string, author: string, accept: (candidate: TitledCandidate) => boolean, isbn?: string | null, spend?: Spend): Promise<CoverCandidate[]>;
}

export interface CatalogSearchHit {
  result: BookSearchResult;
  olCoverId: number | null;
  workKey?: string | null;
  subjectSeries?: SeriesEntry[];
  source: DataSource;
}

export interface CatalogDetails {
  metadata: CatalogBookMetadata;
  sources: DataSource[];
  summarySource: DataSource | null;
  workKey?: string | null;
  workSummary?: string | null;
  editionSeries?: SeriesEntry[];
  subjectSeries?: SeriesEntry[];
  subjects?: RawWorkSubjects;
}

export interface BookCatalog {
  fetchDetails(lookup: { isbn: string | null; title: string; author: string; language?: string | null }, spend?: Spend): Promise<CatalogDetails | null>;
  search(query: { isbn: string } | { text: string }): Promise<CatalogSearchHit[]>;
}

export interface EditionRecord {
  title: string;
  workKey: string | null;
  languages: string[];
  series?: SeriesEntry[];
  year?: number;
}

export interface EditionRecordSource {
  fetchEditionRecord(isbn: string): Promise<EditionRecord | null>;
}
