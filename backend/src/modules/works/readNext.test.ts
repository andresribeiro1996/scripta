import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReadNext, buildReadNextGlobals, createStaleCache, lovedAuthors, READ_NEXT_MIN_SECTIONS, READ_NEXT_ROW, type ReadNextInput } from "./readNext.js";

function input(overrides: Partial<ReadNextInput> = {}): ReadNextInput {
  return {
    reader: [],
    series: [],
    authorWorks: new Map(),
    winners: [],
    genreRanking: new Map(),
    readerGenres: new Map(),
    minSections: READ_NEXT_MIN_SECTIONS,
    ...overrides,
  };
}

const finished = (workId: string, author = "A", rating: number | null = null) => ({ workId, author, readStatus: 2 as const, rating });

test("series row picks the lowest unowned whole position per series", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("s1"), finished("s3")],
      series: [
        {
          workId: "s1",
          name: "Saga",
          members: [
            { workId: "s1", position: 1 },
            { workId: "s2", position: 2 },
            { workId: "s3", position: 3 },
            { workId: "s4", position: 4 },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(picks, [{ kind: "series", books: [{ workId: "s2", series: "Saga", position: 2 }] }]);
});

test("series from want-to-read only books are ignored", () => {
  const picks = buildReadNext(
    input({
      reader: [{ workId: "s1", author: "A", readStatus: 0, rating: null }],
      series: [{ workId: "s1", name: "Saga", members: [{ workId: "s1", position: 1 }, { workId: "s2", position: 2 }] }],
    }),
  );
  assert.deepEqual(picks, []);
});

test("series rows follow reader order", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("b1"), finished("a1")],
      series: [
        { workId: "a1", name: "Alpha", members: [{ workId: "a1", position: 1 }, { workId: "a2", position: 2 }] },
        { workId: "b1", name: "Beta", members: [{ workId: "b1", position: 1 }, { workId: "b2", position: 2 }] },
      ],
    }),
  );
  assert.deepEqual(picks, [
    {
      kind: "series",
      books: [
        { workId: "b2", series: "Beta", position: 2 },
        { workId: "a2", series: "Alpha", position: 2 },
      ],
    },
  ]);
});

test("lovedAuthors needs a 4+ finished book or two finished books", () => {
  assert.deepEqual(lovedAuthors([finished("1", "Five", 5)]), ["five"]);
  assert.deepEqual(lovedAuthors([finished("1", "Pair"), finished("2", "Pair")]), ["pair"]);
  assert.deepEqual(lovedAuthors([finished("1", "Three", 3)]), []);
  assert.deepEqual(lovedAuthors([{ workId: "1", author: "Reading", readStatus: 1, rating: 5 }]), []);
  assert.deepEqual(lovedAuthors([finished("1", "", 5), finished("2", "  ", 5)]), []);
  assert.deepEqual(lovedAuthors([finished("1", "Ursula K. Le Guin, Translator", 5)]), ["ursula k le guin"]);
});

test("lovedAuthors keeps first-appearance order and caps at ten", () => {
  const reader = Array.from({ length: 12 }, (_, i) => finished(`w${i}`, `Author ${String.fromCharCode(97 + i)}`, 5));
  const keys = lovedAuthors(reader);
  assert.equal(keys.length, 10);
  assert.equal(keys[0], "author a");
  assert.equal(keys[9], "author j");
});

test("authors row interleaves up to three per author", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("a0", "A", 5), finished("b0", "B", 5)],
      authorWorks: new Map([
        ["a", ["a0", "A1", "A2", "A3", "A4", "A5"]],
        ["b", ["b0", "B1", "B2"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [{ kind: "authors", workIds: ["A1", "B1", "A2", "B2", "A3"] }]);
});

test("owned works never appear in any row", () => {
  const picks = buildReadNext(
    input({
      reader: [{ workId: "own", author: "A", readStatus: 0, rating: null }],
      winners: [{ workId: "own", prize: "booker", year: 2020 }],
      genreRanking: new Map([["Fantasy", ["own"]]]),
    }),
  );
  assert.deepEqual(picks, []);
});

test("a work appears in only the first server row that picks it", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("a0", "A", 5)],
      authorWorks: new Map([["a", ["x", "y"]]]),
      winners: [{ workId: "x", prize: "booker", year: 2020 }, { workId: "z", prize: "booker", year: 2019 }],
      genreRanking: new Map([["Fantasy", ["x", "z", "g"]]]),
      readerGenres: new Map([["a0", ["Fantasy"]]]),
    }),
  );
  assert.deepEqual(picks, [
    { kind: "authors", workIds: ["x", "y"] },
    { kind: "prizes", books: [{ workId: "z", prize: "booker", year: 2019 }] },
    { kind: "genre", genre: "Fantasy", workIds: ["g"] },
  ]);
});

