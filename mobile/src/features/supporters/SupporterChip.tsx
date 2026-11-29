import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../ui/Text";
import { dynamicType, radii, spacing, typography, useTheme } from "../../ui";
import { useT } from "../../i18n";

export function SupporterChip({ onPress }: { onPress?: () => void }) {
  const t = useT();
  const { colors } = useTheme();
  const label = <Text {...dynamicType} style={[typography.caption, styles.label, { color: colors.accent }]}>{t("supporters.chip")}</Text>;
  const style = [styles.chip, { backgroundColor: colors.accentSoft }];
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress} style={style}>{label}</Pressable> : <View style={style}>{label}</View>;
}

const styles = StyleSheet.create({
  chip: { alignSelf: "center", borderRadius: radii.full, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  label: { fontWeight: "700" },
});
