import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { SourceUnavailableError } from "../../domain/errors.js";
import type { Throttle } from "../http/http.js";
import { createOpenLibraryCatalog, fetchOpenLibrarySubjects, parseEditionRecord, searchOpenLibraryWorks } from "./openLibraryCatalog.js";

const direct: Throttle = (task) => task();
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function respond(bodies: unknown[]) {
  const requests: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    requests.push(String(input));
    const body = bodies.shift();
    if (body instanceof Error) throw body;
    return Response.json(body);
  }) as typeof fetch;
  return requests;
}

const doc = { key: "/works/OL123W", title: "Ecotopia", author_name: ["Ernest Callenbach"], ratings_average: 3.8, ratings_count: 42, number_of_pages_median: 311, first_publish_year: 1975, publisher: ["Bantam", "Banyan Tree"] };

test("details come from the matching work", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [doc] }, { description: { value: "A book summary." }, subjects: ["Science fiction", "Ecology"] }, {}]);
  assert.deepEqual(await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach" }), {
    metadata: {
      summary: null,
      rating: 3.8,
      ratingCount: 42,
      sourceUrl: "https://openlibrary.org/works/OL123W",
      genres: ["Science Fiction"],
      pages: null,
      publisher: null,
      year: null,
      translator: null
    },
    sources: ["openlibrary"],
    summarySource: null,
    workKey: "/works/OL123W",
    workSummary: "A book summary."
  });
  assert.equal(new URL(requests[0]!).searchParams.get("isbn"), "9780553348477");
  assert.doesNotMatch(new URL(requests[0]!).searchParams.get("fields")!, /number_of_pages_median|first_publish_year|publisher/);

  respond([{ docs: [doc] }, { description: "**Plain summary.** Source: [Wikipedia](https://en.wikipedia.org/wiki/Ecotopia)" }]);
  const byTitle = await catalog.fetchDetails({ isbn: null, title: "ECOTOPIA", author: "Ernest Callenbach" });
  assert.equal(byTitle?.workSummary, "Plain summary. Source: Wikipedia");
  assert.equal(byTitle?.metadata.year, null);
});

test("an ISBN miss falls back to the exact title and author match", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [] }, { docs: [doc] }, { description: "A book summary." }, null]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach" });
  assert.equal(details?.workKey, "/works/OL123W");
  assert.equal(details?.workSummary, "A book summary.");
  assert.equal(new URL(requests[1]!).searchParams.get("title"), "Ecotopia");
  assert.equal(new URL(requests[1]!).searchParams.get("author"), "Ernest Callenbach");
  assert.equal(new URL(requests[1]!).searchParams.get("isbn"), null);
});

test("an ISBN miss without an exact title and author match finds nothing", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [] }, { docs: [{ ...doc, title: "Ecotopia Emerging" }] }]);
  assert.equal(await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach" }), null);
  assert.equal(requests.length, 2);
});

test("an ISBN miss without a title or author makes no second search", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [] }]);
  assert.equal(await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "" }), null);
  assert.equal(requests.length, 1);
});

test("an ISBN hit makes no title and author search", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [doc] }, {}, {}]);
  await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach" });
  assert.equal(requests.length, 3);
  assert.equal(requests.filter((url) => url.includes("search.json")).length, 1);
});

const storedWork = { type: { key: "/type/work" }, description: "A stored summary.", subjects: ["Science fiction"] };

test("a stored work key is used when the ISBN search misses, with no title search", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [] }, storedWork, {}]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach", workKey: "OL123W" });
  assert.equal(details?.workKey, "/works/OL123W");
  assert.equal(details?.workSummary, "A stored summary.");
  assert.equal(requests[1], "https://openlibrary.org/works/OL123W.json");
  assert.equal(requests.filter((url) => url.includes("search.json")).length, 1);
});

test("an ISBN match wins over the stored work key", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [doc] }, {}, {}]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "Ecotopia", author: "Ernest Callenbach", workKey: "OL999W" });
  assert.equal(details?.workKey, "/works/OL123W");
  assert.ok(!requests.some((url) => url.includes("OL999W")));
});