test("genre row falls through to the next genre when the top one has nothing unowned", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("a"), finished("b"), finished("c")],
      genreRanking: new Map([
        ["Fantasy", ["a", "b"]],
        ["Horror", ["h1"]],
      ]),
      readerGenres: new Map([
        ["a", ["Fantasy"]],
        ["b", ["Fantasy"]],
        ["c", ["Horror"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [{ kind: "genre", genre: "Horror", workIds: ["h1"] }]);
});

test("genre counts ignore want-to-read works", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("a"), { workId: "w1", author: "A", readStatus: 0, rating: null }, { workId: "w2", author: "A", readStatus: 0, rating: null }],
      genreRanking: new Map([
        ["Fantasy", ["f1"]],
        ["Horror", ["h1"]],
      ]),
      readerGenres: new Map([
        ["a", ["Horror"]],
        ["w1", ["Fantasy"]],
        ["w2", ["Fantasy"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [
    { kind: "genre", genre: "Horror", workIds: ["h1"] },
    { kind: "genre", genre: "Fantasy", workIds: ["f1"] },
  ]);
});

test("genre ties go to the genre with more qualifying works, then by name", () => {
  const ranking = new Map([
    ["Beta", ["b1"]],
    ["Alpha", ["a1"]],
    ["Gamma", ["g1", "g2"]],
  ]);
  const reader = [finished("r1"), finished("r2"), finished("r3")];
  const readerGenres = new Map([
    ["r1", ["Beta"]],
    ["r2", ["Alpha"]],
    ["r3", ["Gamma"]],
  ]);
  assert.deepEqual(buildReadNext(input({ reader, genreRanking: ranking, readerGenres })), [
    { kind: "genre", genre: "Gamma", workIds: ["g1", "g2"] },
    { kind: "genre", genre: "Alpha", workIds: ["a1"] },
    { kind: "genre", genre: "Beta", workIds: ["b1"] },
  ]);
  ranking.delete("Gamma");
  assert.deepEqual(buildReadNext(input({ reader, genreRanking: ranking, readerGenres })), [
    { kind: "genre", genre: "Alpha", workIds: ["a1"] },
    { kind: "genre", genre: "Beta", workIds: ["b1"] },
  ]);
});

test("empty library gets prizes, then catalog genres by size", () => {
  const picks = buildReadNext(
    input({
      winners: [{ workId: "p1", prize: "booker", year: 2024 }],
      genreRanking: new Map([
        ["Small", ["s1"]],
        ["Big", ["b1", "b2"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [
    { kind: "prizes", books: [{ workId: "p1", prize: "booker", year: 2024 }] },
    { kind: "genre", genre: "Big", workIds: ["b1", "b2"] },
    { kind: "genre", genre: "Small", workIds: ["s1"] },
  ]);
});

test("rows are capped at ten and empty rows are omitted", () => {
  const ids = Array.from({ length: 15 }, (_, i) => `g${i}`);
  const picks = buildReadNext(input({ genreRanking: new Map([["Big", ids]]) }));
  assert.equal(picks.length, 1);
  assert.equal(picks[0]?.kind, "genre");
  assert.deepEqual((picks[0] as { workIds: string[] }).workIds, ids.slice(0, READ_NEXT_ROW));
});

const genres = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`G${i}`, [`g${i}`]]));

test("genre rows fill until the floor of sections", () => {
  const picks = buildReadNext(input({ winners: [{ workId: "p1", prize: "booker", year: 2024 }], genreRanking: genres(6) }));
  assert.equal(picks.length, READ_NEXT_MIN_SECTIONS);
  assert.deepEqual(picks.map((pick) => pick.kind), ["prizes", "genre", "genre", "genre"]);
});

test("a full page still gets exactly one genre row", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("s1", "A", 5)],
      series: [{ workId: "s1", name: "Saga", members: [{ workId: "s1", position: 1 }, { workId: "s2", position: 2 }] }],
      authorWorks: new Map([["a", ["x"]]]),
      winners: [{ workId: "p1", prize: "booker", year: 2024 }],
      genreRanking: genres(6),
    }),
  );
  assert.deepEqual(picks.map((pick) => pick.kind), ["series", "authors", "prizes", "genre"]);
});

