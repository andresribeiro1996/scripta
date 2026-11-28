import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Stack, router, useLocalSearchParams, useSegments } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { recapMonthName, type TopShelfBook, type TopShelfGame, type TopShelfPeriod, type TopShelfView } from "@scripta/shared";
import { Text } from "../../ui/Text";
import { Button, EmptyState, ErrorState, Icon, Screen, Skeleton, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { BookCover } from "../arena/BookCover";
import { DiscoverRow, type RowStat } from "../community/DiscoverRow";
import { workPath } from "../works/workPath";
import { fetchRecapIndex, fetchTopShelf } from "./api";
import { TopShelfBar } from "./TopShelfBar";
import { recapEntries } from "./recapModel";
import { boardTitle, emptySections, genreName, valueLabel, visibleBoards } from "./topShelfModel";
import { useLocale, useT } from "../../i18n";

function topShelfHref(view: TopShelfView, period: TopShelfPeriod, genre: string | null) {
  return { pathname: "/top-shelf/[view]", params: { view, period, ...(genre ? { genre } : {}) } } as never;
}

export function TopShelfScreen() {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const segments = useSegments();
  const params = useLocalSearchParams<{ period?: string; genre?: string }>();
  const [period, setPeriod] = useState<TopShelfPeriod>(params.period === "all" ? "all" : "month");
  const [genre, setGenre] = useState<string | null>(params.genre ?? null);
  const query = useQuery({ queryKey: ["topShelf", period, genre], queryFn: () => fetchTopShelf({ period, genre }), placeholderData: keepPreviousData, retry: false });
  const data = query.data;
  const recapIndex = useQuery({ queryKey: ["topShelfRecaps"], queryFn: fetchRecapIndex, retry: false }).data;
  const { play, past } = recapIndex ? recapEntries(recapIndex) : { play: null, past: [] };
  const openRecap = (month: string) => router.push(`/recap/${month}` as never);
  const openBook = (book: TopShelfBook) => router.push(workPath(book.workId, segments) as never);

  const bar = <View style={{ backgroundColor: colors.background }}><TopShelfBar period={period} onPeriod={setPeriod} genre={genre} onGenre={setGenre} genres={data?.genres ?? []} genreDisabled={false} /></View>;

  function body() {
    if (query.isError || !data) {
      return query.isError
        ? <View style={styles.page}><ErrorState body={query.error instanceof Error ? query.error.message : t("sharing.topShelfLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void query.refetch()} /></View>
        : <View style={styles.page}><Skeleton height={200} /></View>;
    }
    const empty = emptySections(data);
    const playButton = play ? <View style={styles.recapButton}><Button label={t("sharing.recapPlayButton", { month: recapMonthName(play, locale) })} numberOfLines={1} onPress={() => openRecap(play)} /></View> : null;
    const pastRecaps = past.length ? (
      <Section title={t("sharing.pastRecaps")}>
        {past.map((month) => (
          <Pressable key={month} accessibilityRole="button" accessibilityLabel={t("sharing.recapName", { month: recapMonthName(month, locale) })} onPress={() => openRecap(month)} style={[styles.recapRow, { borderColor: colors.border }]}>
            <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.grow, { color: colors.text }]}>{t("sharing.recapName", { month: recapMonthName(month, locale) })}</Text>
            <Icon name="chevronRight" size={20} color={colors.textDim} />
          </Pressable>
        ))}
      </Section>
    ) : null;
    if (empty.podium && empty.records && (empty.genres || genre !== null) && empty.games) {
      return (
        <>
          {playButton}
          <View style={styles.page}><EmptyState title={t(data.period === "month" ? "sharing.nothingHereMonth" : "sharing.nothingHereAll")} /></View>
          {pastRecaps}
        </>
      );
    }
    return (
      <>
        {playButton}
        {empty.podium ? null : <Podium books={data.boards.champions ?? []} title={t(data.period === "month" ? "sharing.bookOfTheMonth" : "sharing.allTimeChampions")} onOpen={openBook} />}
        {empty.records ? null : (
          <Section title={t("sharing.records")}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {visibleBoards(data.period).flatMap((board) => {
                const leader = data.boards[board]?.[0];
                if (!leader) return [];
                return [
                  <Pressable key={board} accessibilityRole="button" accessibilityLabel={`${boardTitle(board, null, locale)}, ${leader.title}, ${valueLabel(board, leader.value, locale)}`} onPress={() => router.push(topShelfHref(board, period, genre))} style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                    <Text numberOfLines={2} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{boardTitle(board, null, locale)}</Text>
                    <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{leader.title}</Text>
                    <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.accent }]}>{valueLabel(board, leader.value, locale)}</Text>
                  </Pressable>,
                ];
              })}
            </ScrollView>
          </Section>
        )}
        {empty.genres || genre ? null : (
          <Section title={t("sharing.championsByGenre")} onMore={() => router.push(topShelfHref("champions", period, null))}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {data.genreChampions.map((entry) => (
                <Pressable key={entry.genre} accessibilityRole="button" accessibilityLabel={t("sharing.genreChampionsLabel", { genre: genreName(entry.genre, locale), title: entry.book.title })} onPress={() => router.push(topShelfHref("champions", period, entry.genre))} style={[styles.card, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                  <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{genreName(entry.genre, locale)}</Text>
                  <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{entry.book.title}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </Section>
        )}
        {empty.games ? null : (
          <Section title={t("sharing.hottestGames")} onMore={() => router.push(topShelfHref("games", period, genre))}>
            {data.games.map((game) => (
              <DiscoverRow key={game.item.content.id} item={game.item} linkAuthor stats={gameStats(game, t)} />
            ))}
          </Section>
        )}
        {pastRecaps}
      </>
    );
  }

  return <Screen top={false}>
    <Stack.Screen options={{ headerShown: true, title: t("sharing.topShelf"), headerLargeTitleEnabled: false }} />
    <ScrollView stickyHeaderIndices={[0]} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      {bar}
      {body()}
    </ScrollView>
  </Screen>;
}

function gameStats(game: TopShelfGame, t: ReturnType<typeof useT>): RowStat[] {
  const { content } = game.item;
  const stat = (icon: RowStat["icon"], count: number, noun: string): RowStat => ({ icon, value: String(count), label: `${count} ${noun}` });
  const people = content.kind === "tournament"
    ? content.voterCount === undefined ? [] : [stat("community", content.voterCount, t("sharing.statVoters"))]
    : [stat("community", game.votes, t("sharing.statVotes"))];
  return [stat("like", game.likes, t("sharing.statLikes")), ...people, stat("comment", game.comments, t("sharing.statComments"))];
}

function Section({ title, onMore, children }: { title: string; onMore?: () => void; children: ReactNode }) {
  const { colors } = useTheme();
  const t = useT();
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text {...dynamicType} accessibilityRole="header" style={[typography.title, styles.strong, { color: colors.text }]}>{title}</Text>
        {onMore ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("sharing.seeAll", { title: title.toLowerCase() })} onPress={onMore} style={styles.more}>
            <Icon name="chevronRight" size={20} color={colors.textDim} />
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const PODIUM_COVER = { 1: { width: 96, height: 144 }, 2: { width: 72, height: 108 }, 3: { width: 72, height: 108 } } as const;

function Podium({ books, title, onOpen }: { books: TopShelfBook[]; title: string; onOpen: (book: TopShelfBook) => void }) {
  const { colors } = useTheme();
  const order = [books[1], books[0], books[2]].map((book, slot) => book && { book, place: ([2, 1, 3] as const)[slot]! });
  return (
    <View style={styles.section}>
      <Text {...dynamicType} accessibilityRole="header" style={[typography.title, styles.strong, styles.podiumTitle, { color: colors.text }]}>{title}</Text>
      <View style={styles.podium}>
        {order.map((entry, slot) => entry ? (
          <Pressable key={entry.book.workId} accessibilityRole="button" accessibilityLabel={`${entry.place}. ${entry.book.title}`} onPress={() => onOpen(entry.book)} style={styles.podiumSlot}>
            <BookCover cover={entry.book.coverUrl} title={entry.book.title} {...PODIUM_COVER[entry.place]} />
            <Text {...dynamicType} style={[typography.title, styles.strong, { color: entry.place === 1 ? colors.accent : colors.textDim }]}>{entry.place}</Text>
            {entry.place === 1 ? <Text numberOfLines={2} {...dynamicType} style={[typography.body, styles.strong, styles.center, { color: colors.text }]}>{entry.book.title}</Text> : null}
          </Pressable>
        ) : <View key={slot} style={styles.podiumSlot} />)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strong: { fontWeight: "700" },
  center: { textAlign: "center" },
  page: { flex: 1, padding: spacing.lg },
  list: { paddingBottom: spacing.xl },
  section: { marginBottom: spacing.xl },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  more: { width: minimumTouchTarget, height: minimumTouchTarget, marginVertical: -spacing.sm, alignItems: "center", justifyContent: "center" },
  strip: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  card: { width: 160, gap: spacing.xs, padding: spacing.md, borderWidth: 1, borderRadius: radii.lg },
  podiumTitle: { paddingHorizontal: spacing.lg, marginBottom: spacing.md },
  podium: { flexDirection: "row", alignItems: "flex-end", justifyContent: "center", gap: spacing.md, paddingHorizontal: spacing.lg },
  podiumSlot: { flex: 1, alignItems: "center", gap: spacing.xs },
  recapButton: { paddingHorizontal: spacing.lg, marginBottom: spacing.xl },
  recapRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: minimumTouchTarget, marginHorizontal: spacing.lg, borderBottomWidth: 1 },
  grow: { flex: 1, minWidth: 0 },
});
