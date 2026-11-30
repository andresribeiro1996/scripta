import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { useT } from "../../i18n";

export function SupporterChip({ onPress }: { onPress?: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const label = <Text {...dynamicType} style={[typography.caption, styles.label, { color: colors.accent }]}>{t("supporters.chip")}</Text>;
  if (!onPress) return <View style={[styles.chip, { backgroundColor: colors.accentSoft }]}>{label}</View>;
  return <Pressable accessibilityRole="button" onPress={onPress} style={[styles.chip, { backgroundColor: colors.accentSoft }]}>{label}</Pressable>;
}

const styles = StyleSheet.create({
  chip: { alignSelf: "center", borderRadius: radii.full, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  label: { fontWeight: "700" },
});
