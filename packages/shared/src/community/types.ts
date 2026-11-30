import type { PublicReaderCard } from "../library/readerIdentity.js";
import type { IdentityKey } from "../readerCards/index.js";
import type { ReaderProfile } from "../murals/murals.js";
import type { MuralPublicPayload } from "../public/types.js";
import type { QuizPreview } from "../quizzes/types.js";

export type CommunityAuthor = ReaderProfile & { userId: string; unavailable?: boolean; readerGlyph?: IdentityKey; supporter?: true };

export interface ActivityEngagement { likes: number; comments: number; liked: boolean }
export interface RankingTierPreview { label: string; color: string; books: Array<{ title: string; coverUrl: string | null }> }
export interface ActivityComment { id: string; author: CommunityAuthor; text: string; createdAt: string; own: boolean }
export type SavedContentRef = { kind: ParticipationGameKind; id: string } | { kind: "mural"; id: string; ownerId: string };

export interface FollowState {
  following: boolean;
  followerCount: number;
  followingCount: number;
}

export interface TierlistSummary {
  kind: "tierlist";
  id: string;
  voteCode: string;
  name: string;
  poolSize: number;
  ballotCount: number;
  votingOpen: boolean;
  promotedAt: string | null;
  covers: string[];
  viewerVoted?: boolean;
  subject?: { kind: "characters"; label: string };
}

export interface TournamentSummary {
  kind: "tournament";
  id: string;
  name: string;
  bracketSize: number;
  status: "active" | "completed";
  bookCount: number;
  covers: string[];
  viewerVoted?: boolean;
  subject?: { kind: "characters"; label: string };
  currentRound?: number;
  championCover?: string;
  voterCount?: number;
}

export interface QuizSummary {
  kind: "quiz";
  id: string;
  voteCode: string;
  name: string;
  questionCount: number;
  playCount: number;
  playOpen: boolean;
  covers: string[];
  preview?: QuizPreview;
  viewerVoted?: boolean;
}

export type PublishedContent = TierlistSummary | TournamentSummary | QuizSummary;

export type CommunityEventType = "tierlist_published" | "tournament_published" | "quiz_published";

export type DiscoverType = "all" | "tierlist" | "tournament" | "quiz";

export interface FeedItem {
  id: string;
  actor: CommunityAuthor;
  type: CommunityEventType;
  content: PublishedContent;
  createdAt: string;
}

export interface DiscoverItem {
  author: CommunityAuthor;
  content: PublishedContent;
}

export interface PersonResult {
  user: CommunityAuthor;
  followerCount: number;
  viewerFollows?: boolean;
  private: boolean;
}

export interface SharedBook {
  title: string;
  author: string;
  coverUrl: string | null;
}

export interface SuggestedReader extends PersonResult {
  sharedCount: number;
  sharedBooks: SharedBook[];
  readerCard?: PublicReaderCard;
  mural?: MuralPublicPayload | null;
}

export interface PublishedProfile {
  user: CommunityAuthor;
  publishedAt: string | null;
  followerCount: number;
  followingCount: number;
  viewerFollows?: boolean;
}

export interface PublishProfileInput {
  muralId?: string;
  shareReading?: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type ActivityEventType =
  | CommunityEventType
  | "book_added"
  | "book_started"
  | "book_finished"
  | "following"
  | "mural_published"
  | "voted_on";

export interface ActivityItem {
  id: string;
  type: ActivityEventType;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type FeedCategory = "publications" | "reading" | "votes" | "follows";

export interface FeedSettings {
  publications: boolean;
  reading: boolean;
  votes: boolean;
  follows: boolean;
  readerGlyph?: boolean;
  supporterMark?: boolean;
}

export interface CardShare {
  shareToken: string | null;
  shareUrl: string | null;
}

export interface LiveCardShare {
  shareToken: string;
  shareUrl: string;
}

export interface OwnProfile {
  muralId: string | null;
  published: boolean;
  feedSettings: FeedSettings;
}

export interface BookRecommendationInput {
  title: string;
  author: string;
  isbn?: string | null;
  coverUrl?: string | null;
  readStatus: 0 | 1 | 2;
  preserveExisting?: boolean;
  day?: string;
}

export type ParticipationGameKind = "tierlist" | "tournament" | "quiz";

export interface GameParticipation {
  id: string;
  name: string;
  covers: string[];
  participantCount: number;
  latestAt: string;
  recent: Array<{ userId: string; at: string }>;
}

export interface CommunityProfileView {
  private: boolean;
  profile: PublishedProfile;
  mural: MuralPublicPayload | null;
  readerCard?: PublicReaderCard;
  published: { tierlists: TierlistSummary[]; tournaments: TournamentSummary[]; quizzes: QuizSummary[] };
  feedSettings?: FeedSettings;
}
