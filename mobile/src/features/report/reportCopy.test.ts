/// <reference types="node" />

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { en } from "../../i18n/messages/en/index.js";
import { ptPT } from "../../i18n/messages/pt-PT/index.js";
import { REPORT_SCREENS } from "./reportCopy.js";

const keys = ["row", "title", "intro", "placeholder", "sent"] as const;

test("each kind has its own route", () => {
  assert.equal(REPORT_SCREENS.bug.route, "/report-bug");
  assert.equal(REPORT_SCREENS.idea.route, "/suggest-idea");
  assert.equal(REPORT_SCREENS.bug.title, "shell.reportBugTitle");
});

test("the idea copy in English", () => {
  assert.deepEqual(keys.map((key) => en[REPORT_SCREENS.idea[key]]), [
    "Suggest an idea",
    "Suggest an idea",
    "What would make Atmyshelf better for you? A sketch or screenshot helps.",
    "Your idea",
    "Thanks — your idea was sent.",
  ]);
});

test("the idea copy in Portuguese", () => {
  assert.deepEqual(keys.map((key) => ptPT[REPORT_SCREENS.idea[key]]), [
    "Sugerir uma ideia",
    "Sugerir uma ideia",
    "O que tornaria o Atmyshelf melhor para si? Um esboço ou captura de ecrã ajuda.",
    "A sua ideia",
    "Obrigado — a sua ideia foi enviada.",
  ]);
});

test("each route sends its own kind", () => {
  assert.match(readFileSync("src/app/report-bug.tsx", "utf8"), /<ReportScreen kind="bug" \/>/);
  assert.match(readFileSync("src/app/suggest-idea.tsx", "utf8"), /<ReportScreen kind="idea" \/>/);
});
