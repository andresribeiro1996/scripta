import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const { SupporterGlyph } = await import("../src/components/SupporterGlyph");
const { SupporterChip } = await import("../src/components/SupporterChip");

test("the glyph is a labelled image", () => {
  const html = renderToString(createElement(SupporterGlyph));
  assert.match(html, /role="img"/);
  assert.match(html, /aria-label="Supports Atmyshelf"/);
  assert.match(html, /<svg/);
});

test("the chip links to the support page when given a target", () => {
  const html = renderToString(createElement(MemoryRouter, null, createElement(SupporterChip, { to: "/dashboard/support" })));
  assert.match(html, /href="\/dashboard\/support"/);
  assert.match(html, /Supporter/);
});

test("the chip is plain text without a target", () => {
  const html = renderToString(createElement(MemoryRouter, null, createElement(SupporterChip)));
  assert.doesNotMatch(html, /<a /);
  assert.match(html, /Supporter/);
});