test("a redirected stored work key is followed once to the work it points at", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ type: { key: "/type/redirect" }, location: "/works/OL5W" }, storedWork]);
  const details = await catalog.fetchDetails({ isbn: null, title: "", author: "", workKey: "/works/OL999W" });
  assert.deepEqual(requests, ["https://openlibrary.org/works/OL999W.json", "https://openlibrary.org/works/OL5W.json"]);
  assert.equal(details?.workKey, "/works/OL5W");
  assert.equal(details?.workSummary, "A stored summary.");
});

test("a stored work key that redirects to a non-work falls back to the title and author search", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ type: { key: "/type/redirect" }, location: "/works/OL5W" }, { type: { key: "/type/redirect" }, location: "/works/OL6W" }, { docs: [doc] }, { description: "A book summary." }]);
  const details = await catalog.fetchDetails({ isbn: null, title: "Ecotopia", author: "Ernest Callenbach", workKey: "/works/OL999W" });
  assert.equal(details?.workKey, "/works/OL123W");
  assert.equal(requests.length, 4);
  assert.equal(new URL(requests[2]!).searchParams.get("title"), "Ecotopia");
});

test("a stored work key alone is enough for a lookup", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([storedWork]);
  const details = await catalog.fetchDetails({ isbn: null, title: "A Canticle for Leibowitz", author: "", workKey: "/works/OL2626638W" });
  assert.equal(details?.workSummary, "A stored summary.");
  assert.equal(details?.metadata.sourceUrl, "https://openlibrary.org/works/OL2626638W");
  assert.equal(requests.length, 1);
});

test("details carry cleaned subjects from the work record", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  respond([
    { docs: [{ ...doc, author_name: ["Arthur Conan Doyle"] }] },
    { type: { key: "/type/work" }, subject_people: ["Mr. Sherlock Holmes (Fictional character)", "Sherlock Holmes", "Dr. Watson"], subject_places: ["London"], subject_times: ["19th century"], subjects: ["Fiction"] },
    {}
  ]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual(details?.subjects, { people: ["Mr. Sherlock Holmes (Fictional character)", "Sherlock Holmes", "Dr. Watson"], places: ["London"], times: ["19th century"], subjects: ["Fiction"], authors: ["Arthur Conan Doyle", ""] });
});

test("details carry the edition's author with Open Library's", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  respond([{ docs: [{ ...doc, author_name: ["Ὅμηρος"] }] }, { type: { key: "/type/work" }, subject_people: ["Homer"], subjects: ["Fiction"] }, {}]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "Homero" });
  assert.deepEqual(details?.subjects?.authors, ["Ὅμηρος", "Homero"]);
});

test("a redirect or missing work record sets no subjects", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  for (const work of [{ type: { key: "/type/redirect" }, location: "/works/OL2W" }, null]) {
    respond([{ docs: [doc] }, work, {}]);
    const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
    assert.equal(details?.subjects, undefined);
  }
});

test("an edition's own description wins over the work's", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ docs: [doc] }, { description: "Work text." }, { description: { value: "Edition text." }, publish_date: "2015" }]);
  const withEdition = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual([withEdition?.metadata.summary, withEdition?.summarySource, withEdition?.workSummary, withEdition?.metadata.year], ["Edition text.", "openlibrary", "Work text.", 2015]);
  assert.equal(requests[2], "https://openlibrary.org/isbn/9780553348477.json");
  respond([{ docs: [doc] }, { description: "Work text." }, null]);
  const withoutEdition = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual([withoutEdition?.metadata.summary, withoutEdition?.summarySource, withoutEdition?.workSummary, withoutEdition?.metadata.year], [null, null, "Work text.", null]);
  respond([{ docs: [doc] }, { description: "Work text." }, { description: "Edition text." }]);
  assert.equal((await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" }))?.metadata.year, null);
});

