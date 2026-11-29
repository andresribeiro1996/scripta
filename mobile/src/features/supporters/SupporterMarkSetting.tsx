import { StyleSheet, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { Toast, ToggleSwitch, minimumTouchTarget, spacing, typography, useTheme } from "../../ui";
import { Text } from "../../ui/Text";
import { useFeedSettingToggle } from "../readerCard/useFeedSettingToggle";
import { fetchSupporterStatus, SUPPORTER_STATUS_KEY } from "./api";
import { SupporterGlyph } from "./SupporterGlyph";
import { useT } from "../../i18n";

export function SupporterMarkSetting({ username }: { username: string }) {
  const t = useT();
  const { colors } = useTheme();
  const { profile, on, busy, error, toggle } = useFeedSettingToggle("supporterMark", username, t("supporters.markSaveFailed"));
  const { data: status } = useQuery({ queryKey: SUPPORTER_STATUS_KEY, queryFn: fetchSupporterStatus });
  if (!status?.supporterUntil) return null;

  return (
    <View style={styles.gap}>
      <View style={styles.row}>
        <SupporterGlyph />
        <Text style={[typography.body, styles.grow, { color: colors.text }]}>{t("supporters.showMark")}</Text>
        <ToggleSwitch accessibilityLabel={t("supporters.showMark")} value={on} disabled={!profile || busy} onValueChange={() => void toggle()} />
      </View>
      {profile && !profile.published ? <Text style={[typography.caption, { color: colors.textDim }]}>{t("supporters.markAfterPublish")}</Text> : null}
      {error ? <Toast visible message={error} tone="error" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: minimumTouchTarget },
  grow: { flex: 1 },
});
