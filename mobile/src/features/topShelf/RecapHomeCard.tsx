import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { recapMonthName } from "@scripta/shared";
import { Text } from "../../ui/Text";
import { Icon, IconButton, dynamicType, minimumTouchTarget, radii, spacing, typography, useTheme } from "../../ui";
import { fetchRecapIndex } from "./api";
import { useLocale, useT } from "../../i18n";

const dismissedKey = (month: string) => `topShelfRecapDismissed:${month}`;

export function RecapHomeCard() {
  const locale = useLocale();
  const t = useT();
  const { colors } = useTheme();
  const index = useQuery({ queryKey: ["topShelfRecaps"], queryFn: fetchRecapIndex, retry: false });
  const month = index.data?.announce ? index.data.months[0] : undefined;
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    setDismissed(null);
    if (!month) return;
    let live = true;
    AsyncStorage.getItem(dismissedKey(month)).then(
      (stored) => { if (live) setDismissed(stored !== null); },
      (reason) => { console.warn("Couldn't read the recap dismissal", reason); },
    );
    return () => { live = false; };
  }, [month]);

  if (!month || dismissed !== false) return null;
  const name = recapMonthName(month, locale);
  const dismiss = () => {
    setDismissed(true);
    AsyncStorage.setItem(dismissedKey(month), "1").catch((reason) => { console.warn("Couldn't save the recap dismissal", reason); });
  };
  return (
    <View style={[styles.card, { backgroundColor: colors.accentSoft }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("sharing.recapPlayLabel", { month: name })} onPress={() => router.push(`/recap/${month}` as never)} style={styles.body}>
        <View style={[styles.play, { backgroundColor: colors.accent }]}><Icon name="play" size={16} color={colors.onAccent} /></View>
        <View style={styles.text}>
          <Text numberOfLines={1} {...dynamicType} style={[typography.body, styles.strong, { color: colors.text }]}>{t("sharing.recapReady", { month: name })}</Text>
          <Text numberOfLines={2} {...dynamicType} style={[typography.caption, { color: colors.textDim }]}>{t("sharing.recapHomeSubtitle")}</Text>
        </View>
      </Pressable>
      <IconButton name="close" accessibilityLabel={t("sharing.recapDismiss", { month: name })} onPress={dismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", marginHorizontal: spacing.md, marginTop: spacing.lg, paddingLeft: spacing.md, paddingRight: spacing.xs, borderRadius: radii.lg },
  body: { flex: 1, minWidth: 0, minHeight: minimumTouchTarget, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  play: { width: 36, height: 36, borderRadius: radii.full, alignItems: "center", justifyContent: "center" },
  text: { flex: 1, minWidth: 0 },
  strong: { fontWeight: "700" },
});
