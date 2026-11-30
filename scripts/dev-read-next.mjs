#!/usr/bin/env node
// Catalog works and tier lists that fill every row of mobile Search -> Books
// "read next" for the dev account: series (A Feast for Crows, #4 after the
// Martin books it owns), loved authors (Tolkien, Austen, Orwell, Lee), prize
// winners (Booker 2009, Booker 1989, Hugo 1970) and the top tier of three
// voted tier lists. None of these books are in the dev library. Popular in a
// genre already works from the rest of the fixture.
//
// Two modes, because they run at different points of devFixtureSetup.mjs:
//   catalog    right after dev-editions.mjs, before anything boots the backend
//              (generated covers, no network, same as dev-editions.mjs)
//   tierlists  after dev-community.mjs, through the app's own HTTP API: it
//              needs fixture_alice and her published profile, and a tier list
//              only counts for Top Shelf with 5 ballots, 3 lists per book
//
// Runs against whatever backend/data/dev/ the *_DB_PATH vars point at.
// Idempotent: every step checks for its own result first.

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { ensureBackendEnv } from "./dev-account.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const mode = process.argv[2];
if (mode !== "catalog" && mode !== "tierlists") throw new Error("Usage: dev-read-next.mjs catalog|tierlists");

const log = (message) => console.log(`[dev-read-next] ${message}`);

const SERIES = "A Song of Ice and Fire";

const OWNED_SERIES_WORKS = [
  { isbn: "9780553593716", title: "A Game of Thrones", author: "George R.R. Martin", workKey: "OL257943W", position: "1" },
  { isbn: "9780553579901", title: "A Clash of Kings", author: "George R.R. Martin", workKey: "OL257939W", position: "2" },
  { isbn: "9780553573428", title: "A Storm of Swords", author: "George R.R. Martin", workKey: "OL257914W", position: "3" },
];

const WORKS = [
  { isbn: "9780553582024", title: "A Feast for Crows", author: "George R.R. Martin", workKey: "OL16018540W", color: "#6b2d2d", ratingCount: 120, series: "4" },
  { isbn: "9780553582017", title: "A Dance with Dragons", author: "George R.R. Martin", workKey: "OL16018541W", color: "#2d4a6b", ratingCount: 110, series: "5" },
  { isbn: "9780618391110", title: "The Silmarillion", author: "J.R.R. Tolkien", workKey: "OL16018542W", color: "#4a6b2d", ratingCount: 5000 },
  { isbn: "9780141439587", title: "Emma", author: "Jane Austen", workKey: "OL16018543W", color: "#b0577a", ratingCount: 3000 },
  { isbn: "9780141439662", title: "Sense and Sensibility", author: "Jane Austen", workKey: "OL16018544W", color: "#c98a2b", ratingCount: 2000 },
  { isbn: "9780451526342", title: "Animal Farm", author: "George Orwell", workKey: "OL16018545W", color: "#8a3b1f", ratingCount: 9000 },
  { isbn: "9780062409850", title: "Go Set a Watchman", author: "Harper Lee", workKey: "OL16018546W", color: "#3b6f8a", ratingCount: 800 },
  { isbn: "9780312429980", title: "Wolf Hall", author: "Hilary Mantel", workKey: "OL16018547W", color: "#5a2d6b", ratingCount: 700, award: { prize: "booker", year: 2009 } },
  { isbn: "9780679731726", title: "The Remains of the Day", author: "Kazuo Ishiguro", workKey: "OL16018548W", color: "#2d6b5a", ratingCount: 600, award: { prize: "booker", year: 1989 } },
  { isbn: "9780441478125", title: "The Left Hand of Darkness", author: "Ursula K. Le Guin", workKey: "OL16018549W", color: "#1f3b8a", ratingCount: 500, award: { prize: "hugo-novel", year: 1970 } },
];

const TIER_LIST_NAMES = ["Read-next shelf one", "Read-next shelf two", "Read-next shelf three"];
const TIER_BOOKS = [
  { title: "Wolf Hall", author: "Hilary Mantel", isbn: "9780312429980" },
  { title: "Animal Farm", author: "George Orwell", isbn: "9780451526342" },
  { title: "Piranesi", author: "Susanna Clarke", isbn: "9781635575637" },
];
const BALLOTS_PER_LIST = 5;

ensureBackendEnv();
process.chdir(join(repoRoot, "backend"));

if (mode === "catalog") await seedCatalog();
else await seedTierLists();

