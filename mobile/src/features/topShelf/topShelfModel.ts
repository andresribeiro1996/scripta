import { genreLabel, isBookGenre, recapMonthName, tierBand, type TopShelf, type TopShelfBoard, type TopShelfBook, type TopShelfGame, type TopShelfPeriod, type TopShelfView } from "@scripta/shared";
import { sharedT, type Locale } from "@scripta/shared/i18n";
import type { RowStat } from "../community/DiscoverRow";
import { translatorFor, type MessageKey } from "../../i18n";

export const BOARD_ORDER: TopShelfBoard[] = ["crowned", "tiered", "highestTier", "quizzed", "risingStar"];

const TITLES = {
  crowned: "sharing.titleCrowned",
  tiered: "sharing.titleTiered",
  highestTier: "sharing.titleHighestTier",
  quizzed: "sharing.titleQuizzed",
  risingStar: "sharing.titleRisingStar",
  games: "sharing.hottestGames",
} as const satisfies Record<Exclude<TopShelfView, "champions">, MessageKey>;

const VIEWS: readonly string[] = [...BOARD_ORDER, "champions", "games"];

export const isTopShelfView = (view: string): view is TopShelfView => VIEWS.includes(view);

export const genreName = (genre: string, locale: Locale) => (isBookGenre(genre) ? genreLabel(genre, locale) : genre);

export function boardTitle(view: TopShelfView, genre: string | null, locale: Locale): string {
  const t = translatorFor(locale);
  if (view === "champions") return genre ? t("sharing.genreChampions", { genre: genreName(genre, locale) }) : t("sharing.champions");
  return t(TITLES[view]);
}

export function valueLabel(board: TopShelfBoard, value: number, locale: Locale): string {
  const t = translatorFor(locale);
  switch (board) {
    case "crowned": return t("sharing.valueCrowned", { count: value });
    case "tiered": return t("sharing.valueTiered", { count: value });
    case "highestTier": return tierBand(value, locale);
    case "quizzed": return t("sharing.valueQuizzed", { count: value });
    case "risingStar": return t("sharing.valueRisingStar", { count: value });
    case "champions": return t("sharing.valueChampions", { count: value });
  }
}

export const gameScore = (game: TopShelfGame) => game.likes + game.votes + game.comments;

export function gameScoreLabel(game: TopShelfGame, locale: Locale): string {
  return translatorFor(locale)("sharing.interactions", { count: gameScore(game) });
}

export function barFraction(board: TopShelfBoard, value: number, leader: number): number {
  const fraction = board === "highestTier" ? 1 - value : leader > 0 ? value / leader : 0;
  return Math.min(1, Math.max(0.04, fraction));
}

export function visibleBoards(period: TopShelfPeriod): TopShelfBoard[] {
  return period === "month" ? BOARD_ORDER : BOARD_ORDER.filter((board) => board !== "risingStar");
}

export function genreMenu(genres: string[], selected: string | null): string[] {
  return selected && !genres.includes(selected) ? [...genres, selected] : genres;
}

export function emptySections(data: TopShelf) {
  return {
    podium: (data.boards.champions ?? []).length === 0,
    records: visibleBoards(data.period).every((board) => (data.boards[board] ?? []).length === 0),
    genres: data.genreChampions.length === 0,
    games: data.games.length === 0,
  };
}

export function gameStats(game: TopShelfGame, locale: Locale): RowStat[] {
  const t = translatorFor(locale);
  const { content } = game.item;
  const people: RowStat[] = content.kind === "tournament"
    ? content.voterCount === undefined ? [] : [{ icon: "community", value: String(content.voterCount), label: `${content.voterCount} ${sharedT(locale)("shared.helpers.voterNoun", { count: content.voterCount })}` }]
    : [{ icon: "community", value: String(game.votes), label: t("sharing.statVotes", { count: game.votes }) }];
  return [
    { icon: "like", value: String(game.likes), label: t("sharing.statLikes", { count: game.likes }) },
    ...people,
    { icon: "comment", value: String(game.comments), label: t("sharing.statComments", { count: game.comments }) },
  ];
}

export type TopShelfTeaser = { champion: TopShelfBook | null; game: TopShelfGame | null; period: TopShelfPeriod; podium: TopShelfBook[] };

const teaserOf = (data: TopShelf, period: TopShelfPeriod): TopShelfTeaser | null => {
  const champion = data.boards.champions?.[0] ?? null;
  const game = data.games[0] ?? null;
  return champion || game ? { champion, game, period, podium: (data.boards.champions ?? []).slice(0, 3) } : null;
};

export function topShelfTeaser(month: TopShelf | undefined, all: TopShelf | undefined): TopShelfTeaser | null {
  if (!month) return null;
  return teaserOf(month, "month") ?? (all ? teaserOf(all, "all") : null);
}

export function bannerLines(teaser: TopShelfTeaser | null, locale: Locale, month: string): { caption: string; body: string } {
  const t = translatorFor(locale);
  if (!teaser?.champion) return { caption: t("sharing.topShelf"), body: t("sharing.topShelfBannerBody") };
  return {
    caption: teaser.period === "month" ? t("sharing.topShelfBannerMonth", { month: recapMonthName(month, locale) }) : t("sharing.topShelfBannerAllTime"),
    body: t("sharing.topShelfBannerLeads", { title: teaser.champion.title })
  };
}
