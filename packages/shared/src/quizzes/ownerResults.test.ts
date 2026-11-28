import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedT } from "../i18n/sharedT.js";
import { ownerResultsModel } from "./ownerResults.js";
import type { QuestionStat, QuizBook, QuizData, QuizQuestion } from "./types.js";

const book = (workId: string, title: string, extra: Partial<QuizBook> = {}): QuizBook => ({
  workId,
  title,
  author: "A",
  coverUrl: null,
  quote: null,
  blurb: null,
  characters: null,
  ...extra
});

const books = (): QuizBook[] => [
  book("w1", "Anna Karenina", { coverUrl: "/ak.jpg" }),
  book("w2", "Pride and Prejudice", { quote: "It is a truth universally acknowledged" }),
  book("w3", "1984", { blurb: "Big Brother is watching" }),
  book("w4", "Moby-Dick", { characters: ["Ishmael", "Ahab", "Queequeg"], coverUrl: "/md.jpg" })
];

const questions: QuizQuestion[] = [
  { id: "q0", type: "cover_title", workId: "w1", options: ["Anna Karenina", "Moby-Dick", "Pride and Prejudice", "1984"], answerIndex: 0 },
  { id: "q1", type: "quote_title", workId: "w2", options: ["Moby-Dick", "Pride and Prejudice", "1984", "Anna Karenina"], answerIndex: 1 },
  { id: "q2", type: "blurb_title", workId: "w3", options: ["1984", "Moby-Dick", "Pride and Prejudice", "Anna Karenina"], answerIndex: 0 },
  { id: "q3", type: "characters_title", workId: "w4", options: ["Anna Karenina", "Moby-Dick", "1984", "Pride and Prejudice"], answerIndex: 1 }
];

const data = (overrides: Partial<Pick<QuizData, "books" | "questions">> = {}): Pick<QuizData, "books" | "questions"> => ({
  books: books(),
  questions,
  ...overrides
});

const pick = (choiceIndex: number, count: number) => ({ choiceIndex, count });
const stat = (questionId: string, answerCount: number, correctCount: number, picks: QuestionStat["picks"]): QuestionStat => ({ questionId, answerCount, correctCount, picks });

const stats = (): QuestionStat[] => [
  stat("q3", 3, 2, [pick(0, 1), pick(1, 2)]),
  stat("q0", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)]),
  stat("q1", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)]),
  stat("q2", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)])
];

const plays = [{ score: 4 }, { score: 1 }, { score: 0 }];
const numbers = (model: ReturnType<typeof ownerResultsModel>) => model.cards.map((card) => card.number);

test("ownerResultsModel summarises and orders the quiz", () => {
  const model = ownerResultsModel(data(), { plays, stats: stats() }, "en");
  assert.equal(model.players, 3);
  assert.equal(model.average, "1.7");
  assert.deepEqual(model.hardest, { number: 1, label: "Q1" });
  const pt = ownerResultsModel(data(), { plays, stats: stats() }, "pt-PT");
  assert.equal(pt.average, "1,7");
  assert.equal(pt.cards[0]!.numberLabel, "P1");
  assert.deepEqual(numbers(model), [1, 2, 3, 4]);

  const [c1, c2, , c4] = model.cards as [(typeof model.cards)[number], (typeof model.cards)[number], (typeof model.cards)[number], (typeof model.cards)[number]];
  assert.deepEqual(c1.prompt, { kind: "cover", url: "/ak.jpg" });
  assert.equal(c1.low, true);
  assert.deepEqual(c1.choices.map((c) => c.label), ["Anna Karenina", "Moby-Dick", "Pride and Prejudice", "1984"]);
  assert.deepEqual(c1.choices.map((c) => c.count), [1, 1, 1, 0]);
  assert.deepEqual(c1.choices.map((c) => c.correct), [true, false, false, false]);

  assert.deepEqual(c2.prompt, { kind: "text", text: "“It is a truth universally acknowledged”", quoted: true });
  assert.deepEqual(c2.choices.map((c) => c.label), ["Pride and Prejudice", "Moby-Dick", "1984", "Anna Karenina"]);

  assert.deepEqual(c4.prompt, { kind: "text", text: "Ishmael · Ahab · Queequeg", quoted: false });
  assert.equal(c4.low, false);
  assert.deepEqual(c4.choices.map((c) => c.label), ["Moby-Dick", "Anna Karenina", "1984", "Pride and Prejudice"]);
  assert.deepEqual(c4.choices.map((c) => c.count), [2, 1, 0, 0]);
  assert.equal(c4.choices[0]!.share, 2 / 3);
});

test("ownerResultsModel breaks hardest ties by quiz order", () => {
  const tied = stats().map((s) => (s.questionId === "q2" ? stat("q2", 3, 0, [pick(1, 2), pick(2, 1)]) : s));
  const model = ownerResultsModel(data(), { plays, stats: tied }, "en");
  assert.equal(model.hardest?.number, 3);
  assert.deepEqual(numbers(model), [3, 1, 2, 4]);
});

test("ownerResultsModel shows a whole average with one decimal", () => {
  assert.equal(ownerResultsModel(data(), { plays: [{ score: 2 }, { score: 2 }], stats: stats() }, "en").average, "2.0");
});

test("ownerResultsModel with no stats keeps quiz order and has no hardest", () => {
  const model = ownerResultsModel(data(), { plays, stats: [] }, "en");
  assert.equal(model.hardest, null);
  assert.deepEqual(numbers(model), [1, 2, 3, 4]);
  for (const card of model.cards) {
    assert.equal(card.answerCount, 0);
    assert.equal(card.low, false);
    for (const choice of card.choices) {
      assert.equal(choice.count, 0);
      assert.equal(choice.share, 0);
    }
  }
});

test("ownerResultsModel ignores orphan stats and puts unanswered questions last", () => {
  const withOrphan = [...stats().filter((s) => s.questionId !== "q0"), stat("q9", 5, 5, [pick(0, 5)])];
  const model = ownerResultsModel(data(), { plays, stats: withOrphan }, "en");
  assert.deepEqual(numbers(model), [2, 3, 4, 1]);
  assert.equal(model.cards.some((card) => card.questionId === "q9"), false);
});

test("ownerResultsModel gives no prompt when the book has no text", () => {
  const noQuote = books().map((b) => (b.workId === "w2" ? { ...b, quote: null } : b));
  const model = ownerResultsModel(data({ books: noQuote }), { plays, stats: stats() }, "en");
  assert.equal(model.cards.find((card) => card.number === 2)!.prompt, null);
});

test("ownerResultsModel labels title-to-cover choices by title", () => {
  const model = ownerResultsModel(
    data({ questions: [{ id: "q0", type: "title_cover", workId: "w1", options: ["/ak.jpg", "/md.jpg", "/none.jpg"], answerIndex: 0 }] }),
    { plays, stats: [] },
    "en"
  );
  const card = model.cards[0]!;
  assert.deepEqual(card.choices.map((c) => c.label), ["Anna Karenina", "Moby-Dick", sharedT("en")("shared.labels.unknownBook")]);
  assert.deepEqual(card.prompt, { kind: "text", text: "Anna Karenina", quoted: false });
});
