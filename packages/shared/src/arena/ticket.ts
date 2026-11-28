import { itemNoun } from "../characters/index.js";
import { contentStatus, contentStatusBadge, gameActionLabel, ownedTierlistStatus } from "../community/helpers.js";
import type { PublishedContent } from "../community/types.js";
import type { Locale } from "../i18n/locale.js";
import { sharedT } from "../i18n/sharedT.js";
import type { Quiz } from "../quizzes/types.js";
import type { Tierlist, VotedTierlist } from "../tierlists/types.js";
import { tierlistBookCount } from "../tierlists/tierlist.js";
import { gameStage, votedTierlistBadges } from "./gamesList.js";
import type { Tournament } from "./types.js";

export type TicketTone = "accent" | "success" | "reference" | "neutral" | "punched";
export type TicketIcon = "tap" | "rank" | "play" | "open" | "edit" | "add" | "lock" | "done" | "champion";
export type TicketProgress = { kind: "rounds"; current: number; total: number } | { kind: "slots"; filled: number; total: number };
export type TicketStub = { tone: TicketTone; icon: TicketIcon; progress?: TicketProgress; championCover?: string };
export type TicketStatIcon = "book" | "characters" | "people" | "question";
export type TicketStat = { icon: TicketStatIcon; value: string; label: string };
export type TicketModel = { stub: TicketStub; stats: TicketStat[]; reference: boolean; status: string; progress?: string; detail?: string; action: string };

export function roundCount(bracketSize: number): number {
  return Math.max(1, Math.round(Math.log2(bracketSize)));
}

export function spokenTicket(ticket: Pick<TicketModel, "status" | "progress" | "detail" | "action">, stats: ReadonlyArray<{ label: string }>): string {
  return [ticket.status, ticket.progress, ...stats.map((stat) => stat.label), ticket.detail, ticket.action].filter(Boolean).join(", ");
}

export function ticketDots(progress: Extract<TicketProgress, { kind: "rounds" }>): boolean[] {
  return Array.from({ length: progress.total }, (_, index) => index < progress.current);
}

export function ticketFill(progress: Extract<TicketProgress, { kind: "slots" }>): number {
  return progress.total > 0 ? Math.min(1, Math.max(0, progress.filled / progress.total)) : 0;
}

function countStat(icon: TicketStatIcon, count: number, noun: string): TicketStat {
  return { icon, value: String(count), label: `${count} ${noun}` };
}

function itemStat(subject: unknown, count: number, locale: Locale): TicketStat {
  return countStat(subject ? "characters" : "book", count, itemNoun(subject, count, locale));
}

function peopleStat(count: number | undefined, noun: "voterNoun" | "ballotNoun" | "playNoun", locale: Locale): TicketStat[] {
  return count === undefined ? [] : [countStat("people", count, sharedT(locale)(`shared.helpers.${noun}`, { count }))];
}

function gameStub(game: { tone: "success" | "reference"; icon: "rank" | "play"; stage: "draft" | "open" | "closed"; promoted: boolean; punched: boolean; own: boolean }): TicketStub {
  if (game.promoted) return { tone: "reference", icon: "open" };
  if (game.stage === "draft") return { tone: "neutral", icon: "edit" };
  if (game.stage === "closed") return { tone: "neutral", icon: "lock" };
  if (game.punched) return { tone: "punched", icon: "done" };
  return { tone: game.tone, icon: game.own ? "open" : game.icon };
}

function tournamentStub(
  game: { status: "seeding" | "active" | "completed"; bracketSize: number; currentRound?: number; filledSlots?: number; championCover?: string },
  own: boolean
): TicketStub {
  if (game.status === "seeding") {
    const stub: TicketStub = { tone: "neutral", icon: "add" };
    if (game.filledSlots !== undefined) stub.progress = { kind: "slots", filled: game.filledSlots, total: game.bracketSize };
    return stub;
  }
  if (game.status === "completed") {
    const stub: TicketStub = { tone: "success", icon: "champion" };
    if (game.championCover) stub.championCover = game.championCover;
    return stub;
  }
  const stub: TicketStub = { tone: "accent", icon: own ? "open" : "tap" };
  if (game.currentRound !== undefined) {
    const total = roundCount(game.bracketSize);
    stub.progress = { kind: "rounds", current: Math.min(total, Math.max(1, game.currentRound)), total };
  }
  return stub;
}

function roundsLabel(stub: TicketStub, locale: Locale): string | undefined {
  const progress = stub.progress;
  if (progress?.kind !== "rounds") return undefined;
  return sharedT(locale)("shared.ticket.roundOf", { round: progress.current, total: progress.total });
}

function withProgress(model: Omit<TicketModel, "progress">, locale: Locale): TicketModel {
  const progress = roundsLabel(model.stub, locale);
  return progress ? { ...model, progress } : model;
}

