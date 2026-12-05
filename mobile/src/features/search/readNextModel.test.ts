import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReadNext, TopShelfBook } from "@scripta/shared";
import { needsTieredBoard, readNextRows } from "./readNextModel.js";

const base = (id: string) => ({ workId: id, title: `T ${id}`, author: "A", coverUrl: null, coverColor: null });
const tier = (id: string): TopShelfBook => ({ workId: id, title: `T ${id}`, author: "A", coverUrl: `c-${id}`, value: 1 });
const none = new Set<string>();
const readNext: ReadNext = {
  sections: [
    { kind: "genre", genre: "Fantasy", books: [base("g1")] },
    { kind: "prizes", books: [{ ...base("p1"), prize: "booker", year: 2023 }] },
    { kind: "authors", books: [base("a1")] },
    { kind: "series", books: [{ ...base("s1"), series: "The Expanse", position: 3 }] },
  ],
};

test("rows follow series, authors, tier lists, prizes, genre", () => {
  const rows = readNextRows(readNext, { highestTier: [tier("t1")] }, none, "en");
  assert.deepEqual(rows.map((row) => row.key), ["series", "authors", "tierLists", "prizes", "genre"]);
  assert.equal(rows[4]?.genre, "Fantasy");
  assert.equal(rows[2]?.board, "highestTier");
  assert.deepEqual(rows[0]?.books, [{ workId: "s1", title: "T s1", coverUrl: null, caption: "Book 3 · The Expanse" }]);
});

test("tier row falls back to the tiered board when highest tier is all owned or empty", () => {
  const boards = { highestTier: [tier("t1")], tiered: [tier("t2")] };
  assert.deepEqual(readNextRows(undefined, boards, new Set(["t1"]), "en").map((row) => [row.board, row.books[0]?.workId]), [["tiered", "t2"]]);
  assert.deepEqual(readNextRows(undefined, { highestTier: [], tiered: [tier("t2")] }, none, "en").map((row) => row.board), ["tiered"]);
});

test("tier row drops owned books and caps at ten", () => {
  const many = Array.from({ length: 14 }, (_, i) => tier(`t${i}`));
  const rows = readNextRows(undefined, { highestTier: many }, new Set(["t0"]), "en");
  assert.equal(rows[0]?.books.length, 10);
  assert.equal(rows[0]?.books[0]?.workId, "t1");
  assert.equal(rows[0]?.books[0]?.caption, null);
  assert.equal(rows[0]?.books[0]?.coverUrl, "c-t1");
});

test("server rows drop books the reader has since added", () => {
  const rows = readNextRows(readNext, {}, new Set(["s1", "g1"]), "en");
  assert.deepEqual(rows.map((row) => row.key), ["authors", "prizes"]);
});

test("a book shown in an earlier row is dropped from later rows", () => {
  const dup: ReadNext = {
    sections: [
      { kind: "prizes", books: [{ ...base("t1"), prize: "booker", year: 2009 }, { ...base("p2"), prize: "booker", year: 2010 }] },
      { kind: "genre", genre: "Fantasy", books: [base("t1"), base("g2")] },
    ],
  };
  const rows = readNextRows(dup, { highestTier: [tier("t1")] }, none, "en");
  assert.deepEqual(rows.map((row) => [row.key, row.books.map((book) => book.workId)]), [["tierLists", ["t1"]], ["prizes", ["p2"]], ["genre", ["g2"]]]);
});

test("needsTieredBoard only once highest tier loaded with nothing unowned", () => {
  assert.equal(needsTieredBoard(undefined, none), false);
  assert.equal(needsTieredBoard([], none), true);
  assert.equal(needsTieredBoard([tier("t1")], none), false);
  assert.equal(needsTieredBoard([tier("t1")], new Set(["t1"])), true);
});

test("empty rows are dropped", () => {
  assert.deepEqual(readNextRows({ sections: [{ kind: "authors", books: [] }] }, {}, none, "en"), []);
  assert.deepEqual(readNextRows(undefined, {}, none, "en"), []);
});

test("prize captions are localized", () => {
  const rows = readNextRows(readNext, {}, none, "pt-PT");
  assert.equal(rows.find((row) => row.key === "prizes")?.books[0]?.caption, "Prémio Booker 2023");
});