test("details reject mismatches and untrusted keys", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  respond([{ docs: [doc] }]);
  assert.equal(await catalog.fetchDetails({ isbn: null, title: "Different title", author: "Ernest Callenbach" }), null);
  respond([{ docs: [doc] }]);
  assert.equal(await catalog.fetchDetails({ isbn: null, title: "Ecotopia", author: "Different author" }), null);
  respond([{ docs: [{ ...doc, key: "//untrusted.test/work" }] }]);
  assert.equal(await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" }), null);
  respond([{ docs: [] }]);
  assert.equal(await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" }), null);
  assert.equal(await catalog.fetchDetails({ isbn: null, title: "Ecotopia", author: "" }), null);
});

test("details tolerate invalid ratings and an empty work", async () => {
  respond([{ docs: [{ ...doc, ratings_average: 8, ratings_count: -2, number_of_pages_median: 0, first_publish_year: "1975", publisher: [] }] }, {}, {}]);
  const missing = await createOpenLibraryCatalog(direct).fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.equal(missing?.metadata.summary, null);
  assert.equal(missing?.metadata.rating, null);
  assert.equal(missing?.metadata.ratingCount, 0);
  assert.deepEqual(missing?.metadata.genres, []);
  assert.deepEqual([missing?.metadata.pages, missing?.metadata.publisher, missing?.metadata.year], [null, null, null]);
  assert.equal(missing?.summarySource, null);
});

test("a network failure is reported as unavailable", async () => {
  respond([new TypeError("fetch failed")]);
  await assert.rejects(createOpenLibraryCatalog(direct).fetchDetails({ isbn: "9780553348477", title: "", author: "" }), SourceUnavailableError);
});

test("search maps docs and keeps the Open Library cover id", async () => {
  const requests = respond([{ docs: [
    { key: "/works/OL1W", title: "Dune", author_name: ["Frank Herbert"], first_publish_year: 1965, isbn: ["0441013597", "9780441013593"], publisher: ["Ace"], cover_i: 7, subject: [] },
    { key: "/works/OL2W", title: "" }
  ] }]);
  const hits = await createOpenLibraryCatalog(direct).search({ text: "dune" });
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.result.isbn, "9780441013593");
  assert.equal(hits[0]!.olCoverId, 7);
  assert.equal(hits[0]!.workKey, "/works/OL1W");
  assert.equal(new URL(requests[0]!).searchParams.get("q"), "dune");

  const isbnRequests = respond([{ docs: [] }]);
  assert.deepEqual(await createOpenLibraryCatalog(direct).search({ isbn: "9780441013593" }), []);
  assert.equal(new URL(isbnRequests[0]!).searchParams.get("isbn"), "9780441013593");
});

test("a search asks for the median page count and maps it", async () => {
  const requests = respond([{ docs: [{ key: "/works/OL1W", title: "Dune", number_of_pages_median: 288 }] }]);
  const hits = await createOpenLibraryCatalog(direct).search({ text: "dune" });
  assert.match(new URL(requests[0]!).searchParams.get("fields")!, /number_of_pages_median/);
  assert.equal(hits[0]!.result.pages, 288);
});

test("catalog calls use the urgent lane", async () => {
  const lanes: Array<boolean | undefined> = [];
  const recording: Throttle = (task, options) => {
    lanes.push(options?.urgent);
    return task();
  };
  respond([{ docs: [doc] }, {}, {}, { docs: [] }]);
  const catalog = createOpenLibraryCatalog(recording);
  await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  await catalog.search({ text: "dune" });
  assert.deepEqual(lanes, [true, true, true, true]);
});

test("a catalog built for the background uses the normal lane", async () => {
  const lanes: Array<boolean | undefined> = [];
  const recording: Throttle = (task, options) => {
    lanes.push(options?.urgent);
    return task();
  };
  respond([{ docs: [doc] }, {}, {}]);
  await createOpenLibraryCatalog(recording, false).fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual(lanes, [false, false, false]);
});

test("an edition record gives its title, its work and its languages as Open Library writes them", () => {
  const record = {
    key: "/books/OL40216430M",
    title: "  Hábitos Atômicos ",
    works: [{ key: "/works/OL17930368W" }],
    languages: [{ key: "/languages/por" }, { key: "/languages/eng" }],
    authors: [{ key: "/authors/OL7324898A" }],
    isbn_13: ["9788550807560"]
  };
  assert.deepEqual(parseEditionRecord(record), { title: "Hábitos Atômicos", workKey: "/works/OL17930368W", languages: ["/languages/por", "/languages/eng"] });
});

test("an edition record reads the year in its publish date, and omits the field when there is none", () => {
  assert.equal(parseEditionRecord({ title: "x", publish_date: "March 2015" }).year, 2015);
  for (const record of [{ title: "x" }, { title: "x", publish_date: "" }, { title: "x", publish_date: "undated" }, { title: "x", publish_date: 2015 }]) assert.equal("year" in parseEditionRecord(record), false, JSON.stringify(record));
});

