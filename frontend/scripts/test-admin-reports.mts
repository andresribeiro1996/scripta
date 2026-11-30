import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { BugReport } from "@scripta/shared";
import { AuthProvider } from "../src/auth/AuthContext";
import { AdminReportsPage } from "../src/pages/AdminReportsPage";
import { BugReportList } from "../src/components/BugReportList";
import { replaceReport } from "../src/api/reports";

const report = (id: string, over: Partial<BugReport> = {}): BugReport => ({
  id, userId: `u-${id}`, username: `reader${id}`, email: `${id}@example.com`, message: `Message ${id}`, platform: "web",
  os: "Firefox", runtimeVersion: null, updateId: null, webCommit: "abcdef1234567", hasScreenshot: false,
  createdAt: "2026-11-29T10:00:00.000Z", doneAt: null, kind: "bug", ...over
});
const render = (reports: BugReport[]) => renderToString(createElement(BugReportList, { reports, onSetDone: async () => {}, loadScreenshot: async () => new Blob() }));

test("open reports come first, then done, each with sender, mail link, build line and message", () => {
  const html = render([report("d", { doneAt: "2026-11-29T11:00:00.000Z" }), report("o")]);
  assert.ok(html.includes("Open (1)"));
  assert.ok(html.includes("Done (1)"));
  assert.ok(html.indexOf("Message o") < html.indexOf("Message d"));
  for (const text of ["@readero", "mailto:o@example.com?subject=Your%20Atmyshelf%20bug%20report", "web · commit abcdef1 · Firefox", "Message o"]) {
    assert.ok(html.includes(text), text);
  }
  assert.equal(html.split(">Mark done<").length - 1, 1);
  assert.equal(html.split(">Reopen<").length - 1, 1);
});

test("each row is labelled Bug or Idea and the mail subject follows the kind", () => {
  const html = render([report("b"), report("i", { kind: "idea" })]);
  assert.equal(html.split(">Bug<").length - 1, 1);
  assert.equal(html.split(">Idea<").length - 1, 1);
  assert.ok(html.includes("subject=Your%20Atmyshelf%20bug%20report"));
  assert.ok(html.includes("subject=Your%20Atmyshelf%20idea"));
});

test("a report without a username shows its email once as link text", () => {
  const html = render([report("n", { username: null })]);
  assert.ok(!html.includes(">@"));
  assert.equal(html.split(">n@example.com<").length - 1, 1);
});

test("replaceReport swaps the matching id and keeps order", () => {
  const list = [report("a"), report("b"), report("c")];
  const updated = report("b", { doneAt: "2026-11-29T11:00:00.000Z" });
  assert.deepEqual(replaceReport(list, updated), [list[0], updated, list[2]]);
});

const renderPage = (isAdmin: boolean) => {
  const client = new QueryClient();
  client.setQueryData(["books-admin"], isAdmin);
  client.setQueryData(["bug-reports"], []);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null, createElement(AuthProvider, null, createElement(AdminReportsPage)))));
};

test("the page shows the empty state to an admin with no reports", () => {
  assert.ok(renderPage(true).includes("Nothing from testers yet."));
});

test("a non-admin gets the not-found page, not the inbox", () => {
  const html = renderPage(false);
  assert.ok(!html.includes("Nothing from testers yet."));
  assert.ok(!html.includes("Admin"));
});
