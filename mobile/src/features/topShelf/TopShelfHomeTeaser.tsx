import { Pressable, StyleSheet, View } from "react-native";
import { useRouter, useSegments } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Text } from "../../ui/Text";
import { Icon, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { BookCover } from "../arena/BookCover";
import { CoverFan, SLOT_HEIGHT, fanWidth } from "../community/CoverFan";
import { FAN_SIZE, contentTarget } from "../community/communityHome";
import { HomeSectionHeader } from "../home/HomeSectionHeader";
import { workPath } from "../works/workPath";
import { useT } from "../../i18n";
import { fetchTopShelf } from "./api";
import { topShelfTeaser, type TopShelfTeaser } from "./topShelfModel";

export const TOP_SHELF_MONTH_KEY = ["topShelf", "month", null] as const;
export const TOP_SHELF_ALL_KEY = ["topShelf", "all", null] as const;

export function useTopShelfTeaser(): TopShelfTeaser | null {
  const month = useQuery({ queryKey: TOP_SHELF_MONTH_KEY, queryFn: () => fetchTopShelf({ period: "month", genre: null }), retry: false });
  const all = useQuery({ queryKey: TOP_SHELF_ALL_KEY, queryFn: () => fetchTopShelf({ period: "all", genre: null }), retry: false, enabled: month.isSuccess && topShelfTeaser(month.data, undefined) === null });
  return topShelfTeaser(month.data, all.data);
}

export function TopShelfHomeTeaser() {
  const t = useT();
  const { colors } = useTheme();
  const router = useRouter();
  const segments = useSegments();
  const teaser = useTopShelfTeaser();
  if (!teaser) return null;
  const { champion, game } = teaser;
  const covers = game?.item.content.covers.slice(0, FAN_SIZE) ?? [];
  return <View>
    <HomeSectionHeader title={t("sharing.topShelf")} linkLabel={t("community.homeSeeAllGames")} onLink={() => router.push("/top-shelf" as never)} />
    <View style={styles.rows}>
      {champion ? <Pressable accessibilityRole="link" onPress={() => router.push(workPath(champion.workId, segments) as never)} style={[styles.row, { backgroundColor: colors.surface }]}>
        <BookCover cover={champion.coverUrl} title={champion.title} width={48} height={72} />
        <View style={styles.text}>
          <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.accent }]}>{t(teaser.period === "month" ? "sharing.bookOfTheMonth" : "sharing.allTimeChampion")}</Text>
          <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{champion.title}</Text>
          <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{champion.author}</Text>
        </View>
        <Icon name="chevronRight" size={16} color={colors.textDim} />
      </Pressable> : null}
      {game ? <Pressable accessibilityRole="link" onPress={() => router.push(contentTarget(game.item.content) as never)} style={[styles.row, { backgroundColor: colors.surface }]}>
        <View style={{ width: covers.length ? fanWidth(covers.length) : styles.iconTile.width, height: SLOT_HEIGHT }}>
          {covers.length ? <CoverFan covers={covers} inset={0} /> : <View style={[styles.iconTile, { backgroundColor: colors.accentSoft }]}><Icon name="arena" size={24} color={colors.accent} /></View>}
        </View>
        <View style={styles.text}>
          <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.accent }]}>{t("sharing.hottestGame")}</Text>
          <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{game.item.content.name}</Text>
        </View>
        <Icon name="chevronRight" size={16} color={colors.textDim} />
      </Pressable> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  rows: { marginHorizontal: spacing.md, gap: spacing.sm },
  row: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radii.lg },
  text: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "700" },
  iconTile: { width: 48, height: 72, borderRadius: radii.sm, alignItems: "center", justifyContent: "center" }
});
