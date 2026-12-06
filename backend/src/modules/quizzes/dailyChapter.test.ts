import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type InjectOptions } from "fastify";
import { DAILY_CHAPTER_THEMES } from "@scripta/shared";

const scratch = mkdtempSync(join(tmpdir(), "daily-chapter-"));
for (const key of ["AUTH_DB_PATH", "LIBRARY_DB_PATH", "GALLERY_DB_PATH", "COVERS_DB_PATH", "TIERLISTS_DB_PATH", "QUIZZES_DB_PATH"]) process.env[key] = join(scratch, key + ".sqlite");
process.env.JWT_ACCESS_SECRET = "a".repeat(64);
process.env.JWT_REFRESH_SECRET = "b".repeat(64);
const { applyQuizzesMigrations } = await import("./adapters/sqlite/connection.js");
const { createSqliteQuizzesRepository } = await import("./adapters/sqlite/sqliteQuizzesRepository.js");
const { createSqliteDailyChapterRepository } = await import("./adapters/sqlite/sqliteDailyChapterRepository.js");
const { createDailyChapterService, dailyGuestKey } = await import("./dailyChapterService.js");
const { buildDailyChapterRoutes } = await import("./dailyChapterRoutes.js");
const { DailyChapterError } = await import("./domain/dailyChapter.js");

function setup() {
  const db = new DatabaseSync(":memory:");
  applyQuizzesMigrations(db);
  const repo = createSqliteDailyChapterRepository(db);
  const plays = createSqliteQuizzesRepository(db);
  let now = new Date("2030-01-01T12:00:00.000Z");
  const service = createDailyChapterService(repo, plays, () => now);
  return { db, repo, plays, service, on: (date: string) => { now = new Date(date); } };
}

function seed(service: ReturnType<typeof setup>["service"], id = "edition-1", date = "2030-01-01", approve = true) {
  const questionIds = Array.from({ length: 5 }, (_, index) => {
    const bookId = id + "-book-" + index;
    service.saveBook({ id: bookId, title: bookId, author: "Fixture author", language: "en", themeIds: ["retold-myths"] });
    const questionId = id + "-q-" + index;
    service.saveQuestion({ id: questionId, bookId, type: "quote_title", prompt: "A synthetic fixture passage " + questionId, options: [bookId, "Other one", "Other two", "Other three"], answerIndex: 0, explanation: "A synthetic explanation", sourceUrl: "https://example.org/" + bookId, sourceEdition: "Synthetic fixture edition", rights: { basis: "public-domain", evidence: "Synthetic fixture evidence only" }, approved: approve }, "editor");
    return questionId;
  });
  service.saveEdition({ id, date, title: id, intro: "A synthetic fixture", themeId: "retold-myths", questionIds });
  return questionIds.map((questionId) => ({ questionId, choiceIndex: 0 }));
}

async function call(service: ReturnType<typeof setup>["service"], options: InjectOptions, token?: string) {
  const app = Fastify();
  app.decorate("authenticateAccessToken", (value: string) => ["editor", "reader", "other"].includes(value) ? { id: value, email: value + "@example.org", username: value, avatarId: null } : null);
  await app.register(buildDailyChapterRoutes(service, (id) => id === "editor"));
  const response = await app.inject({ ...options, headers: { ...options.headers, ...(token ? { authorization: "Bearer " + token } : {}) } });
  await app.close();
  return { status: response.statusCode, body: response.body ? response.json() : null, headers: response.headers };
}

test("only the editor can read or mutate the bank; anonymous and invalid tokens fail closed", async () => {
  const { service } = setup();
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/admin" })).status, 401);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/admin" }, "reader")).status, 403);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/admin" }, "editor")).status, 200);
  assert.equal((await call(service, { method: "POST", url: "/daily-chapter/history", payload: { guestId: randomUUID() } }, "invalid")).status, 401);
});

test("draft and future editions stay private and a live board strips all answer and source metadata", async () => {
  const { service, on } = setup();
  seed(service, "future", "2030-01-02");
  assert.equal(service.today().board, null);
  service.publish("future");
  assert.equal(service.today().board, null);
  on("2030-01-02T00:00:00Z");
  const response = await call(service, { method: "GET", url: "/daily-chapter/today" });
  assert.equal(response.status, 200);
  assert.equal(response.body.board.questions.length, 5);
  assert.equal(response.body.board.closesAt, "2030-01-03T00:00:00.000Z");
  assert.equal(response.headers["cache-control"], "no-store");
  for (const q of response.body.board.questions) assert.deepEqual(Object.keys(q).sort(), ["id", "options", "prompt", "type"]);
});

test("server grading is final, idempotent and recovered for the same guest", async () => {
  const { service, repo } = setup();
  const answers = seed(service);
  service.publish("edition-1");
  const guestId = randomUUID();
  const payload = { guestId, answers, score: 99 };
  const scored = await call(service, { method: "POST", url: "/daily-chapter/edition-1/play", payload });
  assert.equal(scored.status, 200);
  assert.equal(scored.body.score, 5);
  assert.equal(scored.body.answers.length, 5);
  assert.equal(scored.body.answers[0].book.id, "edition-1-book-0");
  const again = await call(service, { method: "POST", url: "/daily-chapter/edition-1/play", payload: { guestId, answers: answers.map((answer) => ({ ...answer, choiceIndex: 1 })) } });
  assert.equal(again.body.score, 5);
  assert.equal(repo.plays(dailyGuestKey(guestId)).length, 1);
  const recovered = service.history(dailyGuestKey(guestId));
  assert.equal(recovered.results[0]?.score, 5);
  assert.equal(recovered.themes[0]?.perfect, 1);
  const zero = service.play("edition-1", dailyGuestKey(randomUUID()), answers.map((answer) => ({ ...answer, choiceIndex: 1 })));
  assert.equal(zero.score, 0);
});

