import assert from "node:assert/strict";
import test from "node:test";
import { backGoesHome, findFocusedTabs } from "./tabBack";

test("back on another tab's root goes home", () => {
  assert.equal(backGoesHome("(library)", 0), true);
  assert.equal(backGoesHome("(you)", 0), true);
});

test("back inside another tab's stack stays default", () => {
  assert.equal(backGoesHome("(library)", 1), false);
});

test("back on Home is always default", () => {
  assert.equal(backGoesHome("(home)", 0), false);
  assert.equal(backGoesHome("(home)", 2), false);
});

test("finds the tabs when the root stack is focused on them", () => {
  const tabs = { type: "tab", index: 1, routes: [{ name: "(home)" }, { name: "(you)" }] };
  const root = { type: "stack", index: 0, routes: [{ name: "(app)", state: tabs }] };
  assert.equal(findFocusedTabs(root), tabs);
});

test("finds no tabs when a root screen is pushed over them", () => {
  const tabs = { type: "tab", index: 1, routes: [{ name: "(home)" }, { name: "(you)" }] };
  const root = { type: "stack", index: 1, routes: [{ name: "(app)", state: tabs }, { name: "report-bug" }] };
  assert.equal(findFocusedTabs(root), null);
});

test("finds the tabs through a deeper focused chain", () => {
  const tabs = {
    type: "tab",
    index: 0,
    routes: [{ name: "(home)", state: { type: "stack", index: 1, routes: [{ name: "index" }, { name: "book" }] } }],
  };
  const root = { type: "stack", index: 0, routes: [{ name: "(app)", state: { type: "stack", index: 0, routes: [{ name: "tabs", state: tabs }] } }] };
  assert.equal(findFocusedTabs(root), tabs);
});
