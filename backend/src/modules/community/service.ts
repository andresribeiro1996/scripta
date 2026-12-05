import { randomUUID } from "node:crypto";
import type { Locale } from "@scripta/shared/i18n";
import { normalizeWords, type IdentityKey, type PublicReaderCard, type ReaderProfile, type SharedReaderCardPayload } from "@scripta/shared";
import { categoryFor, contentDetail, contentTarget, decodeCursor, encodeCursor, parseRankingPreview, DEFAULT_FEED_SETTINGS } from "@scripta/shared/community";
import type { BlockedUser } from "@scripta/shared/moderation";
import type { ActivityEventType, ActivityItem, CardShare, LiveCardShare, CommunityAuthor, CommunityProfileView, CommunityEventType, DiscoverItem, DiscoverType, FeedSettings, FollowState, OwnProfile, Page, PersonResult, PublishProfileInput, PublishedContent, RankingTierPreview, SavedContentRef, SharedBook, SuggestedReader } from "@scripta/shared/community";
import type { CompletionItem, DashboardFeedPage, DigestItem, ParticipationItem } from "@scripta/shared/dashboard";
import type { MuralsPublicApi } from "../murals/index.js";
import { currentTrace } from "../../trace.js";
import { FollowLimitError, InvalidCursorError, MuralNotOwnedError, NotFollowingError, ProfileNotFoundError, SelfBlockError, SelfFollowError, UsernameRequiredError } from "./domain/errors.js";
import { ACTIVITY_EVENT_TYPES, ARCHIVE_BATCH, BACKFILL_BATCH, BOOK_EVENTS_PER_DAY, BOOK_EVENTS_WINDOW_MS, DIGEST_EVENT_TYPES, FEED_EVENT_TYPES, FEED_WINDOW_MS, FOLLOW_LIMIT, READING_EVENT_TYPES } from "./domain/feed.js";
import { GAME_KINDS, asGameKind, type GameCard, type GameKind, type GameSources } from "./domain/games.js";
import type { CommunityRepository, CursorKeyset } from "./domain/ports.js";
import type { CommunityRefType, EventRow, FollowRow } from "./domain/types.js";
import { canNameAsParticipant, createVisibility, readerListing, showsGlyph, showsSupporterMark, turnsOnAny, type ReaderListing } from "./domain/visibility.js";
import { EmailUnverifiedError } from "../../emailUnverified.js";

const DISCOVER_SCAN_CAP = 500;
const DISCOVER_BOOK_WORKS = 20;
const SUGGESTION_SCAN_CAP = 500;
const SUGGESTION_OVERLAP_FLOOR = 5;
const SHARED_BOOKS_SHOWN = 3;
const DASHBOARD_COUNT_CAP = 100;
const DASHBOARD_REFILL_ROUNDS = 3;
const NAMED_PARTICIPANTS = 3;
const LEGACY_DIGEST_KINDS: ReadonlySet<string> = new Set(["publication", "vote", "reading", "follow"]);