test("incomplete, repeated and foreign questions do not create a play", async () => {
  const { service, repo } = setup();
  const answers = seed(service); service.publish("edition-1");
  const guestId = randomUUID();
  for (const invalid of [answers.slice(1), Array(5).fill(answers[0]), answers.map((answer, index) => index === 0 ? { ...answer, questionId: "foreign" } : answer), answers.map((answer) => ({ ...answer, choiceIndex: 4 }))]) {
    const response = await call(service, { method: "POST", url: "/daily-chapter/edition-1/play", payload: { guestId, answers: invalid } });
    assert.equal(response.status, 400);
  }
  assert.equal(repo.plays(dailyGuestKey(guestId)).length, 0);
});

test("published snapshots survive bank edits and cannot be overwritten or rescheduled", () => {
  const { service } = setup(); seed(service); service.publish("edition-1");
  const before = service.today().board!;
  const q = service.editorial().questions[0]!;
  service.saveQuestion({ ...q, prompt: "Changed draft passage", approved: false }, "editor");
  assert.deepEqual(service.today().board, before);
  const edition = service.editorial().editions[0]!;
  assert.throws(() => service.saveEdition({ ...edition, date: "2030-01-02" }), /immutable/);
  assert.throws(() => service.publish(edition.id), /already scheduled/);
});

test("approval needs evidence, publication needs five approved distinct books, and used questions cannot recur", async () => {
  const { service } = setup(); seed(service, "draft", "2030-01-01", false);
  assert.throws(() => service.publish("draft"), /approve all five/);
  for (const q of service.editorial().questions) {
    const invalid = await call(service, { method: "PUT", url: "/daily-chapter/admin/questions", payload: { ...q, approved: true, sourceEdition: "", rights: { basis: "original", evidence: "" } } }, "editor");
    assert.equal(invalid.status, 400);
    service.saveQuestion({ ...q, approved: true }, "editor");
  }
  service.publish("draft");
  assert.equal(service.editorial().coverage.availableQuotes, 0);
  const first = service.editorial().editions[0]!;
  service.saveEdition({ ...first, id: "repeat", date: "2030-01-02" });
  assert.throws(() => service.publish("repeat"), /already been scheduled/);
});

test("an edition cannot use several passages from the same book", () => {
  const { service } = setup(); seed(service);
  const questions = service.editorial().questions;
  const first = questions[0]!;
  for (const q of questions.slice(1)) service.saveQuestion({ ...q, bookId: first.bookId, options: [first.options[0]!, ...q.options.slice(1)], approved: true }, "editor");
  assert.throws(() => service.publish("edition-1"), /five different books/);
});

test("duplicate book targets and duplicate passages do not inflate inventory", () => {
  const { service } = setup(); seed(service);
  const book = service.editorial().books[0]!;
  assert.throws(() => service.saveBook({ ...book, id: "duplicate", title: book.title.toUpperCase() }), /already on the target list/);
  const q = service.editorial().questions[0]!;
  assert.throws(() => service.saveQuestion({ ...q, id: "duplicate", approved: true }, "editor"), /already in the bank/);
  assert.throws(() => service.saveBook({ ...book, language: "pt" }), /Unapprove/);
});

test("guest claims preserve the account's existing result and never duplicate scores", () => {
  const { service, repo } = setup();
  const answers = seed(service); service.publish("edition-1");
  const guestId = randomUUID();
  service.play("edition-1", dailyGuestKey(guestId), answers);
  assert.equal(service.history("reader", guestId).results.length, 1);
  assert.equal(service.history("reader", guestId).results.length, 1);
  assert.equal(repo.plays(dailyGuestKey(guestId)).length, 0);
  assert.equal(service.history("other", guestId).results.length, 0);
  const anotherGuest = randomUUID();
  service.play("edition-1", dailyGuestKey(anotherGuest), answers.map((answer) => ({ ...answer, choiceIndex: 1 })));
  assert.equal(service.history("reader", anotherGuest).results[0]?.score, 5);
  assert.equal(repo.plays("reader").length, 1);
});

test("daily submissions respect UTC boundaries while historical results remain recoverable", () => {
  const { service, repo, on } = setup(); const answers = seed(service); service.publish("edition-1");
  const guest = dailyGuestKey(randomUUID());
  service.play("edition-1", guest, answers);
  on("2030-01-02T00:00:00.000Z");
  assert.equal(service.today().board?.id, "rerun-2030-01-02");
  assert.equal(repo.edition("rerun-2030-01-02")?.rerunOf, "edition-1");
  assert.throws(() => service.play("edition-1", "new-player", answers), /closed/);
  assert.equal(service.play("edition-1", guest, answers).score, 5);
  assert.equal(service.history(guest).results.length, 1);
});

test("theme stats use appearances since participation and record missed editions independently of accuracy", () => {
  const { service, on } = setup();
  const first = seed(service, "one"); service.publish("one");
  service.play("one", "reader", first);
  seed(service, "two", "2030-01-03"); service.publish("two");
  const last = seed(service, "three", "2030-01-05"); service.publish("three");
  on("2030-01-05T23:59:59Z"); service.play("three", "reader", last);
  const stats = service.history("reader").themes[0]!;
  assert.deepEqual({ completed: stats.completed, eligible: stats.eligible, correct: stats.correct, answered: stats.answered, perfectStreak: stats.perfectStreak }, { completed: 2, eligible: 3, correct: 10, answered: 10, perfectStreak: 1 });
});

