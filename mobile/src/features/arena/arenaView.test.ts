/// <reference types="node" />

import assert from "node:assert/strict";
import { test } from "node:test";
import { bracketShape, type Duel } from "@scripta/shared";
import { arenaViewTabs, BRACKET_MATCH_WIDTH, bracketMapLayout, bracketSlots, matchEmptyCopy, matchNote, matchStatus, nextTie, roundHeadline, tiebreakQueue, tournamentChampion, votableDuels } from "./arenaView.js";

const duel = (over: Partial<Duel> = {}): Duel => ({
  id: "d1",
  roundNumber: 1,
  duelIndex: 0,
  bookA: { workId: "a", title: "A", author: "Author A", cover: null, votes: 0 },
  bookB: { workId: "b", title: "B", author: "Author B", cover: null, votes: 0 },
  winnerWorkId: null,
  status: "active",
  opensAt: "2026-01-01T00:00:00.000Z",
  closesAt: "2026-01-01T01:00:00.000Z",
  hasVoted: false,
  ...over,
});

test("both tabs stay put at every status — a finished tournament shows its winner on Match", () => {
  assert.deepEqual(arenaViewTabs("seeding", "en").map((option) => option.value), ["bracket", "match"]);
  assert.deepEqual(arenaViewTabs("active", "en").map((option) => option.value), ["bracket", "match"]);
  assert.deepEqual(arenaViewTabs("completed", "en").map((option) => option.value), ["bracket", "match"]);
});

test("the match deck only queues duels still open to this voter", () => {
  const open = duel({ id: "open" });
  const voted = duel({ id: "voted", hasVoted: true });
  const settled = duel({ id: "settled", status: "settled", winnerWorkId: "a" });
  const tied = duel({ id: "tied", status: "tied_pending_tiebreak" });

  assert.deepEqual(votableDuels([voted, open, settled, tied]).map((item) => item.id), ["open"]);
  // The deck votes on the head of the queue, so bracket order has to survive
  // the filter — round 1 match 1 comes up before round 1 match 2.
  const second = duel({ id: "second", duelIndex: 1 });
  assert.deepEqual(votableDuels([open, second]).map((item) => item.id), ["open", "second"]);
});

test("bracket slots keep a stable key for rounds nobody has reached yet", () => {
  const first = duel({ id: "r1m1", roundNumber: 1, duelIndex: 0 });
  const second = duel({ id: "r1m2", roundNumber: 1, duelIndex: 1 });
  const slots = bracketSlots(4, [first, second]);

  assert.deepEqual(slots.map((slot) => slot.key), ["0:0", "0:1", "1:0"]);
  assert.deepEqual(slots.map((slot) => slot.duel?.id ?? null), ["r1m1", "r1m2", null]);

  // Once the final is drawn it lands in the slot that was already keyed 1:0,
  // so the list updates that row instead of remounting the bracket.
  const final = duel({ id: "final", roundNumber: 2, duelIndex: 0 });
  const filled = bracketSlots(4, [first, second, final]);
  assert.deepEqual(filled.map((slot) => slot.key), ["0:0", "0:1", "1:0"]);
  assert.equal(filled[2]?.duel?.id, "final");
});

test("there's no champion until the final itself is decided", () => {
  const semiA = duel({ id: "s1", roundNumber: 1, duelIndex: 0, winnerWorkId: "a", status: "settled" });
  const semiB = duel({ id: "s2", roundNumber: 1, duelIndex: 1, winnerWorkId: "b", status: "settled" });
  // Both semis done but the final still open: a decided earlier round is
  // not a tournament winner.
  const openFinal = duel({ id: "f", roundNumber: 2, duelIndex: 0 });
  assert.equal(tournamentChampion(4, [semiA, semiB, openFinal]), null);
  assert.equal(tournamentChampion(4, [semiA, semiB]), null);

  const wonFinal = duel({ id: "f", roundNumber: 2, duelIndex: 0, winnerWorkId: "b", status: "settled" });
  assert.equal(tournamentChampion(4, [semiA, semiB, wonFinal])?.title, "B");
});

test("large bracket maps preserve cover sizes and leave room between matches", () => {
  for (const size of [2, 4, 8, 16, 32, 64]) {
    const rounds = bracketShape(size, []);
    for (const viewport of [288, 360, 768, 1440]) {
      const layout = bracketMapLayout(rounds, viewport);
      assert.ok(layout.width >= viewport);
      for (let round = 0; round < rounds.length; round++) {
        const cellWidth = layout.width / Math.max(1, Math.ceil(rounds[round]!.length / 2));
        const coverWidth = layout.coverWidths[round]!;
        assert.ok(coverWidth >= 48 && coverWidth <= 80);
        assert.ok(cellWidth >= coverWidth * 2 + 40);
        assert.ok(cellWidth >= BRACKET_MATCH_WIDTH + 16);
        if (round > 0) assert.ok(coverWidth >= layout.coverWidths[round - 1]!);
      }
    }
  }
  assert.deepEqual(bracketMapLayout(bracketShape(32, []), 288), {
    width: 1856,
    coverWidths: [48, 56, 64, 72, 80],
  });
  assert.equal(bracketMapLayout(bracketShape(4, []), 360).width, 360);
});

