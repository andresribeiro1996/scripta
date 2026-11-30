import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Text } from "../../ui/Text";
import { Icon, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { BookCover } from "../arena/BookCover";
import { useLocale } from "../../i18n";
import { useTopShelfTeaser } from "./TopShelfHomeTeaser";
import { bannerLines } from "./topShelfModel";

export function TopShelfBanner() {
  const { colors } = useTheme();
  const router = useRouter();
  const locale = useLocale();
  const teaser = useTopShelfTeaser();
  const { caption, body } = bannerLines(teaser, locale, new Date().toISOString().slice(0, 7));
  return <Pressable
    accessibilityRole="link"
    accessibilityLabel={`${caption}, ${body}`}
    onPress={() => router.push("/top-shelf" as never)}
    style={[styles.row, { backgroundColor: colors.accentSoft }]}
  >
    <Icon name="champion" size={20} color={colors.accent} />
    <View style={styles.text}>
      <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.accent }]}>{caption}</Text>
      <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{body}</Text>
    </View>
    <View style={styles.covers}>
      {teaser?.podium.map((book, index) => <View key={book.workId} style={index > 0 ? styles.overlap : undefined}>
        <BookCover cover={book.coverUrl} title={book.title} width={24} height={36} />
      </View>)}
    </View>
    <Icon name="chevronRight" size={16} color={colors.accent} />
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radii.lg, marginHorizontal: spacing.md, marginTop: spacing.sm, marginBottom: spacing.md },
  text: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "700" },
  covers: { flexDirection: "row", alignItems: "center" },
  overlap: { marginLeft: -8 }
});