test("the real launch pack imports as 70 unapproved questions, 70 target books and 14 private drafts", () => {
  const { service } = setup();
  const pack = JSON.parse(readFileSync(new URL("../../../../docs/superpowers/specs/2026-10-25-daily-chapter-editorial.json", import.meta.url), "utf8"));
  service.importPack({ pack, startDate: "2030-01-01" });
  service.importPack({ pack, startDate: "2030-01-01" });
  const editorial = service.editorial();
  assert.equal(editorial.books.length, 70);
  assert.equal(editorial.questions.length, 70);
  assert.equal(editorial.editions.length, 14);
  assert.equal(editorial.coverage.approvedQuotes, 0);
  assert.equal(editorial.coverage.readyQuestions, 0);
  const quotation = editorial.questions.find((question) => question.type === "quote_title")!;
  assert.equal(quotation.rights.basis, "permission");
  assert.match(quotation.rights.evidence, /assumed cleared/);
  assert.equal(quotation.approvedAt, null);
  assert.equal(service.today().board, null);
  assert.throws(() => service.publish("chapter-01"), /approve/);
  pack.editions[0].questions[0].book.sourceUrl = "javascript:alert(1)";
  assert.throws(() => service.importPack({ pack, startDate: "2030-01-01" }));
  assert.equal(service.editorial().questions.length, 70);
});

test("editorial imports preserve the quotation language for book coverage", () => {
  const { service } = setup();
  const pack = JSON.parse(readFileSync(new URL("../../../../docs/superpowers/specs/2026-10-25-daily-chapter-editorial.json", import.meta.url), "utf8"));
  pack.language = "pt";
  service.importPack({ pack, startDate: "2030-01-01" });
  assert.equal(service.editorial().books.every((book) => book.language === "pt"), true);
});

test("account erasure unlinks daily results and removes personal history", () => {
  const { service, plays } = setup(); const answers = seed(service); service.publish("edition-1");
  service.play("edition-1", "reader", answers);
  plays.deleteUserData("reader");
  assert.equal(service.history("reader").results.length, 0);
  assert.equal(service.history("reader").startedOn, null);
});

const candidateBank = () => JSON.parse(readFileSync(new URL("../../../../docs/daily-chapter/candidate-bank.json", import.meta.url), "utf8"));

test("the source bank imports 500 private candidates without dates, preserves reviews and merges launch coverage", async () => {
  const { service } = setup();
  const bank = candidateBank();
  const route = { method: "POST", url: "/daily-chapter/admin/import-bank", payload: bank } as const;
  assert.equal((await call(service, route)).status, 401);
  assert.equal((await call(service, route, "reader")).status, 403);
  assert.equal((await call(service, route, "editor")).status, 204);
  const editorial = service.editorial();
  assert.equal(editorial.books.length, 164);
  assert.equal(editorial.questions.length, 500);
  assert.equal(new Set(editorial.questions.map((question) => question.bookId)).size, 100);
  assert.equal(editorial.editions.length, 0);
  assert.equal(editorial.coverage.approvedQuotes, 0);
  assert.equal(service.today().board, null);
  const question = bank.questions[0];
  service.saveQuestion({ ...question, approved: true, rights: { basis: "permission", evidence: "Synthetic review evidence used only for this test" } }, "editor");
  service.importBank(bank);
  assert.equal(service.editorial().questions.find((item) => item.id === question.id)?.approvedBy, "editor");
  const pack = JSON.parse(readFileSync(new URL("../../../../docs/superpowers/specs/2026-10-25-daily-chapter-editorial.json", import.meta.url), "utf8"));
  service.importPack({ pack, startDate: "2030-01-01" });
  assert.equal(service.editorial().books.length, 164);
  assert.equal(service.editorial().questions.length, 570);
  const second = setup().service;
  second.importPack({ pack, startDate: "2030-01-01" });
  second.importBank(bank);
  assert.deepEqual(second.editorial().books, service.editorial().books);
});

test("bank validation rejects invalid answers, forged approval and duplicate identities atomically", () => {
  for (const mutate of [
    (bank: ReturnType<typeof candidateBank>) => { bank.questions[499].options[bank.questions[499].answerIndex] = "Wrong target"; },
    (bank: ReturnType<typeof candidateBank>) => { bank.questions[499].approved = true; },
    (bank: ReturnType<typeof candidateBank>) => { bank.books.push({ ...bank.books[0], id: "duplicate-book" }); },
    (bank: ReturnType<typeof candidateBank>) => { bank.questions.push({ ...bank.questions[0], id: "duplicate-passage" }); },
    (bank: ReturnType<typeof candidateBank>) => { bank.questions[499].sourceUrl = "http://example.org"; },
  ]) {
    const { service } = setup(); const bank = candidateBank(); mutate(bank);
    assert.throws(() => service.importBank(bank));
    assert.equal(service.editorial().books.length, 0);
    assert.equal(service.editorial().questions.length, 0);
  }
  const { service } = setup(); const bank = candidateBank();
  service.importBank(bank);
  bank.questions[0].bookId = bank.questions[499].bookId;
  bank.questions[0].options = bank.questions[499].options;
  bank.questions[0].answerIndex = bank.questions[499].answerIndex;
  assert.throws(() => service.importBank(bank), /already in the bank/);
  assert.equal(service.editorial().questions.length, 500);
});