test("the match pane explains an empty deck by what the tournament is doing", () => {
  assert.equal(matchEmptyCopy("seeding", false, "en").title, "Not started yet");
  assert.equal(matchEmptyCopy("completed", true, "en").title, "No matches");
  assert.equal(matchEmptyCopy("active", false, "en").title, "No matches yet");
  // Active, matches drawn, nothing left to vote on: this voter is done until
  // the round closes — not the same as a tournament with no matches at all.
  assert.equal(matchEmptyCopy("active", true, "en").title, "All caught up");
});

test("the round headline places the round, its progress and its deadline", () => {
  const now = Date.parse("2026-09-21T12:00:00.000Z");
  const settled = (i: number) => duel({ id: `s${i}`, roundNumber: 1, duelIndex: i, status: "settled", winnerWorkId: "a" });
  const open = duel({ id: "open", roundNumber: 1, duelIndex: 2, closesAt: "2026-09-26T18:00:00.000Z" });
  const byRound = bracketShape(8, [settled(0), settled(1), open]);

  const head = roundHeadline(byRound, 0, "en", now);
  // Four matches deep in an 8-book draw is the quarter-final, whatever its
  // index says — the name comes from the back of the bracket.
  assert.equal(head.title, "Quarters · Round 1 of 3");
  assert.equal(head.status, "2 of 4 settled · Closes Sat 26 Sep");
});

test("a deadline inside the last day counts down instead of naming a date", () => {
  const now = Date.parse("2026-09-21T12:00:00.000Z");
  const open = duel({ id: "open", roundNumber: 1, duelIndex: 0, closesAt: "2026-09-21T17:30:00.000Z" });
  const byRound = bracketShape(2, [open]);

  assert.equal(roundHeadline(byRound, 0, "en", now).status, "0 of 1 settled · 5h 30m left");
});

test("a named round keeps its name alongside its position", () => {
  const final = duel({ id: "f", roundNumber: 2, duelIndex: 0 });
  const byRound = bracketShape(4, [duel({ id: "a", roundNumber: 1, duelIndex: 0 }), duel({ id: "b", roundNumber: 1, duelIndex: 1 }), final]);
  assert.equal(roundHeadline(byRound, 1, "en", Date.parse("2026-01-01T00:00:00.000Z")).title, "Final · Round 2 of 2");
});

test("a settled match with nothing in it says so, and claims nothing about who settled it", () => {
  assert.equal(matchNote(duel({ status: "settled", winnerWorkId: "a" }), "en"), "Settled · no votes");
  assert.equal(matchNote(duel({ status: "settled", winnerWorkId: "a", bookA: { workId: "a", title: "A", author: "Author A", cover: null, votes: 3 } }), "en"), "Settled");
  assert.equal(matchNote(duel({ status: "tied_pending_tiebreak" }), "en"), "Tiebreak needed");
  assert.equal(matchNote(duel(), "en"), null);
});

test("a tied match tells a visitor who chooses", () => {
  const tied = duel({ status: "tied_pending_tiebreak" });
  assert.equal(matchStatus(tied, "en"), "The votes are tied. The tournament's creator chooses which one goes through.");
  assert.equal(matchStatus(duel({ status: "settled", winnerWorkId: "a" }), "en"), "Settled · no votes");
  assert.equal(matchStatus(duel({ status: "settled", winnerWorkId: "a", bookA: { workId: "a", title: "A", author: "Author A", cover: null, votes: 2 } }), "en"), "Settled");
  assert.match(matchStatus(duel({ closesAt: new Date(Date.now() + 3_600_000).toISOString() }), "en"), /left/);
});

test("a tiebreak run goes through the open ties in bracket order", () => {
  const duels = [
    duel({ id: "r2m1", roundNumber: 2, duelIndex: 0, status: "tied_pending_tiebreak" }),
    duel({ id: "r1m2", roundNumber: 1, duelIndex: 1, status: "tied_pending_tiebreak" }),
    duel({ id: "r1m1", roundNumber: 1, duelIndex: 0, status: "settled" }),
    duel({ id: "r2m2", roundNumber: 2, duelIndex: 1 }),
  ];
  assert.deepEqual(tiebreakQueue(duels), ["r1m2", "r2m1"]);
});

test("the next tie skips settled ones, wraps round, and runs out", () => {
  const queue = ["a", "b", "c"];
  const tied = (id: string) => duel({ id, status: "tied_pending_tiebreak" });
  const settled = (id: string) => duel({ id, status: "settled" });
  assert.equal(nextTie(queue, [settled("a"), tied("b"), tied("c")], "a"), "b");
  assert.equal(nextTie(queue, [tied("a"), settled("b"), tied("c")], "a"), "c");
  assert.equal(nextTie(queue, [tied("a"), tied("b"), settled("c")], "b"), "a");
  assert.equal(nextTie(queue, [settled("a"), tied("b"), settled("c")], "b"), null);
});