test("an edition record with no work or language, or that is not a record at all, parses as empty", () => {
  assert.deepEqual(parseEditionRecord({ title: "Só o título" }), { title: "Só o título", workKey: null, languages: [] });
  assert.deepEqual(parseEditionRecord({ works: [{}], languages: [{ key: 7 }, null, "por", { key: "/languages/por" }] }), { title: "", workKey: null, languages: ["/languages/por"] });
  for (const nothing of [null, undefined, "nonsense", 3, []]) assert.deepEqual(parseEditionRecord(nothing), { title: "", workKey: null, languages: [] }, String(nothing));
});

test("an edition record comes from /isbn/, and an ISBN Open Library doesn't know is null", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  const requests = respond([{ title: "Os Maias", works: [{ key: "/works/OL846513W" }], languages: [{ key: "/languages/por" }] }]);
  assert.deepEqual(await catalog.fetchEditionRecord("9789725681367"), { title: "Os Maias", workKey: "/works/OL846513W", languages: ["/languages/por"] });
  assert.deepEqual(requests, ["https://openlibrary.org/isbn/9789725681367.json"]);
  globalThis.fetch = (async () => new Response("<html>not found</html>", { status: 404 })) as typeof fetch;
  assert.equal(await catalog.fetchEditionRecord("9789722541701"), null);
});

test("a rate-limited edition record lookup is unavailable with its retry time", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  globalThis.fetch = (async () => new Response("slow down", { status: 429, headers: { "retry-after": "60" } })) as typeof fetch;
  await assert.rejects(catalog.fetchEditionRecord("9789725681367"), (error: unknown) => error instanceof SourceUnavailableError && error.status === 429 && typeof error.retryAt === "number");
});

test("an edition record gives the series strings Open Library holds for it, and omits the field when there are none", () => {
  const parsed = parseEditionRecord({ title: "Memories of Ice", series: ["Malazan Book of the Fallen (3)", " Penguin classics ", "--", 7, null] });
  assert.deepEqual(parsed.series, [{ name: "Malazan Book of the Fallen", position: "3" }, { name: "Penguin classics", position: null }]);
  for (const record of [{ title: "x" }, { title: "x", series: [] }, { title: "x", series: ["--", 7] }, { title: "x", series: "Penguin classics" }]) assert.equal("series" in parseEditionRecord(record), false, JSON.stringify(record));
});

test("an edition record reads the series strings Open Library really writes", () => {
  const parsed = parseEditionRecord({ series: ["Harry Potter, #1", "Harry Potter, 1", "Dune chronicles -- bk. 1", "The Witcher: Book 0.5"] });
  assert.deepEqual(parsed.series, [
    { name: "Harry Potter", position: "1" },
    { name: "Harry Potter", position: "1" },
    { name: "Dune chronicles", position: "1" },
    { name: "The Witcher", position: "0.5" }
  ]);
});

test("details carry the edition's series strings and the work's series subjects", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  respond([{ docs: [doc] }, { subjects: ["Fantasy", "series:Malazan_Book_of_the_Fallen"] }, { series: ["Penguin classics", "Malazan Book of the Fallen (3)"] }]);
  const details = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual(details?.editionSeries, [{ name: "Penguin classics", position: null }, { name: "Malazan Book of the Fallen", position: "3" }]);
  assert.deepEqual(details?.subjectSeries, [{ name: "Malazan Book of the Fallen", position: null }]);
});

test("details read series subjects from the search doc when the work lists none, and omit empty series", async () => {
  const catalog = createOpenLibraryCatalog(direct);
  respond([{ docs: [{ ...doc, subject: ["series:Dune_Chronicles"] }] }, {}, null]);
  const fromDoc = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.deepEqual(fromDoc?.subjectSeries, [{ name: "Dune Chronicles", position: null }]);
  assert.equal("editionSeries" in fromDoc!, false);
  respond([{ docs: [doc] }, { subjects: ["Fantasy"] }, { series: [] }]);
  const none = await catalog.fetchDetails({ isbn: "9780553348477", title: "", author: "" });
  assert.equal("subjectSeries" in none!, false);
  assert.equal("editionSeries" in none!, false);
});