const reviewedLaunchPack = () => JSON.parse(readFileSync(new URL("../../../../docs/daily-chapter/launch-fortnight.json", import.meta.url), "utf8"));

test("the reviewed fortnight imports approved content under the editor and plays through 14 UTC releases", async () => {
  const { service, on } = setup(); const pack = reviewedLaunchPack();
  const request = { method: "POST", url: "/daily-chapter/admin/import", payload: { pack, startDate: "2030-01-02" } } as const;
  assert.equal((await call(service, request)).status, 401);
  assert.equal((await call(service, request, "reader")).status, 403);
  assert.equal((await call(service, request, "editor")).status, 204);
  const editorial = service.editorial();
  assert.equal(editorial.questions.length, 70);
  assert.equal(editorial.questions.every((q) => q.approvedBy === "editor"), true);
  assert.equal(editorial.coverage.readyQuestions, 70);
  assert.equal(editorial.coverage.approvedQuotes, 21);
  assert.equal(editorial.editions.every((edition) => edition.publishedAt === null), true);
  assert.equal(service.today().board, null);
  for (const edition of pack.editions) service.publish(edition.id);
  assert.equal(service.today().board, null);
  for (const edition of pack.editions) {
    const date = new Date("2030-01-01T00:00:00.000Z"); date.setUTCDate(date.getUTCDate() + edition.day);
    on(date.toISOString());
    const board = service.today().board!;
    assert.equal(board.id, edition.id);
    assert.equal(board.theme.id, edition.themeId);
    assert.deepEqual(board.questions.map((q) => q.prompt), edition.questions.map((q: { prompt: string }) => q.prompt));
    const answers = edition.questions.map((q: { id: string; answerIndex: number }, i: number) => ({ questionId: q.id, choiceIndex: edition.day === 8 && i === 0 ? (q.answerIndex + 1) % 4 : q.answerIndex }));
    const result = service.play(edition.id, "launch-reader", answers);
    assert.equal(result.score, edition.day === 8 ? 4 : 5);
    assert.deepEqual(result.answers.map((answer) => answer.book.title), edition.questions.map((q: { book: { title: string } }) => q.book.title));
  }
  assert.equal(service.history("launch-reader").results.length, 14);
  assert.equal(service.history("launch-reader").themes.length, 14);
  assert.equal(service.history("launch-reader").streak, 14);
  on("2030-01-16T00:00:00.000Z"); assert.equal(service.today().board?.id, "rerun-2030-01-16");
});

test("reviewed imports validate every question before writing and require an authenticated editor identity", () => {
  for (const mutate of [
    (pack: ReturnType<typeof reviewedLaunchPack>) => { pack.editions[10].questions[0].sourceEdition = ""; },
    (pack: ReturnType<typeof reviewedLaunchPack>) => { pack.editions[13].questions[4].options[pack.editions[13].questions[4].answerIndex] = "Wrong answer"; },
    (pack: ReturnType<typeof reviewedLaunchPack>) => { pack.editions[0].questions[0].rights.basis = "original"; },
    (pack: ReturnType<typeof reviewedLaunchPack>) => { const q = pack.editions[0].questions[1]; q.book = pack.editions[0].questions[0].book; q.options[q.answerIndex] = q.book.title; },
  ]) {
    const { service } = setup(); const pack = reviewedLaunchPack(); mutate(pack);
    assert.throws(() => service.importPack({ pack, startDate: "2030-01-01" }, "editor"));
    assert.equal(service.editorial().questions.length, 0);
    assert.equal(service.editorial().books.length, 0);
    assert.equal(service.editorial().editions.length, 0);
  }
  const { service } = setup();
  assert.throws(() => service.importPack({ pack: reviewedLaunchPack(), startDate: "2030-01-01" }), /authenticated editor/);
});

test("reviewed imports promote matching raw candidates, retain later reviews and reject conflicting passage ids", () => {
  const { service } = setup(); service.importBank(candidateBank());
  const pack = reviewedLaunchPack();
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  assert.equal(service.editorial().questions.length, 554);
  assert.equal(service.editorial().coverage.readyQuestions, 70);
  const input = pack.editions[0].questions[0];
  const stored = service.editorial().questions.find((q) => q.id === input.id)!;
  assert.deepEqual(stored.options, input.options);
  service.saveQuestion({ ...stored, explanation: "A later manual editorial correction.", approved: true }, "later-editor");
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  service.importBank(candidateBank());
  const preserved = service.editorial().questions.find((q) => q.id === input.id)!;
  assert.equal(preserved.approvedBy, "later-editor");
  assert.equal(preserved.explanation, "A later manual editorial correction.");
  for (const edition of pack.editions) service.publish(edition.id);
  assert.equal(service.editorial().coverage.readyQuestions, 0);
  for (const mutation of ["different-content", "duplicate-passage"]) {
    const next = setup().service; next.importBank(candidateBank()); const changed = reviewedLaunchPack();
    const importedIds = new Set(changed.editions.flatMap((edition: { questions: Array<{ id: string }> }) => edition.questions.map((q) => q.id)));
    changed.editions[0].questions[0].id = mutation === "different-content" ? candidateBank().questions.find((q: { id: string }) => !importedIds.has(q.id)).id : "duplicate-passage";
    assert.throws(() => next.importPack({ pack: changed, startDate: "2030-01-01" }, "editor"), /Nothing was imported/);
    assert.equal(next.editorial().questions.length, 500);
  }
});

