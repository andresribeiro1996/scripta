import assert from "node:assert/strict";
import test from "node:test";
import { recentAwardsFrom, rollUpAwards, type AwardYearRow } from "./awards.js";

const row = (prize: string, won: boolean, workId: string, createdAt: string, honoree: string | null = null): AwardYearRow => ({ prize, won, honoree, createdAt, workId });
const SINCE = "2026-01-01T00:00:00.000Z";

test("recentAwardsFrom dates a prize from its first win and ignores later wins", () => {
  const award = recentAwardsFrom([row("booker", true, "a", "2026-03-01T00:00:00.000Z"), row("booker", true, "b", "2026-04-01T00:00:00.000Z")], 2026, SINCE)[0]!;
  assert.equal(award.announcedAt, "2026-03-01T00:00:00.000Z");
  assert.deepEqual(award.winnerWorkIds, ["a", "b"]);
});

test("recentAwardsFrom takes the first non-null honoree among the wins", () => {
  const award = recentAwardsFrom([row("nobel-literature", true, "a", "2026-03-01T00:00:00.000Z"), row("nobel-literature", true, "b", "2026-03-01T00:00:00.000Z", "X")], 2026, SINCE)[0]!;
  assert.equal(award.honoree, "X");
});

test("recentAwardsFrom drops prizes announced before since or with only nominations", () => {
  const rows = [row("booker", true, "a", "2025-12-31T00:00:00.000Z"), row("hugo-novel", false, "b", "2026-03-01T00:00:00.000Z")];
  assert.deepEqual(recentAwardsFrom(rows, 2026, SINCE), []);
});

test("recentAwardsFrom lists nominees without winners or duplicates, in first-seen order", () => {
  const at = "2026-03-01T00:00:00.000Z";
  const award = recentAwardsFrom([row("booker", false, "n2", at), row("booker", true, "w", at), row("booker", false, "w", at), row("booker", false, "n1", at), row("booker", false, "n2", at)], 2026, SINCE)[0]!;
  assert.deepEqual(award.nomineeWorkIds, ["n2", "n1"]);
});

test("recentAwardsFrom orders by announcedAt descending, then prize-list order", () => {
  const same = "2026-03-01T00:00:00.000Z";
  const rows = [row("hugo-novel", true, "a", same), row("booker", true, "b", same), row("camoes", true, "c", "2026-05-01T00:00:00.000Z")];
  assert.deepEqual(recentAwardsFrom(rows, 2026, SINCE).map((award) => award.prize), ["camoes", "booker", "hugo-novel"]);
});

test("rollUpAwards keeps a win whichever row comes first", () => {
  const nomination = { root: "w", prize: "booker", year: 2020, won: false };
  const win = { ...nomination, won: true };
  assert.deepEqual(rollUpAwards([nomination, win]).get("w"), [{ prize: "booker", year: 2020, won: true }]);
  assert.deepEqual(rollUpAwards([win, nomination]).get("w"), [{ prize: "booker", year: 2020, won: true }]);
});

test("rollUpAwards orders won first, then year descending, then prize ascending", () => {
  const rows = [
    { root: "w", prize: "hugo-novel", year: 2019, won: false },
    { root: "w", prize: "nebula-novel", year: 2018, won: true },
    { root: "w", prize: "hugo-novel", year: 2020, won: true },
    { root: "w", prize: "booker", year: 2020, won: true },
    { root: "w", prize: "booker", year: 2021, won: false }
  ];
  assert.deepEqual(rollUpAwards(rows).get("w")!.map((award) => `${award.prize}:${award.year}`), ["booker:2020", "hugo-novel:2020", "nebula-novel:2018", "booker:2021", "hugo-novel:2019"]);
});

test("rollUpAwards keeps roots apart", () => {
  const rolled = rollUpAwards([{ root: "a", prize: "booker", year: 2020, won: true }, { root: "b", prize: "booker", year: 2020, won: false }]);
  assert.deepEqual([...rolled].map(([root, awards]) => [root, awards.map((award) => award.won)]), [["a", [true]], ["b", [false]]]);
});
