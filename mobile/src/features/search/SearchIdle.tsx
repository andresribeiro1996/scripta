import { useEffect, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { router, useSegments } from "expo-router";
import { Text } from "../../ui/Text";
import { EmptyState, ErrorState, Icon, Skeleton, dynamicType, searchDockClearance, spacing, typography, useTheme, type SearchDockScrollProps } from "../../ui";
import { DiscoverRow } from "../community/DiscoverRow";
import { fetchDiscover, fetchSuggestedPeople } from "../community/api";
import type { useFollowToggle } from "../community/useFollowToggle";
import { useLocale, useT } from "../../i18n";
import { fetchReadNext } from "../works/api";
import { workPath } from "../works/workPath";
import { fetchTopShelf } from "../topShelf/api";
import { topShelfHref } from "../topShelf/TopShelfScreen";
import { ReadNextShelf } from "./ReadNextShelf";
import { needsTieredBoard, readNextRows } from "./readNextModel";
import { NEW_GAMES, idleSections, type SearchScope } from "./searchModel";
import { SectionTitle } from "./SearchResultRow";
import { NARROW_CARD_HEIGHT, NARROW_CARD_MIN_WIDTH, SuggestionCard } from "../community/SuggestionCard";

const EMPTY_OWNED: ReadonlySet<string> = new Set();

export function SearchIdle({ scope, active, owned, recent, onRecent, onClearRecent, follow, scrollProps }: {
  scope: SearchScope;
  active: boolean;
  owned: ReadonlySet<string> | null;
  recent: string[];
  onRecent: (query: string) => void;
  onClearRecent: () => void;
  follow: ReturnType<typeof useFollowToggle>;
  scrollProps: SearchDockScrollProps;
}) {
  const t = useT();
  const locale = useLocale();
  const segments = useSegments();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const readerWidth = Math.max(NARROW_CARD_MIN_WIDTH, Math.min(220, (width - spacing.lg * 2) * 0.6));
  const show = idleSections(scope);
  const readers = useQuery({ queryKey: ["community", "people", "suggested"], queryFn: fetchSuggestedPeople, enabled: show.readers, retry: false });
  const games = useInfiniteQuery({
    queryKey: ["community", "discover", "all", ""],
    queryFn: ({ pageParam }) => fetchDiscover("all", "", pageParam),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    enabled: show.newGames,
    retry: false,
  });
  const newGames = games.data?.pages[0]?.items.slice(0, NEW_GAMES) ?? [];
  const [seen, setSeen] = useState(active);
  useEffect(() => {
    if (active) setSeen(true);
  }, [active]);
  const wanted = show.readNext && seen;
  const readNext = useQuery({ queryKey: ["readNext"], queryFn: fetchReadNext, enabled: wanted, retry: false });
  const highest = useQuery({ queryKey: ["topShelf", "all", null, "highestTier"], queryFn: () => fetchTopShelf({ period: "all", genre: null, view: "highestTier" }), enabled: wanted && owned !== null, retry: false });
  const tiered = useQuery({ queryKey: ["topShelf", "all", null, "tiered"], queryFn: () => fetchTopShelf({ period: "all", genre: null, view: "tiered" }), enabled: wanted && owned !== null && needsTieredBoard(highest.data?.boards.highestTier, owned), retry: false });
  const rows = readNextRows(readNext.data, owned ? { highestTier: highest.data?.boards.highestTier, tiered: tiered.data?.boards.tiered } : {}, owned ?? EMPTY_OWNED, locale);
  const tierFailed = highest.isError && !highest.data ? highest : tiered.isError && !tiered.data ? tiered : null;
  const readersShown = show.readers && (readers.isPending || !readers.data || readers.data.length > 0);
  const noSuggestions = wanted && readNext.isSuccess && rows.length === 0 && !highest.isFetching && !tiered.isFetching && !tierFailed;
  const prompt = scope === "books" && noSuggestions ? "Books" : scope === "people" && !readersShown ? "People" : null;

  const tierError = (query: { refetch: () => unknown }) => (
    <View key="tierFailed" style={styles.pad}><ErrorState body={t("book.readNextLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void query.refetch()} /></View>
  );

  return (
    <ScrollView {...scrollProps} contentContainerStyle={styles.list}>
      {recent.length > 0 ? (
        <View>
          <SectionTitle title={t("book.recent")} action={{ label: t("book.clear"), onPress: onClearRecent }} />
          {recent.map((text) => (
            <Pressable
              key={text}
              accessibilityRole="button"
              accessibilityLabel={t("book.searchFor", { text })}
              onPress={() => onRecent(text)}
              style={({ pressed }) => [styles.recent, { backgroundColor: pressed ? colors.surfacePressed : "transparent" }]}
            >
              <Icon name="recent" size={18} color={colors.textDim} />
              <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.grow, { color: colors.text }]}>{text}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {prompt && recent.length === 0 ? (
        <View style={styles.pad}><EmptyState title={t(`book.search${prompt}PromptTitle`)} body={t(`book.search${prompt}PromptBody`)} /></View>
      ) : null}
      {wanted && !readNext.data && readNext.isPending ? <View style={styles.pad}><Skeleton height={200} /></View> : null}
      {wanted && !readNext.data && readNext.isError ? (
        <View style={styles.pad}><ErrorState body={t("book.readNextLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void readNext.refetch()} /></View>
      ) : null}
      {wanted ? rows.flatMap((row) => {
        const shelf = (
          <ReadNextShelf
            key={`${row.key}:${row.genre ?? ""}`}
            row={row}
            onOpen={(workId) => router.push(workPath(workId, segments) as never)}
            onSeeAll={row.key === "tierLists" ? () => router.push(topShelfHref(row.board!, "all", null)) : undefined}
          />
        );
        return tierFailed && row.key === "prizes" ? [tierError(tierFailed), shelf] : [shelf];
      }) : null}
      {wanted && tierFailed && !rows.some((row) => row.key === "prizes") ? tierError(tierFailed) : null}
      {readersShown ? (
        <View>
          <SectionTitle title={t("book.readersYouMightLike")} />
          {!readers.data && readers.isError ? (
            <View style={styles.pad}><ErrorState body={t("book.readersLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void readers.refetch()} /></View>
          ) : readers.isPending ? (
            <View style={styles.skeleton}><Skeleton width={readerWidth} height={NARROW_CARD_HEIGHT} /></View>
          ) : (
            <FlatList
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.readers}
              data={readers.data}
              keyExtractor={(person) => person.user.userId}
              initialNumToRender={3}
              maxToRenderPerBatch={2}
              windowSize={3}
              extraData={follow.busyId}
              renderItem={({ item }) => <SuggestionCard layout="narrow" person={item} width={readerWidth} busy={follow.busyId === item.user.userId} onToggleFollow={() => void follow.toggle(item)} />}
            />
          )}
        </View>
      ) : null}
      {show.newGames && (games.isPending || !games.data || newGames.length > 0) ? (
        <View>
          <SectionTitle title={t("book.newGames")} />
          {!games.data && games.isError ? (
            <View style={styles.pad}><ErrorState body={t("book.gamesLoadFailed")} actionLabel={t("shell.retry")} onAction={() => void games.refetch()} /></View>
          ) : games.isPending ? (
            <View style={styles.skeleton}><Skeleton height={120} /></View>
          ) : (
            newGames.map((item) => <DiscoverRow key={`${item.content.kind}:${item.content.id}`} item={item} linkAuthor />)
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  pad: { paddingHorizontal: spacing.lg },
  list: { paddingBottom: searchDockClearance },
  recent: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 44, paddingHorizontal: spacing.lg },
  readers: { gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  skeleton: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
});