const classicsPack = () => JSON.parse(readFileSync(new URL("../../../../docs/daily-chapter/classics-three-weeks.json", import.meta.url), "utf8"));

test("the classics pack follows the fortnight on top of the bank and plays through 21 more UTC releases", () => {
  const { service, on } = setup(); service.importBank(candidateBank());
  const launch = reviewedLaunchPack(); const pack = classicsPack();
  service.importPack({ pack: launch, startDate: "2030-01-02" }, "editor");
  service.importPack({ pack, startDate: "2030-01-16" }, "editor");
  assert.equal(service.editorial().coverage.readyQuestions, 175);
  for (const edition of [...launch.editions, ...pack.editions]) service.publish(edition.id);
  assert.equal(service.editorial().coverage.readyQuestions, 0);
  for (const edition of pack.editions) {
    const date = new Date("2030-01-15T00:00:00.000Z"); date.setUTCDate(date.getUTCDate() + edition.day);
    on(date.toISOString());
    assert.equal(service.today().board!.id, edition.id);
    const answers = edition.questions.map((q: { id: string; answerIndex: number }) => ({ questionId: q.id, choiceIndex: q.answerIndex }));
    assert.equal(service.play(edition.id, "classics-reader", answers).score, 5);
  }
  assert.equal(service.history("classics-reader").streak, 21);
});

test("reviewed imports reject repeated passages within the incoming pack atomically", () => {
  const { service } = setup(); const pack = reviewedLaunchPack();
  const original = pack.editions[0].questions[0];
  pack.editions[1].questions[0] = { ...original, id: "repeated-passage", prompt: "  " + original.prompt.replace(/ /g, "\n") + "  " };
  assert.throws(() => service.importPack({ pack, startDate: "2030-01-01" }, "editor"), /Reuse the existing passage id/);
  assert.equal(service.editorial().books.length, 0);
  assert.equal(service.editorial().questions.length, 0);
  assert.equal(service.editorial().editions.length, 0);
});

test("a reviewed reimport never overwrites a question the editor saved", () => {
  const { service } = setup(); const pack = reviewedLaunchPack();
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  const input = pack.editions[0].questions[0];
  const stored = service.editorial().questions.find((q) => q.id === input.id)!;
  service.saveQuestion({ ...stored, explanation: "An editor correction.", approved: false }, "later-editor");
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  const kept = service.editorial().questions.find((q) => q.id === input.id)!;
  assert.equal(kept.explanation, "An editor correction.");
  assert.equal(kept.approvedAt, null);
});

test("a reimport never restores theme tags an editor removed from a saved book", () => {
  const { service } = setup(); const pack = reviewedLaunchPack();
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  const stored = service.editorial().books[0]!;
  const rest = DAILY_CHAPTER_THEMES.map((theme) => theme.id).filter((id) => !stored.themeIds.includes(id)).slice(0, 1);
  service.saveBook({ ...stored, themeIds: rest });
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  assert.deepEqual(service.editorial().books.find((book) => book.id === stored.id)!.themeIds, rest);
});

test("importing an existing edition id on a different date is rejected before any write", () => {
  const { service } = setup(); const pack = reviewedLaunchPack();
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
  const before = JSON.stringify(service.editorial());
  assert.throws(() => service.importPack({ pack, startDate: "2030-02-01" }, "editor"), /already on 2030-01-01/);
  assert.equal(JSON.stringify(service.editorial()), before);
  service.importPack({ pack, startDate: "2030-01-01" }, "editor");
});

test("saving a question treats prompts that differ only by case as duplicates", () => {
  const { service } = setup(); seed(service);
  const first = service.editorial().questions[0]!;
  assert.throws(() => service.saveQuestion({ ...first, id: first.id + "-copy", prompt: first.prompt.toUpperCase(), approved: false }, "editor"), /already in the bank/);
});

function withPeople(supporters = ["pub"]) {
  const db = new DatabaseSync(":memory:");
  applyQuizzesMigrations(db);
  const repo = createSqliteDailyChapterRepository(db);
  const plays = createSqliteQuizzesRepository(db);
  const profiles = new Map([["reader", { username: "Reader", avatarUrl: null }], ["pub", { username: "Pub", avatarUrl: null }]]);
  const people = { visibleSupporters: (ids: string[]) => new Set(ids.filter((id) => supporters.includes(id))), followees: (id: string) => id === "reader" ? ["pub", "priv", "nameless"] : id === "watcher" ? ["pub"] : [], published: (ids: string[]) => new Set(ids.filter((id) => id === "pub" || id === "nameless")), profiles: (ids: string[]) => new Map(ids.flatMap((id) => profiles.has(id) ? [[id, profiles.get(id)!] as const] : [])) };
  let now = new Date("2030-01-01T12:00:00.000Z");
  const service = createDailyChapterService(repo, plays, () => now, people);
  const answers = seed(service);
  service.publish("edition-1");
  const wrong = (count: number) => answers.map((answer, index) => ({ ...answer, choiceIndex: index < count ? 0 : 1 }));
  for (const [id, correct] of [["reader", 5], ["pub", 3], ["priv", 4], ["nameless", 2], [dailyGuestKey("guest"), 1]] as const) service.play("edition-1", id, wrong(correct));
  return { db, service, on: (date: string) => { now = new Date(date); } };
}

