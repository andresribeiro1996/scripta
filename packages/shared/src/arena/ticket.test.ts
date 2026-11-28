import assert from "node:assert/strict";
import test from "node:test";
import type { QuizSummary, TierlistSummary, TournamentSummary } from "../community/types.js";
import type { Quiz } from "../quizzes/types.js";
import type { Tierlist, VotedTierlist } from "../tierlists/types.js";
import { contentTicket, quizTicket, roundCount, spokenTicket, ticketDots, ticketFill, tierlistTicket, tournamentTicket, votedTierlistTicket, type TicketModel } from "./ticket.js";
import type { Tournament } from "./types.js";

const spoken = (model: TicketModel) => spokenTicket(model, model.stats);

const browse = (extra: Partial<TournamentSummary> = {}): TournamentSummary => ({
  kind: "tournament",
  id: "t",
  name: "Best",
  bracketSize: 16,
  status: "active",
  bookCount: 16,
  covers: [],
  currentRound: 2,
  voterCount: 42,
  viewerVoted: false,
  ...extra
});

const browseTierlist = (extra: Partial<TierlistSummary> = {}): TierlistSummary => ({
  kind: "tierlist",
  id: "l",
  voteCode: "abc",
  name: "List",
  poolSize: 12,
  ballotCount: 7,
  votingOpen: true,
  promotedAt: null,
  covers: [],
  ...extra
});

const browseQuiz = (extra: Partial<QuizSummary> = {}): QuizSummary => ({
  kind: "quiz",
  id: "q",
  voteCode: "abc",
  name: "Quiz",
  questionCount: 10,
  playCount: 23,
  playOpen: true,
  covers: [],
  ...extra
});

const own = (extra: Partial<Tournament> = {}): Tournament => ({
  id: "t",
  name: "Mine",
  bracketSize: 16,
  roundDurationMinutes: 60,
  status: "active",
  currentRound: 1,
  createdAt: "",
  ownerUserId: "u",
  covers: [],
  filledSlots: 16,
  winner: null,
  subject: null,
  voterCount: 5,
  ...extra
});

const ownTierlist = (extra: Partial<Tierlist> = {}): Tierlist => ({
  id: "l",
  name: "Mine",
  data: { tiers: [{ id: "s", label: "S", color: "#000", workIds: ["a", "b"] }], pool: ["c"] },
  createdAt: "",
  updatedAt: "",
  voteCode: "abc",
  voteAccess: "anonymous",
  votingOpen: true,
  sourceTierlistId: null,
  promotedAt: null,
  originCreatorId: "u",
  ranksWorstFirst: false,
  subject: null,
  ...extra
});

const voted = (extra: Partial<VotedTierlist> = {}): VotedTierlist => ({
  id: "l",
  ownerUserId: "u",
  createdAt: "",
  voteCode: "abc",
  name: "List",
  poolSize: 12,
  ballotCount: 7,
  eligibleVoteCount: 7,
  promotedAt: null,
  votingOpen: true,
  covers: [],
  ...extra
});

const ownQuiz = (extra: Partial<Quiz> = {}): Quiz => ({
  id: "q",
  name: "Quiz",
  data: { sourceLabel: "", questionCount: 10, allowedTypes: [], books: [], questions: null },
  voteCode: "abc",
  playOpen: true,
  createdAt: "",
  updatedAt: "",
  ...extra
});

test("browse tournament in progress", () => {
  const model = contentTicket(browse(), "en");
  assert.deepEqual(model.stub, { tone: "accent", icon: "tap", progress: { kind: "rounds", current: 2, total: 4 } });
  assert.deepEqual(model.stats, [
    { icon: "book", value: "16", label: "16 books" },
    { icon: "people", value: "42", label: "42 voters" }
  ]);
  assert.equal(spoken(model), "In progress, Round 2 of 4, 16 books, 42 voters, Vote in tournament");
});

test("voting in a running tournament doesn't punch", () => {
  const model = contentTicket(browse({ viewerVoted: true }), "en");
  assert.equal(model.stub.tone, "accent");
  assert.ok(spoken(model).startsWith("In progress, Voted, Round 2 of 4"));
});

