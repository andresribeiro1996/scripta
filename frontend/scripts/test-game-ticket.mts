import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { contentTicket, quizTicket, spokenTicket, type QuizPreview, type TicketModel } from "@scripta/shared";
import type { PublishedContent } from "@scripta/shared/community";
import { GameTicket } from "../src/components/games/GameTicket";
import { TicketGlyph } from "../src/components/games/TicketGlyph";

const tournament = (patch: Record<string, unknown> = {}) =>
  ({ kind: "tournament", id: "t1", name: "Best fantasy", covers: [], status: "active", currentRound: 2, bracketSize: 16, subject: null, viewerVoted: false, bookCount: 16, voterCount: 42, ...patch }) as PublishedContent;

const render = (props: { kind: PublishedContent["kind"]; name?: string; ticket: TicketModel; preview?: QuizPreview; covers?: string[] }) =>
  renderToString(createElement(MemoryRouter, null, createElement(GameTicket, { name: "Night Reads", to: "/arena/x", covers: [], ...props })));

test("each kind tints its art panel with its own soft colour", () => {
  const ticket = contentTicket(tournament(), "en");
  assert.match(render({ kind: "quiz", ticket }), /border border-\(--color-border\) bg-\(--color-reference-soft\)/);
  assert.match(render({ kind: "tierlist", ticket }), /border border-\(--color-border\) bg-\(--color-success-soft\)/);
  assert.match(render({ kind: "tournament", ticket }), /border border-\(--color-border\) bg-\(--color-accent-soft\)/);
});

test("browse tournament ticket", () => {
  const ticket = contentTicket(tournament(), "en");
  const html = render({ kind: "tournament", name: "Best fantasy", ticket });
  assert.match(html, /data-stub-tone="accent"/);
  assert.match(html, /data-stub-icon="tap"/);
  assert.equal(html.match(/data-round-dot/g)?.length, 4);
  assert.equal(html.match(/data-filled/g)?.length, 2);
  assert.ok(html.includes(`aria-label="Tournament: Best fantasy, ${spokenTicket(ticket, ticket.stats)}"`));
  assert.ok(!html.includes("border-dashed border-inherit"));
  assert.ok(!html.includes(">Vote<"));
});

test("completed tournament ticket shows the champion", () => {
  const ticket = contentTicket(tournament({ status: "completed", championCover: "https://img.test/champ.jpg" }), "en");
  const html = render({ kind: "tournament", ticket });
  assert.match(html, /data-stub[^>]*>[\s\S]*<img src="https:\/\/img\.test\/champ\.jpg"/);
});

test("punched quiz ticket", () => {
  const ticket = contentTicket({ kind: "quiz", id: "q1", name: "Quiz", questionCount: 5, playOpen: true, viewerVoted: true, preview: null } as never, "en");
  assert.match(render({ kind: "quiz", ticket }), /data-stub-tone="punched"/);
});

test("reference tier list ticket", () => {
  const ticket = contentTicket({ kind: "tierlist", id: "l1", name: "Canon", poolSize: 10, votingOpen: false, promotedAt: "2026-01-01", viewerVoted: false, subject: null } as never, "en");
  assert.match(render({ kind: "tierlist", ticket }), /data-reference-badge/);
  assert.ok(!render({ kind: "tierlist", ticket: contentTicket(tournament(), "en") }).includes("data-reference-badge"));
});

test("stats are icon and number only", () => {
  const html = render({ kind: "tournament", ticket: contentTicket(tournament(), "en") });
  const stats = html.match(/<div[^>]*data-stats[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.equal(stats.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/<!-- -->/g, ""), "1642");
  assert.ok(!/<svg(?![^>]*aria-hidden="true")/.test(stats.replace(/<span aria-hidden="true"[^>]*><svg[\s\S]*?<\/svg><\/span>/g, "")));
});

test("a ticket without stats has no stats row", () => {
  const ticket = { ...contentTicket(tournament(), "en"), stats: [] };
  assert.ok(!render({ kind: "tournament", ticket }).includes("data-stats"));
});

test("quiz art has no words", () => {
  const html = render({ kind: "quiz", ticket: contentTicket(tournament(), "en"), preview: { type: "quote_title", prompt: "Call me Ishmael." } });
  for (const letter of ["A", "B", "C"]) assert.ok(!html.includes(`>${letter}<`));
  assert.ok(!html.includes("Call me Ishmael."));
  const tournamentArt = render({ kind: "tournament", ticket: contentTicket(tournament(), "en"), covers: ["a", "b"] });
  assert.ok(!/>\s*vs\s*</i.test(tournamentArt));
});

test("a cover_title preview blurs the cover", () => {
  const html = render({ kind: "quiz", ticket: quizTicket({ voteCode: "x", playOpen: true, data: { questionCount: 3, books: [] } } as never, "en"), preview: { type: "cover_title", prompt: "https://img.test/c.jpg" } });
  assert.match(html, /<img src="https:\/\/img\.test\/c\.jpg"[^>]*filter:blur\(6px\)/);
});

test("the perforation and the stub let clicks through to the row link", () => {
  const html = render({ kind: "tournament", ticket: contentTicket(tournament({ status: "completed", championCover: "https://img.test/champ.jpg" }), "en") });
  assert.match(html, /aria-hidden="true" class="pointer-events-none relative w-3/);
  assert.match(html, /data-stub="true" aria-hidden="true" class="pointer-events-none /);
});

test("add and edit glyphs honour the requested size", () => {
  for (const name of ["add", "edit"] as const) {
    assert.match(renderToString(createElement(TicketGlyph, { name, size: 22 })), /<svg width="22" height="22"/);
  }
});
