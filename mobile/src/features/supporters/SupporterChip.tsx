import { StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { useT } from "../../i18n";

export function SupporterChip() {
  const t = useT();
  const { colors } = useTheme();
  return <View style={[styles.chip, { backgroundColor: colors.accentSoft }]}><Text {...dynamicType} style={[typography.caption, styles.label, { color: colors.accent }]}>{t("supporters.chip")}</Text></View>;
}

const styles = StyleSheet.create({
  chip: { alignSelf: "center", borderRadius: radii.full, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  label: { fontWeight: "700" },
});