test("people for an edition are the viewer and published followees, squares only", () => {
  const { service } = withPeople();
  const people = service.people("edition-1", "reader");
  assert.deepEqual(people.map((p) => [p.userId, p.score, p.you]), [["reader", 5, true], ["pub", 3, false]]);
  assert.equal(people[1]!.marks.length, 5);
  assert.deepEqual(people[1]!.marks, [true, true, true, false, false]);
  assert.ok(people.every((p) => !("choiceIndex" in p) && !("answers" in p)));
});

test("people stay hidden until the viewer has played that edition", () => {
  const { service, on } = withPeople();
  on("2030-01-01T12:00:00.000Z");
  assert.throws(() => service.people("edition-1", "pub-viewer-without-play"), (error: InstanceType<typeof DailyChapterError>) => error.status === 403);
  assert.throws(() => service.people("missing", "reader"), (error: InstanceType<typeof DailyChapterError>) => error.status === 404);
});

test("people need a play only while the chapter is open", () => {
  const { service, on } = withPeople();
  assert.throws(() => service.people("edition-1", "watcher"), (error: InstanceType<typeof DailyChapterError>) => error.status === 403);
  on("2030-01-02T00:00:00.000Z");
  assert.deepEqual(service.people("edition-1", "watcher").map((person) => [person.userId, person.you]), [["pub", false]]);
});

test("a player summary is visible to its owner and to everyone only when published", () => {
  const { service } = withPeople();
  assert.equal(service.player("priv", "reader"), null);
  assert.equal(service.player("priv", "priv")?.perfect, 0);
  assert.equal(service.player("pub", null)?.average, 3);
  assert.equal(service.player("pub", null)?.month, "2030-01");
  assert.equal(service.player("nobody", "nobody"), null);
});

test("the people and player routes require sign-in where they must and are never cached", async () => {
  const { service } = withPeople();
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/edition-1/people" })).status, 401);
  const people = await call(service, { method: "GET", url: "/daily-chapter/edition-1/people" }, "reader");
  assert.equal(people.status, 200);
  assert.equal(people.headers["cache-control"], "no-store");
  assert.deepEqual(people.body.people.map((p: { userId: string }) => p.userId), ["reader", "pub"]);
  const anonymous = await call(service, { method: "GET", url: "/daily-chapter/players/pub" });
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.headers["cache-control"], "no-store");
  assert.equal(anonymous.body.summary.average, 3);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/players/priv" })).body.summary, null);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/players/pub" }, "invalid")).status, 401);
});

test("reading a player's plays by voter uses the voter index", () => {
  const { db } = withPeople();
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT p.* FROM quiz_plays p JOIN daily_chapter_editions e ON e.id = p.quiz_id WHERE p.voter_user_id = ?").all("pub").map((row) => String((row as { detail: string }).detail)).join("\n");
  assert.match(plan, /idx_quiz_plays_voter/);
});

test("month facts count closed editions only, keep guests out of perfect and need a played month", () => {
  const { service, on } = setup();
  const answers30 = seed(service, "edition-30", "2030-01-30");
  const answers31 = seed(service, "edition-31", "2030-01-31");
  const pick = (answers: typeof answers30, wrongCount: number) => answers.map((answer, index) => ({ ...answer, choiceIndex: index < wrongCount ? 1 : 0 }));
  on("2030-01-30T12:00:00Z");
  service.publish("edition-30");
  service.play("edition-30", "a", pick(answers30, 0));
  service.play("edition-30", "b", pick(answers30, 3));
  service.play("edition-30", dailyGuestKey("guest"), pick(answers30, 0));
  on("2030-01-31T12:00:00Z");
  service.publish("edition-31");
  service.play("edition-31", "a", pick(answers31, 0));
  on("2030-02-01T12:00:00Z");
  assert.deepEqual(service.monthFacts("2030-01"), { players: 3, hardest: { title: "edition-30", date: "2030-01-30", average: 4 }, mostMissed: { title: "edition-30-book-0", missedPercent: 33 }, perfect: [{ userId: "a", perfect: 2 }] });
  assert.equal(service.monthFacts("2030-02"), null);
  on("2030-01-31T12:00:00Z");
  const open = service.monthFacts("2030-01");
  assert.equal(open?.hardest?.date, "2030-01-30");
  assert.equal(open?.perfect[0]?.perfect, 1);
});

test("the hardest chapter compares unrounded averages", () => {
  const { service, on } = setup();
  const early = seed(service, "edition-10", "2030-01-10");
  const late = seed(service, "edition-11", "2030-01-11");
  const pick = (answers: typeof early, score: number) => answers.map((answer, index) => ({ ...answer, choiceIndex: index < score ? 0 : 1 }));
  on("2030-01-10T12:00:00Z");
  service.publish("edition-10");
  [2, 2, 3].forEach((score, index) => service.play("edition-10", "p" + index, pick(early, score)));
  on("2030-01-11T12:00:00Z");
  service.publish("edition-11");
  [2, 2, 2, 3].forEach((score, index) => service.play("edition-11", "p" + index, pick(late, score)));
  on("2030-02-01T12:00:00Z");
  assert.deepEqual(service.monthFacts("2030-01")?.hardest, { title: "edition-11", date: "2030-01-11", average: 2.3 });
});

test("a question needs three plays before it can be the most missed", () => {
  const { service, on } = setup();
  const answers = seed(service, "edition-12", "2030-01-12");
  on("2030-01-12T12:00:00Z");
  service.publish("edition-12");
  service.play("edition-12", "a", answers.map((answer) => ({ ...answer, choiceIndex: 1 })));
  service.play("edition-12", "b", answers.map((answer) => ({ ...answer, choiceIndex: 1 })));
  on("2030-02-01T12:00:00Z");
  const facts = service.monthFacts("2030-01");
  assert.equal(facts?.players, 2);
  assert.equal(facts?.mostMissed, null);
});

