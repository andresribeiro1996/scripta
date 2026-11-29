import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { BugReport } from "@scripta/shared";
import { BugReportList, replaceReport } from "../src/components/BugReportList";

const report = (id: string, over: Partial<BugReport> = {}): BugReport => ({
  id, userId: `u-${id}`, username: `reader${id}`, email: `${id}@example.com`, message: `Message ${id}`, platform: "web",
  os: "Firefox", runtimeVersion: null, updateId: null, webCommit: "abcdef1234567", hasScreenshot: false,
  createdAt: "2026-11-29T10:00:00.000Z", doneAt: null, ...over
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
