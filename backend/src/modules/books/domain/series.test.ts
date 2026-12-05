import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSeriesString, pickSeries, rankSeriesMatches, SERIES_SOURCE_RANK, seriesFromSubjects, seriesNameKey, seriesQueryNames, type SeriesRow } from "./series.js";

test("a series name key ignores case, accents, punctuation and surrounding space", () => {
  assert.equal(seriesNameKey("  Bang! "), seriesNameKey("bang"));
  assert.equal(seriesNameKey("Bang!"), "bang");
  assert.equal(seriesNameKey("Coleção Clássicos"), "colecao classicos");
  assert.equal(seriesNameKey("Malazan: Book of the Fallen"), seriesNameKey("malazan book of the fallen"));
});

test("a name with no letters or digits has no key", () => {
  assert.equal(seriesNameKey("--"), null);
  assert.equal(seriesNameKey("   "), null);
  assert.equal(seriesNameKey(""), null);
});

test("sources rank Wikidata, then Hardcover, then Open Library editions, then subjects, then original titles", () => {
  assert.deepEqual(SERIES_SOURCE_RANK, { wikidata: 0, hardcover: 1, "ol-edition": 2, "ol-subject": 3, "original-title": 4 });
});

test("a series string gives its name and the position written in any of Open Library's forms", () => {
  assert.deepEqual(parseSeriesString("Malazan Book of the Fallen (3)"), { name: "Malazan Book of the Fallen", position: "3" });
  assert.deepEqual(parseSeriesString("Malazan Book of the Fallen #3"), { name: "Malazan Book of the Fallen", position: "3" });
  assert.deepEqual(parseSeriesString("Malazan Book of the Fallen ; 3"), { name: "Malazan Book of the Fallen", position: "3" });
  assert.deepEqual(parseSeriesString("Dune Chronicles, Book 1"), { name: "Dune Chronicles", position: "1" });
  assert.deepEqual(parseSeriesString("Dune Chronicles, book 12"), { name: "Dune Chronicles", position: "12" });
});

