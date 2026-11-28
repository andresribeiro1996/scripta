/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { roundDots, statIconName, stubPalette, ticketIconName } from "./ticketGlyphs";
import type { ThemeColors } from "../../ui";

test("every ticket icon maps to an icon glyph", () => {
  assert.deepEqual(
    (["tap", "rank", "play", "open", "edit", "add", "lock", "done", "champion"] as const).map(ticketIconName),
    ["tap", "tierlist", "play", "chevronRight", "edit", "add", "lock", "confirm", "champion"]
  );
});

test("every stat icon maps to an icon glyph", () => {
  assert.deepEqual((["book", "characters", "people", "question"] as const).map(statIconName), ["book", "characters", "community", "question"]);
});

test("stub tones map to soft theme colours, and punched is dimmed", () => {
  const colors = { accent: "a", accentSoft: "as", success: "s", successSoft: "ss", reference: "r", referenceSoft: "rs", background: "bg", text: "tx", textDim: "td" } as unknown as ThemeColors;
  assert.deepEqual(stubPalette("accent", colors), { background: "as", foreground: "a" });
  assert.deepEqual(stubPalette("success", colors), { background: "ss", foreground: "s" });
  assert.deepEqual(stubPalette("reference", colors), { background: "rs", foreground: "r" });
  assert.deepEqual(stubPalette("neutral", colors), { background: "bg", foreground: "tx" });
  assert.equal(stubPalette("punched", colors).foreground, colors.textDim);
  assert.equal(stubPalette("punched", colors).background, "bg");
});

test("round dots fill up to the current round", () => {
  assert.deepEqual(roundDots({ kind: "rounds", current: 2, total: 4 }), [true, true, false, false]);
  assert.deepEqual(roundDots({ kind: "rounds", current: 1, total: 1 }), [true]);
});
