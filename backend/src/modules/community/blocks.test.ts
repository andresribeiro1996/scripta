import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { publicReaderCard, readerIdentity, type ReaderProfile } from "@scripta/shared";
import { DEFAULT_FEED_SETTINGS } from "@scripta/shared/community";
import type { GameCard, GameKind, GameSource } from "./domain/games.js";
import type { EventRow } from "./domain/types.js";

const scratch = mkdtempSync(join(tmpdir(), "community-blocks-"));
process.env.AUTH_DB_PATH = join(scratch, "auth.sqlite");
process.env.LIBRARY_DB_PATH = join(scratch, "library.sqlite");
process.env.GALLERY_DB_PATH = join(scratch, "gallery.sqlite");
process.env.COMMUNITY_DB_PATH = join(scratch, "community.sqlite");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);

const { openCommunityDb } = await import("./adapters/sqlite/connection.js");
const { createSqliteCommunityRepository } = await import("./adapters/sqlite/sqliteCommunityRepository.js");
const { createSqliteEngagementRepository } = await import("./adapters/sqlite/sqliteEngagementRepository.js");
const { createCommunityPublicApi, createCommunityService } = await import("./service.js");
const { createEngagementService } = await import("./engagement.js");
const { ProfileNotFoundError, SelfBlockError } = await import("./domain/errors.js");

const blankCard = publicReaderCard(readerIdentity([], [], "en"));
const created = "2026-12-01T00:00:00.000Z";
const emptySource = (cards: GameCard[] = []): GameSource<GameKind> => ({
  get: (id) => cards.find((card) => card.id === id),
  getMany: (ids) => cards.filter((card) => ids.includes(card.id)),
  listByOwner: (owner) => cards.filter((card) => card.ownerUserId === owner),
  discoverWindow: () => cards.map(({ id, ownerUserId, createdAt, promoted }) => ({ id, ownerUserId, createdAt, promoted })),
  discoverByWorks: () => [],
  participation: () => [],
  shelfFacts: () => []
});

function world(tag: string) {
  const db = openCommunityDb();
  const repo = createSqliteCommunityRepository(db);
  const engagementRepo = createSqliteEngagementRepository(db);
  const ids = { alice: `${tag}-alice`, bob: `${tag}-bob`, carol: `${tag}-carol` };
  const names = new Map(Object.values(ids).map((id) => [id, id]));
  const libraries = new Map(Object.values(ids).map((id) => [id, { owner: id }]));
  const participation: Array<{ id: string; name: string; covers: string[]; participantCount: number; latestAt: string; recent: Array<{ userId: string; at: string }> }> = [];
  const tierlist = { ...emptySource([{ id: `${tag}-t`, ownerUserId: ids.bob, createdAt: created, promoted: false, content: { kind: "tierlist", id: `${tag}-t`, voteCode: "c", name: "Sci-fi", poolSize: 5, ballotCount: 2, votingOpen: true, covers: [], promotedAt: null } }]), participation: () => participation };
  const completed: Array<{ card: GameCard<"tournament">; completedAt: string; winner: { title: string; author: string; cover: string | null; workId: string | null } }> = [];
  const resolveProfiles = (list: string[]) => new Map<string, ReaderProfile>(list.filter((id) => names.has(id)).map((id) => [id, { username: id, avatarUrl: null }]));
  const service = createCommunityService({
    repo,
    background: () => {},
    getDashboardSeenAt: () => null,
    setDashboardSeenAt: () => {},
    resolveProfile: (id) => resolveProfiles([id]).get(id),
    resolveProfiles,
    resolveLibrary: (id) => libraries.get(id) ?? null,
    readerGlyphFor: () => null,
    readerCardFor: () => blankCard,
    sharedBookCounts: () => new Map(),
    sharedBooks: () => [],
    userHasUsername: (id) => names.has(id),
    findUserIdByUsername: (name) => (names.has(name) ? name : undefined),
    searchUsernameOwners: (q) => [...names.keys()].filter((id) => id.includes(q)),
    matchWorks: () => [],
    murals: { ownsMural: () => false, getMuralPublicPayload: () => null, getMuralSummary: () => null },
    games: { tierlist: tierlist as GameSource<"tierlist">, tournament: emptySource() as GameSource<"tournament">, quiz: emptySource() as GameSource<"quiz"> },
    rankingCovers: (_id, ranking) => ranking,
    completedTournaments: () => completed
  }, (token) => token);
  const engagement = createEngagementService({ repo: engagementRepo, community: service, resolveProfiles });
  for (const id of Object.values(ids)) {
    repo.upsertProfile({ user_id: id, published: 1, mural_id: null, published_at: created, updated_at: created, feed_settings: null });
    repo.updateFeedSettings(id, { ...DEFAULT_FEED_SETTINGS, reading: true, votes: true });
  }
  const follow = (a: string, b: string) => service.follow(a, b);
  const readingEvent = (id: string, userId: string) => {
    const event: EventRow = { id, user_id: userId, type: "book_added", ref_type: "book", ref_id: id, payload: JSON.stringify({ title: "Dune", author: "Herbert" }), created_at: new Date().toISOString() };
    repo.insertEvent(event);
    return event;
  };
  return { db, repo, engagementRepo, service, engagement, ids, follow, readingEvent, participation, completed, tag };
}