test("the player-facing sign-in error follows the request language", async () => {
  const { service } = setup();
  const request = (language?: string) => call(service, { method: "POST", url: "/daily-chapter/history", payload: { guestId: randomUUID() }, headers: { authorization: "Basic x", ...(language ? { "accept-language": language } : {}) } });
  assert.deepEqual((await request("pt-PT")).body, { error: "Inicie sessão novamente para carregar o seu histórico diário." });
  assert.deepEqual((await request()).body, { error: "Sign in again to load your daily history." });
});

test("player-facing daily errors follow the request language and editor errors stay English", async () => {
  const { service, on } = setup();
  const answers = seed(service, "edition-13", "2030-01-13");
  on("2030-01-13T12:00:00Z");
  service.publish("edition-13");
  on("2030-01-14T12:00:00Z");
  const play = (language?: string, id = "edition-13", payload: object = { answers }) => call(service, { method: "POST", url: "/daily-chapter/" + id + "/play", payload, headers: language ? { "accept-language": language } : {} }, "reader");
  const closed = await play("pt-PT");
  assert.equal(closed.status, 403);
  assert.deepEqual(closed.body, { error: "Esta edição diária já fechou. Volte para o capítulo de hoje." });
  assert.deepEqual((await play()).body, { error: "This daily edition has closed. Come back for today's chapter." });
  assert.deepEqual((await play("pt-PT", "missing")).body, { error: "Não existe nenhuma edição diária nessa ligação." });
  on("2030-01-13T12:00:00Z");
  const people = await call(service, { method: "GET", url: "/daily-chapter/edition-13/people", headers: { "accept-language": "pt-PT" } }, "reader");
  assert.deepEqual(people.body, { error: "Jogue este capítulo para ver como se saíram os outros." });
  assert.deepEqual((await play("pt-PT", "edition-13", { answers: answers.slice(1) })).body, { error: "Pedido inválido." });
  const admin = await call(service, { method: "GET", url: "/daily-chapter/admin", headers: { "accept-language": "pt-PT" } }, "reader");
  assert.deepEqual(admin.body, { error: "Only the editor can manage daily editions." });
});

function withReview() {
  const { service, on } = setup();
  on("2029-12-31T12:00:00.000Z");
  seed(service, "unpub-01", "2029-12-31");
  on("2030-01-01T12:00:00.000Z");
  seed(service, "on-01", "2030-01-01");
  service.publish("on-01");
  on("2030-01-02T12:00:00.000Z");
  seed(service, "today-02", "2030-01-02");
  service.publish("today-02");
  seed(service, "future-03", "2030-01-03");
  service.publish("future-03");
  return { service, on };
}

test("history lists closed published chapters only", () => {
  const { service } = withReview();
  assert.deepEqual(service.history("reader").pastEditions.map((edition) => edition.id), ["on-01"]);
  assert.deepEqual(Object.keys(service.history("reader").pastEditions[0]!).sort(), ["date", "id", "themeId", "title"]);
});

test("review answers only for a closed published chapter", async () => {
  const { service } = withReview();
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/on-01/review" })).status, 401);
  const open = await call(service, { method: "GET", url: "/daily-chapter/on-01/review" }, "reader");
  assert.equal(open.status, 200);
  assert.equal(open.headers["cache-control"], "no-store");
  assert.equal(open.body.questions.length, 5);
  assert.equal(open.body.questions[0].answerIndex, 0);
  assert.deepEqual(Object.keys(open.body).sort(), ["date", "editionId", "questions", "themeId", "title"]);
  assert.deepEqual(Object.keys(open.body.questions[0]).sort(), ["answerIndex", "book", "explanation", "options", "prompt", "questionId", "sourceUrl"]);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/today-02/review" }, "reader")).status, 403);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/future-03/review" }, "reader")).status, 404);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/unpub-01/review" }, "reader")).status, 404);
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/missing/review" }, "reader")).status, 404);
});

test("a chapter becomes reviewable when its day closes", async () => {
  const { service, on } = withReview();
  on("2030-01-02T23:59:59.000Z");
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/today-02/review" }, "reader")).status, 403);
  on("2030-01-03T00:00:00.000Z");
  assert.equal((await call(service, { method: "GET", url: "/daily-chapter/today-02/review" }, "reader")).status, 200);
});

test("reading a missed chapter changes nothing in the player's history", () => {
  const { service } = withReview();
  const before = service.history("reader");
  service.review("on-01");
  assert.deepEqual(service.history("reader"), before);
});

test("a supporter followee carries supporter true and the viewer and others lack the key", () => {
  const { service } = withPeople();
  const [you, pub] = service.people("edition-1", "reader");
  assert.equal(pub!.supporter, true);
  assert.ok(!("supporter" in you!));
});

test("no visible supporters leaves no supporter key on any person", () => {
  const { service } = withPeople([]);
  assert.ok(service.people("edition-1", "reader").every((person) => !("supporter" in person)));
});

test("today publishes a draft dated today", () => {
  const { service, repo } = setup(); seed(service, "d1");
  assert.equal(service.today().board?.id, "d1");
  assert.ok(repo.edition("d1")?.publishedAt);
});

