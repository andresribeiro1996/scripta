import { PRIZES, type PrizeKey, type WorkAward } from "@scripta/shared";

export const PRIZE_ITEMS: Record<PrizeKey, string> = {
  booker: "Q160082",
  "international-booker": "Q2052291",
  "hugo-novel": "Q255032",
  "nebula-novel": "Q266012",
  "pulitzer-fiction": "Q833633",
  "nobel-literature": "Q37922",
  camoes: "Q752134",
  leya: "Q6335592",
  saramago: "Q2115410",
  "ape-novel": "Q10291073"
};

export interface RecentAward {
  prize: string;
  year: number;
  announcedAt: string;
  winnerWorkIds: string[];
  nomineeWorkIds: string[];
  honoree: string | null;
}

export const PRIZE_ORDER = Object.keys(PRIZES);

export type AwardYearRow = { prize: string; won: boolean; honoree: string | null; createdAt: string; workId: string };

export function recentAwardsFrom(rows: AwardYearRow[], year: number, since: string): RecentAward[] {
  const byPrize = new Map<string, { winners: Set<string>; nominees: Set<string>; announcedAt: string | null; honoree: string | null }>();
  for (const row of rows) {
    const entry = byPrize.get(row.prize) ?? { winners: new Set<string>(), nominees: new Set<string>(), announcedAt: null, honoree: null };
    if (row.won) {
      entry.winners.add(row.workId);
      entry.announcedAt ??= row.createdAt;
      entry.honoree ??= row.honoree;
    } else {
      entry.nominees.add(row.workId);
    }
    byPrize.set(row.prize, entry);
  }
  const recent: RecentAward[] = [];
  for (const [prize, entry] of byPrize) {
    if (entry.announcedAt === null || entry.announcedAt < since) continue;
    recent.push({
      prize,
      year,
      announcedAt: entry.announcedAt,
      winnerWorkIds: [...entry.winners],
      nomineeWorkIds: [...entry.nominees].filter((id) => !entry.winners.has(id)),
      honoree: entry.honoree
    });
  }
  return recent.sort((left, right) =>
    (left.announcedAt < right.announcedAt ? 1 : left.announcedAt > right.announcedAt ? -1 : 0) || PRIZE_ORDER.indexOf(left.prize) - PRIZE_ORDER.indexOf(right.prize));
}

export function rollUpAwards(rows: Array<{ root: string; prize: string; year: number; won: boolean }>): Map<string, WorkAward[]> {
  const byRoot = new Map<string, Map<string, WorkAward>>();
  for (const row of rows) {
    const key = `${row.prize}:${row.year}`;
    const own = byRoot.get(row.root) ?? new Map<string, WorkAward>();
    const seen = own.get(key);
    if (!seen) own.set(key, { prize: row.prize, year: row.year, won: row.won });
    else if (row.won) seen.won = true;
    byRoot.set(row.root, own);
  }
  return new Map([...byRoot].map(([root, own]) => [root, [...own.values()].sort((left, right) =>
    Number(right.won) - Number(left.won) || right.year - left.year || (left.prize < right.prize ? -1 : left.prize > right.prize ? 1 : 0))]));
}