test("a book in two genres shows only in the first genre row", () => {
  const picks = buildReadNext(
    input({
      genreRanking: new Map([
        ["Fantasy", ["shared", "f1"]],
        ["Young Adult", ["shared", "y1"]],
        ["Horror", ["shared"]],
      ]),
    }),
  );
  assert.deepEqual(picks, [
    { kind: "genre", genre: "Fantasy", workIds: ["shared", "f1"] },
    { kind: "genre", genre: "Young Adult", workIds: ["y1"] },
  ]);
});

test("the reader's genres come first, then other catalog genres", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("r1")],
      genreRanking: new Map([
        ["Big", ["b1", "b2", "b3"]],
        ["Mine", ["m1"]],
        ["Mid", ["d1", "d2"]],
      ]),
      readerGenres: new Map([["r1", ["Mine"]]]),
    }),
  );
  assert.deepEqual(picks.map((pick) => (pick as { genre: string }).genre), ["Mine", "Big", "Mid"]);
});

test("without a floor only one genre row comes back", () => {
  const picks = buildReadNext(input({ minSections: 0, genreRanking: genres(6) }));
  assert.deepEqual(picks, [{ kind: "genre", genre: "G0", workIds: ["g0"] }]);
});

test("a reader whose genres are exhausted still gets catalog genres", () => {
  const picks = buildReadNext(
    input({
      reader: [finished("m1")],
      genreRanking: new Map([
        ["Mine", ["m1"]],
        ["Other", ["o1"]],
      ]),
      readerGenres: new Map([["m1", ["Mine"]]]),
    }),
  );
  assert.deepEqual(picks, [{ kind: "genre", genre: "Other", workIds: ["o1"] }]);
});

test("cache builds once, then serves until the ttl", () => {
  let clock = 0;
  let builds = 0;
  const get = createStaleCache(() => ++builds, { ttlMs: 100, now: () => clock, defer: () => assert.fail("no rebuild yet"), onError: assert.ifError });
  assert.equal(get(), 1);
  clock = 99;
  assert.equal(get(), 1);
  assert.equal(builds, 1);
});

test("expired cache serves stale and rebuilds once", () => {
  let clock = 0;
  let builds = 0;
  const queue: Array<() => void> = [];
  const get = createStaleCache(() => ++builds, { ttlMs: 100, now: () => clock, defer: (run) => queue.push(run), onError: assert.ifError });
  get();
  clock = 100;
  assert.deepEqual([get(), get(), get()], [1, 1, 1]);
  assert.equal(queue.length, 1);
  queue[0]!();
  assert.equal(get(), 2);
  assert.equal(queue.length, 1);
});

test("a failed rebuild keeps the stale value and reports through onError", () => {
  let clock = 0;
  let fail = false;
  const errors: unknown[] = [];
  const queue: Array<() => void> = [];
  const get = createStaleCache(() => { if (fail) throw new Error("boom"); return "v1"; }, { ttlMs: 100, now: () => clock, defer: (run) => queue.push(run), onError: (error) => errors.push(error) });
  assert.equal(get(), "v1");
  clock = 100;
  fail = true;
  assert.equal(get(), "v1");
  queue[0]!();
  assert.equal(errors.length, 1);
  assert.equal(get(), "v1");
  assert.equal(queue.length, 1);
  clock = 199;
  get();
  assert.equal(queue.length, 1);
  clock = 200;
  get();
  assert.equal(queue.length, 2);
});

test("a first build that throws propagates", () => {
  const get = createStaleCache(() => { throw new Error("boom"); }, { ttlMs: 100, now: () => 0, defer: () => {}, onError: () => {} });
  assert.throws(get, /boom/);
});

test("buildReadNextGlobals ranks each genre by rating count", () => {
  const globals = buildReadNextGlobals(
    [{ workId: "w", prize: "booker", year: 2020 }],
    [
      { workId: "b", genres: ["Fantasy"], ratingCount: 10 },
      { workId: "a", genres: ["Fantasy", "Horror"], ratingCount: 10 },
      { workId: "c", genres: ["Fantasy"], ratingCount: 500 },
    ],
  );
  assert.deepEqual(globals.genreRanking.get("Fantasy"), ["c", "a", "b"]);
  assert.deepEqual(globals.genreRanking.get("Horror"), ["a"]);
  assert.equal(globals.winners.length, 1);
});
