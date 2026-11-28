import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { QuestionStat, QuizBook, QuizData, QuizQuestion } from "@scripta/shared";
import { OwnerResults } from "../src/components/quiz/OwnerResults";

const book = (workId: string, title: string, extra: Partial<QuizBook> = {}): QuizBook => ({ workId, title, author: "A", coverUrl: null, quote: null, blurb: null, characters: null, ...extra });
const books = [
  book("w1", "Anna Karenina", { coverUrl: "/ak.jpg" }),
  book("w2", "Pride and Prejudice", { quote: "It is a truth universally acknowledged" }),
  book("w3", "1984", { blurb: "Big Brother is watching" }),
  book("w4", "Moby-Dick", { characters: ["Ishmael", "Ahab", "Queequeg"], coverUrl: "/md.jpg" }),
];
const questions: QuizQuestion[] = [
  { id: "q0", type: "cover_title", workId: "w1", options: ["Anna Karenina", "Moby-Dick", "Pride and Prejudice", "1984"], answerIndex: 0 },
  { id: "q1", type: "quote_title", workId: "w2", options: ["Moby-Dick", "Pride and Prejudice", "1984", "Anna Karenina"], answerIndex: 1 },
  { id: "q2", type: "blurb_title", workId: "w3", options: ["1984", "Moby-Dick", "Pride and Prejudice", "Anna Karenina"], answerIndex: 0 },
  { id: "q3", type: "characters_title", workId: "w4", options: ["Anna Karenina", "Moby-Dick", "1984", "Pride and Prejudice"], answerIndex: 1 },
];
const data = { books, questions } as QuizData;
const pick = (choiceIndex: number, count: number) => ({ choiceIndex, count });
const stat = (questionId: string, answerCount: number, correctCount: number, picks: QuestionStat["picks"]): QuestionStat => ({ questionId, answerCount, correctCount, picks });
const stats = [
  stat("q3", 3, 2, [pick(0, 1), pick(1, 2)]),
  stat("q0", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)]),
  stat("q1", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)]),
  stat("q2", 3, 1, [pick(0, 1), pick(1, 1), pick(2, 1)]),
];
const play = (playId: string, playerName: string | null, score: number, durationMs: number, extra: Record<string, unknown> = {}) => ({ playId, playerName, anonymous: playerName === null, avatarUrl: null, createdAt: "2026-11-28T00:00:00Z", score, durationMs, ...extra });

function render(plays: ReturnType<typeof play>[]) {
  const client = new QueryClient();
  try {
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null,
      createElement(OwnerResults, { data, results: { plays: plays as never, stats, questionCount: 4 } }),
    )));
  } finally {
    client.clear();
  }
}

test("owner results show tiles, board and hardest-first cards", () => {
  const html = render([
    play("p1", "testuser9823", 4, 48000, { isYou: false }),
    play("p2", "andre", 1, 92000, { isYou: true }),
    play("p3", null, 0, 125000, { isYou: false }),
  ]);
  assert.ok(html.indexOf("testuser9823") < html.indexOf("andre"));
  const items = html.split("<li").slice(1);
  assert.match(items.find((item) => item.includes("andre")) ?? "", /^[^>]*bg-\(--color-accent-soft\)/);
  assert.doesNotMatch(items.find((item) => item.includes("testuser9823")) ?? "", /^[^>]*bg-\(--color-accent-soft\)/);
  assert.match(html, />1\.7</);
  assert.ok(html.indexOf("Hardest first") < html.indexOf("Q1 · "));
  assert.match(html, /✓ Anna Karenina/);
  const card = html.slice(html.indexOf("Q1 · "));
  const row = card.slice(card.indexOf("1984"), card.indexOf("</div>", card.indexOf("1984")) + 6);
  assert.match(row, />0</);
});

test("owner results render without isYou", () => {
  const html = render([play("p1", "testuser9823", 4, 48000), play("p2", "andre", 1, 92000)]);
  assert.doesNotMatch(html, /<li[^>]*bg-\(--color-accent-soft\)/);
});
