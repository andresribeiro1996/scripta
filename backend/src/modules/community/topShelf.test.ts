import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameShelfFact } from "./domain/games.js";
import { addMonths, lisbonMonth, lisbonMonthStart, rankTopShelf, topShelfMonthStart, type ShelfInput } from "./topShelf.js";

process.env.TZ = "America/Sao_Paulo";

const game = (over: Partial<GameShelfFact> & Pick<GameShelfFact, "kind" | "id">): GameShelfFact => ({ ownerUserId: "u1", open: true, promoted: false, createdAt: "2026-10-05T00:00:00.000Z", voters: 5, votesSince: 0, signedInVotesSince: 0, workIds: [], placements: [], champion: null, ...over });
const input = (over: Partial<ShelfInput> = {}): ShelfInput => ({ games: [], engagement: new Map(), visibleOwners: new Set(["u1"]), canonical: new Map(), genres: new Map(), ...over });
const all = { since: null, genre: null };
const ids = (r: Array<{ workId: string }> | undefined) => (r ?? []).map((x) => x.workId);

test("topShelfMonthStart is the first of the month in Lisbon", () => {
  assert.equal(topShelfMonthStart(new Date("2026-10-21T10:00:00Z")), "2026-09-30T23:00:00.000Z");
  assert.equal(topShelfMonthStart(new Date("2026-11-15T12:00:00Z")), "2026-11-01T00:00:00.000Z");
  assert.equal(topShelfMonthStart(new Date("2026-09-30T23:30:00Z")), "2026-09-30T23:00:00.000Z");
});

test("ignores games under the vote bar", () => {
  const r = rankTopShelf(input({ games: [game({ kind: "quiz", id: "a", voters: 4, workIds: ["w1"] }), game({ kind: "quiz", id: "b", voters: 5, workIds: ["w2"] })] }), all);
  assert.deepEqual(ids(r.boards.quizzed), ["w2"]);
});

test("ignores games whose owner is hidden but keeps promoted lists", () => {
  const r = rankTopShelf(input({
    visibleOwners: new Set(),
    games: [game({ kind: "quiz", id: "a", workIds: ["w1"] }), game({ kind: "tierlist", id: "t", promoted: true, workIds: ["w2"] }), game({ kind: "tierlist", id: "u", workIds: ["w3"] })],
  }), all);
  assert.deepEqual(ids(r.boards.quizzed), []);
  assert.deepEqual(ids(r.boards.tiered), ["w2"]);
});

test("counts a work once per game after canonicalizing", () => {
  const r = rankTopShelf(input({ canonical: new Map([["w1b", "w1"]]), games: [game({ kind: "quiz", id: "a", workIds: ["w1", "w1b"] })] }), all);
  assert.deepEqual(r.boards.quizzed, [{ workId: "w1", value: 1 }]);
});

test("scores a title 3 and an appearance 1", () => {
  const r = rankTopShelf(input({
    games: [game({ kind: "tournament", id: "a", workIds: ["w1", "w2"], champion: { workId: "w1", settledAt: "2026-10-06T00:00:00.000Z" } }), game({ kind: "quiz", id: "q", workIds: ["w1", "w2"] })],
  }), all);
  assert.deepEqual(r.boards.champions, [{ workId: "w1", value: 5 }, { workId: "w2", value: 2 }]);
  assert.deepEqual(r.boards.crowned, [{ workId: "w1", value: 1 }]);
});

test("breaks ties by titles, latest appearance, work id", () => {
  const q = (id: string, day: string, workIds: string[]) => game({ kind: "quiz", id, createdAt: `2026-10-${day}T00:00:00.000Z`, workIds });
  const r = rankTopShelf(input({
    games: [q("q1", "01", ["wz", "wa", "wb"]), q("q2", "02", ["wz", "wc", "wd"]), q("q3", "03", ["wz"]), q("q4", "04", ["wz"]), game({ kind: "tournament", id: "t", workIds: ["we"], champion: { workId: "we", settledAt: "2026-09-01T00:00:00.000Z" } })],
  }), all);
  assert.deepEqual(ids(r.boards.champions), ["we", "wz", "wc", "wd", "wa", "wb"]);
});

test("champions tie-break uses appearance publish time, not title settle time", () => {
  const t = (id: string, workId: string, createdAt: string, settledAt: string) => game({ kind: "tournament", id, createdAt, workIds: [workId], champion: { workId, settledAt } });
  const r = rankTopShelf(input({
    games: [t("a", "wa", "2026-10-10T00:00:00.000Z", "2026-10-12T00:00:00.000Z"), t("b", "wb", "2026-10-01T00:00:00.000Z", "2026-10-20T00:00:00.000Z")],
  }), all);
  assert.deepEqual(r.boards.champions, [{ workId: "wa", value: 4 }, { workId: "wb", value: 4 }]);
});

