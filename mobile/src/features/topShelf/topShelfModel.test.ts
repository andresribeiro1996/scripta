import assert from "node:assert/strict";
import { test } from "node:test";
import type { TopShelf, TopShelfBook, TopShelfGame } from "@scripta/shared";
import { bannerLines, barFraction, boardTitle, gameScoreLabel, gameStats, genreMenu, emptySections, topShelfTeaser, valueLabel, visibleBoards } from "./topShelfModel.js";

const book = (value: number): TopShelfBook => ({ workId: "w", title: "Dune", author: "Herbert", coverUrl: null, value });
const data = (overrides: Partial<TopShelf> = {}): TopShelf => ({ period: "month", genre: null, genres: [], boards: {}, genreChampions: [], games: [], ...overrides });

test("valueLabel uses titles and tier bands", () => {
  assert.equal(valueLabel("crowned", 5, "en"), "5 titles");
  assert.equal(valueLabel("crowned", 1, "en"), "1 title");
  assert.equal(valueLabel("champions", 1, "en"), "1 pt");
  assert.equal(valueLabel("tiered", 12, "en"), "12 lists");
  assert.equal(valueLabel("highestTier", 0.05, "en"), "Top tier");
  assert.equal(valueLabel("highestTier", 0.95, "en"), "Bottom tier");
  assert.equal(valueLabel("quizzed", 7, "en"), "7 quizzes");
  assert.equal(valueLabel("risingStar", 4, "en"), "4 games");
  assert.equal(valueLabel("champions", 9, "en"), "9 pts");
});

test("visibleBoards hides rising star for all time", () => {
  assert.deepEqual(visibleBoards("month"), ["crowned", "tiered", "highestTier", "quizzed", "risingStar"]);
  assert.deepEqual(visibleBoards("all"), ["crowned", "tiered", "highestTier", "quizzed"]);
});

test("keeps the selected genre in the menu", () => {
  assert.deepEqual(genreMenu(["Fantasy", "Horror"], "Horror"), ["Fantasy", "Horror"]);
  assert.deepEqual(genreMenu(["Fantasy"], "Poetry"), ["Fantasy", "Poetry"]);
  assert.deepEqual(genreMenu(["Fantasy"], null), ["Fantasy"]);
});

test("emptySections", () => {
  assert.deepEqual(emptySections(data()), { podium: true, records: true, genres: true, games: true });
  const filled = data({
    boards: { champions: [book(9)], crowned: [book(1)] },
    genreChampions: [{ genre: "Fantasy", book: book(3) }],
    games: [{} as TopShelfGame],
  });
  assert.deepEqual(emptySections(filled), { podium: false, records: false, genres: false, games: false });
});

test("boardTitle names genre champions", () => {
  assert.equal(boardTitle("crowned", null, "en"), "Most crowned");
  assert.equal(boardTitle("tiered", null, "en"), "Most tiered");
  assert.equal(boardTitle("highestTier", null, "en"), "Highest tier");
  assert.equal(boardTitle("quizzed", null, "en"), "Most quizzed");
  assert.equal(boardTitle("risingStar", null, "en"), "Rising star");
  assert.equal(boardTitle("games", null, "en"), "Hottest games");
  assert.equal(boardTitle("champions", null, "en"), "Champions");
  assert.equal(boardTitle("champions", "Fantasy", "en"), "Fantasy champions");
});

test("gameScoreLabel sums likes votes comments", () => {
  assert.equal(gameScoreLabel({ item: {} as TopShelfGame["item"], likes: 40, votes: 30, comments: 4 }, "en"), "74 interactions");
  assert.equal(gameScoreLabel({ item: {} as TopShelfGame["item"], likes: 1, votes: 0, comments: 0 }, "en"), "1 interaction");
});

test("barFraction is proportional to the leader and inverted for tier position", () => {
  assert.equal(barFraction("crowned", 5, 5), 1);
  assert.equal(barFraction("crowned", 1, 4), 0.25);
  assert.equal(barFraction("crowned", 0, 4), 0.04);
  assert.equal(barFraction("highestTier", 0.2, 0.2), 0.8);
});

