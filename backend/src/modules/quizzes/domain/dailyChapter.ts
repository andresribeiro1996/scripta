import type { BackendKey } from "../../../i18n/index.js";
import type { DailyChapterBook, DailyChapterEdition, DailyChapterQuestion, ReaderProfile } from "@scripta/shared";
import type { PlayRow } from "./types.js";

export interface DailyChapterSnapshotQuestion extends DailyChapterQuestion { book: DailyChapterBook }
export interface StoredDailyChapter extends DailyChapterEdition { snapshot: DailyChapterSnapshotQuestion[] | null; rerunOf?: string }

export interface DailyChapterRepository {
  books(): DailyChapterBook[];
  questions(): DailyChapterQuestion[];
  editions(): StoredDailyChapter[];
  edition(id: string): StoredDailyChapter | undefined;
  saveBook(book: DailyChapterBook): void;
  saveQuestion(question: DailyChapterQuestion): void;
  saveEdition(edition: StoredDailyChapter): boolean;
  insertRerun(edition: StoredDailyChapter): boolean;
  publish(id: string, snapshot: DailyChapterSnapshotQuestion[], at: string): boolean;
  importDrafts(books: DailyChapterBook[], questions: DailyChapterQuestion[], editions: StoredDailyChapter[]): void;
  plays(playerId: string): PlayRow[];
  editionPlays(editionIds: string[], voterIds?: string[]): PlayRow[];
  missRates(editionIds: string[]): Array<{ quiz_id: string; question_id: string; wrong: number; total: number }>;
  claimGuest(guestKey: string, userId: string): void;
}

export interface DailyChapterPeople {
  followees(userId: string): string[];
  published(userIds: string[]): Set<string>;
  profiles(userIds: string[]): Map<string, ReaderProfile>;
  visibleSupporters(userIds: string[]): Set<string>;
}

export const NO_DAILY_PEOPLE: DailyChapterPeople = { followees: () => [], published: () => new Set(), profiles: () => new Map(), visibleSupporters: () => new Set() };

export class DailyChapterError extends Error {
  constructor(public readonly status: number, message: string, public readonly key?: BackendKey) { super(message); }
}