async function seedCatalog() {
  const { openBooksDb } = await import("../backend/src/modules/books/adapters/sqlite/connection.ts");
  const { createSqliteBooksRepository } = await import("../backend/src/modules/books/adapters/sqlite/sqliteBooksRepository.ts");
  const { seedBook } = await import("../backend/src/modules/books/seed/seedCatalog.ts");
  const { storeCoverImage } = await import("../backend/src/modules/books/booksService.ts");
  const { encodeCover } = await import("../backend/src/modules/books/domain/images.ts");
  const { createObjectStore } = await import("../backend/src/storage/createObjectStore.ts");

  const escapeXml = (text) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  const coverSvg = (title, color) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="${color}"/><rect x="40" y="40" width="520" height="820" fill="none" stroke="#fff" stroke-width="6"/><text x="300" y="450" font-size="52" fill="#fff" text-anchor="middle" font-family="sans-serif">${escapeXml(title)}</text></svg>`,
    );

  const db = openBooksDb();
  const repo = createSqliteBooksRepository(db);
  const blobs = { save: (id, extension, bytes) => createObjectStore().put(`covers/${id}.${extension}`, bytes, "image/webp") };
  const at = new Date().toISOString();

  const seed = (work) => {
    const { outcome, book } = seedBook(work, repo, () => new Date(), "seed");
    if (!book) throw new Error(`Could not seed ${work.title} (${work.isbn}).`);
    if (outcome === "created") log(`created ${work.title}`);
    const workId = repo.findBookByKey(`isbn:${work.isbn}`)?.work_id;
    if (!workId) throw new Error(`No work for ${work.title} (${work.isbn}).`);
    return { book, workId };
  };

  try {
    for (const work of OWNED_SERIES_WORKS) {
      const { workId } = seed(work);
      if (repo.addWorkSeries(workId, [{ name: SERIES, position: work.position }], "wikidata", at)) log(`${work.title} is book ${work.position} of ${SERIES}`);
    }
    for (const work of WORKS) {
      const { book, workId } = seed(work);
      if (!book.cover_image_id) {
        const image = await encodeCover(await sharp(coverSvg(work.title, work.color)).png().toBuffer());
        const imageId = await storeCoverImage({ repo, blobs }, book.id, "upload", null, image, at);
        repo.setCover(book.id, { imageId, status: "manual", checkedAt: at });
      }
      if (book.rating_count === 0) {
        repo.saveDetails(book.id, { summary: null, rating: null, ratingCount: work.ratingCount, sourceUrl: "", genres: [], pages: null, publisher: null, year: null, translator: null }, [], null, at);
      }
      if (work.series && repo.addWorkSeries(workId, [{ name: SERIES, position: work.series }], "wikidata", at)) log(`${work.title} is book ${work.series} of ${SERIES}`);
      if (work.award && repo.addWorkAward({ workId, prize: work.award.prize, year: work.award.year, won: true, honoree: null }, at)) log(`${work.title} won ${work.award.prize} ${work.award.year}`);
    }
  } finally {
    db.close();
  }
}

async function seedTierLists() {
  const { buildApp } = await import("../backend/src/app.ts");
  const { bookKey } = await import("../packages/shared/src/library/merge.ts");
  const app = buildApp();
  await app.ready();

  const call = async (method, url, payload, token, expected = [200, 201, 204]) => {
    const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }), headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (!expected.includes(response.statusCode)) throw new Error(`${method} ${url} → ${response.statusCode}: ${response.body}`);
    return response.body ? response.json() : null;
  };

  try {
    const session = await call("POST", "/auth/login", { identifier: "fixture_alice", password: "scripta123" });
    const token = session.accessToken;

    const owned = new Set(((await call("GET", "/library", undefined, token)).data?.books ?? []).map((book) => book.Title));
    for (const book of TIER_BOOKS.filter((entry) => !owned.has(entry.title))) {
      await call("POST", "/library/books", { ...book, readStatus: 2 }, token);
      log(`fixture_alice added "${book.title}"`);
    }
    const { works } = await call("GET", "/library", undefined, token);
    const workIds = TIER_BOOKS.map((book) => {
      const workId = works[bookKey({ Title: book.title, Attribution: book.author, ISBN: book.isbn })];
      if (!workId) throw new Error(`fixture_alice has no work for "${book.title}".`);
      return workId;
    });

    const { tierlists } = await call("GET", "/tierlists", undefined, token);
    for (const name of TIER_LIST_NAMES.filter((entry) => !tierlists.some((list) => list.name === entry))) {
      const source = await call("POST", "/tierlists", { name }, token);
      const tiers = source.data.tiers.map((tier, index) => ({ ...tier, workIds: index === 0 ? workIds : [] }));
      await call("PUT", `/tierlists/${source.id}`, { data: { tiers, pool: [] } }, token);
      const { tierlist } = await call("POST", `/tierlists/${source.id}/open-voting`, { access: "anonymous" }, token);
      for (let voter = 0; voter < BALLOTS_PER_LIST; voter++) {
        await call("POST", `/tierlists/voting/${tierlist.voteCode}/ballot`, { placements: workIds.map((workId) => ({ workId, tierId: tiers[0].id })) });
      }
      log(`opened "${name}" with ${BALLOTS_PER_LIST} ballots`);
    }
  } finally {
    await app.close();
  }
}