function parseEventPayload(raw: string | null): Record<string, unknown> | undefined {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function turn(): Promise<void> {
  return new Promise(setImmediate);
}

async function inBatches(step: (batch: number) => number): Promise<number> {
  let total = 0;
  for (;;) {
    const done = step(ARCHIVE_BATCH);
    total += done;
    await turn();
    if (done < ARCHIVE_BATCH) return total;
  }
}

function newEvent(userId: string, type: ActivityEventType, refType: CommunityRefType, refId: string, payload: Record<string, unknown> | undefined, now: () => number): EventRow {
  const trace = currentTrace();
  return { id: randomUUID(), user_id: userId, type, ref_type: refType, ref_id: refId, payload: payload ? JSON.stringify(payload) : null, created_at: new Date(now()).toISOString(), trace_id: trace?.traceId ?? null, source: trace?.source ?? null };
}

function createActivityRecorder(repo: CommunityRepository, now: () => number): CommunityPublicApi["emitEvent"] {
  const atBookCap = (userId: string): boolean =>
    repo.countEventsSince(userId, new Date(now() - BOOK_EVENTS_WINDOW_MS).toISOString(), READING_EVENT_TYPES, BOOK_EVENTS_PER_DAY) >= BOOK_EVENTS_PER_DAY;
  return (userId, type, refType, refId, payload) => {
    if (READING_EVENT_TYPES.includes(type) && atBookCap(userId)) return;
    repo.insertEvent(newEvent(userId, type, refType, refId, payload, now));
  };
}

export function createBestEffortRecorder(emit: CommunityPublicApi["emitEvent"], log: { error(context: object, message: string): void }): CommunityPublicApi["emitEvent"] {
  return (userId, type, refType, refId, payload) => {
    try {
      emit(userId, type, refType, refId, payload);
    } catch (error) {
      log.error({ err: error, userId, type, refType, refId }, "failed to record community activity");
    }
  };
}

/** What a feed row can show at a glance — the rest of a pool's covers are
 *  a page the reader taps through to, not a thumbnail. */
const FEED_COVER_LIMIT = 3;

function feedContent<C extends PublishedContent>(content: C): C {
  return { ...content, covers: content.covers.slice(0, FEED_COVER_LIMIT) };
}

export interface CommunityDeps {
  repo: CommunityRepository;
  now?: () => number;
  background: (task: () => Promise<void>) => void;
  getDashboardSeenAt(userId: string): string | null;
  setDashboardSeenAt(userId: string, seenAt: string): void;
  resolveProfile(userId: string): ReaderProfile | undefined;
  resolveProfiles(userIds: string[]): Map<string, ReaderProfile>;
  resolveLibrary(userId: string): Record<string, unknown> | null;
  readerGlyphFor(userId: string): IdentityKey | null;
  supporterIds?: () => ReadonlySet<string>;
  readerCardFor(userId: string): PublicReaderCard;
  sharedBookCounts(viewerId: string, candidateIds: string[]): Map<string, number>;
  sharedBooks(viewerId: string, candidateId: string, limit: number): SharedBook[];
  userHasUsername(userId: string): boolean;
  findUserIdByUsername(username: string): string | undefined;
  searchUsernameOwners(query: string, limit: number): string[];
  matchWorks(query: string, limit: number): string[];
  murals: Pick<MuralsPublicApi, "ownsMural" | "getMuralPublicPayload" | "getMuralSummary">;
  games: GameSources;
  rankingCovers(tierlistId: string, ranking: RankingTierPreview[]): RankingTierPreview[];
  completedTournaments(viewerId: string, since: string): Array<{ card: GameCard<"tournament">; completedAt: string; winner: { title: string; author: string; cover: string | null; workId: string | null } }>;
}

export interface CommunityService {
  resolveEvent(viewerId: string, event: EventRow, hidden?: ReadonlySet<string>): DigestItem;
  visibleEventIds(viewerId: string, events: readonly EventRow[], hidden?: ReadonlySet<string>): Set<string>;
  authorBadges(userIds: string[]): Map<string, Badges>;
  resolveSavedContent(viewerId: string, ref: SavedContentRef, savedAt: string, hidden?: ReadonlySet<string>): DigestItem;
  follow(followerId: string, followeeId: string): void;
  unfollow(followerId: string, followeeId: string): void;
  block(viewerId: string, username: string): void;
  unblock(viewerId: string, username: string): void;
  listBlocked(viewerId: string): BlockedUser[];
  hiddenUserIds(viewerId: string): ReadonlySet<string>;
  getFollowState(viewerId: string, userId: string): FollowState;
  emitEvent(userId: string, type: ActivityEventType, refType: CommunityRefType, refId: string, payload?: Record<string, unknown>): void;
  publishProfile(userId: string, input: PublishProfileInput, emailVerified: boolean): void;
  unpublishProfile(userId: string): void;
  getOwnProfile(userId: string): OwnProfile;
  setShelfMural(userId: string, muralId: string, emailVerified: boolean): void;
  getProfileByUsername(username: string, locale: Locale, viewerId?: string): CommunityProfileView;
  getCardShare(userId: string): CardShare;
  shareCard(userId: string, emailVerified: boolean): LiveCardShare;
  unshareCard(userId: string): void;
  getSharedCard(token: string): SharedReaderCardPayload | null;
  getDashboard(viewerId: string, cursor: string | undefined, limit: number, kinds?: ReadonlySet<string>): DashboardFeedPage & { newCount: number };
  markDashboardSeen(viewerId: string): void;
  getDiscover(type: DiscoverType, q: string, limit: number, offset: number, viewerId?: string): { items: DiscoverItem[]; nextOffset: number | null };
  searchPeople(viewerId: string, q: string, limit: number): PersonResult[];
  suggestPeople(viewerId: string, limit: number, locale: Locale, previews?: boolean): SuggestedReader[];
  getActivity(username: string, viewerId: string | undefined, cursor: string | undefined, limit: number, locale: Locale): Page<ActivityItem>;
  getLibrary(username: string, viewerId?: string): { data: Record<string, unknown> | null };
  getFeedSettings(userId: string): FeedSettings;
  updateFeedSettings(userId: string, settings: FeedSettings, emailVerified: boolean): void;
  archiveOldEvents(): Promise<{ moved: number; purged: number }>;
}

export type DiscoverEntry = { kind: GameKind; id: string; userId: string; promoted: boolean; createdAt: string };

export type Badges = { readerGlyph?: IdentityKey; supporter?: true };

function createBadgeLookup(deps: Pick<CommunityDeps, "repo" | "readerGlyphFor" | "supporterIds">): (userId: string) => Badges {
  const visibility = createVisibility(deps.repo, null);
  const supporters = deps.supporterIds?.() ?? new Set<string>();
  const cache = new Map<string, Badges>();
  return (userId) => {
    let badges = cache.get(userId);
    if (!badges) {
      const glyph = visibility.showsGlyph(userId) ? deps.readerGlyphFor(userId) : null;
      badges = { ...(glyph ? { readerGlyph: glyph } : {}), ...(visibility.showsSupporterMark(userId) && supporters.has(userId) ? { supporter: true as const } : {}) };
      cache.set(userId, badges);
    }
    return badges;
  };
}

function withBadges(author: ReaderProfile & { unavailable?: boolean }, userId: string, badgesOf: (userId: string) => Badges): CommunityAuthor {
  if (author.unavailable) return { ...author, userId };
  return { ...author, userId, ...badgesOf(userId) };
}

export function buildDiscoverItems(deps: Pick<CommunityDeps, "repo" | "games" | "resolveProfiles" | "readerGlyphFor" | "supporterIds">, entries: DiscoverEntry[], viewerId?: string): DiscoverItem[] {
  const authors = deps.resolveProfiles([...new Set(entries.map((entry) => entry.userId))]);
  const contents = new Map<string, PublishedContent>();
  for (const kind of GAME_KINDS) {
    const ids = entries.filter((entry) => entry.kind === kind).map((entry) => entry.id);
    if (ids.length === 0) continue;
    for (const card of deps.games[kind].getMany(ids, viewerId)) contents.set(`${kind}:${card.id}`, feedContent(card.content));
  }
  const badgesOf = createBadgeLookup(deps);
  return entries.flatMap((entry) => {
    const author = authors.get(entry.userId) ?? (entry.promoted ? { username: "Original creator unavailable", avatarUrl: null, unavailable: true } : undefined);
    const content = contents.get(`${entry.kind}:${entry.id}`);
    return author && content ? [{ author: withBadges(author, entry.userId, badgesOf), content }] : [];
  });
}

export function createCommunityService(deps: CommunityDeps, cardShareUrlFor: (token: string) => string = (token) => `/shared/cards/${token}`): CommunityService {
  const { repo, background } = deps;
  const now = deps.now ?? Date.now;
  const windowStart = (): string => new Date(now() - FEED_WINDOW_MS).toISOString();
  const emit = createActivityRecorder(repo, now);
  const settingsFor = (userId: string): FeedSettings => repo.getFeedSettings(userId) ?? DEFAULT_FEED_SETTINGS;
  const backfillInboxes = async (authorId: string, types: readonly ActivityEventType[]): Promise<void> => {
    try {
      const since = windowStart();
      await turn();
      const followerIds = repo.listFollowerIds(authorId);
      for (let from = 0; from < followerIds.length; from += BACKFILL_BATCH) {
        repo.backfillInbox(authorId, followerIds.slice(from, from + BACKFILL_BATCH), types, since);
        await turn();
      }
    } catch (error) {
      throw new Error(`feed backfill for ${authorId} failed`, { cause: error });
    }
  };
  const backfillTurnedOn = (userId: string, before: FeedSettings, after: FeedSettings): void => {
    const types = FEED_EVENT_TYPES.filter((type) => !before[categoryFor(type)] && after[categoryFor(type)]);
    if (types.length > 0) background(() => backfillInboxes(userId, types));
  };
  const badgesLookup = () => createBadgeLookup(deps);
  const contentOwner = (username: string, viewerId: string | undefined): string => {
    const userId = deps.findUserIdByUsername(username);
    if (!userId || !createVisibility(repo, viewerId ?? null).canViewContent(userId)) throw new ProfileNotFoundError();
    return userId;
  };

  type DigestRow = { id: string; createdAt: string; event?: EventRow; follow?: FollowRow; participation?: ParticipationItem; completion?: CompletionItem };
  type Bound = { keyset?: CursorKeyset; since?: string };

  const withinBound = (bound: Bound, createdAt: string, id: string): boolean =>
    bound.since !== undefined ? createdAt > bound.since : !bound.keyset || createdAt < bound.keyset.createdAt || (createdAt === bound.keyset.createdAt && id < bound.keyset.id);
  const newestFirst = (a: DigestRow, b: DigestRow): number => (a.createdAt !== b.createdAt ? b.createdAt.localeCompare(a.createdAt) : a.id < b.id ? 1 : -1);

  const participationItems = (viewerId: string, since: string): ParticipationItem[] => {
    const badgesOf = badgesLookup();
    const visibility = createVisibility(repo, viewerId);
    return GAME_KINDS.flatMap((kind) =>
      deps.games[kind].participation(viewerId, since).map((game) => {
        const nameable = game.recent.map((entry) => entry.userId).filter((userId) => visibility.canNameAsParticipant(userId));
        const profiles = deps.resolveProfiles(nameable);
        const actors = nameable
          .filter((userId) => profiles.has(userId))
          .slice(0, NAMED_PARTICIPANTS)
          .map((userId) => withBadges(profiles.get(userId)!, userId, badgesOf));
        return { kind: "participation" as const, id: `${kind}:${game.id}`, game: { kind, id: game.id, name: game.name, covers: game.covers.slice(0, FEED_COVER_LIMIT), ...(game.voteCode ? { voteCode: game.voteCode } : {}) }, actors, count: game.participantCount, createdAt: game.latestAt };
      })
    );
  };

  const inboxRows = (viewerId: string, keyset: CursorKeyset | undefined, limit: number, types: ActivityEventType[]): DigestRow[] =>
    repo.listInbox(viewerId, keyset, limit, types).map((event) => ({ id: event.id, createdAt: event.created_at, event }));

  const followerRows = (viewerId: string, bound: Bound, limit: number, start: string): DigestRow[] =>
    (bound.since !== undefined ? repo.listFollowersSince(viewerId, bound.since, limit) : repo.listFollowersByFollowee(viewerId, bound.keyset, limit))
      .filter((follow) => follow.created_at >= start)
      .map((follow) => ({ id: follow.follower_id, createdAt: follow.created_at, follow }));

  const participationRows = (participation: ParticipationItem[], bound: Bound): DigestRow[] =>
    participation.filter((item) => withinBound(bound, item.createdAt, item.id)).map((item) => ({ id: item.id, createdAt: item.createdAt, participation: item }));

  const completionItems = (viewerId: string, since: string): CompletionItem[] => {
    const visibility = createVisibility(repo, viewerId);
    const completed = deps.completedTournaments(viewerId, since).filter(({ card }) => !visibility.hidden(card.ownerUserId));
    const profiles = deps.resolveProfiles(completed.map(({ card }) => card.ownerUserId));
    const badgesOf = badgesLookup();
    return completed.map(({ card, completedAt, winner }) => ({ kind: "completion", id: `completed:${card.id}`, actor: withBadges(profiles.get(card.ownerUserId) ?? { username: "Creator unavailable", avatarUrl: null, unavailable: true }, card.ownerUserId, badgesOf), tournament: feedContent(card.content), winner: { title: winner.title, author: winner.author, coverUrl: winner.cover, workId: winner.workId }, createdAt: completedAt }));
  };

  const completionRows = (items: CompletionItem[], bound: Bound): DigestRow[] => items.filter((item) => withinBound(bound, item.createdAt, item.id)).map((item) => ({ id: item.id, createdAt: item.createdAt, completion: item }));

  const toDigestItem = (row: DigestRow, profiles: Map<string, ReaderProfile>, badgesOf: (userId: string) => Badges, viewerId: string, hidden: ReadonlySet<string>, hideOwnGameVotes = false): DigestItem | undefined => {
    if (row.event) {
      const event = row.event;
      const actor = profiles.get(event.user_id);
      if (event.type === "tierlist_published" || event.type === "tournament_published" || event.type === "quiz_published") {
        const kind = asGameKind(event.ref_type);
        const card = kind ? deps.games[kind].get(event.ref_id) : undefined;
        const author = card && card.ownerUserId === event.user_id ? actor ?? (card.promoted ? { username: "Original creator unavailable", avatarUrl: null, unavailable: true } : undefined) : undefined;
        if (card && author) return { kind: "publication", id: event.id, actor: withBadges(author, event.user_id, badgesOf), type: event.type as CommunityEventType, content: feedContent(card.content), createdAt: event.created_at };
      } else if (event.type === "voted_on") {
        const kind = asGameKind(event.ref_type);
        const card = kind ? deps.games[kind].get(event.ref_id) : undefined;
        const ownerId = card && !card.promoted ? card.ownerUserId : undefined;
        if (hideOwnGameVotes && ownerId === viewerId) return undefined;
        if (card && hidden.has(card.ownerUserId)) return undefined;
        const content = card ? feedContent(card.content) : undefined;
        const parsedRanking = event.ref_type === "tierlist" ? parseRankingPreview(parseEventPayload(event.payload)?.ranking) : [];
        const ranking = parsedRanking.some((tier) => tier.books.some((book) => !book.coverUrl)) ? deps.rankingCovers(event.ref_id, parsedRanking) : parsedRanking;
        if (content && actor) return { kind: "vote", id: event.id, actor: withBadges(actor, event.user_id, badgesOf), content, ...(ranking.length ? { ranking } : {}), createdAt: event.created_at };
      } else if (event.type === "mural_published" && actor) {
        const profile = repo.getProfileRow(event.user_id);
        const mural = profile?.mural_id === event.ref_id && (profile.published === 1 || viewerId === event.user_id) ? deps.murals.getMuralSummary(event.user_id, event.ref_id) : null;
        if (mural) return { kind: "mural", id: event.id, actor: withBadges(actor, event.user_id, badgesOf), mural, createdAt: event.created_at };
      } else if (event.type === "book_added" || event.type === "book_started" || event.type === "book_finished") {
        const payload = parseEventPayload(event.payload);
        if (payload && actor) {
          const coverUrl = typeof payload.coverUrl === "string" ? payload.coverUrl : null;
          return {
            kind: "reading",
            id: event.id,
            actor: withBadges(actor, event.user_id, badgesOf),
            book: { title: String(payload.title ?? ""), author: String(payload.author ?? ""), coverUrl, workId: typeof payload.workId === "string" ? payload.workId : null, ...(typeof payload.isbn === "string" ? { isbn: payload.isbn } : {}) },
            finished: event.type === "book_finished" || payload.status === 2,
            ...(event.type === "book_started" || payload.status === 1 ? { started: true } : {}),
            createdAt: event.created_at
          };
        }
      }
    } else if (row.follow) {
      const author = profiles.get(row.follow.follower_id);
      if (author) {
        return { kind: "follow", id: row.follow.follower_id, actor: withBadges(author, row.follow.follower_id, badgesOf), createdAt: row.follow.created_at, viewerFollows: repo.getFollow(viewerId, row.follow.follower_id) !== undefined };
      }
    }
    return undefined;
  };

  const buildItems = (rows: DigestRow[], viewerId: string, limit: number, badgesOf: (userId: string) => Badges, horizon?: CursorKeyset, hideOwnGameVotes = false): { items: DigestItem[]; last?: DigestRow; more: boolean } => {
    rows.sort(newestFirst);
    const actorIds = new Set<string>();
    for (const row of rows) {
      if (row.event) actorIds.add(row.event.user_id);
      if (row.follow) actorIds.add(row.follow.follower_id);
    }
    const profiles = deps.resolveProfiles([...actorIds]);
    const hidden = repo.hiddenUserIds(viewerId);
    const items: DigestItem[] = [];
    let last: DigestRow | undefined;
    for (const row of rows) {
      if (items.length === limit || (horizon && withinBound({ keyset: horizon }, row.createdAt, row.id))) return { items, last, more: true };
      const item = row.participation ?? row.completion ?? toDigestItem(row, profiles, badgesOf, viewerId, hidden, hideOwnGameVotes);
      if (item) items.push(item);
      last = row;
    }
    return { items, last, more: false };
  };
  const countItems = (rows: DigestRow[], viewerId: string): number => buildItems(rows, viewerId, DASHBOARD_COUNT_CAP, () => ({})).items.length;

  const visibleEventIds = (viewerId: string, events: readonly EventRow[], hidden?: ReadonlySet<string>): Set<string> => {
    const visibility = createVisibility(repo, viewerId, hidden);
    const others = events.filter((event) => {
      if (event.user_id === viewerId) return false;
      const standing = visibility.standing(event.user_id);
      return standing.published || standing.followedByViewer;
    });
    const shown = new Set(repo.shownEventIds(others));
    return new Set(events.filter((event) => event.user_id === viewerId || shown.has(event.id)).map((event) => event.id));
  };

  return {
    visibleEventIds,
    authorBadges(userIds) {
      const supporters = deps.supporterIds?.() ?? new Set<string>();
      const badges = new Map<string, Badges>();
      for (const [userId, standing] of createVisibility(repo, null).standings(userIds)) {
        const glyph = showsGlyph(standing) ? deps.readerGlyphFor(userId) : null;
        badges.set(userId, { ...(glyph ? { readerGlyph: glyph } : {}), ...(showsSupporterMark(standing) && supporters.has(userId) ? { supporter: true as const } : {}) });
      }
      return badges;
    },
    resolveEvent(viewerId, event, hidden = repo.hiddenUserIds(viewerId)) {
      if (!visibleEventIds(viewerId, [event], hidden).has(event.id)) throw new ProfileNotFoundError();
      const item = toDigestItem({ id: event.id, createdAt: event.created_at, event }, deps.resolveProfiles([event.user_id]), badgesLookup(), viewerId, hidden);
      if (!item) throw new ProfileNotFoundError();
      return item;
    },
    resolveSavedContent(viewerId, ref, savedAt, hidden = repo.hiddenUserIds(viewerId)) {
      if (ref.kind === "mural") {
        const event: EventRow = { id: `saved:mural:${ref.id}`, user_id: ref.ownerId, type: "mural_published", ref_type: "mural", ref_id: ref.id, payload: null, created_at: savedAt };
        return this.resolveEvent(viewerId, event, hidden);
      }
      const card = deps.games[ref.kind].get(ref.id);
      if (!card || hidden.has(card.ownerUserId)) throw new ProfileNotFoundError();
      const author = deps.resolveProfiles([card.ownerUserId]).get(card.ownerUserId) ?? (card.promoted ? { username: "Original creator unavailable", avatarUrl: null, unavailable: true } : undefined);
      if (!author) throw new ProfileNotFoundError();
      return { kind: "publication", id: `saved:${ref.kind}:${ref.id}`, actor: withBadges(author, card.ownerUserId, badgesLookup()), type: `${ref.kind}_published` as const, content: feedContent(card.content), createdAt: savedAt };
    },
    follow(followerId, followeeId) {
      if (followerId === followeeId) throw new SelfFollowError();
      if (!deps.resolveProfiles([followeeId]).has(followeeId)) throw new ProfileNotFoundError();
      if (repo.getFollow(followerId, followeeId)) return;
      if (!createVisibility(repo, followerId).canFollow(followeeId)) throw new ProfileNotFoundError();
      if (repo.countFollowing(followerId) >= FOLLOW_LIMIT) throw new FollowLimitError();
      const inserted = repo.insertFollow({ follower_id: followerId, followee_id: followeeId, created_at: new Date().toISOString() });
      if (inserted) {
        const author = deps.resolveProfiles([followeeId]).get(followeeId);
        emit(followerId, "following", "user", followeeId, { username: author?.username ?? "" });
      }
    },
    unfollow(followerId, followeeId) {
      if (!repo.deleteFollow(followerId, followeeId)) throw new NotFollowingError();
    },
    block(viewerId, username) {
      const userId = deps.findUserIdByUsername(username);
      if (!userId) throw new ProfileNotFoundError();
      if (userId === viewerId) throw new SelfBlockError();
      repo.deleteFollow(viewerId, userId);
      repo.deleteFollow(userId, viewerId);
      repo.insertBlock(viewerId, userId, new Date().toISOString());
    },
    unblock(viewerId, username) {
      const userId = deps.findUserIdByUsername(username);
      if (!userId) throw new ProfileNotFoundError();
      repo.deleteBlock(viewerId, userId);
    },
    listBlocked(viewerId) {
      const ids = repo.listBlocked(viewerId);
      const profiles = deps.resolveProfiles(ids);
      return ids.flatMap((id) => {
        const profile = profiles.get(id);
        return profile ? [{ username: profile.username, avatarUrl: profile.avatarUrl }] : [];
      });
    },
    hiddenUserIds: (viewerId) => repo.hiddenUserIds(viewerId),
    getFollowState(viewerId, userId) {
      return {
        following: repo.getFollow(viewerId, userId) !== undefined,
        followerCount: repo.countFollowers(userId),
        followingCount: repo.countFollowing(userId)
      };
    },
    emitEvent: emit,
    publishProfile(userId, input, emailVerified) {
      if (!deps.userHasUsername(userId)) throw new UsernameRequiredError();
      if (input.muralId !== undefined && !deps.murals.ownsMural(userId, input.muralId)) throw new MuralNotOwnedError();
      const existing = repo.getProfileRow(userId);
      if (!emailVerified) {
        const widens =
          existing?.published !== 1 ||
          (input.muralId !== undefined && input.muralId !== existing.mural_id) ||
          (input.shareReading === true && !settingsFor(userId).reading);
        if (widens) throw new EmailUnverifiedError();
      }
      const keptMural = existing?.mural_id && deps.murals.ownsMural(userId, existing.mural_id) ? existing.mural_id : null;
      const muralId = input.muralId ?? keptMural;
      const savedAt = new Date().toISOString();
      repo.upsertProfile({
        user_id: userId,
        published: 1,
        mural_id: muralId,
        published_at: existing?.published_at ?? savedAt,
        updated_at: savedAt,
        feed_settings: existing?.feed_settings ?? null
      });
      if (input.shareReading !== undefined) {
        const before = settingsFor(userId);
        const after = { ...before, reading: input.shareReading };
        repo.updateFeedSettings(userId, after);
        backfillTurnedOn(userId, before, after);
      }
      if (muralId && (!existing?.published_at || existing.mural_id !== muralId)) emit(userId, "mural_published", "mural", muralId);
    },
    unpublishProfile(userId) {
      const existing = repo.getProfileRow(userId);
      if (!existing) return;
      repo.upsertProfile({ ...existing, published: 0, updated_at: new Date().toISOString() });
    },
    getOwnProfile(userId) {
      const row = repo.getProfileRow(userId);
      const muralId = row?.mural_id && deps.murals.ownsMural(userId, row.mural_id) ? row.mural_id : null;
      return { muralId, published: row?.published === 1, feedSettings: settingsFor(userId) };
    },
    setShelfMural(userId, muralId, emailVerified) {
      if (!deps.murals.ownsMural(userId, muralId)) throw new MuralNotOwnedError();
      const existing = repo.getProfileRow(userId);
      if (!emailVerified && existing?.published === 1 && existing.mural_id !== muralId) throw new EmailUnverifiedError();
      repo.upsertProfile({
        user_id: userId,
        published: existing?.published ?? 0,
        mural_id: muralId,
        published_at: existing?.published_at ?? null,
        updated_at: new Date().toISOString(),
        feed_settings: existing?.feed_settings ?? null
      });
      if (existing?.published === 1 && existing.mural_id !== muralId) emit(userId, "mural_published", "mural", muralId);
    },
    getProfileByUsername(username, locale, viewerId) {
      const userId = deps.findUserIdByUsername(username);
      if (!userId) throw new ProfileNotFoundError();
      const author = deps.resolveProfiles([userId]).get(userId);
      if (!author) throw new ProfileNotFoundError();
      const visibility = createVisibility(repo, viewerId ?? null);
      if (visibility.hidden(userId)) throw new ProfileNotFoundError();
      const shown = visibility.canViewContent(userId);
      const published = visibility.standing(userId).published;
      const row = repo.getProfileRow(userId);
      const mural = shown && row?.mural_id ? deps.murals.getMuralPublicPayload(userId, row.mural_id, locale) : null;
      const badgesOf = badgesLookup();
      const isPrivate = visibility.isPrivate(userId);
      const view: CommunityProfileView = {
        private: isPrivate,
        profile: {
          user: withBadges(author, userId, badgesOf),
          publishedAt: published && row ? row.published_at ?? row.updated_at : null,
          followerCount: repo.countFollowers(userId),
          followingCount: repo.countFollowing(userId),
          viewerFollows: viewerId ? repo.getFollow(viewerId, userId) !== undefined : undefined
        },
        mural,
        ...(isPrivate ? {} : { readerCard: deps.readerCardFor(userId) }),
        published: {
          tierlists: shown ? deps.games.tierlist.listByOwner(userId).map((card) => feedContent(card.content)) : [],
          tournaments: shown ? deps.games.tournament.listByOwner(userId).map((card) => feedContent(card.content)) : [],
          quizzes: shown ? deps.games.quiz.listByOwner(userId).map((card) => feedContent(card.content)) : []
        }
      };
      if (viewerId === userId) view.feedSettings = settingsFor(userId);
      return view;
    },
    getCardShare(userId) {
      const shareToken = repo.getCardShareToken(userId);
      return { shareToken, shareUrl: shareToken === null ? null : cardShareUrlFor(shareToken) };
    },
    shareCard(userId, emailVerified) {
      const existing = repo.getCardShareToken(userId);
      if (!emailVerified && existing === null) throw new EmailUnverifiedError();
      const shareToken = existing ?? randomUUID();
      repo.setCardShareToken(userId, shareToken);
      return { shareToken, shareUrl: cardShareUrlFor(shareToken) };
    },
    unshareCard(userId) {
      repo.setCardShareToken(userId, null);
    },
    getSharedCard(token) {
      const userId = repo.getCardShareOwner(token);
      if (userId === null) return null;
      const username = deps.resolveProfiles([userId]).get(userId)?.username;
      if (!username) return null;
      return { username, readerCard: deps.readerCardFor(userId), profileVisible: repo.getProfileRow(userId)?.published === 1 };
    },
    getDashboard(viewerId, cursor, limit, requested?: ReadonlySet<string>) {
      const kinds = requested ?? LEGACY_DIGEST_KINDS;
      const keyset = cursor ? decodeCursor(cursor) : undefined;
      if (cursor && !keyset) throw new InvalidCursorError();
      const start = windowStart();
      const participation = kinds.has("participation") ? participationItems(viewerId, start) : [];
      const completions = kinds.has("completion") ? completionItems(viewerId, start) : [];
      const followers = (bound: Bound, count: number): DigestRow[] => (kinds.has("follow") ? followerRows(viewerId, bound, count, start) : []);
      const types = DIGEST_EVENT_TYPES.filter(([, kind]) => kinds.has(kind)).map(([type]) => type);
      const badgesOf = badgesLookup();
      const items: DigestItem[] = [];
      let pageBound: Bound = { keyset };
      let last: DigestRow | undefined;
      let more = true;
      for (let round = 0; more && items.length < limit && round < DASHBOARD_REFILL_ROUNDS; round++) {
        const windows = [inboxRows(viewerId, pageBound.keyset, limit + 1, types), followers(pageBound, limit + 1)];
        const horizon = windows.filter((rows) => rows.length === limit + 1).map((rows) => rows[rows.length - 1]!).sort(newestFirst)[0];
        const page = buildItems([...windows.flat(), ...participationRows(participation, pageBound), ...completionRows(completions, pageBound)], viewerId, limit - items.length, badgesOf, horizon, requested !== undefined);
        items.push(...page.items);
        last = page.last ?? last;
        more = page.more || horizon !== undefined;
        if (last) pageBound = { keyset: last };
      }
      const nextCursor = more && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null;
      if (keyset) return { items, nextCursor, seenAt: null, personalNewCount: 0, followingNewCount: 0, newCount: 0 };
      const seenAt = deps.getDashboardSeenAt(viewerId);
      const countBound: Bound = seenAt ? { since: seenAt } : {};
      const personalNewCount = countItems([...followers(countBound, DASHBOARD_COUNT_CAP), ...participationRows(participation, countBound), ...completionRows(completions, countBound)], viewerId);
      const followingNewCount = repo.countInboxSince(viewerId, seenAt ?? "", types, DASHBOARD_COUNT_CAP);
      return { items, nextCursor, seenAt, personalNewCount, followingNewCount, newCount: seenAt ? personalNewCount + followingNewCount : 0 };
    },
    markDashboardSeen(viewerId) {
      deps.setDashboardSeenAt(viewerId, new Date().toISOString());
    },
    getDiscover(type, q, limit, offset, viewerId) {
      const needle = normalizeWords(q);
      const visibility = createVisibility(repo, viewerId ?? null);
      const window = needle || visibility.hasHidden() ? DISCOVER_SCAN_CAP : Math.min(offset + limit + 1, DISCOVER_SCAN_CAP);
      const workIds = needle ? deps.matchWorks(q, DISCOVER_BOOK_WORKS) : [];
      const entries = new Map<string, DiscoverEntry>();
      for (const kind of GAME_KINDS) {
        if (type !== "all" && type !== kind) continue;
        const source = deps.games[kind];
        const byBook = workIds.length === 0 ? [] : source.discoverByWorks(workIds, DISCOVER_SCAN_CAP);
        for (const listing of [...source.discoverWindow(needle, window), ...byBook]) entries.set(`${kind}:${listing.id}`, { kind, id: listing.id, userId: listing.ownerUserId, createdAt: listing.createdAt, promoted: listing.promoted });
      }
      const listed = [...entries.values()].filter((entry) => !visibility.hidden(entry.userId));
      const authors = deps.resolveProfiles([...new Set(listed.map((e) => e.userId))]);
      const visible = listed
        .flatMap((entry) => {
          const author = authors.get(entry.userId) ?? (entry.promoted ? { username: "Original creator unavailable", avatarUrl: null, unavailable: true } : undefined);
          return author ? [{ ...entry, author }] : [];
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const page = visible.slice(offset, offset + limit);
      return {
        items: buildDiscoverItems(deps, page, viewerId),
        nextOffset: offset + limit < visible.length ? offset + limit : null
      };
    },
    searchPeople(viewerId, q, limit) {
      const needle = q.trim();
      if (!needle) return [];
      const visibility = createVisibility(repo, viewerId);
      const found = deps.searchUsernameOwners(needle, limit).filter((id) => id !== viewerId && !visibility.hidden(id));
      const authors = deps.resolveProfiles(found);
      const badgesOf = badgesLookup();
      return found.flatMap((id) => {
        const user = authors.get(id);
        if (!user) return [];
        return [{ user: withBadges(user, id, badgesOf), followerCount: repo.countFollowers(id), viewerFollows: repo.getFollow(viewerId, id) !== undefined, private: visibility.isPrivate(id) }];
      });
    },
    suggestPeople(viewerId, limit, locale, previews = false) {
      const followees = new Set(repo.listFollowees(viewerId));
      const visibility = createVisibility(repo, viewerId);
      const candidates = repo
        .listPublishedProfiles(SUGGESTION_SCAN_CAP)
        .map((row) => row.user_id)
        .filter((id) => id !== viewerId && !followees.has(id) && !visibility.hidden(id));
      const profiles = deps.resolveProfiles(candidates);
      const counts = deps.sharedBookCounts(viewerId, candidates);
      const scored = candidates.flatMap((id, recency) => {
        const user = profiles.get(id);
        return user ? [{ id, user, recency, shared: counts.get(id) ?? 0 }] : [];
      });
      const overlapping = scored.filter((entry) => entry.shared > 0).sort((a, b) => b.shared - a.shared || a.recency - b.recency);
      const fill = overlapping.length < SUGGESTION_OVERLAP_FLOOR ? scored.filter((entry) => entry.shared === 0) : [];
      const badgesOf = badgesLookup();
      return [...overlapping, ...fill].slice(0, limit).map((entry) => {
        const person: SuggestedReader = {
          user: withBadges(entry.user, entry.id, badgesOf),
          followerCount: repo.countFollowers(entry.id),
          viewerFollows: false,
          private: visibility.isPrivate(entry.id),
          sharedCount: entry.shared,
          sharedBooks: entry.shared > 0 ? deps.sharedBooks(viewerId, entry.id, SHARED_BOOKS_SHOWN) : []
        };
        if (!person.private) person.readerCard = deps.readerCardFor(entry.id);
        if (previews) {
          const muralId = !person.private ? repo.getProfileRow(entry.id)?.mural_id : null;
          person.mural = muralId ? deps.murals.getMuralPublicPayload(entry.id, muralId, locale) : null;
        }
        return person;
      });
    },
    getLibrary(username, viewerId) {
      return { data: deps.resolveLibrary(contentOwner(username, viewerId)) };
    },
    getActivity(username, viewerId, cursor, limit, locale) {
      const userId = contentOwner(username, viewerId);
      const keyset = cursor ? decodeCursor(cursor) : undefined;
      if (cursor && !keyset) throw new InvalidCursorError();
      const owner = viewerId === userId;
      const hiddenIds = viewerId ? repo.hiddenUserIds(viewerId) : new Set<string>();
      const settings = settingsFor(userId);
      const hiddenTypes = owner ? [] : ACTIVITY_EVENT_TYPES.filter((type) => !settings[categoryFor(type)]);
      const toActivityItem = (event: EventRow): ActivityItem | undefined => {
        if (!owner && !settings[categoryFor(event.type)]) return undefined;
        if (event.type === "tierlist_published" || event.type === "tournament_published" || event.type === "quiz_published") {
          const kind = event.type === "tierlist_published" ? "tierlist" : event.type === "tournament_published" ? "tournament" : "quiz";
          const card = deps.games[kind].get(event.ref_id);
          if (!card || card.ownerUserId !== event.user_id) return undefined;
          const content = feedContent(card.content);
          return { id: event.id, type: event.type, payload: { ...parseEventPayload(event.payload), name: content.name, href: contentTarget(content), detail: contentDetail(content, locale), covers: content.covers }, createdAt: event.created_at };
        }
        const payload = parseEventPayload(event.payload);
        if (event.type === "following" && viewerId && hiddenIds.has(event.ref_id)) return undefined;
        if (payload !== undefined && event.type === "voted_on") {
          const kind = asGameKind(event.ref_type);
          const card = kind ? deps.games[kind].get(event.ref_id) : undefined;
          if (card && viewerId && hiddenIds.has(card.ownerUserId)) return undefined;
          if (card) {
            const content = feedContent(card.content);
            Object.assign(payload, { covers: content.covers, href: contentTarget(content) });
          }
        }
        if (event.type === "book_started" && payload) return { id: event.id, type: "book_added", payload: { ...payload, started: true }, createdAt: event.created_at };
        return payload === undefined ? undefined : { id: event.id, type: event.type, payload, createdAt: event.created_at };
      };
      const eventsAfter = (after: CursorKeyset | undefined, count: number): EventRow[] => {
        const recent = repo.listEventsByUser(userId, after, count, hiddenTypes);
        return recent.length < count ? [...recent, ...repo.listHistoryEventsByUser(userId, after, count - recent.length, hiddenTypes)] : recent;
      };
      const items: ActivityItem[] = [];
      let nextCursor: string | null = null;
      let lastIncluded: EventRow | undefined;
      let fetchAfter: CursorKeyset | undefined = keyset;
      for (;;) {
        const batch = eventsAfter(fetchAfter, limit + 1);
        if (batch.length === 0) break;
        let exhausted = false;
        for (const event of batch) {
          const item = toActivityItem(event);
          if (!item) continue;
          if (items.length === limit) {
            if (lastIncluded) nextCursor = encodeCursor({ createdAt: lastIncluded.created_at, id: lastIncluded.id });
            exhausted = true;
            break;
          }
          items.push(item);
          lastIncluded = event;
        }
        if (exhausted || batch.length <= limit) break;
        const last = batch[batch.length - 1]!;
        fetchAfter = { createdAt: last.created_at, id: last.id };
      }
      return { items, nextCursor };
    },
    getFeedSettings(userId) {
      return settingsFor(userId);
    },
    updateFeedSettings(userId, settings, emailVerified) {
      const before = settingsFor(userId);
      if (!emailVerified && turnsOnAny(before, settings)) throw new EmailUnverifiedError();
      repo.updateFeedSettings(userId, settings);
      backfillTurnedOn(userId, before, settings);
    },
    async archiveOldEvents() {
      const cutoff = windowStart();
      const moved = await inBatches((batch) => repo.moveEventsBefore(cutoff, batch));
      const purged = await inBatches((batch) => repo.purgeInboxBefore(cutoff, batch));
      return { moved, purged };
    }
  };
}

export function nameableUsers(repo: CommunityRepository, userIds: string[]): Set<string> {
  const standings = createVisibility(repo, null).standings(userIds);
  return new Set(userIds.filter((userId) => { const standing = standings.get(userId); return standing !== undefined && canNameAsParticipant(standing); }));
}

export interface CommunityPublicApi {
  emitEvent(userId: string, type: ActivityEventType, refType: CommunityRefType, refId: string, payload?: Record<string, unknown>): void;
  readerVisibility(viewerId: string | null, userIds: string[]): Map<string, ReaderListing>;
  followees(userId: string): string[];
  nameable(userIds: string[]): Set<string>;
}

export function createCommunityPublicApi(repo: CommunityRepository, now: () => number = Date.now): CommunityPublicApi {
  return {
    emitEvent: createActivityRecorder(repo, now),
    followees: (userId) => repo.listFollowees(userId),
    nameable: (userIds) => nameableUsers(repo, userIds),
    readerVisibility(viewerId, userIds) {
      const visible = new Map<string, ReaderListing>();
      for (const [userId, standing] of createVisibility(repo, viewerId).standings(userIds)) {
        const listing = readerListing(standing);
        if (listing) visible.set(userId, listing);
      }
      return visible;
    }
  };
}