test("a separator before the number is not part of the name", () => {
  assert.deepEqual(parseSeriesString("Hyperion Cantos, #1"), { name: "Hyperion Cantos", position: "1" });
  assert.deepEqual(parseSeriesString("Harry Potter, #1"), { name: "Harry Potter", position: "1" });
  assert.deepEqual(parseSeriesString("Discworld ; #3"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld: #3"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Penguin classics,"), { name: "Penguin classics", position: null });
  assert.deepEqual(parseSeriesString("Penguin classics -"), { name: "Penguin classics", position: null });
});

test("a bare number after a comma, a book marker after a separator, and a decimal position are read as positions", () => {
  assert.deepEqual(parseSeriesString("Harry Potter, 1"), { name: "Harry Potter", position: "1" });
  assert.deepEqual(parseSeriesString("Dune chronicles -- bk. 1"), { name: "Dune chronicles", position: "1" });
  assert.deepEqual(parseSeriesString("The Witcher: Book 0.5"), { name: "The Witcher", position: "0.5" });
  assert.deepEqual(parseSeriesString("Discworld (2.5)"), { name: "Discworld", position: "2.5" });
  assert.deepEqual(parseSeriesString("Discworld #1.5"), { name: "Discworld", position: "1.5" });
  assert.deepEqual(parseSeriesString("Discworld; v.2"), { name: "Discworld", position: "2" });
  assert.deepEqual(parseSeriesString("Discworld, Vol. 3"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld -- no. 4"), { name: "Discworld", position: "4" });
  assert.deepEqual(parseSeriesString("The Witcher: Book Twelve"), { name: "The Witcher", position: "12" });
  assert.deepEqual(parseSeriesString("Earth, Wind, Fire, 7"), { name: "Earth, Wind, Fire", position: "7" });
});

test("a name that merely ends in a number, or has a separator and no number, stays whole", () => {
  assert.deepEqual(parseSeriesString("Catch-22"), { name: "Catch-22", position: null });
  assert.deepEqual(parseSeriesString("1984"), { name: "1984", position: null });
  assert.deepEqual(parseSeriesString("Apollo 13"), { name: "Apollo 13", position: null });
  assert.deepEqual(parseSeriesString("Spider-Man"), { name: "Spider-Man", position: null });
  assert.deepEqual(parseSeriesString("Discworld, one"), { name: "Discworld, one", position: null });
  assert.deepEqual(parseSeriesString("Harry Potter, Book"), { name: "Harry Potter, Book", position: null });
});

test("a thousands separator, a year, or a number with no book marker after a colon or dashes is not a position", () => {
  assert.deepEqual(parseSeriesString("Warhammer 40,000"), { name: "Warhammer 40,000", position: null });
  assert.deepEqual(parseSeriesString("Penguin Modern Classics, 2004"), { name: "Penguin Modern Classics, 2004", position: null });
  assert.deepEqual(parseSeriesString("Star Wars: 1977"), { name: "Star Wars: 1977", position: null });
  assert.deepEqual(parseSeriesString("Discworld: 3"), { name: "Discworld: 3", position: null });
  assert.deepEqual(parseSeriesString("Discworld -- 3"), { name: "Discworld -- 3", position: null });
  assert.deepEqual(parseSeriesString("Harry Potter, Bookone"), { name: "Harry Potter, Bookone", position: null });
  assert.deepEqual(parseSeriesString("Harry Potter, bookone"), { name: "Harry Potter, bookone", position: null });
  assert.deepEqual(parseSeriesString("Harry Potter,1"), { name: "Harry Potter,1", position: null });
});

test("a bare number after a comma or semicolon is a position up to three digits, and a dotted marker may touch its number", () => {
  assert.deepEqual(parseSeriesString("Penguin classics, 100"), { name: "Penguin classics", position: "100" });
  assert.deepEqual(parseSeriesString("Harry Potter, 1.5"), { name: "Harry Potter", position: "1.5" });
  assert.deepEqual(parseSeriesString("Discworld ; 3"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld, bk.3"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld, vol.2"), { name: "Discworld", position: "2" });
  assert.deepEqual(parseSeriesString("Penguin classics, 1000"), { name: "Penguin classics, 1000", position: null });
});

test("a position written as a word from one to twenty reads as its number", () => {
  assert.deepEqual(parseSeriesString("Dune Chronicles, Book Three"), { name: "Dune Chronicles", position: "3" });
  assert.deepEqual(parseSeriesString("Dune Chronicles, book one"), { name: "Dune Chronicles", position: "1" });
  assert.deepEqual(parseSeriesString("Discworld, BOOK TWENTY"), { name: "Discworld", position: "20" });
});

test("a parenthesised or hashed position takes the same short numbers and book markers as the comma form", () => {
  assert.deepEqual(parseSeriesString("Harry Potter (Book 7)"), { name: "Harry Potter", position: "7" });
  assert.deepEqual(parseSeriesString("Harry Potter (book seven)"), { name: "Harry Potter", position: "7" });
  assert.deepEqual(parseSeriesString("Discworld (bk. 7)"), { name: "Discworld", position: "7" });
  assert.deepEqual(parseSeriesString("Discworld (vol. 2)"), { name: "Discworld", position: "2" });
  assert.deepEqual(parseSeriesString("Discworld (v. 2)"), { name: "Discworld", position: "2" });
  assert.deepEqual(parseSeriesString("Discworld ( no. 3 )"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("The Witcher (Book 0.5)"), { name: "The Witcher", position: "0.5" });
  assert.deepEqual(parseSeriesString("Malazan Book of the Fallen (3)"), { name: "Malazan Book of the Fallen", position: "3" });
  assert.deepEqual(parseSeriesString("Penguin classics (100)"), { name: "Penguin classics", position: "100" });
  assert.deepEqual(parseSeriesString("Discworld #100"), { name: "Discworld", position: "100" });
});

test("a year in trailing parentheses, or a long number after a hash, is not a position", () => {
  assert.deepEqual(parseSeriesString("Modern Library (1998)"), { name: "Modern Library", position: null });
  assert.deepEqual(parseSeriesString("Penguin Classics ( 2004 )"), { name: "Penguin Classics", position: null });
  assert.deepEqual(parseSeriesString("Discworld #1998"), { name: "Discworld #1998", position: null });
  assert.deepEqual(parseSeriesString("Apollo (13)"), { name: "Apollo", position: "13" });
  assert.deepEqual(parseSeriesString("Name (Book)"), { name: "Name (Book)", position: null });
});

test("a series string without a position is just a name, trimmed", () => {
  assert.deepEqual(parseSeriesString("Bang!"), { name: "Bang!", position: null });
  assert.deepEqual(parseSeriesString("  Penguin classics  "), { name: "Penguin classics", position: null });
  assert.deepEqual(parseSeriesString("Fahrenheit 451"), { name: "Fahrenheit 451", position: null });
});

test("an empty or punctuation-only series name has no entry", () => {
  for (const raw of ["", "   ", "  ;  ", "--", "(3)", "(1998)", "(Book 7)", "#3", " ; 3", ", Book 1", ", 1", ", #1", "-- bk. 1"]) assert.equal(parseSeriesString(raw), null, JSON.stringify(raw));
});

test("series subjects give their names with underscores read as spaces, and other subjects are ignored", () => {
  assert.deepEqual(seriesFromSubjects(["Fantasy", "series:Malazan_Book_of_the_Fallen"]), [{ name: "Malazan Book of the Fallen", position: null }]);
  assert.deepEqual(seriesFromSubjects(["SERIES:Dune_Chronicles", "Series:Discworld_(2)", "series:", "series:--", "seriesx:Nope"]), [{ name: "Dune Chronicles", position: null }, { name: "Discworld", position: "2" }]);
  assert.deepEqual(seriesFromSubjects(["Fantasy", 7, null, { subject: "series:x" }]), []);
  assert.deepEqual(seriesFromSubjects(["series:Warhammer_40,000"]), [{ name: "Warhammer 40,000", position: null }]);
  for (const nothing of [undefined, null, "series:Dune", 3, {}]) assert.deepEqual(seriesFromSubjects(nothing), [], String(nothing));
});

test("an en or em dash with space on both sides before a short number is a position, like the comma form", () => {
  assert.deepEqual(parseSeriesString("Libro de bolsillo – 1"), { name: "Libro de bolsillo", position: "1" });
  assert.deepEqual(parseSeriesString("Libro de bolsillo — 2"), { name: "Libro de bolsillo", position: "2" });
  assert.deepEqual(parseSeriesString("Libro de bolsillo  –  12"), { name: "Libro de bolsillo", position: "12" });
  assert.deepEqual(parseSeriesString("Penguin classics – 100"), { name: "Penguin classics", position: "100" });
  assert.deepEqual(parseSeriesString("Harry Potter – 1.5"), { name: "Harry Potter", position: "1.5" });
});

test("a dash that touches the name or the number, has no number, or is followed by a long number stays part of the name", () => {
  assert.deepEqual(parseSeriesString("Libro de bolsillo –1"), { name: "Libro de bolsillo –1", position: null });
  assert.deepEqual(parseSeriesString("Libro de bolsillo– 1"), { name: "Libro de bolsillo– 1", position: null });
  assert.deepEqual(parseSeriesString("Libro de bolsillo—1"), { name: "Libro de bolsillo—1", position: null });
  assert.deepEqual(parseSeriesString("Star Wars – 1977"), { name: "Star Wars – 1977", position: null });
  assert.deepEqual(parseSeriesString("Penguin classics – 1000"), { name: "Penguin classics – 1000", position: null });
  assert.deepEqual(parseSeriesString("Penguin classics –"), { name: "Penguin classics", position: null });
});

test("a year after a position is dropped and the position before it is still read", () => {
  assert.deepEqual(parseSeriesString("Harry Potter, Book 7 (2007)"), { name: "Harry Potter", position: "7" });
  assert.deepEqual(parseSeriesString("Discworld #3 (1990)"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld (3) (1990)"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Discworld ; 3 ( 1990 )"), { name: "Discworld", position: "3" });
  assert.deepEqual(parseSeriesString("Libro de bolsillo – 1 (2007)"), { name: "Libro de bolsillo", position: "1" });
  assert.deepEqual(parseSeriesString("Dune Chronicles, Book Three (1965)"), { name: "Dune Chronicles", position: "3" });
});

test("a year after a name with no position, or after a number that is not a position, leaves just the name", () => {
  assert.deepEqual(parseSeriesString("Modern Library (1998)"), { name: "Modern Library", position: null });
  assert.deepEqual(parseSeriesString("Star Wars: 1977 (1980)"), { name: "Star Wars: 1977", position: null });
  assert.deepEqual(parseSeriesString("Apollo 13 (1970)"), { name: "Apollo 13", position: null });
  assert.deepEqual(parseSeriesString("Penguin classics, (2004)"), { name: "Penguin classics", position: null });
  assert.equal(parseSeriesString("#3 (1990)"), null);
});

const row = (over: Partial<SeriesRow>): SeriesRow => ({ root: "w1", name: "Dune", nameKey: "dune", position: null, source: "wikidata", createdAt: "2026-01-01T00:00:00.000Z", ...over });

test("wikidata series beats hardcover", () => {
  const best = pickSeries([row({ name: "Dune", source: "hardcover", createdAt: "2025-12-31T00:00:00.000Z" }), row({ name: "Dune Chronicles", nameKey: "dune chronicles", source: "wikidata", createdAt: "2026-01-02T00:00:00.000Z" })], []);
  assert.equal(best.get("w1")!.name, "Dune Chronicles");
});

test("hardcover beats ol-subject", () => {
  const best = pickSeries([row({ name: "Dune Saga", nameKey: "dune saga", source: "ol-subject", createdAt: "2025-12-31T00:00:00.000Z" }), row({ name: "Dune", source: "hardcover", createdAt: "2026-01-02T00:00:00.000Z" })], []);
  assert.equal(best.get("w1")!.name, "Dune");
});

test("an edition collection that no stored series names is ignored", () => {
  const best = pickSeries([row({ source: "original-title" })], [{ root: "w1", name: "Dune", nameKey: "dune", position: "1", createdAt: "2026-01-01T00:00:00.000Z" }]);
  assert.deepEqual(best.get("w1"), { name: "Dune", nameKey: "dune", position: null });
});

test("an edition collection that a wikidata, hardcover or subject series names counts as ol-edition", () => {
  const best = pickSeries(
    [row({ source: "ol-subject", name: "Dune Saga", nameKey: "dune saga" }), row({ source: "original-title", name: "Dune", nameKey: "dune" })],
    [{ root: "w1", name: "Dune Saga", nameKey: "dune saga", position: "1", createdAt: "2026-01-01T00:00:00.000Z" }]
  );
  assert.deepEqual(best.get("w1"), { name: "Dune Saga", nameKey: "dune saga", position: "1" });
});

test("equal rank goes to the earliest row", () => {
  const best = pickSeries([row({ name: "Later", nameKey: "later", createdAt: "2026-02-01T00:00:00.000Z" }), row({ name: "Earlier", nameKey: "earlier", createdAt: "2026-01-01T00:00:00.000Z" })], []);
  assert.equal(best.get("w1")!.name, "Earlier");
});

test("the position comes from the first same-key row that has one", () => {
  const best = pickSeries([row({ position: null }), row({ source: "ol-subject", position: "3" }), row({ source: "original-title", position: "9" })], []);
  assert.equal(best.get("w1")!.position, "3");
});

test("series matches list exact names first, then more members, then the better source", () => {
  const names = new Map([
    ["prefix big", { name: "Prefix Big", exact: false }],
    ["exact small", { name: "Exact Small", exact: true }],
    ["prefix subject", { name: "Prefix Subject", exact: false }],
    ["prefix listed", { name: "Prefix Listed", exact: false }]
  ]);
  const matches = rankSeriesMatches(names, [
    { workId: "a", nameKey: "prefix big", position: null, source: "ol-subject" },
    { workId: "b", nameKey: "prefix big", position: null, source: "ol-subject" },
    { workId: "a", nameKey: "exact small", position: null, source: "ol-subject" },
    { workId: "a", nameKey: "prefix subject", position: null, source: "ol-subject" },
    { workId: "a", nameKey: "prefix listed", position: null, source: "wikidata" }
  ]);
  assert.deepEqual(matches.map(({ name }) => name), ["Exact Small", "Prefix Big", "Prefix Listed", "Prefix Subject"]);
});

test("a work keeps the position of its lowest-ranked source in a series match", () => {
  const [match] = rankSeriesMatches(new Map([["malazan", { name: "Malazan", exact: true }]]), [
    { workId: "a", nameKey: "malazan", position: "9", source: "ol-subject" },
    { workId: "a", nameKey: "malazan", position: "1", source: "wikidata" }
  ]);
  assert.deepEqual(match!.members, [{ workId: "a", position: "1" }]);
});

test("seriesQueryNames marks a whole-name match exact and a word-prefix match not", () => {
  const names = seriesQueryNames("expanse", ["The Expanse", "Expanse Origins"]);
  assert.deepEqual(names.get(seriesNameKey("The Expanse")!), { name: "The Expanse", exact: true });
  assert.deepEqual(names.get(seriesNameKey("Expanse Origins")!), { name: "Expanse Origins", exact: false });
});

test("seriesQueryNames gives a two-character query exact matches only", () => {
  const names = seriesQueryNames("lo", ["Lo Series", "Lo"]);
  assert.deepEqual([...names.values()], [{ name: "Lo", exact: true }]);
});

test("seriesQueryNames keeps the first hit for a name key and skips empty keys", () => {
  const names = seriesQueryNames("bang", ["Bang!", "bang", "--"]);
  assert.deepEqual([...names.entries()], [["bang", { name: "Bang!", exact: true }]]);
});

test("seriesQueryNames matches a name with a leading article against its article-free query", () => {
  const names = seriesQueryNames("senhor dos aneis", ["O Senhor dos Anéis"]);
  assert.deepEqual([...names.values()], [{ name: "O Senhor dos Anéis", exact: true }]);
});