test("completed tournament shows the champion", () => {
  const model = contentTicket(browse({ status: "completed", championCover: "c.jpg" }), "en");
  assert.deepEqual(model.stub, { tone: "success", icon: "champion", championCover: "c.jpg" });
});

test("completed tournament without a cover shows the trophy icon", () => {
  const model = contentTicket(browse({ status: "completed" }), "en");
  assert.deepEqual(model.stub, { tone: "success", icon: "champion" });
});

test("own completed tournament shows its champion", () => {
  const winner = { workId: null, title: "W", author: "A", cover: "w.jpg" };
  assert.equal(tournamentTicket(own({ status: "completed", winner }), true, "en").stub.championCover, "w.jpg");
});

test("contentTicket tolerates a server without the new fields", () => {
  const model = contentTicket(browse({ currentRound: undefined, voterCount: undefined }), "en");
  assert.equal(model.stub.progress, undefined);
  assert.equal(model.stats.length, 1);
  const text = spoken(model);
  for (const bad of ["undefined", "NaN", " 0 "]) assert.ok(!text.includes(bad), text);
});

test("round progress clamps to the bracket", () => {
  assert.equal(roundCount(2), 1);
  assert.equal(roundCount(16), 4);
  assert.equal(roundCount(32), 5);
  assert.deepEqual(contentTicket(browse({ currentRound: 0 }), "en").stub.progress, { kind: "rounds", current: 1, total: 4 });
  assert.deepEqual(contentTicket(browse({ currentRound: 9 }), "en").stub.progress, { kind: "rounds", current: 4, total: 4 });
});

test("character tournament counts characters", () => {
  const model = contentTicket(browse({ subject: { kind: "characters", label: "Dune" } }), "en");
  assert.deepEqual(model.stats[0], { icon: "characters", value: "16", label: "16 characters" });
});

test("undefined viewerVoted never punches", () => {
  assert.equal(contentTicket(browseTierlist(), "en").stub.tone, "success");
  assert.equal(contentTicket(browseQuiz(), "en").stub.tone, "reference");
});

test("tier list states", () => {
  assert.deepEqual(contentTicket(browseTierlist(), "en").stub, { tone: "success", icon: "rank" });
  assert.deepEqual(contentTicket(browseTierlist({ viewerVoted: true }), "en").stub, { tone: "punched", icon: "done" });
  assert.deepEqual(contentTicket(browseTierlist({ votingOpen: false }), "en").stub, { tone: "neutral", icon: "lock" });
  const promoted = contentTicket(browseTierlist({ promotedAt: "x", votingOpen: false }), "en");
  assert.deepEqual(promoted.stub, { tone: "reference", icon: "open" });
  assert.equal(promoted.reference, true);
});

test("quiz states", () => {
  const open = contentTicket(browseQuiz(), "en");
  assert.deepEqual(open.stub, { tone: "reference", icon: "play" });
  assert.deepEqual(open.stats, [
    { icon: "question", value: "10", label: "10 questions" },
    { icon: "people", value: "23", label: "23 plays" }
  ]);
  assert.deepEqual(contentTicket(browseQuiz({ viewerVoted: true }), "en").stub, { tone: "punched", icon: "done" });
  assert.deepEqual(contentTicket(browseQuiz({ playOpen: false }), "en").stub, { tone: "neutral", icon: "lock" });
});

test("own tournament states", () => {
  const seeding = tournamentTicket(own({ status: "seeding", filledSlots: 9, voterCount: 0 }), true, "en");
  assert.deepEqual(seeding.stub, { tone: "neutral", icon: "add", progress: { kind: "slots", filled: 9, total: 16 } });
  assert.deepEqual(seeding.stats, [{ icon: "book", value: "9/16", label: "9 of 16 slots filled" }]);
  assert.equal(spoken(seeding), "Seeding, 9 of 16 slots filled, Continue seeding");

  const active = tournamentTicket(own(), true, "en");
  assert.equal(active.stub.icon, "open");
  assert.equal(active.action, "Open");

  const notOwn = tournamentTicket(own(), false, "en");
  assert.equal(notOwn.stub.icon, "tap");
  assert.equal(notOwn.action, "Vote in tournament");
  assert.ok(spoken(notOwn).includes("Voted"));
});