test("blocking removes follows both ways", () => {
  const { service, repo, ids, follow } = world("follows");
  follow(ids.alice, ids.bob);
  follow(ids.bob, ids.alice);
  service.block(ids.alice, ids.bob);
  assert.equal(repo.getFollow(ids.alice, ids.bob), undefined);
  assert.equal(repo.getFollow(ids.bob, ids.alice), undefined);
  assert.throws(() => service.block(ids.alice, ids.alice), SelfBlockError);
  assert.throws(() => service.block(ids.alice, "nobody"), ProfileNotFoundError);
  assert.deepEqual(service.listBlocked(ids.alice), [{ username: ids.bob, avatarUrl: null }]);
  assert.deepEqual(service.listBlocked(ids.bob), []);
});

test("blocked user's profile, activity and library are not found for the blocker and vice versa", () => {
  const { service, ids, readingEvent } = world("profile");
  readingEvent("profile-e", ids.bob);
  assert.equal(service.getProfileByUsername(ids.bob, "en", ids.alice).private, false);
  service.block(ids.alice, ids.bob);
  for (const [viewer, target] of [[ids.alice, ids.bob], [ids.bob, ids.alice]] as const) {
    assert.throws(() => service.getProfileByUsername(target, "en", viewer), ProfileNotFoundError);
    assert.throws(() => service.getActivity(target, viewer, undefined, 20, "en"), ProfileNotFoundError);
    assert.throws(() => service.getLibrary(target, viewer), ProfileNotFoundError);
  }
  assert.equal(service.getProfileByUsername(ids.bob, "en", ids.carol).private, false);
  assert.equal(service.getProfileByUsername(ids.bob, "en").private, false);
});

test("blocked user's events leave the feed and their comments leave comment lists", () => {
  const { service, engagement, ids, follow, readingEvent } = world("feed");
  follow(ids.alice, ids.bob);
  follow(ids.alice, ids.carol);
  const bobEvent = readingEvent("feed-bob", ids.bob);
  const carolEvent = readingEvent("feed-carol", ids.carol);
  assert.equal(service.getDashboard(ids.alice, undefined, 20).items.length, 2);
  engagement.addComment(ids.bob, carolEvent.id, "from bob");
  engagement.addComment(ids.carol, carolEvent.id, "from carol");
  assert.equal(engagement.getComments(ids.alice, carolEvent.id, undefined, 20).items.length, 2);
  service.block(ids.alice, ids.bob);
  const items = service.getDashboard(ids.alice, undefined, 20).items;
  assert.deepEqual(items.map((item) => item.id), [carolEvent.id]);
  assert.throws(() => service.resolveEvent(ids.alice, bobEvent), ProfileNotFoundError);
  assert.deepEqual(engagement.getComments(ids.alice, carolEvent.id, undefined, 20).items.map((c) => c.text), ["from carol"]);
  assert.equal(engagement.getComments(ids.bob, carolEvent.id, undefined, 20).items.length, 2);
  assert.equal(engagement.getComments(ids.carol, carolEvent.id, undefined, 20).items.length, 2);
});