test("highest tier needs three lists and ranks lower scores first", () => {
  const place = (workId: string, tierIndex: number) => ({ workId, tierIndex, tierCount: 5, ranksWorstFirst: false, castAt: "2026-10-06T00:00:00.000Z" });
  const lists = ["a", "b", "c"].map((id) => game({ kind: "tierlist", id, workIds: ["w1", "w2", "w3"], placements: [place("w1", 0), place("w2", 3), place("w3", 1)] }));
  const r = rankTopShelf(input({ games: [...lists, game({ kind: "tierlist", id: "d", placements: [place("w4", 0)] })] }), all);
  assert.deepEqual(r.boards.highestTier, [{ workId: "w1", value: 0 }, { workId: "w3", value: 0.25 }, { workId: "w2", value: 0.75 }]);
  const some = rankTopShelf(input({ games: lists.slice(0, 2) }), all);
  assert.deepEqual(some.boards.highestTier, []);
});

test("highest tier counts only placements cast in the period", () => {
  const place = (castAt: string) => ({ workId: "w1", tierIndex: 0, tierCount: 5, ranksWorstFirst: false, castAt });
  const lists = ["a", "b", "c"].map((id) => game({ kind: "tierlist", id, placements: [place("2026-09-01T00:00:00.000Z")] }));
  const r = rankTopShelf(input({ games: lists }), { since: "2026-10-01T00:00:00.000Z", genre: null });
  assert.deepEqual(r.boards.highestTier, []);
});

test("rising star uses first appearance in any visible game", () => {
  const since = "2026-10-01T00:00:00.000Z";
  const r = rankTopShelf(input({
    games: [
      game({ kind: "quiz", id: "old", createdAt: "2026-08-01T00:00:00.000Z", voters: 0, workIds: ["w1"] }),
      game({ kind: "quiz", id: "new", workIds: ["w1", "w2"] }),
      game({ kind: "tierlist", id: "t", workIds: ["w2", "w3"] }),
    ],
  }), { since, genre: null });
  assert.deepEqual(r.boards.risingStar, [{ workId: "w2", value: 2 }, { workId: "w3", value: 1 }]);
  assert.equal(rankTopShelf(input(), all).boards.risingStar, undefined);
});

test("rising star drops works with no qualifying appearance", () => {
  const r = rankTopShelf(input({ games: [game({ kind: "quiz", id: "a", voters: 1, workIds: ["w1"] })] }), { since: "2026-10-01T00:00:00.000Z", genre: null });
  assert.deepEqual(r.boards.risingStar, []);
});

test("uses the publish event time, falling back to createdAt", () => {
  const since = "2026-10-01T00:00:00.000Z";
  const r = rankTopShelf(input({
    games: [game({ kind: "quiz", id: "a", createdAt: "2026-09-01T00:00:00.000Z", workIds: ["w1"] }), game({ kind: "quiz", id: "b", createdAt: "2026-09-01T00:00:00.000Z", workIds: ["w2"] }), game({ kind: "quiz", id: "c", createdAt: "2026-09-01T00:00:00.000Z", workIds: ["w3"] })],
    engagement: new Map([
      ["quiz:a", { publishedAt: "2026-10-02T00:00:00.000Z", likes: 0, comments: 0 }],
      ["quiz:b", { publishedAt: "2026-09-02T00:00:00.000Z", likes: 0, comments: 0 }],
    ]),
  }), { since, genre: null });
  assert.deepEqual(ids(r.boards.quizzed), ["w1"]);
});

test("genre filters book boards and empties genreChampions", () => {
  const genres = new Map([["w1", { genres: ["Fantasy"] }], ["w2", { genres: ["Horror"] }]]);
  const base = input({ genres, games: [game({ kind: "quiz", id: "a", workIds: ["w1", "w2", "w3"] })] });
  const open = rankTopShelf(base, all);
  assert.deepEqual(open.genreChampions.map((g) => [g.genre, g.entry.workId]), [["Fantasy", "w1"], ["Horror", "w2"]]);
  const picked = rankTopShelf(base, { since: null, genre: "Fantasy" });
  assert.deepEqual(ids(picked.boards.quizzed), ["w1"]);
  assert.deepEqual(ids(picked.boards.champions), ["w1"]);
  assert.deepEqual(picked.genreChampions, []);
});

test("genres lists every genre even when one is selected", () => {
  const genres = new Map([["w1", { genres: ["Fantasy"] }], ["w2", { genres: ["Horror"] }], ["w3", { genres: ["Horror"] }]]);
  const base = input({ genres, games: [game({ kind: "quiz", id: "a", workIds: ["w1", "w2", "w3"] }), game({ kind: "quiz", id: "b", workIds: ["w2"] })] });
  assert.deepEqual(rankTopShelf(base, { since: null, genre: "Fantasy" }).genres, ["Horror", "Fantasy"]);
});

