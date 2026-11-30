import { Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { Text } from "../../ui/Text";
import { Icon, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { useT } from "../../i18n";

export function TopShelfBanner() {
  const t = useT();
  const { colors } = useTheme();
  const router = useRouter();
  return <Pressable
    accessibilityRole="link"
    accessibilityLabel={t("sharing.topShelf")}
    accessibilityHint={t("sharing.topShelfBannerBody")}
    onPress={() => router.push("/top-shelf" as never)}
    style={[styles.row, { backgroundColor: colors.surface }]}
  >
    <View style={[styles.iconTile, { backgroundColor: colors.accentSoft }]}><Icon name="champion" size={24} color={colors.accent} /></View>
    <View style={styles.text}>
      <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{t("sharing.topShelf")}</Text>
      <Text numberOfLines={1} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("sharing.topShelfBannerBody")}</Text>
    </View>
    <Icon name="chevronRight" size={16} color={colors.textDim} />
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radii.lg, marginHorizontal: spacing.md, marginBottom: spacing.md },
  text: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "700" },
  iconTile: { width: 48, height: 72, borderRadius: radii.sm, alignItems: "center", justifyContent: "center" }
});