test("moves a failing draft and reruns the oldest past edition", () => {
  const { service, repo, on } = setup(); seed(service, "old"); service.publish("old");
  on("2030-01-03T12:00:00.000Z");
  seed(service, "bad", "2030-01-03", false);
  assert.equal(service.today().board?.id, "rerun-2030-01-03");
  assert.equal(repo.edition("bad")?.date, "2030-01-04");
  assert.equal(repo.edition("bad")?.publishedAt, null);
  assert.ok(service.today().board);
  assert.ok(repo.edition("rerun-2030-01-03")?.intro.startsWith("From the archive, first played on 1 January 2030. "));
});

test("fills a day once", () => {
  const { service, repo, on } = setup(); seed(service, "old"); service.publish("old");
  on("2030-01-03T12:00:00.000Z");
  assert.equal(service.today().board?.id, service.today().board?.id);
  assert.equal(repo.editions().filter((edition) => edition.date === "2030-01-03").length, 1);
});

test("insertRerun ignores a taken date", () => {
  const { service, repo } = setup(); seed(service, "old"); service.publish("old");
  const source = repo.edition("old")!;
  assert.equal(repo.insertRerun({ ...source, id: "rerun-a", date: "2030-01-05", rerunOf: "old" }), true);
  assert.equal(repo.insertRerun({ ...source, id: "rerun-b", date: "2030-01-05", rerunOf: "old" }), false);
});

test("a draft that fails the schema still leaves the day filled", () => {
  const { service, repo, on } = setup(); seed(service, "old"); service.publish("old");
  on("2030-01-03T12:00:00.000Z");
  seed(service, "broken", "2030-01-03");
  const question = repo.questions().find((q) => q.id === "broken-q-0")!;
  repo.saveQuestion({ ...question, sourceUrl: "http://x" });
  assert.equal(service.today().board?.id, "rerun-2030-01-03");
  assert.equal(repo.edition("broken")?.date, "2030-01-04");
});

test("reruns pick never-rerun editions first, then the least recently rerun", () => {
  const { service, repo, on } = setup();
  seed(service, "a", "2030-01-01"); service.publish("a");
  seed(service, "b", "2030-01-02"); service.publish("b");
  const sources: Array<string | undefined> = [];
  for (const day of ["03", "04", "05"]) {
    on("2030-01-" + day + "T12:00:00.000Z");
    service.today();
    sources.push(repo.edition("rerun-2030-01-" + day)?.rerunOf);
  }
  assert.deepEqual(sources, ["a", "b", "a"]);
});

test("a rerun plays and hides its answers until played", async () => {
  const { service, on } = setup(); const answers = seed(service); service.publish("edition-1");
  on("2030-01-02T12:00:00.000Z");
  const id = service.today().board!.id;
  assert.equal(id, "rerun-2030-01-02");
  await assert.rejects(async () => service.review(id), (error: unknown) => error instanceof DailyChapterError && error.status === 403);
  assert.equal(service.play(id, "reader", answers).score, 5);
  assert.equal(service.history("reader").results.some((result) => result.editionId === id), true);
  assert.equal(service.history("reader").pastEditions.length, 1);
});

test("no published edition leaves the day empty", () => {
  const { service } = setup();
  assert.equal(service.today().board, null);
});

test("a rerun intro is cut to 500 characters", () => {
  const { service, repo, on } = setup(); seed(service, "old"); service.publish("old");
  repo.insertRerun({ ...repo.edition("old")!, id: "src", date: "2029-11-01", intro: "y".repeat(500) });
  on("2030-01-02T12:00:00.000Z");
  service.today();
  const intro = repo.edition("rerun-2030-01-02")!.intro;
  assert.equal(intro.length, 500);
  assert.ok(intro.startsWith("From the archive, first played on "));
});

test("schedule all drafts publishes every future draft in date order and reports failures", async () => {
  const { service, repo } = setup();
  seed(service, "a", "2030-01-02"); seed(service, "bad", "2030-01-03", false); seed(service, "c", "2030-01-04");
  const expected = { scheduled: ["a", "c"], failed: [{ id: "bad", date: "2030-01-03", message: "Review and approve all five questions before scheduling." }] };
  assert.equal((await call(service, { method: "POST", url: "/daily-chapter/admin/schedule-drafts" })).status, 401);
  assert.equal((await call(service, { method: "POST", url: "/daily-chapter/admin/schedule-drafts" }, "reader")).status, 403);
  const response = await call(service, { method: "POST", url: "/daily-chapter/admin/schedule-drafts" }, "editor");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, expected);
  assert.ok(repo.edition("a")?.publishedAt);
  assert.equal(repo.edition("bad")?.publishedAt, null);
});

test("schedule all drafts skips published and past editions", () => {
  const { service, repo } = setup();
  seed(service, "a", "2030-01-01"); service.publish("a");
  seed(service, "b", "2030-01-02");
  repo.saveEdition({ ...repo.edition("b")!, id: "past", date: "2029-12-31" });
  assert.deepEqual(service.scheduleDrafts(), { scheduled: ["b"], failed: [] });
  assert.equal(repo.edition("past")?.publishedAt, null);
});

test("schedule all drafts reports a schema failure and still schedules later drafts", () => {
  const { service, repo } = setup();
  seed(service, "broken", "2030-01-02"); seed(service, "fine", "2030-01-03");
  const question = repo.questions().find((q) => q.id === "broken-q-0")!;
  repo.saveQuestion({ ...question, sourceUrl: "http://x" });
  const result = service.scheduleDrafts();
  assert.deepEqual(result.scheduled, ["fine"]);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0]!.id, "broken");
  assert.ok(result.failed[0]!.message.length > 0);
});