test("genres includes a genre whose only entries are on another board", () => {
  const place = { workId: "w1", tierIndex: 0, tierCount: 5, ranksWorstFirst: false, castAt: "2026-10-06T00:00:00.000Z" };
  const lists = ["a", "b", "c"].map((id) => game({ kind: "tierlist", id, createdAt: "2026-09-01T00:00:00.000Z", placements: [place] }));
  const genres = new Map([["w1", { genres: ["Sci-Fi"] }], ["w2", { genres: ["Horror"] }]]);
  const r = rankTopShelf(input({ genres, games: [...lists, game({ kind: "quiz", id: "q", workIds: ["w2"] })] }), { since: "2026-10-01T00:00:00.000Z", genre: null });
  assert.deepEqual(ids(r.boards.highestTier), ["w1"]);
  assert.deepEqual(r.genres, ["Horror", "Sci-Fi"]);
});

test("hottest games sum likes votes and comments in the period and ignore the vote bar", () => {
  const r = rankTopShelf(input({
    visibleOwners: new Set(["u1"]),
    games: [game({ kind: "quiz", id: "q", voters: 1, votesSince: 3 }), game({ kind: "quiz", id: "idle" }), game({ kind: "tierlist", id: "t", votesSince: 1 }), game({ kind: "tierlist", id: "hidden", ownerUserId: "x", votesSince: 9 }), game({ kind: "tournament", id: "n", votesSince: 0 })],
    engagement: new Map([
      ["quiz:q", { publishedAt: "2026-10-01T00:00:00.000Z", likes: 2, comments: 1 }],
      ["tournament:n", { publishedAt: "2026-10-01T00:00:00.000Z", likes: 1, comments: 0 }],
    ]),
  }), { since: "2026-10-01T00:00:00.000Z", genre: null });
  assert.deepEqual(r.games.map((g) => [g.ref.kind, g.ref.id, g.likes, g.votes, g.comments]), [["quiz", "q", 2, 3, 1], ["tournament", "n", 1, 0, 0], ["tierlist", "t", 0, 1, 0]]);
});

test("lisbonMonth and lisbonMonthStart around DST and year ends", () => {
  assert.equal(lisbonMonth(new Date("2026-10-31T23:30:00Z")), "2026-10");
  assert.equal(lisbonMonth(new Date("2026-12-31T23:30:00Z")), "2026-12");
  assert.equal(lisbonMonthStart("2026-11"), "2026-11-01T00:00:00.000Z");
  assert.equal(lisbonMonthStart("2026-10"), "2026-09-30T23:00:00.000Z");
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2027-01", -1), "2026-12");
});

test("rankTopShelf with until ignores later appearances, placements and titles", () => {
  const range = { since: "2026-10-01T00:00:00.000Z", until: "2026-11-01T00:00:00.000Z", genre: null };
  const place = (workId: string, castAt: string) => ({ workId, tierIndex: 0, tierCount: 5, ranksWorstFirst: false, castAt });
  const lists = ["a", "b", "c"].map((id) => game({ kind: "tierlist", id, placements: [place("w1", "2026-10-06T00:00:00.000Z"), place("w2", "2026-11-06T00:00:00.000Z")] }));
  const r = rankTopShelf(input({
    games: [...lists, game({ kind: "quiz", id: "late", createdAt: "2026-11-02T00:00:00.000Z", workIds: ["w3"] }), game({ kind: "tournament", id: "t", workIds: ["w4"], champion: { workId: "w4", settledAt: "2026-11-03T00:00:00.000Z" } })],
  }), range);
  assert.deepEqual(ids(r.boards.highestTier), ["w1"]);
  assert.deepEqual(ids(r.boards.quizzed), []);
  assert.deepEqual(r.boards.crowned, []);
  assert.equal(ids(r.boards.risingStar).includes("w3"), false);
  assert.equal(r.visibleGames.length, 5);
});

test("a game with 1 signed-in voter outranks a game with 50 anonymous voters", () => {
  const r = rankTopShelf(input({
    games: [
      game({ kind: "quiz", id: "anon", voters: 50, votesSince: 50, workIds: ["w1"] }),
      game({ kind: "quiz", id: "signed", voters: 5, votesSince: 5, signedInVotesSince: 1, workIds: ["w2"] })
    ]
  }), all);
  assert.deepEqual(r.games.map((g) => g.ref.id), ["signed", "anon"]);
});

test("a game with signed-in likes and comments outranks one with a single signed-in vote", () => {
  const r = rankTopShelf(input({
    games: [
      game({ kind: "quiz", id: "voted", voters: 5, votesSince: 5, signedInVotesSince: 1, workIds: ["w1"] }),
      game({ kind: "quiz", id: "liked", voters: 5, votesSince: 5, workIds: ["w2"] })
    ],
    engagement: new Map([["quiz:liked", { publishedAt: "2026-10-02T00:00:00.000Z", likes: 30, comments: 10 }]])
  }), all);
  assert.deepEqual(r.games.map((g) => g.ref.id), ["liked", "voted"]);
});

test("a guest-only game above MIN voters is still eligible", () => {
  const r = rankTopShelf(input({ games: [game({ kind: "quiz", id: "guests", voters: 6, votesSince: 6, workIds: ["w1"] })] }), all);
  assert.deepEqual(ids(r.boards.quizzed), ["w1"]);
  assert.deepEqual(r.games.map((g) => g.ref.id), ["guests"]);
});
