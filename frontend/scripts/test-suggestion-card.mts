import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { publicReaderCard, readerIdentity } from "@scripta/shared";
import type { SuggestedReader } from "@scripta/shared/community";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, "matchMedia", { value: () => ({ matches: false }), configurable: true });

const { SuggestionCard } = await import("../src/components/SuggestionCard");

const book = (n: number, coverUrl: string | null = `https://img.test/${n}.jpg`) => ({ title: `Book ${n}`, author: "A", coverUrl });
const reader = (patch: Partial<SuggestedReader> = {}): SuggestedReader => ({
  user: { userId: "u1", username: "reader", avatarUrl: null },
  followerCount: 0,
  private: false,
  viewerFollows: false,
  sharedCount: 4,
  sharedBooks: [book(1), book(2), book(3), book(4)],
  readerCard: publicReaderCard(readerIdentity([], [], "en")),
  ...patch,
});
const render = (person: SuggestedReader) =>
  renderToString(createElement(MemoryRouter, null, createElement(SuggestionCard, { person, busy: false, onToggleFollow: () => {} })));

test("a public reader shows their card beside up to three covers", () => {
  const html = render(reader());
  assert.ok(html.includes("<svg"));
  assert.equal(html.match(/data-shelf-cover/g)?.length, 3);
  assert.ok(!html.includes("No books in common yet"));
});

test("no shared books shows the empty-shelf line", () => {
  const html = render(reader({ sharedCount: 0, sharedBooks: [] }));
  assert.ok(html.includes("No books in common yet"));
});

test("a private reader with no shared books shows no card, no Follow, and the empty-shelf line", () => {
  const html = render(reader({ private: true, sharedCount: 0, sharedBooks: [], readerCard: undefined }));
  assert.ok(!html.includes("<svg"));
  assert.ok(!html.includes("<button"));
  assert.ok(html.includes("No books in common yet"));
});

test("username and reason truncate to one line", () => {
  const html = render(reader());
  assert.match(html, /<span class="truncate">reader<\/span>/);
  assert.match(html, /<span class="block truncate[^"]*">You share 4 books<\/span>/);
});

test("a missing cover renders a placeholder, not an img", () => {
  const html = render(reader({ sharedBooks: [book(1, null)] }));
  assert.equal(html.match(/data-shelf-cover/g)?.length, 1);
  assert.ok(!/<img[^>]*data-shelf-cover/.test(html));
});

test("Follow is not inside a link", () => {
  const html = render(reader());
  for (const link of html.match(/<a\b[\s\S]*?<\/a>/g) ?? []) assert.ok(!link.includes("<button"));
  assert.ok(html.includes("<button"));
});