test("search carries the series subjects of each doc", async () => {
  respond([{ docs: [
    { key: "/works/OL1W", title: "Dune", author_name: ["Frank Herbert"], subject: ["Fantasy", "series:Dune_Chronicles"] },
    { key: "/works/OL2W", title: "Stoner", author_name: ["John Williams"], subject: ["Fiction"] }
  ] }]);
  const hits = await createOpenLibraryCatalog(direct).search({ text: "dune" });
  assert.deepEqual(hits[0]!.subjectSeries, [{ name: "Dune Chronicles", position: null }]);
  assert.equal("subjectSeries" in hits[1]!, false);
});

test("a work search asks for the title and author and keeps only docs with a work key and a title", async () => {
  const requests = respond([{ docs: [{ key: "/works/OL1W", title: "To the Lighthouse", author_name: ["Virginia Woolf"] }, { key: "/books/OL2M", title: "x" }, { key: "/works/OL3W" }] }]);
  assert.deepEqual(await searchOpenLibraryWorks(direct, "To the Lighthouse", "virginia woolf"), [{ key: "/works/OL1W", title: "To the Lighthouse", authors: ["Virginia Woolf"] }]);
  const url = new URL(requests[0]!);
  assert.equal(url.origin + url.pathname, "https://openlibrary.org/search.json");
  assert.match(url.search, /title=To\+the\+Lighthouse/);
  assert.match(url.search, /author=virginia\+woolf/);
  assert.match(url.search, /fields=key%2Ctitle%2Cauthor_name/);
  assert.match(url.search, /limit=10/);
  respond([{}]);
  assert.deepEqual(await searchOpenLibraryWorks(direct, "x", "y"), []);
});

test("a work search without author names gives an empty author list, and a rate limit propagates", async () => {
  respond([{ docs: [{ key: "/works/OL4W", title: "Anonymous" }, { key: "/works/OL5W", title: "Mixed", author_name: ["A", 7, null] }] }]);
  assert.deepEqual(await searchOpenLibraryWorks(direct, "x", "y"), [{ key: "/works/OL4W", title: "Anonymous", authors: [] }, { key: "/works/OL5W", title: "Mixed", authors: ["A"] }]);
  globalThis.fetch = (async () => new Response("slow down", { status: 429 })) as typeof fetch;
  await assert.rejects(searchOpenLibraryWorks(direct, "x", "y"), (error: unknown) => error instanceof SourceUnavailableError && error.status === 429);
  globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
  assert.deepEqual(await searchOpenLibraryWorks(direct, "x", "y"), []);
});

test("subjects batch maps docs back to bare keys", async () => {
  const requests = respond([
    {
      docs: [
        { key: "/works/OL66554W", author_name: ["Jane Austen"], person: ["Elizabeth Bennet", "Fitzwilliam Darcy", "Jane Bennet"], subject: ["Fiction"] },
        { key: "/works/OL47181W", author_name: ["A. Historian"], person: ["Napoleon (1769-1821)"], subject: ["History"] }
      ]
    }
  ]);
  const found = await fetchOpenLibrarySubjects(direct, [{ key: "OL66554W", author: "Jane Austen" }, { key: "OL47181W", author: "A. Historian" }, { key: "OL1W", author: "X" }]);
  assert.equal(new URL(requests[0]!).searchParams.get("q"), "key:(/works/OL66554W OR /works/OL47181W OR /works/OL1W)");
  assert.equal(found.size, 2);
  assert.equal(found.has("OL1W"), false);
  assert.equal(found.get("OL66554W")?.gatedOut, false);
  assert.equal(found.get("OL47181W")?.gatedOut, true);
});

test("subjects batch drops Scripta's author when Open Library spells it in another script", async () => {
  respond([{ docs: [{ key: "/works/OL61982W", author_name: ["Ὅμηρος"], person: ["Homer", "Odysseus (Greek mythology)", "Achilles (Greek mythology)", "Calypso (Greek mythology)"], subject: ["Fiction"] }] }]);
  const found = await fetchOpenLibrarySubjects(direct, [{ key: "OL61982W", author: "Homer" }]);
  assert.deepEqual(found.get("OL61982W")?.subjects.person, ["Odysseus", "Achilles", "Calypso"]);
});

test("a subjects batch with no readable answer rejects", async () => {
  respond([null]);
  await assert.rejects(fetchOpenLibrarySubjects(direct, [{ key: "OL1W", author: "X" }]), SourceUnavailableError);
});