test("Top Shelf labels pluralise and name genres in Portuguese", () => {
  assert.equal(valueLabel("crowned", 1, "pt-PT"), "1 título");
  assert.equal(valueLabel("crowned", 2, "pt-PT"), "2 títulos");
  assert.equal(valueLabel("quizzed", 7, "pt-PT"), "7 quizzes");
  assert.equal(valueLabel("highestTier", 0.05, "pt-PT"), "Nível de topo");
  assert.equal(gameScoreLabel({ item: {} as TopShelfGame["item"], likes: 1, votes: 0, comments: 0 }, "pt-PT"), "1 interação");
  assert.equal(boardTitle("champions", "Fantasy", "pt-PT"), "Campeões de Fantasia");
  assert.equal(boardTitle("crowned", null, "pt-PT"), "Mais coroados");
});

const statGame = (content: Record<string, unknown>, extra: Partial<TopShelfGame> = {}): TopShelfGame => ({ item: { content } as unknown as TopShelfGame["item"], likes: 1, votes: 1, comments: 1, ...extra });

test("top shelf stats say singular and plural nouns", () => {
  assert.deepEqual(gameStats(statGame({ kind: "tournament", voterCount: 1 }), "en").map((stat) => stat.label), ["1 like", "1 voter", "1 comment"]);
  assert.deepEqual(gameStats(statGame({ kind: "tournament", voterCount: 4 }, { likes: 2, comments: 3 }), "en").map((stat) => stat.label), ["2 likes", "4 voters", "3 comments"]);
  assert.deepEqual(gameStats(statGame({ kind: "tournament", voterCount: 4 }, { likes: 2, comments: 3 }), "pt-PT").map((stat) => stat.label), ["2 gostos", "4 votantes", "3 comentários"]);
});

test("a tournament without voters leaves the people stat out", () => {
  const stats = gameStats(statGame({ kind: "tournament" }), "en");
  assert.deepEqual(stats.map((stat) => stat.icon), ["like", "comment"]);
});

test("tier lists and quizzes count votes", () => {
  for (const kind of ["tierlist", "quiz"]) {
    const stats = gameStats(statGame({ kind }, { votes: 5 }), "en");
    assert.deepEqual(stats.map((stat) => [stat.icon, stat.value, stat.label]), [["like", "1", "1 like"], ["community", "5", "5 votes"], ["comment", "1", "1 comment"]]);
  }
});

const teaserGame = { item: {}, likes: 0, votes: 0, comments: 0 } as unknown as TopShelfGame;

test("topShelfTeaser waits for the month", () => {
  assert.equal(topShelfTeaser(undefined, undefined), null);
});

test("topShelfTeaser prefers the month", () => {
  const month = data({ boards: { champions: [book(9)] }, games: [teaserGame] });
  const all = data({ period: "all", boards: { champions: [book(3)] }, games: [teaserGame] });
  assert.deepEqual(topShelfTeaser(month, all), { champion: book(9), game: teaserGame, period: "month", podium: [book(9)] });
});

test("topShelfTeaser shows a month game without a champion", () => {
  assert.deepEqual(topShelfTeaser(data({ games: [teaserGame] }), undefined), { champion: null, game: teaserGame, period: "month", podium: [] });
});

test("topShelfTeaser waits for all-time when the month is empty", () => {
  assert.equal(topShelfTeaser(data(), undefined), null);
});

test("topShelfTeaser falls back to all-time", () => {
  assert.deepEqual(topShelfTeaser(data(), data({ period: "all", boards: { champions: [book(3)] } })), { champion: book(3), game: null, period: "all", podium: [book(3)] });
});

test("topShelfTeaser hides when both are empty", () => {
  assert.equal(topShelfTeaser(data(), data({ period: "all" })), null);
});

test("topShelfTeaser keeps three podium books", () => {
  const month = data({ boards: { champions: [book(9), book(8), book(7), book(6)] } });
  assert.deepEqual(topShelfTeaser(month, undefined)?.podium, [book(9), book(8), book(7)]);
});

test("bannerLines names the live leader", () => {
  const teaser = (period: "month" | "all") => ({ champion: book(9), game: null, period, podium: [book(9)] });
  assert.deepEqual(bannerLines(teaser("month"), "en", "2026-11"), { caption: "Top Shelf · November", body: "Dune leads" });
  assert.deepEqual(bannerLines(teaser("all"), "en", "2026-11"), { caption: "Top Shelf · All time", body: "Dune leads" });
});

test("bannerLines falls back without a champion", () => {
  const fallback = { caption: "Top Shelf", body: "This month's champions and hottest games" };
  assert.deepEqual(bannerLines(null, "en", "2026-11"), fallback);
  assert.deepEqual(bannerLines({ champion: null, game: teaserGame, period: "month", podium: [] }, "en", "2026-11"), fallback);
});