test("blocked user can't like, comment on or follow the blocker (not found)", () => {
  const { service, engagement, ids, readingEvent } = world("interact");
  const event = readingEvent("interact-e", ids.alice);
  engagement.setLiked(ids.bob, event.id, true);
  service.block(ids.alice, ids.bob);
  assert.throws(() => engagement.setLiked(ids.bob, event.id, true), ProfileNotFoundError);
  assert.throws(() => engagement.addComment(ids.bob, event.id, "hi"), ProfileNotFoundError);
  assert.throws(() => engagement.getComments(ids.bob, event.id, undefined, 20), ProfileNotFoundError);
  assert.throws(() => service.follow(ids.bob, ids.alice), ProfileNotFoundError);
  assert.throws(() => service.follow(ids.alice, ids.bob), ProfileNotFoundError);
  assert.throws(() => engagement.setLiked(ids.alice, readingEvent("interact-b", ids.bob).id, true), ProfileNotFoundError);
});

test("discover, people search and suggestions omit blocked users", () => {
  const { service, ids, tag } = world("lists");
  const names = (list: Array<{ user: { username: string } }>) => list.map((entry) => entry.user.username).filter((name) => name.startsWith(tag));
  assert.deepEqual(names(service.searchPeople(ids.alice, tag, 20)).sort(), [ids.bob, ids.carol].sort());
  assert.ok(names(service.suggestPeople(ids.alice, 50, "en")).includes(ids.bob));
  assert.equal(service.getDiscover("all", "", 20, 0, ids.alice).items.length, 1);
  service.block(ids.alice, ids.bob);
  assert.deepEqual(names(service.searchPeople(ids.alice, tag, 20)), [ids.carol]);
  assert.deepEqual(names(service.searchPeople(ids.bob, tag, 20)), [ids.carol]);
  assert.ok(!names(service.suggestPeople(ids.alice, 50, "en")).includes(ids.bob));
  assert.ok(!names(service.suggestPeople(ids.bob, 50, "en")).includes(ids.alice));
  assert.equal(service.getDiscover("all", "", 20, 0, ids.alice).items.length, 0);
  assert.equal(service.getDiscover("all", "", 20, 0, ids.bob).items.length, 1);
  assert.equal(service.getDiscover("all", "", 20, 0).items.length, 1);
});

test("unblock restores visibility but not the removed follows", () => {
  const { service, repo, ids, follow } = world("unblock");
  follow(ids.alice, ids.bob);
  service.block(ids.alice, ids.bob);
  service.unblock(ids.alice, ids.bob);
  assert.deepEqual(service.listBlocked(ids.alice), []);
  assert.equal(service.getProfileByUsername(ids.bob, "en", ids.alice).private, false);
  assert.equal(repo.getFollow(ids.alice, ids.bob), undefined);
  service.follow(ids.alice, ids.bob);
  assert.ok(repo.getFollow(ids.alice, ids.bob));
  assert.throws(() => service.unblock(ids.alice, "nobody"), ProfileNotFoundError);
});

test("account deletion removes the user's blocks in both directions; takeover recovery (revokePublicAccess) keeps them", () => {
  const { service, repo, ids } = world("delete");
  service.block(ids.alice, ids.bob);
  service.block(ids.carol, ids.alice);
  repo.revokePublicAccess(ids.alice);
  assert.deepEqual([...repo.hiddenUserIds(ids.alice)].sort(), [ids.bob, ids.carol].sort());
  repo.deleteUserData(ids.alice);
  assert.deepEqual([...repo.hiddenUserIds(ids.alice)], []);
  assert.deepEqual([...repo.hiddenUserIds(ids.bob)], []);
  assert.deepEqual([...repo.hiddenUserIds(ids.carol)], []);
});

