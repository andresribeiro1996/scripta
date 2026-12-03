import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameCard, GameShelfFact } from "./domain/games.js";
import { createShelfGatherer, createTopShelfService, type TopShelfDeps } from "./topShelfService.js";

const facts = (id: string, workIds: string[], votesSince = 3): GameShelfFact => ({ kind: "tierlist", id, ownerUserId: "u1", open: true, promoted: false, createdAt: "2026-10-05T00:00:00.000Z", voters: 5, votesSince, signedInVotesSince: 0, workIds, placements: [], champion: null });

function setup(clock = { at: Date.parse("2026-10-21T10:00:00Z") }, hiddenFor: Record<string, string[]> = {}) {
  const calls = { facts: [] as Array<string | null>, pages: [] as string[] };
  const tierlists = [facts("t1", ["w1", "w2", "w3", "w4"]), { ...facts("t2", ["w1", "w2", "w3"]), ownerUserId: "u2" }, facts("t3", ["w1", "w2"])];
  const shelf: TopShelfDeps = {
    games: {
      tierlist: { shelfFacts: (since: string | null) => { calls.facts.push(since); return tierlists; } },
      tournament: { shelfFacts: () => [] },
      quiz: { shelfFacts: () => [] },
    } as never,
    canonicalWorks: (ids) => new Map(ids.map((id) => [id, id])),
    catalogGenres: () => new Map(),
    getWorkPage: (id) => {
      calls.pages.push(id);
      return { id, title: `Title ${id}`, author: `Author ${id}`, summary: null, aliasIds: [], editions: [{ coverUrl: null }, { coverUrl: `https://cdn.test/${id}.jpg` }] } as never;
    },
  };
  const card = (id: string): GameCard<"tierlist"> => ({ id, ownerUserId: "u1", createdAt: "2026-10-05T00:00:00.000Z", promoted: false, content: { kind: "tierlist", id, voteCode: `c-${id}`, name: `List ${id}`, poolSize: 4, ballotCount: 5, promotedAt: null, votingOpen: true, covers: [] } });
  const community = {
    repo: { getProfileRow: () => undefined, getFeedSettings: () => undefined, hiddenUserIds: (viewerId: string) => new Set(hiddenFor[viewerId] ?? []) },
    games: { tierlist: { getMany: (ids: string[]) => ids.map(card) }, tournament: { getMany: () => [] }, quiz: { getMany: () => [] } },
    resolveProfiles: (ids: string[]) => new Map(ids.map((id) => [id, { username: `user-${id}`, avatarUrl: null }])),
    readerGlyphFor: () => null,
  } as never;
  const engagementRepo = { gameEngagement: () => new Map() };
  const service = createTopShelfService({ gatherer: createShelfGatherer({ engagementRepo, community, shelf, now: () => clock.at }), community, shelf, now: () => clock.at });
  return { service, calls, clock };
}

test("main view returns a podium of three and one leader per board", () => {
  const { service } = setup();
  const result = service.getTopShelf({ period: "all", genre: null });
  assert.deepEqual(result.boards.champions?.map((b) => b.workId), ["w1", "w2", "w3"]);
  assert.deepEqual(result.boards.tiered?.map((b) => b.workId), ["w1"]);
  assert.equal(result.games.length, 3);
  assert.equal(result.boards.champions?.[0]?.coverUrl, "https://cdn.test/w1.jpg");
  assert.equal(result.boards.champions?.[0]?.title, "Title w1");
});

test("a board view returns that board's top ten only", () => {
  const { service } = setup();
  const result = service.getTopShelf({ period: "all", genre: null, view: "tiered" });
  assert.deepEqual(Object.keys(result.boards), ["tiered"]);
  assert.deepEqual(result.boards.tiered?.map((b) => b.workId), ["w1", "w2", "w3", "w4"]);
  assert.deepEqual(result.games, []);
  const rising = service.getTopShelf({ period: "all", genre: null, view: "risingStar" });
  assert.deepEqual(rising.boards, { risingStar: [] });
});

test("games view returns games only", () => {
  const { service } = setup();
  const result = service.getTopShelf({ period: "all", genre: null, view: "games" });
  assert.deepEqual(result.boards, {});
  assert.deepEqual(result.games.map((g) => g.item.content.id), ["t1", "t2", "t3"]);
  assert.equal(result.games[0]?.votes, 3);
});

test("only returned works get a card", () => {
  const { service, calls } = setup();
  service.getTopShelf({ period: "all", genre: null });
  assert.deepEqual([...new Set(calls.pages)].sort(), ["w1", "w2", "w3"]);
});

test("reuses a cached result within 60 seconds", () => {
  const { service, calls, clock } = setup();
  const first = service.getTopShelf({ period: "month", genre: null });
  clock.at += 59_000;
  assert.deepEqual(service.getTopShelf({ period: "month", genre: null }), first);
  service.getTopShelf({ period: "month", genre: "Fantasy" });
  service.getTopShelf({ period: "month", genre: null, view: "games" });
  assert.equal(calls.facts.length, 1);
  assert.equal(calls.facts[0], "2026-09-30T23:00:00.000Z");
  clock.at += 2_000;
  service.getTopShelf({ period: "month", genre: null });
  assert.equal(calls.facts.length, 2);
});

test("does not reuse a cached month result after the Lisbon month rolls over", () => {
  const { service, calls, clock } = setup({ at: Date.parse("2026-10-31T23:59:30Z") });
  service.getTopShelf({ period: "month", genre: null });
  clock.at += 40_000;
  service.getTopShelf({ period: "month", genre: null });
  assert.equal(calls.facts.length, 2);
  assert.equal(calls.facts[1], "2026-11-01T00:00:00.000Z");
});

test("drops expired cache entries on write", () => {
  const { service, calls, clock } = setup();
  const start = clock.at;
  service.getTopShelf({ period: "all", genre: null });
  clock.at = start + 61_000;
  service.getTopShelf({ period: "month", genre: null });
  clock.at = start + 30_000;
  service.getTopShelf({ period: "all", genre: null });
  assert.equal(calls.facts.length, 3);
});

test("a viewer's blocked owners leave their games list but not the shared book boards", () => {
  const { service, calls } = setup(undefined, { a: ["u2"] });
  const games = (viewerId?: string) => service.getTopShelf({ period: "all", genre: null, view: "games" }, viewerId).games.map((g) => g.item.content.id);
  assert.deepEqual(games("a"), ["t1", "t3"]);
  assert.deepEqual(games("c"), ["t1", "t2", "t3"]);
  assert.deepEqual(games(), ["t1", "t2", "t3"]);
  const boards = (viewerId?: string) => service.getTopShelf({ period: "all", genre: null, view: "tiered" }, viewerId).boards;
  assert.deepEqual(boards("a"), boards("c"));
  assert.deepEqual(boards("a").tiered?.map((b) => b.workId), ["w1", "w2", "w3", "w4"]);
  assert.equal(calls.facts.length, 1);
});