test("own tier list and quiz states", () => {
  const draft = tierlistTicket(ownTierlist({ voteCode: null, ballotCount: 0 }), "en");
  assert.deepEqual(draft.stub, { tone: "neutral", icon: "edit" });
  assert.deepEqual(draft.stats, [{ icon: "book", value: "3", label: "3 books" }]);
  assert.equal(draft.action, "Edit");
  assert.equal(tierlistTicket(ownTierlist({ ballotCount: 3 }), "en").stats[1].label, "3 ballots");

  const quizDraft = quizTicket(ownQuiz({ voteCode: null, playCount: 0 }), "en");
  assert.deepEqual(quizDraft.stub, { tone: "neutral", icon: "edit" });
  assert.equal(quizDraft.stats.length, 1);
  assert.equal(quizTicket(ownQuiz({ playCount: 5 }), "en").stats[1].label, "5 plays");
});

test("voted tier list states", () => {
  const open = votedTierlistTicket(voted(), "en");
  assert.equal(open.stub.tone, "punched");
  assert.equal(open.action, "Edit ranking");
  const closed = votedTierlistTicket(voted({ votingOpen: false }), "en");
  assert.deepEqual(closed.stub, { tone: "neutral", icon: "lock" });
  assert.equal(closed.action, "View rankings");
  const promoted = votedTierlistTicket(voted({ promotedAt: "x" }), "en");
  assert.deepEqual(promoted.stub, { tone: "reference", icon: "open" });
  assert.equal(promoted.reference, true);
});

test("overridden stats are spoken", () => {
  const model = contentTicket(browse(), "en");
  const text = spokenTicket(model, [{ label: "12 likes" }]);
  assert.ok(text.includes("12 likes"));
  assert.ok(!text.includes("16 books"));
});

test("pt-PT spoken summary", () => {
  const text = spoken(contentTicket(browse(), "pt-PT"));
  assert.ok(text.includes("Ronda 2 de 4"));
  assert.ok(text.includes("42 votantes"));
});

test("owned rows speak the quiz book count and the tier list tier count", () => {
  const quiz = quizTicket(ownQuiz({ playCount: 5, data: { ...ownQuiz().data, books: [{}, {}, {}] as never } }), "en");
  assert.equal(quiz.detail, "3 books");
  assert.equal(spoken(quiz), "Open, 10 questions, 5 plays, 3 books, Open");
  assert.equal(quiz.stats.length, 2);
  assert.equal(quizTicket(ownQuiz(), "en").detail, undefined);

  const list = tierlistTicket(ownTierlist({ ballotCount: 3 }), "en");
  assert.equal(list.detail, "1 tier");
  assert.ok(spoken(list).endsWith("1 tier, Open"));
  assert.equal(list.stats.length, 2);
  assert.equal(tierlistTicket(ownTierlist({ data: { tiers: [], pool: [] } }), "en").detail, undefined);
  assert.equal(tierlistTicket(ownTierlist({ data: { tiers: [{ id: "s", label: "S", color: "#000", workIds: [] }, { id: "a", label: "A", color: "#000", workIds: [] }], pool: [] } }), "pt-PT").detail, "2 níveis");
});

test("a promoted voted tier list is spoken as Reference", () => {
  assert.equal(votedTierlistTicket(voted({ promotedAt: "x", votingOpen: false }), "en").status, "Reference, Voted");
  assert.equal(votedTierlistTicket(voted({ votingOpen: false }), "en").status, "Closed, Voted");
});

test("round dots fill up to the current round", () => {
  assert.deepEqual(ticketDots({ kind: "rounds", current: 2, total: 4 }), [true, true, false, false]);
  assert.deepEqual(ticketDots({ kind: "rounds", current: 1, total: 1 }), [true]);
});

test("slots fill is a clamped fraction", () => {
  assert.equal(ticketFill({ kind: "slots", filled: 9, total: 16 }), 9 / 16);
  assert.equal(ticketFill({ kind: "slots", filled: 20, total: 16 }), 1);
  assert.equal(ticketFill({ kind: "slots", filled: 0, total: 0 }), 0);
});