test("feed participant names and readerVisibility omit a blocked user", () => {
  const { service, repo, ids, participation } = world("names");
  participation.push({ id: "g", name: "Game", covers: [], participantCount: 2, latestAt: new Date().toISOString(), recent: [{ userId: ids.bob, at: created }, { userId: ids.carol, at: created }] });
  const actors = () => {
    const item = service.getDashboard(ids.alice, undefined, 20, new Set(["participation"])).items.find((entry) => entry.kind === "participation");
    return item?.kind === "participation" ? item.actors.map((actor) => actor.username) : [];
  };
  const api = createCommunityPublicApi(repo);
  assert.deepEqual(actors().sort(), [ids.bob, ids.carol].sort());
  assert.equal(api.readerVisibility(ids.alice, [ids.bob, ids.carol]).size, 2);
  service.block(ids.alice, ids.bob);
  assert.deepEqual(actors(), [ids.carol]);
  assert.deepEqual([...api.readerVisibility(ids.alice, [ids.bob, ids.carol]).keys()], [ids.carol]);
  assert.deepEqual([...api.readerVisibility(ids.bob, [ids.alice, ids.carol]).keys()], [ids.carol]);
});

const voteEvent = (id: string, userId: string, tag: string): EventRow => ({ id, user_id: userId, type: "voted_on", ref_type: "tierlist", ref_id: `${tag}-t`, payload: "{}", created_at: new Date().toISOString() });

test("a third party's vote on a hidden owner's game leaves the feed and the activity list", () => {
  const { service, repo, ids, follow, tag } = world("votes");
  repo.insertEvent(voteEvent("votes-e", ids.carol, tag));
  follow(ids.alice, ids.carol);
  assert.equal(service.getDashboard(ids.alice, undefined, 20).items.filter((item) => item.kind === "vote").length, 1);
  assert.equal(service.getActivity(ids.carol, ids.alice, undefined, 20, "en").items.length, 1);
  service.block(ids.alice, ids.bob);
  assert.equal(service.getDashboard(ids.alice, undefined, 20).items.filter((item) => item.kind === "vote").length, 0);
  assert.equal(service.getActivity(ids.carol, ids.alice, undefined, 20, "en").items.length, 0);
  assert.equal(service.getActivity(ids.carol, ids.bob, undefined, 20, "en").items.length, 1);
  assert.equal(service.getActivity(ids.carol, ids.carol, undefined, 20, "en").items.length, 1);
});

test("a following event naming a hidden user leaves the activity list", () => {
  const { service, repo, ids } = world("followed");
  repo.insertEvent({ id: "followed-e", user_id: ids.carol, type: "following", ref_type: "user", ref_id: ids.bob, payload: JSON.stringify({ username: ids.bob }), created_at: new Date().toISOString() });
  assert.equal(service.getActivity(ids.carol, ids.alice, undefined, 20, "en").items.length, 1);
  service.block(ids.alice, ids.bob);
  assert.equal(service.getActivity(ids.carol, ids.alice, undefined, 20, "en").items.length, 0);
  assert.equal(service.getActivity(ids.carol, ids.carol, undefined, 20, "en").items.length, 1);
});

test("a completed tournament owned by a hidden user leaves the completion items", () => {
  const { service, completed, ids, tag } = world("cup");
  const card = (owner: string, id: string) => ({ id, ownerUserId: owner, createdAt: created, promoted: false, content: { kind: "tournament", id, covers: [] } }) as unknown as GameCard<"tournament">;
  const winner = { title: "Dune", author: "Herbert", cover: null, workId: null };
  completed.push({ card: card(ids.bob, `${tag}-bob`), completedAt: new Date().toISOString(), winner }, { card: card(ids.carol, `${tag}-carol`), completedAt: new Date().toISOString(), winner });
  const completions = () => service.getDashboard(ids.alice, undefined, 20, new Set(["completion"])).items.filter((item) => item.kind === "completion").length;
  assert.equal(completions(), 2);
  service.block(ids.alice, ids.bob);
  assert.equal(completions(), 1);
});

test("saved game cards and murals of a hidden owner are omitted from getSaved", () => {
  const { service, engagement, engagementRepo, ids, tag } = world("saved");
  const game = { kind: "tierlist" as const, id: `${tag}-t` };
  const mural = { kind: "mural" as const, id: "m", ownerId: ids.bob };
  engagement.setSaved(ids.alice, game, true);
  assert.equal(engagement.getSaved(ids.alice, undefined, 20).items.length, 1);
  engagementRepo.setSaved(ids.alice, mural, true, new Date().toISOString());
  service.block(ids.alice, ids.bob);
  assert.deepEqual(engagement.getSaved(ids.alice, undefined, 20).items, []);
  assert.throws(() => engagement.setSaved(ids.alice, game, true), ProfileNotFoundError);
});