export function contentTicket(content: PublishedContent, locale: Locale): TicketModel {
  const t = sharedT(locale);
  const status = contentStatus(content, locale);
  const label = status.votedBadge ? `${status.label}, ${contentStatusBadge("voted", locale).label}` : status.label;
  const action = gameActionLabel(content, locale);
  switch (content.kind) {
    case "tournament":
      return withProgress(
        {
          stub: tournamentStub({ ...content, status: content.status, championCover: content.championCover }, false),
          stats: [itemStat(content.subject, content.bracketSize, locale), ...peopleStat(content.voterCount, "voterNoun", locale)],
          reference: false,
          status: label,
          action
        },
        locale
      );
    case "tierlist":
      return {
        stub: gameStub({
          tone: "success",
          icon: "rank",
          stage: content.votingOpen ? "open" : "closed",
          promoted: Boolean(content.promotedAt),
          punched: content.viewerVoted === true,
          own: false
        }),
        stats: [itemStat(content.subject, content.poolSize, locale), ...peopleStat(content.ballotCount, "ballotNoun", locale)],
        reference: Boolean(content.promotedAt),
        status: label,
        action
      };
    case "quiz":
      return {
        stub: gameStub({
          tone: "reference",
          icon: "play",
          stage: content.playOpen ? "open" : "closed",
          promoted: false,
          punched: content.viewerVoted === true,
          own: false
        }),
        stats: [countStat("question", content.questionCount, t("shared.helpers.questionNoun", { count: content.questionCount })), ...peopleStat(content.playCount, "playNoun", locale)],
        reference: false,
        status: label,
        action
      };
  }
}

export function tournamentTicket(tournament: Tournament, own: boolean, locale: Locale): TicketModel {
  const t = sharedT(locale);
  const seeding = tournament.status === "seeding";
  const stub = tournamentStub({ ...tournament, championCover: tournament.winner?.cover ?? undefined }, own);
  const baseStatus = seeding ? t("shared.gamesList.seeding") : contentStatusBadge(tournament.status === "active" ? "inProgress" : "completed", locale).label;
  const status = own ? baseStatus : `${baseStatus}, ${contentStatusBadge("voted", locale).label}`;
  const stats = seeding
    ? [{ icon: "book" as const, value: `${tournament.filledSlots}/${tournament.bracketSize}`, label: t("shared.ticket.slotsFilled", { filled: tournament.filledSlots, size: tournament.bracketSize }) }]
    : [itemStat(tournament.subject, tournament.bracketSize, locale), ...peopleStat(tournament.voterCount, "voterNoun", locale)];
  const action = own
    ? t(seeding ? "shared.ticket.seed" : "shared.ticket.open")
    : t(tournament.status === "completed" ? "shared.helpers.viewResults" : "shared.helpers.voteInTournament");
  return withProgress({ stub, stats, reference: false, status, action }, locale);
}

export function tierlistTicket(tierlist: Tierlist, locale: Locale): TicketModel {
  const t = sharedT(locale);
  const stage = gameStage(tierlist.voteCode, tierlist.votingOpen);
  return {
    stub: gameStub({ tone: "success", icon: "rank", stage, promoted: Boolean(tierlist.promotedAt), punched: false, own: true }),
    ...(tierlist.data.tiers.length > 0 ? { detail: t("shared.helpers.tiers", { count: tierlist.data.tiers.length }) } : {}),
    stats: [
      itemStat(tierlist.subject, tierlistBookCount(tierlist.data), locale),
      ...(stage === "draft" ? [] : peopleStat(tierlist.ballotCount, "ballotNoun", locale))
    ],
    reference: Boolean(tierlist.promotedAt),
    status: ownedTierlistStatus(tierlist, locale).label,
    action: t(stage === "draft" ? "shared.ticket.edit" : "shared.ticket.open")
  };
}

export function votedTierlistTicket(tierlist: VotedTierlist, locale: Locale): TicketModel {
  const open = tierlist.votingOpen && !tierlist.promotedAt;
  return {
    stub: gameStub({
      tone: "success",
      icon: "rank",
      stage: tierlist.votingOpen ? "open" : "closed",
      promoted: Boolean(tierlist.promotedAt),
      punched: true,
      own: false
    }),
    stats: [itemStat(tierlist.subject, tierlist.poolSize, locale), ...peopleStat(tierlist.ballotCount, "ballotNoun", locale)],
    reference: Boolean(tierlist.promotedAt),
    status: (tierlist.promotedAt
      ? [contentStatusBadge("reference", locale), contentStatusBadge("voted", locale)]
      : votedTierlistBadges(tierlist, locale)
    ).map((badge) => badge.label).join(", "),
    action: sharedT(locale)(open ? "shared.helpers.editRanking" : "shared.helpers.viewRankings")
  };
}

export function quizTicket(quiz: Quiz, locale: Locale): TicketModel {
  const t = sharedT(locale);
  const stage = gameStage(quiz.voteCode, quiz.playOpen);
  const count = quiz.data.questionCount;
  const bookCount = quiz.data.books.length;
  return {
    stub: gameStub({ tone: "reference", icon: "play", stage, promoted: false, punched: false, own: true }),
    ...(bookCount > 0 ? { detail: t("shared.helpers.books", { count: bookCount }) } : {}),
    stats: [
      countStat("question", count, t("shared.helpers.questionNoun", { count })),
      ...(stage === "draft" ? [] : peopleStat(quiz.playCount, "playNoun", locale))
    ],
    reference: false,
    status: contentStatusBadge(stage === "draft" ? "draft" : stage === "open" ? "open" : "closed", locale).label,
    action: t(stage === "draft" ? "shared.ticket.edit" : "shared.ticket.open")
  };
}
